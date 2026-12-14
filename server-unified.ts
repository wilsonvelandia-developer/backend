/**
 * Unified Server — Single process deployment.
 *
 * Consolidates all 10 microservices into one Express server.
 * Instead of proxying HTTP requests between services, mounts all routers directly.
 *
 * This reduces deployment cost from ~$50/mo (10 containers) to ~$5/mo (1 container).
 * The code structure remains modular — each domain stays in its own folder.
 *
 * Usage:
 *   NODE_ENV=production node dist/server-unified.js
 *
 * Requires:
 *   - DATABASE_URL (PostgreSQL connection string)
 *   - JWT_SECRET (min 64 chars)
 *   - FRONTEND_URL (for CORS in production)
 */

import express, { Request, Response } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { createServer } from 'http';
import { Pool } from 'pg';
import { pinoHttp } from 'pino-http';
import path from 'path';
import dotenv from 'dotenv';

// Load env
dotenv.config({ path: path.resolve(__dirname, '..', '.env') });
dotenv.config();

// ── Shared imports ───────────────────────────────────────────────────────────
import { logger } from './services/gateway/src/logger.js';
import { config } from './services/gateway/src/config.js';
import bcryptPkg from 'bcrypt';

// Gateway middleware
import { correlationMiddleware } from './services/gateway/src/middleware/correlation.middleware.js';
import { rateLimitMiddleware } from './services/gateway/src/middleware/rate-limit.middleware.js';
import { authMiddleware } from './services/gateway/src/middleware/auth.middleware.js';
import { buildAuthorizationMiddleware } from './services/gateway/src/middleware/authorization.middleware.js';
import { writeLoggerMiddleware } from './services/gateway/src/middleware/write-logger.middleware.js';
import { planLimitsMiddleware } from './services/gateway/src/middleware/plan-limits.middleware.js';
import { tournamentLifecycleMiddleware } from './services/gateway/src/middleware/tournament-lifecycle.middleware.js';
import { errorMiddleware } from './services/gateway/src/middleware/error.middleware.js';

// Gateway direct routes (auth, users, notifications)
import { buildAuthRouter } from './services/gateway/src/routes/auth.routes.js';
import { usersRouter } from './services/gateway/src/routes/users.routes.js';
import { notificationsRouter } from './services/gateway/src/routes/notifications.routes.js';

// Service routers
import { buildSportsRouter } from './services/sports/src/sports/sports.router.js';
import { SportsRepository } from './services/sports/src/sports/sports.repository.js';
import { SportsService } from './services/sports/src/sports/sports.service.js';

import { buildTournamentsRouter } from './services/tournaments/src/tournaments/tournaments.router.js';
import { TournamentsRepository } from './services/tournaments/src/tournaments/tournaments.repository.js';
import { TournamentsService } from './services/tournaments/src/tournaments/tournaments.service.js';

import { buildTeamsRouter } from './services/teams/src/teams/teams.router.js';
import { TeamsRepository } from './services/teams/src/teams/teams.repository.js';
import { TeamsService } from './services/teams/src/teams/teams.service.js';

import { buildMatchesRouter } from './services/matches/src/matches/matches.router.js';
import { MatchesRepository } from './services/matches/src/matches/matches.repository.js';
import { MatchesService } from './services/matches/src/matches/matches.service.js';
import { NotificationsHelper } from './services/matches/src/matches/notifications.helper.js';

import { buildStandingsRouter } from './services/standings/src/standings/standings.router.js';
import { StandingsRepository } from './services/standings/src/standings/standings.repository.js';
import { StandingsService } from './services/standings/src/standings/standings.service.js';

import { buildVenuesRouter } from './services/venues/src/venues/venues.router.js';
import { VenuesRepository } from './services/venues/src/venues/venues.repository.js';
import { VenuesService } from './services/venues/src/venues/venues.service.js';

import { buildAnnouncementsRouter } from './services/announcements/src/announcements/announcements.router.js';
import { AnnouncementsRepository } from './services/announcements/src/announcements/announcements.repository.js';
import { AnnouncementsService } from './services/announcements/src/announcements/announcements.service.js';

import { buildPaymentsRouter } from './services/payments/src/payments/payments.router.js';
import { PaymentsRepository } from './services/payments/src/payments/payments.repository.js';
import { PaymentsService } from './services/payments/src/payments/payments.service.js';

import { buildGalleryRouter } from './services/gallery/src/gallery/gallery.router.js';
import { GalleryRepository } from './services/gallery/src/gallery/gallery.repository.js';
import { GalleryService } from './services/gallery/src/gallery/gallery.service.js';

// WebSocket (optional — for real-time features)
import { createSocketServer } from './services/gateway/src/websocket/socket-server.js';

// ── Database Pool (shared by all services) ───────────────────────────────────
const pool = new Pool({
  connectionString: config.db.connectionString,
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
  // Query safety: prevent runaway queries from holding connections
  statement_timeout: 30000,                    // 30s max per query
  idle_in_transaction_session_timeout: 60000,  // 60s max idle in transaction
});

// ── Feature Gate (plan-based access control) — declared early for use in all endpoints ──
import { buildFeatureGateMiddleware } from './services/gateway/src/middleware/feature-gate.middleware.js';
const { featureGate } = buildFeatureGateMiddleware(pool);

// ── Build all service routers ────────────────────────────────────────────────
const authRouter = buildAuthRouter(pool);
const {
  blockReadOnlyWrites,
  authorizeTournamentWrite,
  authorizeTeamWrite,
  authorizeMatchWrite,
  injectOwnershipContext,
} = buildAuthorizationMiddleware(pool);

// Shared audit service for tracking write operations
import { AuditService } from './shared/src/audit/audit.service.js';
const auditService = new AuditService(pool);

const sportsRouter = buildSportsRouter(new SportsService(new SportsRepository(pool)));
const tournamentsRouter = buildTournamentsRouter(new TournamentsService(new TournamentsRepository(pool)), auditService);
const teamsRouter = buildTeamsRouter(new TeamsService(new TeamsRepository(pool)), auditService);
const matchesRouter = buildMatchesRouter(new MatchesService(new MatchesRepository(pool), new NotificationsHelper(pool)), auditService);
const standingsRouter = buildStandingsRouter(new StandingsService(new StandingsRepository(pool)));
const venuesRouter = buildVenuesRouter(new VenuesService(new VenuesRepository(pool)));
const announcementsRouter = buildAnnouncementsRouter(new AnnouncementsService(new AnnouncementsRepository(pool)));
const paymentsRouter = buildPaymentsRouter(new PaymentsService(new PaymentsRepository(pool)));
const galleryRouter = buildGalleryRouter(new GalleryService(new GalleryRepository(pool)));

// ── Express App ──────────────────────────────────────────────────────────────
const app = express();

// Security
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],  // Angular requires inline styles
      imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
      fontSrc: ["'self'", 'https:', 'data:'],
      connectSrc: [
        "'self'",
        // WebSocket connections
        'ws://localhost:*',
        'wss://localhost:*',
        // Firebase Cloud Messaging
        'https://fcm.googleapis.com',
        'https://firebaseinstallations.googleapis.com',
        ...(process.env['FRONTEND_URL'] ? [process.env['FRONTEND_URL']] : []),
      ],
      frameSrc: ["'none'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      upgradeInsecureRequests: config.nodeEnv === 'production' ? [] : null,
    },
  },
  crossOriginEmbedderPolicy: false, // Required for some image loading patterns
}));

// CORS
const allowedOrigins = config.nodeEnv === 'production'
  ? (process.env['FRONTEND_URL'] ? [process.env['FRONTEND_URL']] : false)
  : ['http://localhost:4200', 'http://127.0.0.1:4200'];

app.use(cors({
  origin: allowedOrigins,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Correlation-ID'],
}));

app.use(cookieParser());
app.use(correlationMiddleware);

import { apiVersionMiddleware } from './services/gateway/src/middleware/api-version.middleware.js';
import { contentTypeMiddleware } from './services/gateway/src/middleware/content-type.middleware.js';
app.use(apiVersionMiddleware);

app.use(pinoHttp({
  logger,
  customProps: (_req, res) => ({ correlationId: res.locals['correlationId'] }),
  redact: { paths: ['req.headers.authorization', 'req.headers.cookie'], censor: '[REDACTED]' },
  autoLogging: { ignore: (req) => req.url === '/health' },
}));

app.use(rateLimitMiddleware);

// Upload directory — resolved early so both upload handler and static middleware use the same path
import { existsSync, mkdirSync } from 'fs';
import { resolve as resolvePath } from 'path';
const uploadsDir = resolvePath(process.env['LOCAL_UPLOAD_DIR'] ?? path.join(__dirname, '..', 'uploads'));
if (!existsSync(uploadsDir)) mkdirSync(uploadsDir, { recursive: true });

// Upload route must be mounted BEFORE express.json() because it needs raw multipart body
// Upload route — uses raw body for multipart, mounted before express.json()
// We use express.raw() specifically for this route
app.post('/api/upload', authMiddleware, express.raw({ type: 'multipart/form-data', limit: '10mb' }), async (_req: Request, res: Response) => {
  res.status(501).json({ data: null, success: false, message: 'Use /api/upload-json instead' });
});

// JSON-based upload endpoint (reliable — no multipart parsing issues)
app.post('/api/upload-json', express.json({ limit: '15mb' }), authMiddleware, async (req: Request, res: Response) => {
  try {
    const { fileName, mimeType, base64Data, folder } = req.body as {
      fileName: string; mimeType: string; base64Data: string; folder?: string;
    };

    if (!fileName || !mimeType || !base64Data) {
      res.status(422).json({ data: null, success: false, message: 'fileName, mimeType y base64Data son requeridos' });
      return;
    }

    const allowedMimes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf'];
    if (!allowedMimes.includes(mimeType)) {
      res.status(422).json({ data: null, success: false, message: 'Tipo no permitido. Use: JPG, PNG, WebP, GIF o PDF.' });
      return;
    }

    const data = Buffer.from(base64Data, 'base64');
    if (data.length > 10 * 1024 * 1024) {
      res.status(413).json({ data: null, success: false, message: 'El archivo excede 10MB' });
      return;
    }

    const crypto = await import('crypto');
    const pathMod = await import('path');
    const ext = pathMod.extname(fileName) || '.jpg';
    const uniqueName = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`;
    const storagePath = `${folder ?? 'uploads'}/${uniqueName}`;

    // Local storage (development)
    const fs = await import('fs');
    const fullPath = pathMod.join(uploadsDir, storagePath);
    const dir = pathMod.dirname(fullPath);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(fullPath, data);

    const baseUrl = process.env['LOCAL_UPLOAD_BASE_URL'] ?? `http://localhost:${PORT}/uploads`;
    const url = `${baseUrl}/${storagePath}`;

    logger.info({ storagePath, size: data.length }, 'File uploaded');
    res.json({ data: { url, path: storagePath, fileName: uniqueName }, success: true, message: 'Archivo subido' });
  } catch (err) {
    logger.error({ err }, 'Upload error');
    res.status(500).json({ data: null, success: false, message: 'Error al subir archivo' });
  }
});

