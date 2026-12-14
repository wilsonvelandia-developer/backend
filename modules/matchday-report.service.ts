/**
 * Matchday Report Service.
 *
 * Automatically generates and sends a summary email to coaches/organizers
 * when all matches of a tournament on a given date have been completed.
 *
 * Triggered from the match finish flow (when status changes to 'finished').
 */
import { Pool } from 'pg';
import { sendEmail } from '../services/gateway/src/services/email.service.js';
import { logger } from '../services/gateway/src/logger.js';

interface MatchResult {
  homeTeam: string;
  awayTeam: string;
  homeScore: number;
  awayScore: number;
  venue: string;
}

interface StandingsRow {
  position: number;
  teamName: string;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  points: number;
}

interface TopScorer {
  playerName: string;
  teamName: string;
  goals: number;
}

export class MatchdayReportService {
  constructor(private readonly pool: Pool) {}

  /**
   * Called when a match finishes. Checks if all matches for that date/tournament
   * are finished, and if so, triggers the report email.
   */
  async onMatchFinished(matchId: string): Promise<void> {
    try {
      // Get match details to find tournament and date
      const matchResult = await this.pool.query(
        `SELECT m.scheduled_at, ph.tournament_id
         FROM matches m JOIN phases ph ON ph.id = m.phase_id WHERE m.id = $1`,
        [matchId],
      );
      if (!matchResult.rows[0]) return;
      const { scheduled_at, tournament_id } = matchResult.rows[0] as { scheduled_at: string | null; tournament_id: string };
      if (!scheduled_at) return;

      const matchDate = scheduled_at.slice(0, 10); // YYYY-MM-DD

      // Check if ALL matches for this tournament on this date are finished
      const pendingResult = await this.pool.query(
        `SELECT COUNT(*)::int AS pending FROM matches m
         JOIN phases ph ON ph.id = m.phase_id
         WHERE ph.tournament_id = $1 AND m.scheduled_at::date = $2 AND m.status != 'finished'`,
        [tournament_id, matchDate],
      );
      const pending = (pendingResult.rows[0] as { pending: number }).pending;
      if (pending > 0) return; // Not all done yet

      // All matches of this date are finished — generate and send report
      await this.generateAndSendReport(tournament_id, matchDate);
    } catch (err) {
      logger.error({ err, matchId }, 'Error in matchday report check');
    }
  }

