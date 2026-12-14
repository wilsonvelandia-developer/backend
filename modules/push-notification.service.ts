/**
 * Push Notification Service — Firebase Cloud Messaging (FCM).
 *
 * Sends push notifications to registered user devices.
 * Requires Firebase Admin SDK credentials via environment variables:
 *   - FIREBASE_PROJECT_ID
 *   - FIREBASE_CLIENT_EMAIL
 *   - FIREBASE_PRIVATE_KEY (PEM format, newlines as \n)
 *
 * If credentials are not set, notifications are logged but not sent (dev mode).
 */
import { Pool } from 'pg';
import { logger } from '../services/gateway/src/logger.js';

interface PushMessage {
  title: string;
  body: string;
  imageUrl?: string;
  data?: Record<string, string>;
  link?: string;
}

interface FcmSendResult {
  successCount: number;
  failureCount: number;
  invalidTokens: string[];
}

export class PushNotificationService {
  private readonly pool: Pool;
  private fcmAccessToken: string | null = null;
  private tokenExpiresAt = 0;

  private readonly projectId: string;
  private readonly clientEmail: string;
  private readonly privateKey: string;

  constructor(pool: Pool) {
    this.pool = pool;
    this.projectId = process.env['FIREBASE_PROJECT_ID'] ?? '';
    this.clientEmail = process.env['FIREBASE_CLIENT_EMAIL'] ?? '';
    this.privateKey = (process.env['FIREBASE_PRIVATE_KEY'] ?? '').replace(/\\n/g, '\n');
  }

  /** Checks if FCM is configured and ready to send. */
  isConfigured(): boolean {
    return !!(this.projectId && this.clientEmail && this.privateKey);
  }

  /**
   * Sends a push notification to a specific user (all their registered devices).
   */
  async sendToUser(userId: string, message: PushMessage): Promise<FcmSendResult> {
    const tokens = await this.getUserTokens(userId);
    if (tokens.length === 0) return { successCount: 0, failureCount: 0, invalidTokens: [] };
    return this.sendToTokens(tokens, message);
  }

  /**
   * Sends a push notification to multiple users.
   */
  async sendToUsers(userIds: string[], message: PushMessage): Promise<FcmSendResult> {
    if (userIds.length === 0) return { successCount: 0, failureCount: 0, invalidTokens: [] };
    const result = await this.pool.query<{ token: string }>(
      `SELECT token FROM push_tokens WHERE user_id = ANY($1) AND is_active = true`,
      [userIds],
    );
    const tokens = result.rows.map((r) => r.token);
    if (tokens.length === 0) return { successCount: 0, failureCount: 0, invalidTokens: [] };
    return this.sendToTokens(tokens, message);
  }

  /**
   * Sends a push notification to all players/coaches of a tournament.
   */
  async sendToTournament(tournamentId: string, message: PushMessage): Promise<FcmSendResult> {
    const result = await this.pool.query<{ token: string }>(
      `SELECT DISTINCT pt.token FROM push_tokens pt
       JOIN users u ON u.id = pt.user_id
       JOIN players p ON p.user_id = u.id
       JOIN teams t ON t.id = p.team_id
       WHERE t.tournament_id = $1 AND pt.is_active = true AND t.is_deleted = false`,
      [tournamentId],
    );
    const tokens = result.rows.map((r) => r.token);
    if (tokens.length === 0) return { successCount: 0, failureCount: 0, invalidTokens: [] };
    return this.sendToTokens(tokens, message);
  }

  /**
   * Sends a push notification to all players of a specific team.
   */
  async sendToTeam(teamId: string, message: PushMessage): Promise<FcmSendResult> {
    const result = await this.pool.query<{ token: string }>(
      `SELECT pt.token FROM push_tokens pt
       JOIN players p ON p.user_id = pt.user_id
       WHERE p.team_id = $1 AND pt.is_active = true`,
      [teamId],
    );
    const tokens = result.rows.map((r) => r.token);
    if (tokens.length === 0) return { successCount: 0, failureCount: 0, invalidTokens: [] };
    return this.sendToTokens(tokens, message);
  }