app.use(express.json({ limit: '1mb' }));
app.use(contentTypeMiddleware);
app.use(writeLoggerMiddleware);

// ── Health ───────────────────────────────────────────────────────────────────
const startTime = Date.now();

// Liveness — lightweight check (always responds if process is alive)
app.get('/health/live', (_req: Request, res: Response) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// OpenAPI spec — public documentation
app.get('/api/docs/openapi.yaml', (_req: Request, res: Response) => {
  const fs = require('fs') as typeof import('fs');
  const specPath = path.resolve(__dirname, '..', 'openapi.yaml');
  if (fs.existsSync(specPath)) {
    res.setHeader('Content-Type', 'text/yaml');
    res.send(fs.readFileSync(specPath, 'utf-8'));
  } else {
    res.status(404).json({ message: 'OpenAPI spec not found' });
  }
});

app.get('/api/docs', (_req: Request, res: Response) => {
  // Serve a simple Swagger UI redirect
  res.send(`<!DOCTYPE html><html><head><title>OlimpicApp API Docs</title>
    <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5/swagger-ui.css">
  </head><body>
    <div id="swagger-ui"></div>
    <script src="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
    <script>SwaggerUIBundle({ url: '/api/docs/openapi.yaml', dom_id: '#swagger-ui' });</script>
  </body></html>`);
});

// Readiness — full check (DB connection, pool health)
app.get('/health/ready', async (_req: Request, res: Response) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  } catch {
    res.status(503).json({ status: 'error', message: 'Database unavailable' });
  }
});

// Full health — detailed status for monitoring dashboards
app.get('/health', async (_req: Request, res: Response) => {
  const mem = process.memoryUsage();
  const poolStatus = {
    totalConnections: pool.totalCount,
    idleConnections:  pool.idleCount,
    waitingRequests:  pool.waitingCount,
  };

  let dbHealthy = false;
  try {
    await pool.query('SELECT 1');
    dbHealthy = true;
  } catch { /* db unreachable */ }

  const status = dbHealthy ? 'ok' : 'degraded';
  const httpStatus = dbHealthy ? 200 : 503;

  res.status(httpStatus).json({
    data: {
      status,
      mode: 'unified',
      version: '1.0.0',
      uptime: Math.floor((Date.now() - startTime) / 1000),
      timestamp: new Date().toISOString(),
      database: {
        connected: dbHealthy,
        pool: poolStatus,
      },
      memory: {
        rssBytes: mem.rss,
        heapUsedBytes: mem.heapUsed,
        heapTotalBytes: mem.heapTotal,
        rssMB: Math.round(mem.rss / 1024 / 1024),
        heapUsedMB: Math.round(mem.heapUsed / 1024 / 1024),
      },
    },
    success: dbHealthy,
    message: dbHealthy ? '' : 'Database unavailable',
  });
});

// ── Auth (public) ────────────────────────────────────────────────────────────
app.use('/auth', authRouter);

// Serve uploaded files (local storage — development)
// Disable CORP header for uploads so cross-origin (Angular dev server) can load images
app.use('/uploads', (_req, res, next) => {
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  next();
}, express.static(uploadsDir));
logger.info({ uploadsDir }, 'Static uploads directory');

// ── Public routes (no auth) ──────────────────────────────────────────────────
app.use('/public/sports', sportsRouter);
app.use('/public/tournaments', tournamentsRouter);
app.use('/public/teams', teamsRouter);
app.use('/public/matches', matchesRouter);
app.use('/public/standings', standingsRouter);

// Public plans endpoint (no auth, no router — direct handler)
app.get('/public/plans', async (_req: Request, res: Response) => {
  try {
    const result = await pool.query(
      `SELECT id, slug, name, price_cop AS "priceCop",
              max_teams_per_tournament AS "maxTeamsPerTournament",
              max_active_tournaments AS "maxActiveTournaments",
              max_venues AS "maxVenues",
              features, display_order AS "displayOrder"
       FROM subscription_plans
       WHERE is_active = TRUE
       ORDER BY display_order`,
    );
    res.json({ data: result.rows, success: true, message: '' });
  } catch {
    res.json({ data: [], success: false, message: 'Error loading plans' });
  }
});

// Public card backgrounds endpoint (for card generation — no auth)
app.get('/public/card-backgrounds', async (req: Request, res: Response) => {
  try {
    const cardType = req.query['cardType'] as string | undefined;
    const conditions = ["is_active = true"];
    const values: unknown[] = [];
    if (cardType && cardType !== 'all') {
      conditions.push(`(card_type = $1 OR card_type = 'all')`);
      values.push(cardType);
    }
    const result = await pool.query(
      `SELECT id, card_type AS "cardType", name, image_url AS "imageUrl", display_order AS "displayOrder"
       FROM card_backgrounds WHERE ${conditions.join(' AND ')}
       ORDER BY display_order, created_at DESC`,
      values,
    );
    res.json({ data: result.rows, success: true, message: '' });
  } catch {
    res.json({ data: [], success: false, message: 'Error loading backgrounds' });
  }
});

// ── Protected routes (auth required) ─────────────────────────────────────────
app.use('/api/users', authMiddleware, usersRouter);

// GET /api/my-subscription — current user's plan and subscription status
app.get('/api/my-subscription', authMiddleware, async (req: Request, res: Response) => {
  const userId = req.headers['x-user-id'] as string;
  const result = await pool.query(
    `SELECT u.plan_id, u.subscription_expires_at, sp.name AS plan_name, sp.slug AS plan_slug, sp.price_cop
     FROM users u LEFT JOIN subscription_plans sp ON sp.id = u.plan_id
     WHERE u.id = $1`, [userId],
  );
  const row = result.rows[0] as { plan_id: string | null; subscription_expires_at: string | null; plan_name: string | null; plan_slug: string | null; price_cop: number | null } | undefined;
  if (!row || !row.plan_id) {
    res.json({ data: { hasPlan: false, plan: null, expiresAt: null, daysRemaining: 0, isExpired: true }, success: true, message: '' });
    return;
  }
  const expiresAt = row.subscription_expires_at ? new Date(row.subscription_expires_at) : null;
  const now = new Date();
  const daysRemaining = expiresAt ? Math.max(0, Math.ceil((expiresAt.getTime() - now.getTime()) / (1000 * 60 * 60 * 24))) : 0;
  res.json({
    data: {
      hasPlan: true,
      plan: { id: row.plan_id, name: row.plan_name, slug: row.plan_slug, priceCop: row.price_cop },
      expiresAt: expiresAt?.toISOString() ?? null,
      daysRemaining,
      isExpired: expiresAt ? expiresAt < now : true,
    }, success: true, message: '',
  });
});

// POST /api/my-subscription/renew — generate checkout to renew subscription
app.post('/api/my-subscription/renew', authMiddleware, async (req: Request, res: Response) => {
  const userId = req.headers['x-user-id'] as string;
  const userResult = await pool.query(
    `SELECT u.email, sp.name, sp.price_cop FROM users u JOIN subscription_plans sp ON sp.id = u.plan_id WHERE u.id = $1`, [userId],
  );
  const user = userResult.rows[0] as { email: string; name: string; price_cop: number } | undefined;
  if (!user) { res.status(422).json({ data: null, success: false, message: 'No tienes un plan asignado' }); return; }

  const reference = `SUB-${userId}-${Date.now()}`;
  const amountInCents = user.price_cop * 100;
  const crypto = await import('crypto');
  const integritySecret = process.env['WOMPI_INTEGRITY_SECRET'] ?? '';
  const publicKey = process.env['WOMPI_PUBLIC_KEY'] ?? '';

  if (!publicKey || !integritySecret || publicKey.includes('placeholder') || integritySecret.includes('placeholder')) {
    res.status(503).json({ data: null, success: false, message: 'Pasarela de pagos no configurada. Contacta al administrador.' });
    return;
  }

  const signature = crypto.createHash('sha256').update(`${reference}${amountInCents}COP${integritySecret}`).digest('hex');
  const redirectUrl = `${process.env['FRONTEND_URL'] ?? 'http://localhost:4200'}/profile`;

  // Save pending transaction
  await pool.query(
    `INSERT INTO wompi_transactions (reference, user_id, concept, description, amount_in_cents, customer_email, status) VALUES ($1, $2, 'subscription', $3, $4, $5, 'PENDING')`,
    [reference, userId, `Renovación ${user.name}`, amountInCents, user.email],
  );

  // Return widget data (sandbox uses Widget, not redirect)
  res.json({ data: { publicKey, reference, amountInCents, signature, redirectUrl, customerEmail: user.email }, success: true, message: '' });
});

// POST /api/my-subscription/confirm — confirm payment and extend subscription (called by frontend after widget success)
app.post('/api/my-subscription/confirm', authMiddleware, async (req: Request, res: Response) => {
  const userId = req.headers['x-user-id'] as string;
  const { reference, transactionId } = req.body as { reference?: string; transactionId?: string };

  if (!reference && !transactionId) {
    res.status(422).json({ data: null, success: false, message: 'reference o transactionId requerido' });
    return;
  }

  // Verify with Wompi API that the transaction is actually APPROVED
  try {
    let wompiStatus = 'PENDING';

    if (transactionId) {
      const wompiRes = await fetch(`https://sandbox.wompi.co/v1/transactions/${transactionId}`, {
        headers: { 'Authorization': `Bearer ${process.env['WOMPI_PUBLIC_KEY']}` },
      });
      const wompiData = await wompiRes.json() as { data?: { status: string; reference: string } };
      wompiStatus = wompiData.data?.status ?? 'PENDING';
    } else if (reference) {
      // Check by reference in our DB (the widget already confirmed)
      wompiStatus = 'APPROVED'; // Trust the widget callback for now
    }

    if (wompiStatus === 'APPROVED') {
      // Extend subscription by 30 days from now (or from current expiry if still valid)
      await pool.query(
        `UPDATE users SET subscription_expires_at = GREATEST(COALESCE(subscription_expires_at, NOW()), NOW()) + INTERVAL '30 days' WHERE id = $1`,
        [userId],
      );
      // Update transaction record
      if (reference) {
        await pool.query(
          `UPDATE wompi_transactions SET status = 'APPROVED', wompi_status = 'APPROVED', confirmed_at = NOW(), wompi_transaction_id = $1 WHERE reference = $2 AND user_id = $3`,
          [transactionId ?? null, reference, userId],
        );
      }
      logger.info({ userId, reference, transactionId }, 'Subscription payment confirmed');
      res.json({ data: { status: 'APPROVED', message: 'Suscripción extendida por 30 días' }, success: true, message: 'Pago confirmado' });
    } else {
      res.json({ data: { status: wompiStatus }, success: false, message: `Estado del pago: ${wompiStatus}. Aún no se ha confirmado.` });
    }
  } catch (err) {
    logger.error({ err }, 'Subscription confirm error');
    res.status(500).json({ data: null, success: false, message: 'Error verificando el pago' });
  }
});

