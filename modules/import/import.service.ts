/**
 * Generic Import Service.
 *
 * Takes parsed rows + a column mapping and inserts them into the target table.
 * SECURITY:
 *  - Only entities/columns from the registry are allowed (no dynamic table/column from user).
 *  - All inserts use parameterized queries.
 *  - Type coercion + per-row validation; invalid rows are skipped and reported.
 */
import { Pool } from 'pg';
import { getImportEntity, ImportField, ImportEntityWithAccess } from './import-registry.js';

export interface ImportRequest {
  entityKey: string;
  /** Map of field key -> column header name in the uploaded file. */
  mapping: Record<string, string>;
  /** Rows parsed from the file: array of objects keyed by file column header. */
  rows: Array<Record<string, unknown>>;
  /** Context params (e.g. { teamId, tournamentId }). */
  context: Record<string, string>;
  /** Requesting user id (for created_by / author_id). */
  userId: string;
  /** Whether the requester is admin. */
  isAdmin: boolean;
}

export interface ImportResult {
  inserted: number;
  skipped: number;
  errors: Array<{ row: number; reason: string }>;
}

export class ImportService {
  constructor(private readonly pool: Pool) {}

  async import(req: ImportRequest): Promise<ImportResult> {
    const entity = getImportEntity(req.entityKey) as ImportEntityWithAccess | undefined;
    if (!entity) throw new Error('Entidad no válida para importación');
    if (entity.adminOnly && !req.isAdmin) throw new Error('Solo el administrador puede importar esta entidad');

    // Validate context params
    for (const cp of entity.contextParams ?? []) {
      if (cp.required && !req.context[cp.key]) {
        throw new Error(`Falta el parámetro requerido: ${cp.label}`);
      }
    }

    const result: ImportResult = { inserted: 0, skipped: 0, errors: [] };

    // Build the set of columns to insert (mapped fields + context + audit)
    for (let i = 0; i < req.rows.length; i++) {
      const fileRow = req.rows[i];
      try {
        const columns: string[] = [];
        const values: unknown[] = [];

        // Map each declared field
        let missingRequired = false;
        for (const field of entity.fields) {
          const header = req.mapping[field.key];
          const raw = header ? fileRow[header] : undefined;
          const coerced = this.coerce(raw, field);

          if (field.required && (coerced === null || coerced === '' || coerced === undefined)) {
            missingRequired = true;
            break;
          }
          if (coerced !== undefined && coerced !== null && coerced !== '') {
            columns.push(field.column);
            values.push(coerced);
          }
        }

        if (missingRequired) {
          result.skipped++;
          result.errors.push({ row: i + 2, reason: 'Faltan campos requeridos' }); // +2: header row + 1-indexed
          continue;
        }

        // Add context params (e.g. team_id, tournament_id)
        for (const cp of entity.contextParams ?? []) {
          if (req.context[cp.key]) {
            columns.push(cp.column);
            values.push(req.context[cp.key]);
          }
        }

        // Add audit columns based on entity
        this.addAuditColumns(entity, columns, values, req.userId);

        if (columns.length === 0) { result.skipped++; continue; }

        const placeholders = values.map((_, idx) => `$${idx + 1}`).join(', ');
        await this.pool.query(
          `INSERT INTO ${entity.table} (${columns.join(', ')}) VALUES (${placeholders})`,
          values,
        );
        result.inserted++;
      } catch (err) {
        result.skipped++;
        result.errors.push({ row: i + 2, reason: err instanceof Error ? err.message.slice(0, 120) : 'Error' });
      }
    }

    return result;
  }

  /** Adds created_by / author_id / uploaded_by depending on the target table. */
  private addAuditColumns(entity: ImportEntityWithAccess, columns: string[], values: unknown[], userId: string): void {
    switch (entity.table) {
      case 'venues':
        columns.push('created_by'); values.push(userId); break;
      case 'announcements':
        columns.push('author_id'); values.push(userId); break;
      // players/teams/sports do not have an owner column on the row itself
    }
  }

  /** Coerces a raw file value to the field's type. Returns null for empty. */
  private coerce(raw: unknown, field: ImportField): unknown {
    if (raw === undefined || raw === null) return null;
    const s = String(raw).trim();
    if (s === '') return null;

    switch (field.type) {
      case 'number': {
        const n = Number(s.replace(/[^0-9.-]/g, ''));
        return Number.isFinite(n) ? n : null;
      }
      case 'boolean':
        return ['true', '1', 'si', 'sí', 'yes', 'x'].includes(s.toLowerCase());
      case 'date': {
        const d = new Date(s);
        return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
      }
      case 'email':
        return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s.toLowerCase() : null;
      case 'url':
      case 'string':
      default:
        return s;
    }
  }
}