  /**
   * Sends FCM messages to a list of device tokens using HTTP v1 API.
   * Handles batching (max 500 per request) and token cleanup.
   */
  private async sendToTokens(tokens: string[], message: PushMessage): Promise<FcmSendResult> {
    if (!this.isConfigured()) {
      logger.info({ title: message.title, tokenCount: tokens.length }, '[DEV] Push notification would be sent');
      return { successCount: tokens.length, failureCount: 0, invalidTokens: [] };
    }

    const accessToken = await this.getAccessToken();
    const url = `https://fcm.googleapis.com/v1/projects/${this.projectId}/messages:send`;

    let successCount = 0;
    let failureCount = 0;
    const invalidTokens: string[] = [];

    // Send in batches of 500
    const batchSize = 500;
    for (let i = 0; i < tokens.length; i += batchSize) {
      const batch = tokens.slice(i, i + batchSize);

      const results = await Promise.allSettled(
        batch.map(async (token) => {
          const payload = {
            message: {
              token,
              notification: { title: message.title, body: message.body, image: message.imageUrl },
              data: message.data ?? {},
              webpush: message.link ? { fcm_options: { link: message.link } } : undefined,
            },
          };

          const response = await fetch(url, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });

          if (!response.ok) {
            const error = await response.json() as { error?: { code?: number; status?: string } };
            // Token is invalid or unregistered — mark for cleanup
            if (error.error?.code === 404 || error.error?.status === 'NOT_FOUND' || error.error?.code === 400) {
              invalidTokens.push(token);
            }
            throw new Error(`FCM error: ${response.status}`);
          }
          return true;
        }),
      );

      for (const r of results) {
        if (r.status === 'fulfilled') successCount++;
        else failureCount++;
      }
    }

    // Cleanup invalid tokens
    if (invalidTokens.length > 0) {
      await this.pool.query(`UPDATE push_tokens SET is_active = false WHERE token = ANY($1)`, [invalidTokens]);
      logger.info({ count: invalidTokens.length }, 'Deactivated invalid push tokens');
    }

    logger.info({ successCount, failureCount, total: tokens.length }, 'Push notifications sent');
    return { successCount, failureCount, invalidTokens };
  }

  /**
   * Gets an OAuth2 access token for FCM HTTP v1 API using service account JWT.
   * Implements token caching (valid for 1 hour).
   */
  private async getAccessToken(): Promise<string> {
    if (this.fcmAccessToken && Date.now() < this.tokenExpiresAt) {
      return this.fcmAccessToken;
    }

    const now = Math.floor(Date.now() / 1000);
    const expiry = now + 3600; // 1 hour

    // Build JWT
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({
      iss: this.clientEmail,
      sub: this.clientEmail,
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: expiry,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
    })).toString('base64url');

    const signInput = `${header}.${payload}`;
    const crypto = await import('crypto');
    const sign = crypto.createSign('RSA-SHA256');
    sign.update(signInput);
    const signature = sign.sign(this.privateKey, 'base64url');

    const jwt = `${signInput}.${signature}`;

    // Exchange JWT for access token
    const response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${jwt}`,
    });

    const tokenData = await response.json() as { access_token: string; expires_in: number };
    this.fcmAccessToken = tokenData.access_token;
    this.tokenExpiresAt = Date.now() + (tokenData.expires_in - 60) * 1000; // refresh 1 min early

    return this.fcmAccessToken;
  }

  /** Gets active FCM tokens for a user. */
  private async getUserTokens(userId: string): Promise<string[]> {
    const result = await this.pool.query<{ token: string }>(
      `SELECT token FROM push_tokens WHERE user_id = $1 AND is_active = true`, [userId],
    );
    return result.rows.map((r) => r.token);
  }
}

// ── Pre-built notification templates ────────────────────────────────────────

export const pushTemplates = {
  fixturePublished: (tournamentName: string): { title: string; body: string } => ({
    title: '📅 Fixture publicado',
    body: `El fixture de ${tournamentName} ya está disponible. Revisa tus horarios.`,
  }),

  matchReminder: (homeTeam: string, awayTeam: string, time: string): { title: string; body: string } => ({
    title: '⏰ Recordatorio de partido',
    body: `${homeTeam} vs ${awayTeam} comienza a las ${time}. ¡Prepárate!`,
  }),

  matchFinished: (homeTeam: string, awayTeam: string, score: string): { title: string; body: string } => ({
    title: '📊 Partido finalizado',
    body: `${homeTeam} ${score} ${awayTeam}. Revisa las posiciones actualizadas.`,
  }),

  scheduleChange: (tournamentName: string, detail: string): { title: string; body: string } => ({
    title: '⚠️ Cambio de horario',
    body: `${tournamentName}: ${detail}`,
  }),

  mvpSelected: (playerName: string, matchDesc: string): { title: string; body: string } => ({
    title: '🌟 MVP del partido',
    body: `${playerName} fue elegido MVP en ${matchDesc}. ¡Descarga tu card!`,
  }),

  enrollmentConfirmed: (teamName: string, tournamentName: string): { title: string; body: string } => ({
    title: '✅ Inscripción confirmada',
    body: `${teamName} ha sido inscrito en ${tournamentName}. ¡Buena suerte!`,
  }),
};