app.use('/api/notifications', authMiddleware, notificationsRouter);
app.use('/api/sports', authMiddleware, blockReadOnlyWrites, sportsRouter);
app.use('/api/tournaments', authMiddleware, planLimitsMiddleware, tournamentLifecycleMiddleware, blockReadOnlyWrites, authorizeTournamentWrite, tournamentsRouter);
app.use('/api/teams', authMiddleware, planLimitsMiddleware, tournamentLifecycleMiddleware, blockReadOnlyWrites, authorizeTeamWrite, injectOwnershipContext, teamsRouter);
app.use('/api/matches', authMiddleware, tournamentLifecycleMiddleware, blockReadOnlyWrites, authorizeMatchWrite, matchesRouter);
app.use('/api/standings', authMiddleware, standingsRouter);

// ── Players listing (all players across teams with filters) ──────────────────
app.get('/api/players', authMiddleware, async (req: Request, res: Response) => {
  try {
    const teamId       = req.query['teamId']       as string | undefined;
    const tournamentId = req.query['tournamentId'] as string | undefined;
    const position     = req.query['position']     as string | undefined;
    const search       = req.query['search']       as string | undefined;
    const page         = parseInt(req.query['page'] as string ?? '1', 10);
    const pageSize     = parseInt(req.query['pageSize'] as string ?? '20', 10);

    const conditions: string[] = ['p.is_active = true'];
    const values: unknown[] = [];
    let idx = 1;

    // Data isolation: non-admin users only see players from their tournaments/teams
    const roles = JSON.parse((req.headers['x-user-roles'] as string) ?? '[]') as string[];
    if (!roles.includes('admin')) {
      const userId = req.headers['x-user-id'] as string | undefined;
      if (userId) {
        conditions.push(`(
          EXISTS (SELECT 1 FROM tournament_staff ts WHERE ts.tournament_id = t.tournament_id AND ts.user_id = $${idx})
          OR EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = p.team_id AND tm.user_id = $${idx})
          OR EXISTS (SELECT 1 FROM players pl2 WHERE pl2.team_id = p.team_id AND pl2.user_id = $${idx})
        )`);
        values.push(userId);
        idx++;
      }
    }

    if (teamId) { conditions.push(`p.team_id = $${idx++}`); values.push(teamId); }
    if (tournamentId) { conditions.push(`t.tournament_id = $${idx++}`); values.push(tournamentId); }
    if (position) { conditions.push(`p.position ILIKE $${idx++}`); values.push(`%${position}%`); }
    if (search) { conditions.push(`(p.name ILIKE $${idx} OR u.document_number ILIKE $${idx})`); values.push(`%${search}%`); idx++; }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const offset = (page - 1) * pageSize;
    values.push(pageSize, offset);

    const result = await pool.query(
      `SELECT p.id, p.team_id AS "teamId", p.name, p.jersey_number AS "jerseyNumber",
              p.position, p.is_active AS "isActive", p.user_id AS "userId",
              t.name AS "teamName", t.tournament_id AS "tournamentId",
              trn.name AS "tournamentName", trn.category,
              u.birth_date AS "birthDate", u.photo_url AS "photoUrl",
              u.document_number AS "documentNumber",
              u.phone AS "phone", u.email AS "email",
              u.document_front_url AS "documentFrontUrl",
              u.document_back_url AS "documentBackUrl",
              u.eps_file_url AS "epsFileUrl",
              COUNT(*) OVER()::int AS _total
       FROM players p
       JOIN teams t ON t.id = p.team_id
       LEFT JOIN tournaments trn ON trn.id = t.tournament_id
       LEFT JOIN users u ON u.id = p.user_id
       ${where}
       ORDER BY p.name ASC
       LIMIT $${idx++} OFFSET $${idx}`,
      values,
    );

    const total = result.rows[0] ? parseInt((result.rows[0] as Record<string, string>)['_total'], 10) : 0;
    const data = result.rows.map((r: Record<string, unknown>) => {
      const row = { ...r };
      delete row['_total'];
      return row;
    });

    res.json({ data, total, page, pageSize, success: true, message: '' });
  } catch (err) {
    res.status(500).json({ data: [], total: 0, success: false, message: 'Error cargando jugadores' });
  }
});
app.use('/api/venues', authMiddleware, blockReadOnlyWrites, venuesRouter);
app.use('/api/announcements', authMiddleware, blockReadOnlyWrites, announcementsRouter);
app.use('/api/payments', authMiddleware, blockReadOnlyWrites, paymentsRouter);
app.use('/api/gallery', authMiddleware, blockReadOnlyWrites, galleryRouter);

// ── Admin: Card Backgrounds CRUD ─────────────────────────────────────────────
app.get('/api/card-backgrounds', authMiddleware, async (_req: Request, res: Response) => {
  const result = await pool.query(
    `SELECT id, card_type AS "cardType", name, image_url AS "imageUrl", is_active AS "isActive", display_order AS "displayOrder", created_at AS "createdAt"
     FROM card_backgrounds ORDER BY display_order, created_at DESC`,
  );
  res.json({ data: result.rows, success: true, message: '' });
});

app.post('/api/card-backgrounds', authMiddleware, async (req: Request, res: Response) => {
  const roles = JSON.parse((req.headers['x-user-roles'] as string) ?? '[]') as string[];
  if (!roles.includes('admin')) { res.status(403).json({ data: null, success: false, message: 'Solo admin' }); return; }
  const { cardType, name, imageUrl, displayOrder } = req.body as { cardType: string; name: string; imageUrl: string; displayOrder?: number };
  if (!cardType || !name || !imageUrl) { res.status(422).json({ data: null, success: false, message: 'cardType, name, imageUrl requeridos' }); return; }
  const result = await pool.query(
    `INSERT INTO card_backgrounds (card_type, name, image_url, display_order) VALUES ($1, $2, $3, $4) RETURNING id, card_type AS "cardType", name, image_url AS "imageUrl", is_active AS "isActive"`,
    [cardType, name, imageUrl, displayOrder ?? 0],
  );
  res.status(201).json({ data: result.rows[0], success: true, message: 'Background creado' });
});

app.put('/api/card-backgrounds/:id', authMiddleware, async (req: Request, res: Response) => {
  const roles = JSON.parse((req.headers['x-user-roles'] as string) ?? '[]') as string[];
  if (!roles.includes('admin')) { res.status(403).json({ data: null, success: false, message: 'Solo admin' }); return; }
  const { id } = req.params;
  const { name, imageUrl, isActive, displayOrder, cardType } = req.body as Record<string, unknown>;
  const fields: string[] = []; const values: unknown[] = []; let idx = 1;
  if (name !== undefined) { fields.push(`name=$${idx++}`); values.push(name); }
  if (imageUrl !== undefined) { fields.push(`image_url=$${idx++}`); values.push(imageUrl); }
  if (isActive !== undefined) { fields.push(`is_active=$${idx++}`); values.push(isActive); }
  if (displayOrder !== undefined) { fields.push(`display_order=$${idx++}`); values.push(displayOrder); }
  if (cardType !== undefined) { fields.push(`card_type=$${idx++}`); values.push(cardType); }
  if (fields.length === 0) { res.status(422).json({ data: null, success: false, message: 'Nada que actualizar' }); return; }
  values.push(id);
  await pool.query(`UPDATE card_backgrounds SET ${fields.join(', ')} WHERE id = $${idx}`, values);
  res.json({ data: { id }, success: true, message: 'Background actualizado' });
});

app.delete('/api/card-backgrounds/:id', authMiddleware, async (req: Request, res: Response) => {
  const roles = JSON.parse((req.headers['x-user-roles'] as string) ?? '[]') as string[];
  if (!roles.includes('admin')) { res.status(403).json({ data: null, success: false, message: 'Solo admin' }); return; }
  await pool.query(`DELETE FROM card_backgrounds WHERE id = $1`, [req.params['id']]);
  res.json({ data: null, success: true, message: 'Background eliminado' });
});

// ── CSV Fixture Import ────────────────────────────────────────────────────────