  /**
   * Generates and sends the matchday report email.
   */
  private async generateAndSendReport(tournamentId: string, matchDate: string): Promise<void> {
    // Get tournament info
    const tResult = await this.pool.query(
      `SELECT name, category FROM tournaments WHERE id = $1`, [tournamentId],
    );
    const tournament = tResult.rows[0] as { name: string; category: string } | undefined;
    if (!tournament) return;

    // Get all finished matches for this date
    const matchesResult = await this.pool.query(
      `SELECT ht.name AS "homeTeam", at.name AS "awayTeam", m.home_score AS "homeScore", m.away_score AS "awayScore", m.venue
       FROM matches m
       JOIN teams ht ON ht.id = m.home_team_id JOIN teams at ON at.id = m.away_team_id
       JOIN phases ph ON ph.id = m.phase_id
       WHERE ph.tournament_id = $1 AND m.scheduled_at::date = $2 AND m.status = 'finished'
       ORDER BY m.scheduled_at`,
      [tournamentId, matchDate],
    );
    const matches: MatchResult[] = matchesResult.rows as MatchResult[];

    // Get current standings (top 10)
    const standingsResult = await this.pool.query(
      `SELECT ROW_NUMBER() OVER (ORDER BY points DESC, goal_difference DESC)::int AS position,
              t.name AS "teamName", s.played, s.won AS wins, s.drawn AS draws, s.lost AS losses, s.points
       FROM standings s JOIN teams t ON t.id = s.team_id
       WHERE s.tournament_id = $1 ORDER BY s.points DESC, s.goal_difference DESC LIMIT 10`,
      [tournamentId],
    );
    const standings: StandingsRow[] = standingsResult.rows as StandingsRow[];

    // Get top scorers
    const scorersResult = await this.pool.query(
      `SELECT p.name AS "playerName", t.name AS "teamName", SUM(ms.points)::int AS goals
       FROM match_scorers ms JOIN players p ON p.id = ms.player_id JOIN teams t ON t.id = p.team_id
       JOIN matches m ON m.id = ms.match_id JOIN phases ph ON ph.id = m.phase_id
       WHERE ph.tournament_id = $1
       GROUP BY p.id, p.name, t.name ORDER BY goals DESC LIMIT 5`,
      [tournamentId],
    );
    const scorers: TopScorer[] = scorersResult.rows as TopScorer[];

    // Get recipients: coaches and organizer
    const recipientsResult = await this.pool.query(
      `SELECT DISTINCT u.email, u.name FROM users u
       JOIN players p ON p.user_id = u.id JOIN teams t ON t.id = p.team_id
       WHERE t.tournament_id = $1 AND u.email IS NOT NULL
       UNION
       SELECT u.email, u.name FROM users u
       WHERE u.id = (SELECT created_by FROM tournaments WHERE id = $1) AND u.email IS NOT NULL`,
      [tournamentId],
    );
    const recipients = recipientsResult.rows as Array<{ email: string; name: string }>;

    if (recipients.length === 0) return;

    // Generate HTML email
    const html = this.buildReportHtml(tournament.name, tournament.category, matchDate, matches, standings, scorers);

    // Send to all recipients
    const formattedDate = new Date(matchDate).toLocaleDateString('es-CO', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
    for (const recipient of recipients) {
      await sendEmail({
        to: recipient.email,
        subject: `📊 Resumen jornada — ${tournament.name} (${formattedDate})`,
        html,
      });
    }

    logger.info({ tournamentId, matchDate, recipients: recipients.length, matches: matches.length }, 'Matchday report sent');
  }

  /**
   * Builds the HTML email for the matchday report.
   */
  private buildReportHtml(
    tournamentName: string, category: string, matchDate: string,
    matches: MatchResult[], standings: StandingsRow[], scorers: TopScorer[],
  ): string {
    const formattedDate = new Date(matchDate).toLocaleDateString('es-CO', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

    const matchRows = matches.map((m) => {
      const winner = m.homeScore > m.awayScore ? 'home' : m.awayScore > m.homeScore ? 'away' : 'draw';
      return `<tr>
        <td style="padding:8px;${winner === 'home' ? 'font-weight:bold;' : ''}">${m.homeTeam}</td>
        <td style="padding:8px;text-align:center;font-weight:bold;">${m.homeScore} - ${m.awayScore}</td>
        <td style="padding:8px;${winner === 'away' ? 'font-weight:bold;' : ''}">${m.awayTeam}</td>
        <td style="padding:8px;color:#6b7280;font-size:12px;">${m.venue ?? ''}</td>
      </tr>`;
    }).join('');

    const standingsRows = standings.map((s) =>
      `<tr><td style="padding:4px 8px;">${s.position}</td><td style="padding:4px 8px;">${s.teamName}</td><td style="padding:4px 8px;text-align:center;">${s.played}</td><td style="padding:4px 8px;text-align:center;">${s.wins}</td><td style="padding:4px 8px;text-align:center;">${s.draws}</td><td style="padding:4px 8px;text-align:center;">${s.losses}</td><td style="padding:4px 8px;text-align:center;font-weight:bold;">${s.points}</td></tr>`,
    ).join('');

    const scorersList = scorers.map((s) => `<li>${s.playerName} (${s.teamName}) — <strong>${s.goals} goles</strong></li>`).join('');

    return `
      <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:600px;margin:0 auto;padding:1.5rem;">
        <div style="background:#1a56db;color:white;padding:1.5rem;border-radius:8px 8px 0 0;text-align:center;">
          <h1 style="margin:0;font-size:1.25rem;">📊 Resumen de Jornada</h1>
          <p style="margin:0.5rem 0 0;opacity:0.9;">${tournamentName} ${category ? `· ${category}` : ''}</p>
          <p style="margin:0.25rem 0 0;opacity:0.8;font-size:0.85rem;">${formattedDate}</p>
        </div>

        <div style="background:#fff;border:1px solid #e2e8f0;border-top:none;padding:1.5rem;border-radius:0 0 8px 8px;">
          <h2 style="font-size:1rem;color:#1e293b;margin:0 0 0.75rem;">Resultados (${matches.length} partidos)</h2>
          <table style="width:100%;border-collapse:collapse;font-size:0.85rem;margin-bottom:1.5rem;">
            <thead><tr style="background:#f8fafc;"><th style="padding:8px;text-align:left;">Local</th><th style="padding:8px;text-align:center;">Score</th><th style="padding:8px;text-align:left;">Visitante</th><th style="padding:8px;">Sede</th></tr></thead>
            <tbody>${matchRows}</tbody>
          </table>

          ${standings.length > 0 ? `
            <h2 style="font-size:1rem;color:#1e293b;margin:0 0 0.75rem;">Tabla de posiciones</h2>
            <table style="width:100%;border-collapse:collapse;font-size:0.8rem;margin-bottom:1.5rem;">
              <thead><tr style="background:#f8fafc;"><th style="padding:4px 8px;">#</th><th style="padding:4px 8px;">Equipo</th><th style="padding:4px 8px;">PJ</th><th style="padding:4px 8px;">G</th><th style="padding:4px 8px;">E</th><th style="padding:4px 8px;">P</th><th style="padding:4px 8px;">Pts</th></tr></thead>
              <tbody>${standingsRows}</tbody>
            </table>
          ` : ''}

          ${scorers.length > 0 ? `
            <h2 style="font-size:1rem;color:#1e293b;margin:0 0 0.75rem;">Goleadores</h2>
            <ol style="font-size:0.85rem;padding-left:1.25rem;margin:0 0 1.5rem;">${scorersList}</ol>
          ` : ''}

          <p style="font-size:0.75rem;color:#9ca3af;text-align:center;margin:1rem 0 0;">
            Este reporte fue generado automáticamente por OlimpicApp al finalizar todos los partidos del día.
          </p>
        </div>
      </div>
    `;
  }
}