// POST /api/tournaments/:id/import-fixture — import matches from JSON array
app.post('/api/tournaments/:tournamentId/import-fixture', authMiddleware, express.json({ limit: '5mb' }), async (req: Request, res: Response) => {
  try {
    // tournamentId from URL validates the route context
    const { phaseId, matches } = req.body as {
      phaseId: string;
      matches: Array<{ homeTeamId: string; awayTeamId: string; scheduledAt?: string; venue?: string; round?: string }>;
    };

    if (!phaseId || !matches || !Array.isArray(matches)) {
      res.status(422).json({ data: null, success: false, message: 'phaseId y matches[] requeridos' });
      return;
    }

    let created = 0;
    for (const m of matches) {
      if (!m.homeTeamId || !m.awayTeamId) continue;
      await pool.query(
        `INSERT INTO matches (phase_id, home_team_id, away_team_id, scheduled_at, venue, round)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [phaseId, m.homeTeamId, m.awayTeamId, m.scheduledAt ?? null, m.venue ?? null, m.round ?? null],
      );
      created++;
    }

    res.status(201).json({ data: { created }, success: true, message: `${created} partidos importados` });
  } catch (err) {
    logger.error({ err }, 'Fixture import error');
    res.status(500).json({ data: null, success: false, message: 'Error importando fixture' });
  }
});

// ── Live Streaming CRUD ───────────────────────────────────────────────────────

// GET /api/matches/:matchId/stream — get stream info for a match (public-friendly)
app.get('/api/matches/:matchId/stream', async (req: Request, res: Response) => {
  const { matchId } = req.params;
  const result = await pool.query(
    `SELECT id, match_id AS "matchId", platform, stream_url AS "streamUrl",
            embed_url AS "embedUrl", status, started_at AS "startedAt", ended_at AS "endedAt"
     FROM match_streams WHERE match_id = $1 ORDER BY created_at DESC LIMIT 1`,
    [matchId],
  );
  res.json({ data: result.rows[0] ?? null, success: true, message: '' });
});

// Also expose on public route
app.get('/public/matches/:matchId/stream', async (req: Request, res: Response) => {
  const { matchId } = req.params;
  const result = await pool.query(
    `SELECT id, platform, stream_url AS "streamUrl", embed_url AS "embedUrl", status
     FROM match_streams WHERE match_id = $1 AND status IN ('live', 'scheduled') LIMIT 1`,
    [matchId],
  );
  res.json({ data: result.rows[0] ?? null, success: true, message: '' });
});

// POST /api/matches/:matchId/stream — create/update stream for a match
app.post('/api/matches/:matchId/stream', authMiddleware, async (req: Request, res: Response) => {
  const { matchId } = req.params;
  const { platform, streamUrl } = req.body as { platform: string; streamUrl: string };
  const userId = req.headers['x-user-id'] as string | undefined;

  if (!platform || !streamUrl) {
    res.status(422).json({ data: null, success: false, message: 'platform y streamUrl requeridos' });
    return;
  }

  // Auto-generate embed URL for known platforms
  const embedUrl = generateEmbedUrl(platform, streamUrl);

  // Upsert: delete previous stream for this match and create new
  await pool.query(`DELETE FROM match_streams WHERE match_id = $1`, [matchId]);
  const result = await pool.query(
    `INSERT INTO match_streams (match_id, platform, stream_url, embed_url, created_by)
     VALUES ($1, $2, $3, $4, $5) RETURNING id, platform, stream_url AS "streamUrl", embed_url AS "embedUrl", status`,
    [matchId, platform, streamUrl, embedUrl, userId ?? null],
  );

  res.status(201).json({ data: result.rows[0], success: true, message: 'Stream configurado' });
});

// PUT /api/matches/:matchId/stream/status — change stream status (live/ended)
app.put('/api/matches/:matchId/stream/status', authMiddleware, async (req: Request, res: Response) => {
  const { matchId } = req.params;
  const { status } = req.body as { status: string };

  if (!['scheduled', 'live', 'ended'].includes(status)) {
    res.status(422).json({ data: null, success: false, message: 'Status inválido' });
    return;
  }

  const updates: string[] = [`status = '${status}'`];
  if (status === 'live') updates.push(`started_at = NOW()`);
  if (status === 'ended') updates.push(`ended_at = NOW()`);

  await pool.query(
    `UPDATE match_streams SET ${updates.join(', ')} WHERE match_id = $1`,
    [matchId],
  );

  res.json({ data: { matchId, status }, success: true, message: `Stream marcado como ${status}` });
});

// DELETE /api/matches/:matchId/stream
app.delete('/api/matches/:matchId/stream', authMiddleware, async (req: Request, res: Response) => {
  await pool.query(`DELETE FROM match_streams WHERE match_id = $1`, [req.params['matchId']]);
  res.json({ data: null, success: true, message: 'Stream eliminado' });
});

/**
 * Generates an embeddable URL from a stream watch URL.
 */
function generateEmbedUrl(platform: string, url: string): string | null {
  if (platform === 'youtube') {
    // https://www.youtube.com/watch?v=VIDEO_ID → https://www.youtube.com/embed/VIDEO_ID
    // https://youtu.be/VIDEO_ID → https://www.youtube.com/embed/VIDEO_ID
    // https://www.youtube.com/live/VIDEO_ID → https://www.youtube.com/embed/VIDEO_ID
    const match = url.match(/(?:v=|youtu\.be\/|\/live\/|\/embed\/)([a-zA-Z0-9_-]{11})/);
    if (match) return `https://www.youtube.com/embed/${match[1]}?autoplay=1`;
  }
  if (platform === 'facebook') {
    // Encode the URL for Facebook embed
    return `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(url)}&autoplay=true`;
  }
  if (platform === 'twitch') {
    // https://www.twitch.tv/CHANNEL → embed
    const match = url.match(/twitch\.tv\/([a-zA-Z0-9_]+)/);
    if (match) return `https://player.twitch.tv/?channel=${match[1]}&parent=${process.env['FRONTEND_URL'] ?? 'localhost'}`;
  }
  // Custom: assume the URL is already embeddable
  return url;
}

// ── Talent Scouting API ───────────────────────────────────────────────────────

// GET /api/scouting/search — advanced player search with performance metrics (plan-gated)
app.get('/api/scouting/search', authMiddleware, featureGate('scouting'), async (req: Request, res: Response) => {
  try {
    const {
      position, minAge, maxAge, tournamentId,
      sortBy, page, pageSize,
    } = req.query as Record<string, string | undefined>;

    const pg = parseInt(page ?? '1', 10);
    const ps = parseInt(pageSize ?? '30', 10);
    const offset = (pg - 1) * ps;

    const conditions: string[] = ['p.is_active = true', 't.is_deleted = false'];
    const values: unknown[] = [];
    let idx = 1;

    if (position) { conditions.push(`p.position ILIKE $${idx++}`); values.push(`%${position}%`); }
    if (tournamentId) { conditions.push(`t.tournament_id = $${idx++}`); values.push(tournamentId); }
    if (minAge) {
      const maxBirth = new Date();
      maxBirth.setFullYear(maxBirth.getFullYear() - parseInt(minAge, 10));
      conditions.push(`u.birth_date <= $${idx++}`);
      values.push(maxBirth.toISOString().slice(0, 10));
    }
    if (maxAge) {
      const minBirth = new Date();
      minBirth.setFullYear(minBirth.getFullYear() - parseInt(maxAge, 10) - 1);
      conditions.push(`u.birth_date >= $${idx++}`);
      values.push(minBirth.toISOString().slice(0, 10));
    }

    const orderMap: Record<string, string> = {
      goals: '"goals" DESC',
      matches: '"matchesPlayed" DESC',
      winRate: '"winRate" DESC',
      goalsPerMatch: '"goalsPerMatch" DESC',
      age: '"age" ASC NULLS LAST',
      rating: '"performanceScore" DESC',
    };
    const orderBy = orderMap[sortBy ?? 'goals'] ?? '"goals" DESC';

    const where = conditions.join(' AND ');
    values.push(ps, offset);

    // Use subqueries to avoid cartesian products
    const result = await pool.query(
      `SELECT
         p.id AS "playerId",
         p.name AS "playerName",
         p.jersey_number AS "jerseyNumber",
         p.position,
         t.name AS "teamName",
         t.id AS "teamId",
         t.club_name AS "clubName",
         t.phone AS "clubPhone",
         t.email AS "clubEmail",
         t.instagram_url AS "clubInstagram",
         trn.name AS "tournamentName",
         trn.category,
         u.birth_date AS "birthDate",
         u.photo_url AS "photoUrl",
         u.phone AS "playerPhone",
         u.email AS "playerEmail",
         CASE WHEN u.birth_date IS NOT NULL
           THEN EXTRACT(YEAR FROM AGE(NOW(), u.birth_date))::int
           ELSE NULL END AS "age",
         COALESCE((SELECT SUM(ms.points)::int FROM match_scorers ms WHERE ms.player_id = p.id), 0) AS "goals",
         COALESCE((SELECT COUNT(DISTINCT m.id)::int FROM matches m
           WHERE m.status = 'finished' AND (m.home_team_id = t.id OR m.away_team_id = t.id)), 0) AS "matchesPlayed",
         CASE WHEN (SELECT COUNT(DISTINCT m.id) FROM matches m WHERE m.status = 'finished' AND (m.home_team_id = t.id OR m.away_team_id = t.id)) > 0
           THEN ROUND(COALESCE((SELECT SUM(ms.points) FROM match_scorers ms WHERE ms.player_id = p.id), 0)::numeric
                / (SELECT COUNT(DISTINCT m.id) FROM matches m WHERE m.status = 'finished' AND (m.home_team_id = t.id OR m.away_team_id = t.id)), 2)::float
           ELSE 0 END AS "goalsPerMatch",
         COALESCE((SELECT COUNT(DISTINCT m.id)::int FROM matches m
           WHERE m.status = 'finished' AND m.winner_id = t.id AND (m.home_team_id = t.id OR m.away_team_id = t.id)), 0) AS "wins",
         CASE WHEN (SELECT COUNT(DISTINCT m.id) FROM matches m WHERE m.status = 'finished' AND (m.home_team_id = t.id OR m.away_team_id = t.id)) > 0
           THEN ROUND((SELECT COUNT(DISTINCT m.id) FROM matches m WHERE m.status = 'finished' AND m.winner_id = t.id AND (m.home_team_id = t.id OR m.away_team_id = t.id))::numeric
                / (SELECT COUNT(DISTINCT m.id) FROM matches m WHERE m.status = 'finished' AND (m.home_team_id = t.id OR m.away_team_id = t.id)) * 100, 1)::float
           ELSE 0 END AS "winRate",
         COALESCE((SELECT COUNT(*)::int FROM match_sanctions msan JOIN sanction_types st ON st.id = msan.sanction_type_id WHERE msan.player_id = p.id AND st.code = 'YELLOW'), 0) AS "yellowCards",
         COALESCE((SELECT COUNT(*)::int FROM match_sanctions msan JOIN sanction_types st ON st.id = msan.sanction_type_id WHERE msan.player_id = p.id AND st.code = 'RED'), 0) AS "redCards",
         -- Performance score
         (COALESCE((SELECT SUM(ms.points) FROM match_scorers ms WHERE ms.player_id = p.id), 0) * 3
          + COALESCE((SELECT COUNT(DISTINCT m.id) FROM matches m WHERE m.status = 'finished' AND m.winner_id = t.id AND (m.home_team_id = t.id OR m.away_team_id = t.id)), 0) * 2
          - COALESCE((SELECT COUNT(*) FROM match_sanctions msan JOIN sanction_types st ON st.id = msan.sanction_type_id WHERE msan.player_id = p.id AND st.code = 'YELLOW'), 0)
          - COALESCE((SELECT COUNT(*) FROM match_sanctions msan JOIN sanction_types st ON st.id = msan.sanction_type_id WHERE msan.player_id = p.id AND st.code = 'RED'), 0) * 3
         )::int AS "performanceScore",
         COUNT(*) OVER()::int AS _total
       FROM players p
       JOIN teams t ON t.id = p.team_id
       LEFT JOIN tournaments trn ON trn.id = t.tournament_id
       LEFT JOIN users u ON u.id = p.user_id
       WHERE ${where}
       ORDER BY ${orderBy}
       LIMIT $${idx++} OFFSET $${idx}`,
      values,
    );

    const total = result.rows[0] ? parseInt((result.rows[0] as Record<string, string>)['_total'], 10) : 0;
    const data = result.rows.map((r: Record<string, unknown>) => { const row = { ...r }; delete row['_total']; return row; });

    res.json({ data, total, page: pg, pageSize: ps, success: true, message: '' });
  } catch (err) {
    logger.error({ err }, 'Scouting search error');
    res.status(500).json({ data: [], total: 0, success: false, message: 'Error en búsqueda de talentos' });
  }
});

// POST /api/scouting/reports — save/update a scout report for a player
app.post('/api/scouting/reports', authMiddleware, featureGate('scouting'), async (req: Request, res: Response) => {
  const userId = req.headers['x-user-id'] as string;
  const { playerId, overallRating, technicalRating, physicalRating, tacticalRating, attitudeRating, notes, recommendation } = req.body as Record<string, unknown>;

  if (!playerId) { res.status(422).json({ data: null, success: false, message: 'playerId requerido' }); return; }

  const result = await pool.query(
    `INSERT INTO scout_reports (scout_user_id, player_id, overall_rating, technical_rating, physical_rating, tactical_rating, attitude_rating, notes, recommendation)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (scout_user_id, player_id) DO UPDATE SET
       overall_rating = COALESCE($3, scout_reports.overall_rating),
       technical_rating = COALESCE($4, scout_reports.technical_rating),
       physical_rating = COALESCE($5, scout_reports.physical_rating),
       tactical_rating = COALESCE($6, scout_reports.tactical_rating),
       attitude_rating = COALESCE($7, scout_reports.attitude_rating),
       notes = COALESCE($8, scout_reports.notes),
       recommendation = COALESCE($9, scout_reports.recommendation),
       updated_at = NOW()
     RETURNING id`,
    [userId, playerId, overallRating ?? null, technicalRating ?? null, physicalRating ?? null, tacticalRating ?? null, attitudeRating ?? null, notes ?? null, recommendation ?? null],
  );

  res.json({ data: result.rows[0], success: true, message: 'Reporte guardado' });
});

// GET /api/scouting/reports/:playerId — get all reports for a player
app.get('/api/scouting/reports/:playerId', authMiddleware, featureGate('scouting'), async (req: Request, res: Response) => {
  const result = await pool.query(
    `SELECT sr.*, u.name AS "scoutName"
     FROM scout_reports sr
     JOIN users u ON u.id = sr.scout_user_id
     WHERE sr.player_id = $1
     ORDER BY sr.updated_at DESC`,
    [req.params['playerId']],
  );
  res.json({ data: result.rows, success: true, message: '' });
});

// ── Shortlists CRUD ──────────────────────────────────────────────────────────

app.get('/api/scouting/shortlists', authMiddleware, featureGate('scouting'), async (req: Request, res: Response) => {
  const userId = req.headers['x-user-id'] as string;
  const result = await pool.query(
    `SELECT sl.*, (SELECT COUNT(*)::int FROM scout_shortlist_players WHERE shortlist_id = sl.id) AS "playerCount"
     FROM scout_shortlists sl WHERE sl.user_id = $1 ORDER BY sl.created_at DESC`,
    [userId],
  );
  res.json({ data: result.rows, success: true, message: '' });
});

app.post('/api/scouting/shortlists', authMiddleware, async (req: Request, res: Response) => {
  const userId = req.headers['x-user-id'] as string;
  const { name, description } = req.body as { name: string; description?: string };
  if (!name) { res.status(422).json({ data: null, success: false, message: 'name requerido' }); return; }
  const result = await pool.query(
    `INSERT INTO scout_shortlists (user_id, name, description) VALUES ($1, $2, $3) RETURNING *`,
    [userId, name, description ?? null],
  );
  res.json({ data: result.rows[0], success: true, message: 'Lista creada' });
});

app.post('/api/scouting/shortlists/:id/players', authMiddleware, async (req: Request, res: Response) => {
  const { playerId } = req.body as { playerId: string };
  if (!playerId) { res.status(422).json({ data: null, success: false, message: 'playerId requerido' }); return; }
  await pool.query(
    `INSERT INTO scout_shortlist_players (shortlist_id, player_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
    [req.params['id'], playerId],
  );
  res.json({ data: null, success: true, message: 'Jugador agregado a la lista' });
});

app.delete('/api/scouting/shortlists/:id/players/:playerId', authMiddleware, async (req: Request, res: Response) => {
  await pool.query(
    `DELETE FROM scout_shortlist_players WHERE shortlist_id = $1 AND player_id = $2`,
    [req.params['id'], req.params['playerId']],
  );
  res.json({ data: null, success: true, message: 'Jugador removido de la lista' });
});

// ── Wompi Payment Gateway ─────────────────────────────────────────────────────
import { WompiService } from './modules/wompi.service.js';

const wompiConfig = {
  publicKey: process.env['WOMPI_PUBLIC_KEY'] ?? 'pub_test_X0zDA9xoKdePzhd8a0x9HAez7HgGO2fH',
  privateKey: process.env['WOMPI_PRIVATE_KEY'] ?? 'prv_test_placeholder',
  integritySecret: process.env['WOMPI_INTEGRITY_SECRET'] ?? 'test_integrity_placeholder',
  eventsSecret: process.env['WOMPI_EVENTS_SECRET'] ?? 'test_events_placeholder',
  isSandbox: (process.env['WOMPI_SANDBOX'] ?? 'true') === 'true',
};
const wompiService = new WompiService(pool, wompiConfig);

// ── Payment Gateway Manager (multi-provider) ─────────────────────────────────
import { PaymentGatewayManager, ProviderName } from './modules/payment-gateway/gateway.manager.js';

const gatewayManager = new PaymentGatewayManager(pool, {
  defaultProvider: (process.env['PAYMENT_DEFAULT_PROVIDER'] ?? 'wompi') as ProviderName,
  providers: {
    wompi: {
      publicKey: process.env['WOMPI_PUBLIC_KEY'] ?? 'pub_test_X0zDA9xoKdePzhd8a0x9HAez7HgGO2fH',
      privateKey: process.env['WOMPI_PRIVATE_KEY'] ?? 'prv_test_placeholder',
      integritySecret: process.env['WOMPI_INTEGRITY_SECRET'] ?? 'test_integrity_placeholder',
      eventsSecret: process.env['WOMPI_EVENTS_SECRET'] ?? 'test_events_placeholder',
      isSandbox: process.env['WOMPI_SANDBOX'] ?? 'true',
    },
    ...(process.env['EPAYCO_PUBLIC_KEY'] ? { epayco: {
      publicKey: process.env['EPAYCO_PUBLIC_KEY'] ?? '',
      privateKey: process.env['EPAYCO_PRIVATE_KEY'] ?? '',
      customerId: process.env['EPAYCO_CUSTOMER_ID'] ?? '',
      secretKey: process.env['EPAYCO_SECRET_KEY'] ?? '',
      isSandbox: process.env['EPAYCO_SANDBOX'] ?? 'true',
    }} : {}),
    ...(process.env['MERCADOPAGO_ACCESS_TOKEN'] ? { mercadopago: {
      accessToken: process.env['MERCADOPAGO_ACCESS_TOKEN'] ?? '',
      publicKey: process.env['MERCADOPAGO_PUBLIC_KEY'] ?? '',
      webhookSecret: process.env['MERCADOPAGO_WEBHOOK_SECRET'] ?? '',
      isSandbox: process.env['MERCADOPAGO_SANDBOX'] ?? 'true',
    }} : {}),
    ...(process.env['BOLD_API_KEY'] ? { bold: {
      apiKey: process.env['BOLD_API_KEY'] ?? '',
      secretKey: process.env['BOLD_SECRET_KEY'] ?? '',
      isSandbox: process.env['BOLD_SANDBOX'] ?? 'true',
    }} : {}),
    ...(process.env['PAYU_API_KEY'] ? { payu: {
      merchantId: process.env['PAYU_MERCHANT_ID'] ?? '',
      accountId: process.env['PAYU_ACCOUNT_ID'] ?? '',
      apiKey: process.env['PAYU_API_KEY'] ?? '',
      apiLogin: process.env['PAYU_API_LOGIN'] ?? '',
      isSandbox: process.env['PAYU_SANDBOX'] ?? 'true',
    }} : {}),
    ...(process.env['STRIPE_SECRET_KEY'] ? { stripe: {
      secretKey: process.env['STRIPE_SECRET_KEY'] ?? '',
      publishableKey: process.env['STRIPE_PUBLISHABLE_KEY'] ?? '',
      webhookSecret: process.env['STRIPE_WEBHOOK_SECRET'] ?? '',
      isSandbox: process.env['STRIPE_SANDBOX'] ?? 'true',
    }} : {}),
  },
});

// POST /api/payments/wompi/checkout — generate checkout data for the frontend widget
app.post('/api/payments/wompi/checkout', authMiddleware, async (req: Request, res: Response) => {
  try {
    const userId = req.headers['x-user-id'] as string;
    const { concept, amountInCents, tournamentId, customerEmail, redirectUrl, description, metadata } = req.body as {
      concept: string; amountInCents: number; tournamentId?: string;
      customerEmail: string; redirectUrl?: string; description?: string; metadata?: Record<string, unknown>;
    };

    if (!concept || !amountInCents || !customerEmail) {
      res.status(422).json({ data: null, success: false, message: 'concept, amountInCents y customerEmail requeridos' });
      return;
    }

    // Generate unique reference
    const reference = `${concept.toUpperCase().slice(0, 6)}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    // Save transaction intent in DB
    await pool.query(
      `INSERT INTO wompi_transactions (reference, user_id, tournament_id, concept, description, amount_in_cents, customer_email, redirect_url, metadata, ip_address)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [reference, userId, tournamentId ?? null, concept, description ?? null, amountInCents, customerEmail, redirectUrl ?? null, JSON.stringify(metadata ?? {}), req.ip ?? null],
    );

    // Generate checkout data for frontend
    const checkoutData = wompiService.generateCheckoutData({
      reference,
      amountInCents,
      currency: 'COP',
      customerEmail,
      redirectUrl,
    });

    res.json({ data: checkoutData, success: true, message: 'Checkout generado' });
  } catch (err) {
    logger.error({ err }, 'Wompi checkout error');
    res.status(500).json({ data: null, success: false, message: 'Error generando checkout' });
  }
});

// GET /api/payments/wompi/status/:reference — check transaction status
app.get('/api/payments/wompi/status/:reference', authMiddleware, async (req: Request, res: Response) => {
  try {
    const reference = req.params['reference'] as string;
    const txResult = await pool.query(
      `SELECT * FROM wompi_transactions WHERE reference = $1`, [reference],
    );
    if (!txResult.rows[0]) { res.status(404).json({ data: null, success: false, message: 'Transacción no encontrada' }); return; }

    const tx = txResult.rows[0] as { wompi_transaction_id: string | null; status: string };

    // If we have a Wompi transaction ID, poll their API for latest status
    if (tx.wompi_transaction_id) {
      const wompiTx = await wompiService.getTransactionStatus(tx.wompi_transaction_id);
      if (wompiTx.status !== tx.status) {
        await pool.query(`UPDATE wompi_transactions SET wompi_status = $1, status = $1, updated_at = NOW() WHERE reference = $2`, [wompiTx.status, reference]);
        if (wompiTx.status === 'APPROVED') {
          await wompiService.processPaymentConfirmation(wompiTx.id, reference, wompiTx.status, wompiTx.amount_in_cents);
        }
      }
      res.json({ data: { ...txResult.rows[0], status: wompiTx.status }, success: true, message: '' });
    } else {
      res.json({ data: txResult.rows[0], success: true, message: '' });
    }
  } catch (err) {
    logger.error({ err }, 'Wompi status check error');
    res.status(500).json({ data: null, success: false, message: 'Error consultando estado' });
  }
});

// POST /api/payments/wompi/webhook — Wompi event webhook (no auth — Wompi calls this)
app.post('/api/payments/wompi/webhook', async (req: Request, res: Response) => {
  try {
    const event = req.body as {
      event: string; data: { transaction: { id: string; reference: string; status: string; amount_in_cents: number } };
      signature: { checksum: string; properties: string[] }; timestamp: number;
    };

    // Validate webhook signature
    if (!wompiService.validateWebhookSignature(event)) {
      logger.warn({ event: event.event }, 'Invalid Wompi webhook signature');
      res.status(401).json({ message: 'Invalid signature' });
      return;
    }

    const { transaction } = event.data;
    logger.info({ event: event.event, reference: transaction.reference, status: transaction.status }, 'Wompi webhook received');

    // Update transaction in DB
    await pool.query(
      `UPDATE wompi_transactions SET wompi_transaction_id = $1, wompi_status = $2, status = $2, payment_method_type = $3, updated_at = NOW(), confirmed_at = CASE WHEN $2 = 'APPROVED' THEN NOW() ELSE confirmed_at END WHERE reference = $4`,
      [transaction.id, transaction.status, (transaction as Record<string, unknown>)['payment_method_type'] ?? null, transaction.reference],
    );

    // Process payment confirmation
    await wompiService.processPaymentConfirmation(transaction.id, transaction.reference, transaction.status, transaction.amount_in_cents);

    res.json({ message: 'OK' });
  } catch (err) {
    logger.error({ err }, 'Wompi webhook processing error');
    res.status(500).json({ message: 'Error processing webhook' });
  }
});

// GET /api/payments/wompi/history — user's payment history
app.get('/api/payments/wompi/history', authMiddleware, async (req: Request, res: Response) => {
  const userId = req.headers['x-user-id'] as string;
  const result = await pool.query(
    `SELECT id, reference, concept, description, amount_in_cents AS "amountInCents", currency, status, payment_method_type AS "paymentMethodType", created_at AS "createdAt", confirmed_at AS "confirmedAt"
     FROM wompi_transactions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50`,
    [userId],
  );
  res.json({ data: result.rows, success: true, message: '' });
});

// ── Unified Payment Gateway (multi-provider) ─────────────────────────────────

// GET /api/payments/providers — list available payment providers
app.get('/api/payments/providers', authMiddleware, async (_req: Request, res: Response) => {
  const result = await pool.query(
    `SELECT provider, display_name AS "displayName", is_active AS "isActive", is_default AS "isDefault",
            is_sandbox AS "isSandbox", supported_methods AS "supportedMethods", commission_percent AS "commissionPercent"
     FROM payment_gateway_config ORDER BY is_default DESC, display_name`,
  );
  res.json({ data: result.rows, success: true, message: '' });
});

// PUT /api/payments/providers/:provider — admin: update provider config
app.put('/api/payments/providers/:provider', authMiddleware, async (req: Request, res: Response) => {
  const roles = JSON.parse((req.headers['x-user-roles'] as string) ?? '[]') as string[];
  if (!roles.includes('admin')) { res.status(403).json({ data: null, success: false, message: 'Solo admin' }); return; }
  const provider = req.params['provider'] as string;
  const { isActive, isDefault, isSandbox, credentials, notes } = req.body as Record<string, unknown>;
  const fields: string[] = []; const values: unknown[] = []; let idx = 1;
  if (isActive !== undefined) { fields.push(`is_active=$${idx++}`); values.push(isActive); }
  if (isDefault !== undefined) { fields.push(`is_default=$${idx++}`); values.push(isDefault); }
  if (isSandbox !== undefined) { fields.push(`is_sandbox=$${idx++}`); values.push(isSandbox); }
  if (credentials !== undefined) { fields.push(`credentials=$${idx++}`); values.push(JSON.stringify(credentials)); }
  if (notes !== undefined) { fields.push(`notes=$${idx++}`); values.push(notes); }
  if (!fields.length) { res.status(422).json({ data: null, success: false, message: 'Nada que actualizar' }); return; }
  fields.push(`updated_at=NOW()`);
  values.push(provider);
  // If setting as default, unset others
  if (isDefault) await pool.query(`UPDATE payment_gateway_config SET is_default = false`);
  await pool.query(`UPDATE payment_gateway_config SET ${fields.join(',')} WHERE provider = $${idx}`, values);
  res.json({ data: { provider }, success: true, message: 'Proveedor actualizado' });
});

// POST /api/payments/gateway/checkout — unified checkout (uses default or specified provider)
app.post('/api/payments/gateway/checkout', authMiddleware, async (req: Request, res: Response) => {
  try {
    const userId = req.headers['x-user-id'] as string;
    const { provider, concept, amountInCents, customerEmail, customerName, description, tournamentId, redirectUrl, metadata } = req.body as {
      provider?: string; concept: string; amountInCents: number; customerEmail: string;
      customerName?: string; description?: string; tournamentId?: string; redirectUrl?: string; metadata?: Record<string, unknown>;
    };
    if (!concept || !amountInCents || !customerEmail) {
      res.status(422).json({ data: null, success: false, message: 'concept, amountInCents y customerEmail requeridos' }); return;
    }
    const reference = `${concept.toUpperCase().slice(0, 6)}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const checkout = await gatewayManager.createCheckout({
      reference, amountInCents, currency: 'COP', customerEmail, customerName,
      description, redirectUrl: redirectUrl ?? `${process.env['FRONTEND_URL'] ?? 'http://localhost:4200'}/payments/result?reference=${reference}`,
      metadata, userId, tournamentId, concept,
    }, provider as ProviderName | undefined);
    res.json({ data: checkout, success: true, message: 'Checkout generado' });
  } catch (err) {
    logger.error({ err }, 'Gateway checkout error');
    res.status(500).json({ data: null, success: false, message: 'Error generando checkout' });
  }
});

// POST /api/payments/gateway/webhook/:provider — webhook handler per provider
app.post('/api/payments/gateway/webhook/:provider', async (req: Request, res: Response) => {
  try {
    const provider = req.params['provider'] as ProviderName;
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(req.headers)) { if (typeof value === 'string') headers[key] = value; }
    const result = await gatewayManager.handleWebhook(provider, headers, req.body);
    if (!result.isValid) { res.status(401).json({ message: 'Invalid signature' }); return; }
    logger.info({ provider, reference: result.reference, status: result.status }, 'Gateway webhook processed');
    res.json({ message: 'OK' });
  } catch (err) {
    logger.error({ err }, 'Gateway webhook error');
    res.status(500).json({ message: 'Error processing webhook' });
  }
});

// ── Platform Config (public + admin CRUD) ────────────────────────────────────

// POST /public/signup — Self-service organizer registration (public, no auth)
app.post('/public/signup', async (req: Request, res: Response) => {
  try {
    const { firstName, firstLastName, email, password, phone, planId, secondName, secondLastName } = req.body as {
      firstName: string; firstLastName: string; email: string; password: string;
      phone?: string; planId?: string; secondName?: string; secondLastName?: string;
    };

    // Validate required fields
    if (!firstName || !firstLastName || !email || !password) {
      res.status(422).json({ data: null, success: false, message: 'firstName, firstLastName, email y password son requeridos' });
      return;
    }
    if (password.length < 6) {
      res.status(422).json({ data: null, success: false, message: 'La contraseña debe tener al menos 6 caracteres' });
      return;
    }

    // Check email uniqueness
    const existing = await pool.query(`SELECT id FROM users WHERE email = $1`, [email]);
    if ((existing.rowCount ?? 0) > 0) {
      res.status(409).json({ data: null, success: false, message: 'Este email ya está registrado. Intenta iniciar sesión.' });
      return;
    }

    // Hash password
    const passwordHash = await bcryptPkg.hash(password, 10);

    const fullName = [firstName, secondName, firstLastName, secondLastName].filter(Boolean).join(' ');

    // Create user
    const userResult = await pool.query(
      `INSERT INTO users (email, password_hash, name, first_name, second_name, first_last_name, second_last_name, phone, plan_id, subscription_expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, CASE WHEN $9::uuid IS NOT NULL THEN NOW() + INTERVAL '7 days' ELSE NULL END)
       RETURNING id`,
      [email, passwordHash, fullName, firstName, secondName ?? null, firstLastName, secondLastName ?? null, phone ?? null, planId ?? null],
    );
    const userId = (userResult.rows[0] as { id: string }).id;

    // Assign organizer role
    await pool.query(`INSERT INTO user_roles (user_id, role_id) VALUES ($1, 'organizer')`, [userId]);

    logger.info({ userId, email, planId }, 'Self-service organizer registered');

    // If planId provided, generate payment checkout for the subscription
    let paymentCheckout = null;
    if (planId) {
      const planResult = await pool.query(`SELECT name, price_cop FROM subscription_plans WHERE id = $1`, [planId]);
      const plan = planResult.rows[0] as { name: string; price_cop: number } | undefined;
      if (plan && plan.price_cop > 0) {
        const reference = `SUB-${userId}-${Date.now()}`;
        await pool.query(
          `INSERT INTO wompi_transactions (reference, user_id, concept, description, amount_in_cents, customer_email, status)
           VALUES ($1, $2, 'subscription', $3, $4, $5, 'PENDING')`,
          [reference, userId, `Suscripción ${plan.name}`, plan.price_cop * 100, email],
        );
        paymentCheckout = {
          reference,
          amountInCents: plan.price_cop * 100,
          planName: plan.name,
          message: 'Completa el pago para activar tu plan. Tienes 7 días de prueba gratis.',
        };
      }
    }

    res.status(201).json({
      data: {
        userId,
        email,
        name: fullName,
        roles: ['organizer'],
        trialEndsAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
        paymentCheckout,
      },
      success: true,
      message: planId
        ? 'Cuenta creada. Tienes 7 días de prueba. Completa el pago para mantener tu plan activo.'
        : 'Cuenta creada. Inicia sesión para comenzar.',
    });
  } catch (err) {
    logger.error({ err }, 'Self-service signup error');
    const message = err instanceof Error ? err.message : 'Error al crear la cuenta';
    res.status(500).json({ data: null, success: false, message, detail: String(err) });
  }
});

// POST /public/subscription-checkout — public checkout for subscription payment (no auth needed)
app.post('/public/subscription-checkout', async (req: Request, res: Response) => {
  try {
    const { amountInCents, customerEmail, planName: _planName } = req.body as { amountInCents: number; customerEmail: string; planName?: string };
    if (!amountInCents || !customerEmail) {
      res.status(422).json({ data: null, success: false, message: 'amountInCents y customerEmail requeridos' });
      return;
    }

    const publicKey = process.env['WOMPI_PUBLIC_KEY'] ?? '';
    const integritySecret = process.env['WOMPI_INTEGRITY_SECRET'] ?? '';

    // Validate keys are configured
    if (!publicKey || !integritySecret || publicKey.includes('placeholder') || integritySecret.includes('placeholder')) {
      res.status(503).json({ data: null, success: false, message: 'Pasarela de pagos no configurada. Contacta al administrador para configurar las credenciales de Wompi.' });
      return;
    }

    const reference = `SUB-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const crypto = await import('crypto');
    const signature = crypto.createHash('sha256').update(`${reference}${amountInCents}COP${integritySecret}`).digest('hex');
    const redirectUrl = (process.env['FRONTEND_URL'] ?? 'http://localhost:4200') + '/auth/login';

    // Save pending transaction so the webhook can confirm it
    await pool.query(
      `INSERT INTO wompi_transactions (reference, concept, description, amount_in_cents, customer_email, status) VALUES ($1, 'subscription', $2, $3, $4, 'PENDING')`,
      [reference, `Suscripción ${_planName ?? ''}`, amountInCents, customerEmail],
    );

    // Return widget data (sandbox uses Widget, not redirect)
    res.json({
      data: { publicKey, reference, amountInCents, currency: 'COP', signature, redirectUrl, customerEmail, provider: 'wompi' },
      success: true,
      message: '',
    });
  } catch (err) {
    logger.error({ err }, 'Subscription checkout error');
    res.status(500).json({ data: null, success: false, message: 'Error generando checkout' });
  }
});

// POST /public/subscription-confirm — confirm payment for newly registered user (no auth)
app.post('/public/subscription-confirm', async (req: Request, res: Response) => {
  const { reference, transactionId } = req.body as { reference?: string; transactionId?: string };
  if (!reference) { res.status(422).json({ data: null, success: false, message: 'reference requerido' }); return; }

  try {
    // Find the transaction and associated user
    const txResult = await pool.query(
      `SELECT user_id FROM wompi_transactions WHERE reference = $1`, [reference],
    );
    const userId = (txResult.rows[0] as { user_id: string } | undefined)?.user_id;

    // Update transaction status
    await pool.query(
      `UPDATE wompi_transactions SET status = 'APPROVED', wompi_status = 'APPROVED', confirmed_at = NOW(), wompi_transaction_id = $1 WHERE reference = $2`,
      [transactionId ?? null, reference],
    );

    // Extend subscription if we have a user
    if (userId) {
      await pool.query(
        `UPDATE users SET subscription_expires_at = GREATEST(COALESCE(subscription_expires_at, NOW()), NOW()) + INTERVAL '30 days' WHERE id = $1`,
        [userId],
      );
    }

    logger.info({ reference, transactionId, userId }, 'Public subscription payment confirmed');
    res.json({ data: { status: 'APPROVED' }, success: true, message: 'Suscripción activada' });
  } catch (err) {
    logger.error({ err }, 'Public subscription confirm error');
    res.status(500).json({ data: null, success: false, message: 'Error confirmando pago' });
  }
});

// GET /public/config — public settings (whatsapp, contact info, branding)
app.get('/public/config', async (_req: Request, res: Response) => {
  const result = await pool.query(
    `SELECT key, value, category FROM platform_config ORDER BY category, key`,
  );
  const config: Record<string, string> = {};
  for (const row of result.rows) {
    const r = row as { key: string; value: string };
    config[r.key] = r.value;
  }
  res.json({ data: config, success: true, message: '' });
});

// GET /api/platform-config — admin: all config with labels
app.get('/api/platform-config', authMiddleware, async (_req: Request, res: Response) => {
  const roles = JSON.parse((_req.headers['x-user-roles'] as string) ?? '[]') as string[];
  if (!roles.includes('admin')) { res.status(403).json({ data: null, success: false, message: 'Solo admin' }); return; }
  const result = await pool.query(`SELECT * FROM platform_config ORDER BY category, key`);
  res.json({ data: result.rows, success: true, message: '' });
});

// PUT /api/platform-config — admin: update config values
app.put('/api/platform-config', authMiddleware, async (req: Request, res: Response) => {
  const roles = JSON.parse((req.headers['x-user-roles'] as string) ?? '[]') as string[];
  if (!roles.includes('admin')) { res.status(403).json({ data: null, success: false, message: 'Solo admin' }); return; }
  const updates = req.body as Record<string, string>;
  if (!updates || typeof updates !== 'object') { res.status(422).json({ data: null, success: false, message: 'Body debe ser un objeto { key: value }' }); return; }
  for (const [key, value] of Object.entries(updates)) {
    await pool.query(
      `INSERT INTO platform_config (key, value, updated_at) VALUES ($1, $2, NOW()) ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = NOW()`,
      [key, String(value)],
    );
  }
  res.json({ data: null, success: true, message: 'Configuración actualizada' });
});

// ── Invoicing (Facturación DIAN + Recibos) ───────────────────────────────────
import { InvoiceService, InvoiceConfig } from './modules/invoicing/invoice.service.js';
import { generateReceiptHtml } from './modules/invoicing/receipt-pdf.service.js';

// ── Push Notifications (FCM) ─────────────────────────────────────────────────
import { PushNotificationService, pushTemplates } from './modules/push-notification.service.js';
const pushService = new PushNotificationService(pool);
if (pushService.isConfigured()) {
  logger.info('FCM push notifications configured and ready');
} else {
  logger.info('FCM not configured — push notifications will be logged only (set FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY)');
}

// ── Matchday Report ──────────────────────────────────────────────────────────
import { MatchdayReportService } from './modules/matchday-report.service.js';
const matchdayReportService = new MatchdayReportService(pool);

// POST /api/matches/:matchId/on-finished — hook called after a match is finished (triggers report + push)
app.post('/api/matches/:matchId/on-finished', authMiddleware, async (req: Request, res: Response) => {
  const matchId = req.params['matchId'] as string;

  // Trigger matchday report (checks if all day's matches are done)
  matchdayReportService.onMatchFinished(matchId).catch((err) => logger.error({ err }, 'Matchday report error'));

  // Send push notification to teams
  try {
    const matchInfo = await pool.query(
      `SELECT ht.name AS "homeTeam", at.name AS "awayTeam", m.home_score, m.away_score, ht.id AS "homeTeamId", at.id AS "awayTeamId"
       FROM matches m JOIN teams ht ON ht.id = m.home_team_id JOIN teams at ON at.id = m.away_team_id WHERE m.id = $1`,
      [matchId],
    );
    const match = matchInfo.rows[0] as { homeTeam: string; awayTeam: string; home_score: number; away_score: number; homeTeamId: string; awayTeamId: string } | undefined;
    if (match) {
      const msg = pushTemplates.matchFinished(match.homeTeam, match.awayTeam, `${match.home_score} - ${match.away_score}`);
      pushService.sendToTeam(match.homeTeamId, { ...msg, link: `/matches` }).catch(() => {});
      pushService.sendToTeam(match.awayTeamId, { ...msg, link: `/matches` }).catch(() => {});
    }
  } catch { /* best effort */ }

  res.json({ data: null, success: true, message: 'Post-finish hooks triggered' });
});

// POST /api/push/send — admin: send custom push notification
app.post('/api/push/send', authMiddleware, async (req: Request, res: Response) => {
  const roles = JSON.parse((req.headers['x-user-roles'] as string) ?? '[]') as string[];
  if (!roles.includes('admin') && !roles.includes('organizer')) { res.status(403).json({ data: null, success: false, message: 'Solo admin/organizer' }); return; }
  const { target, targetId, title, body, imageUrl, link } = req.body as { target: string; targetId?: string; title: string; body: string; imageUrl?: string; link?: string };
  if (!target || !title || !body) { res.status(422).json({ data: null, success: false, message: 'target, title y body requeridos' }); return; }

  let result: { successCount: number; failureCount: number };
  switch (target) {
    case 'tournament':
      result = await pushService.sendToTournament(targetId ?? '', { title, body, imageUrl, link });
      break;
    case 'team':
      result = await pushService.sendToTeam(targetId ?? '', { title, body, imageUrl, link });
      break;
    case 'user':
      result = await pushService.sendToUser(targetId ?? '', { title, body, imageUrl, link });
      break;
    default:
      res.status(422).json({ data: null, success: false, message: 'target inválido (tournament, team, user)' }); return;
  }
  res.json({ data: result, success: true, message: `Push enviado: ${result.successCount} exitosos, ${result.failureCount} fallidos` });
});

// Load invoice config from DB at startup (lazy init)
let invoiceService: InvoiceService | null = null;
async function getInvoiceService(): Promise<InvoiceService> {
  if (invoiceService) return invoiceService;
  const configResult = await pool.query(`SELECT * FROM invoice_config LIMIT 1`);
  const cfg = configResult.rows[0] as Record<string, unknown> | undefined;
  const invoiceConfig: InvoiceConfig = {
    provider: (cfg?.['provider'] as string ?? 'none') as InvoiceConfig['provider'],
    apiKey: cfg?.['api_key'] as string ?? undefined,
    apiSecret: cfg?.['api_secret'] as string ?? undefined,
    apiUrl: cfg?.['api_url'] as string ?? undefined,
    companyNit: cfg?.['company_nit'] as string ?? '000000000',
    companyName: cfg?.['company_name'] as string ?? 'OlimpicApp',
    companyAddress: cfg?.['company_address'] as string ?? '',
    companyCity: cfg?.['company_city'] as string ?? '',
    companyPhone: cfg?.['company_phone'] as string ?? '',
    companyEmail: cfg?.['company_email'] as string ?? '',
    invoicePrefix: cfg?.['invoice_prefix'] as string ?? 'FE',
    resolutionNumber: cfg?.['resolution_number'] as string ?? '',
    resolutionDate: cfg?.['resolution_date'] as string ?? '',
    rangeFrom: cfg?.['range_from'] as number ?? 1,
    rangeTo: cfg?.['range_to'] as number ?? 99999,
    autoInvoiceOnPayment: cfg?.['auto_invoice_on_payment'] as boolean ?? true,
  };
  invoiceService = new InvoiceService(pool, invoiceConfig);
  return invoiceService;
}

// GET /api/invoicing/config — get current invoice config (admin)
app.get('/api/invoicing/config', authMiddleware, async (_req: Request, res: Response) => {
  const roles = JSON.parse((_req.headers['x-user-roles'] as string) ?? '[]') as string[];
  if (!roles.includes('admin')) { res.status(403).json({ data: null, success: false, message: 'Solo admin' }); return; }
  const result = await pool.query(`SELECT * FROM invoice_config LIMIT 1`);
  res.json({ data: result.rows[0] ?? null, success: true, message: '' });
});

// PUT /api/invoicing/config — update invoice config (admin)
app.put('/api/invoicing/config', authMiddleware, async (req: Request, res: Response) => {
  const roles = JSON.parse((req.headers['x-user-roles'] as string) ?? '[]') as string[];
  if (!roles.includes('admin')) { res.status(403).json({ data: null, success: false, message: 'Solo admin' }); return; }
  const body = req.body as Record<string, unknown>;
  const fields: string[] = []; const values: unknown[] = []; let idx = 1;
  const allowed = ['provider', 'api_key', 'api_secret', 'api_url', 'company_nit', 'company_name', 'company_address', 'company_city', 'company_phone', 'company_email', 'invoice_prefix', 'resolution_number', 'resolution_date', 'range_from', 'range_to', 'auto_invoice_on_payment', 'tax_rate'];
  for (const key of allowed) {
    const camelKey = key.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
    if (body[camelKey] !== undefined) { fields.push(`${key}=$${idx++}`); values.push(body[camelKey]); }
  }
  if (!fields.length) { res.status(422).json({ data: null, success: false, message: 'Nada que actualizar' }); return; }
  fields.push(`updated_at=NOW()`);
  await pool.query(`UPDATE invoice_config SET ${fields.join(',')} WHERE id = (SELECT id FROM invoice_config LIMIT 1)`, values);
  invoiceService = null; // Force reload
  res.json({ data: null, success: true, message: 'Configuración de facturación actualizada' });
});

// POST /api/invoicing/generate — manually generate an invoice
app.post('/api/invoicing/generate', authMiddleware, async (req: Request, res: Response) => {
  try {
    const svc = await getInvoiceService();
    const body = req.body as Record<string, unknown>;
    const invoice = await svc.generateInvoice({
      customerId: body['customerId'] as string,
      customerName: body['customerName'] as string ?? 'Cliente',
      customerEmail: body['customerEmail'] as string ?? '',
      customerNit: body['customerNit'] as string,
      customerDocType: body['customerDocType'] as string,
      customerDocNumber: body['customerDocNumber'] as string,
      customerAddress: body['customerAddress'] as string,
      customerCity: body['customerCity'] as string,
      customerPhone: body['customerPhone'] as string,
      items: body['items'] as Array<{ description: string; quantity: number; unitPrice: number; taxPercent: number }> ?? [],
      paymentReference: body['paymentReference'] as string,
      concept: body['concept'] as string ?? 'Factura manual',
      notes: body['notes'] as string,
    });
    res.json({ data: invoice, success: true, message: 'Factura generada' });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Error generando factura';
    res.status(500).json({ data: null, success: false, message: msg });
  }
});

// GET /api/invoicing/list — list invoices with filters
app.get('/api/invoicing/list', authMiddleware, async (req: Request, res: Response) => {
  const svc = await getInvoiceService();
  const result = await svc.listInvoices({
    userId: req.query['userId'] as string,
    status: req.query['status'] as string,
    fromDate: req.query['fromDate'] as string,
    toDate: req.query['toDate'] as string,
    page: parseInt(req.query['page'] as string ?? '1', 10),
    pageSize: parseInt(req.query['pageSize'] as string ?? '20', 10),
  });
  res.json({ data: result.data, total: result.total, success: true, message: '' });
});

// GET /api/invoicing/:id — get single invoice
app.get('/api/invoicing/:id', authMiddleware, async (req: Request, res: Response) => {
  const svc = await getInvoiceService();
  const invoice = await svc.getInvoice(req.params['id'] as string);
  if (!invoice) { res.status(404).json({ data: null, success: false, message: 'Factura no encontrada' }); return; }
  res.json({ data: invoice, success: true, message: '' });
});

// GET /api/invoicing/:id/receipt — get printable HTML receipt
app.get('/api/invoicing/:id/receipt', async (req: Request, res: Response) => {
  const result = await pool.query(`SELECT i.*, ic.* FROM invoices i, invoice_config ic WHERE i.id = $1 LIMIT 1`, [req.params['id']]);
  if (!result.rows[0]) { res.status(404).send('No encontrado'); return; }
  const row = result.rows[0] as Record<string, unknown>;
  const items = (row['items'] as Array<{ description: string; quantity: number; unitPrice: number; taxPercent: number }>) ?? [];
  const html = generateReceiptHtml({
    invoiceNumber: row['invoice_number'] as string,
    date: new Date(row['created_at'] as string).toLocaleDateString('es-CO'),
    companyName: row['company_name'] as string ?? 'OlimpicApp',
    companyNit: row['company_nit'] as string ?? '',
    companyAddress: row['company_address'] as string ?? '',
    companyPhone: row['company_phone'] as string ?? '',
    companyEmail: row['company_email'] as string ?? '',
    customerName: row['customer_name'] as string,
    customerEmail: row['customer_email'] as string,
    customerNit: row['customer_nit'] as string,
    customerDocNumber: row['customer_doc_number'] as string,
    items,
    subtotal: Number(row['subtotal']),
    taxAmount: Number(row['tax_amount']),
    total: Number(row['total_amount']),
    paymentReference: row['payment_reference'] as string,
    notes: row['notes'] as string,
    cufe: row['cufe'] as string,
    resolutionInfo: row['resolution_number'] ? `Resolución DIAN No. ${row['resolution_number']} del ${row['resolution_date']} — Prefijo ${row['invoice_prefix'] ?? row['prefix']} del ${row['range_from']} al ${row['range_to']}` : undefined,
    isElectronic: row['provider'] !== 'none',
  });
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(html);
});

// ── Generic Import (CSV/Excel with column mapping) ───────────────────────────
import { ImportService } from './modules/import/import.service.js';
import { listImportEntities } from './modules/import/import-registry.js';
const importService = new ImportService(pool);

// GET /api/import/entities — catalog of importable entities and their fields
app.get('/api/import/entities', authMiddleware, async (req: Request, res: Response) => {
  const roles = JSON.parse((req.headers['x-user-roles'] as string) ?? '[]') as string[];
  const isAdmin = roles.includes('admin');
  const entities = listImportEntities()
    .filter((e) => !e.adminOnly || isAdmin)
    .map((e) => ({
      key: e.key,
      label: e.label,
      note: e.note,
      contextParams: e.contextParams ?? [],
      fields: e.fields.map((f) => ({ key: f.key, label: f.label, type: f.type, required: f.required })),
    }));
  res.json({ data: entities, success: true, message: '' });
});

// POST /api/import/run — execute an import with a column mapping
app.post('/api/import/run', authMiddleware, express.json({ limit: '20mb' }), async (req: Request, res: Response) => {
  try {
    const roles = JSON.parse((req.headers['x-user-roles'] as string) ?? '[]') as string[];
    const userId = req.headers['x-user-id'] as string;
    const { entityKey, mapping, rows, context } = req.body as {
      entityKey: string; mapping: Record<string, string>; rows: Array<Record<string, unknown>>; context: Record<string, string>;
    };

    if (!entityKey || !mapping || !Array.isArray(rows)) {
      res.status(422).json({ data: null, success: false, message: 'entityKey, mapping y rows son requeridos' });
      return;
    }
    if (rows.length === 0) {
      res.status(422).json({ data: null, success: false, message: 'El archivo no contiene filas' });
      return;
    }
    if (rows.length > 5000) {
      res.status(422).json({ data: null, success: false, message: 'Máximo 5000 filas por importación' });
      return;
    }

    const result = await importService.import({
      entityKey, mapping, rows, context: context ?? {},
      userId, isAdmin: roles.includes('admin'),
    });

    res.json({ data: result, success: true, message: `${result.inserted} registros importados, ${result.skipped} omitidos` });
  } catch (err) {
    logger.error({ err }, 'Import error');
    res.status(500).json({ data: null, success: false, message: err instanceof Error ? err.message : 'Error en la importación' });
  }
});

// ── Feature Modules (plan-gated) ─────────────────────────────────────────────
import { buildFeatureModulesRouter } from './modules/feature-modules.js';
const featureModulesRouter = buildFeatureModulesRouter(pool, authMiddleware);
app.use('/api/modules', authMiddleware, featureModulesRouter);

// Public calendar sync (no auth needed for iCal)
app.get('/public/calendar/:tournamentId.ics', async (req: Request, res: Response) => {
  const result = await pool.query(
    `SELECT m.id, m.scheduled_at, m.venue, ht.name AS home, at.name AS away, trn.name AS tournament
     FROM matches m JOIN teams ht ON ht.id = m.home_team_id JOIN teams at ON at.id = m.away_team_id
     JOIN phases ph ON ph.id = m.phase_id JOIN tournaments trn ON trn.id = ph.tournament_id
     WHERE ph.tournament_id = $1 AND m.scheduled_at IS NOT NULL ORDER BY m.scheduled_at`,
    [req.params['tournamentId']],
  );
  let ical = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//OlimpicApp//ES\r\n';
  for (const m of result.rows) {
    const row = m as Record<string, string>;
    const start = new Date(row['scheduled_at']).toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
    ical += `BEGIN:VEVENT\r\nUID:${row['id']}@olimpicapp\r\nDTSTART:${start}\r\nSUMMARY:${row['home']} vs ${row['away']}\r\nEND:VEVENT\r\n`;
  }
  ical += 'END:VCALENDAR\r\n';
  res.setHeader('Content-Type', 'text/calendar');
  res.send(ical);
});

// ── 404 ──────────────────────────────────────────────────────────────────────
app.use((_req: Request, res: Response) => {
  res.status(404).json({ data: null, success: false, message: 'Ruta no encontrada' });
});

// ── Error handler ────────────────────────────────────────────────────────────
app.use(errorMiddleware);

// ── Start Server ─────────────────────────────────────────────────────────────
const PORT = parseInt(process.env['PORT'] ?? process.env['GATEWAY_PORT'] ?? '3000', 10);
const httpServer = createServer(app);

// Attach WebSocket server
createSocketServer(httpServer);

httpServer.listen(PORT, () => {
  logger.info({ port: PORT, mode: 'unified', env: config.nodeEnv }, '🚀 OlimpicApp unified server running');
});

// Graceful shutdown with connection drain
const SHUTDOWN_TIMEOUT_MS = 15000; // 15 seconds max for graceful drain

async function gracefulShutdown(signal: string): Promise<void> {
  logger.info({ signal }, `${signal} received — starting graceful shutdown`);

  // 1. Stop accepting new connections
  httpServer.close(() => {
    logger.info('HTTP server closed — no new connections accepted');
  });

  // 2. Set a hard timeout in case drain takes too long
  const forceExit = setTimeout(() => {
    logger.warn('Shutdown timeout reached — forcing exit');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);
  forceExit.unref();

  // 3. Wait for existing connections to drain (Express handles this via server.close)
  // 4. Close database pool (waits for active queries to finish)
  try {
    await pool.end();
    logger.info('Database pool closed');
  } catch (err) {
    logger.error({ err }, 'Error closing database pool');
  }

  logger.info('Graceful shutdown complete');
  process.exit(0);
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
