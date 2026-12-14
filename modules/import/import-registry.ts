/**
 * Import Registry — declares which entities can be imported and their field definitions.
 *
 * SECURITY: Only tables and columns declared here can be targeted by the generic
 * importer. Field names map to real DB columns via an explicit allowlist to prevent
 * SQL injection or arbitrary-table writes. All inserts use parameterized queries.
 */

export type FieldType = 'string' | 'number' | 'boolean' | 'date' | 'email' | 'url';

export interface ImportField {
  /** Logical field key used in the mapping UI. */
  key: string;
  /** Human-readable label shown in the UI (Spanish). */
  label: string;
  /** Real DB column name (allowlisted). */
  column: string;
  /** Data type for coercion/validation. */
  type: FieldType;
  /** Whether the field is required for a valid row. */
  required: boolean;
}

export interface ImportEntity {
  /** Logical entity key (e.g. 'players'). */
  key: string;
  /** Human-readable label. */
  label: string;
  /** Real DB table name (allowlisted). */
  table: string;
  /** Field definitions. */
  fields: ImportField[];
  /**
   * Context params required for this entity (e.g. players need a teamId).
   * These are provided by the caller, not from the file.
   */
  contextParams?: Array<{ key: string; label: string; column: string; required: boolean }>;
  /**
   * Optional note shown in the UI.
   */
  note?: string;
}

/**
 * The full catalog of importable entities.
 * Each entity lists only the columns that are safe to bulk-insert.
 */
export const IMPORT_ENTITIES: ImportEntity[] = [
  {
    key: 'players',
    label: 'Jugadores',
    table: 'players',
    contextParams: [{ key: 'teamId', label: 'Equipo destino', column: 'team_id', required: true }],
    note: 'Los jugadores se crean vinculados al equipo seleccionado. El nombre y el dorsal son obligatorios.',
    fields: [
      { key: 'name',         label: 'Nombre completo',      column: 'name',          type: 'string', required: true },
      { key: 'jerseyNumber', label: 'Número de camiseta',   column: 'jersey_number', type: 'number', required: true },
      { key: 'position',     label: 'Posición',             column: 'position',      type: 'string', required: false },
    ],
  },
  {
    key: 'teams',
    label: 'Equipos',
    table: 'teams',
    contextParams: [{ key: 'tournamentId', label: 'Torneo destino', column: 'tournament_id', required: true }],
    note: 'Los equipos se crean vinculados al torneo seleccionado.',
    fields: [
      { key: 'name',           label: 'Nombre del equipo',  column: 'name',            type: 'string', required: true },
      { key: 'shortName',      label: 'Nombre corto',       column: 'short_name',      type: 'string', required: false },
      { key: 'clubName',       label: 'Nombre del club',    column: 'club_name',       type: 'string', required: false },
      { key: 'phone',          label: 'Teléfono',           column: 'phone',           type: 'string', required: false },
      { key: 'email',          label: 'Email',              column: 'email',           type: 'email',  required: false },
      { key: 'imageUrl',       label: 'Escudo (URL)',       column: 'image_url',       type: 'url',    required: false },
      { key: 'colorPrimary',   label: 'Color primario',     column: 'color_primary',   type: 'string', required: false },
      { key: 'colorSecondary', label: 'Color secundario',   column: 'color_secondary', type: 'string', required: false },
      { key: 'instagramUrl',   label: 'Instagram',          column: 'instagram_url',   type: 'url',    required: false },
    ],
  },
  {
    key: 'venues',
    label: 'Sedes',
    table: 'venues',
    contextParams: [],
    note: 'Las sedes se registran a tu nombre. Puedes vincularlas a torneos después.',
    fields: [
      { key: 'name',        label: 'Nombre de la sede', column: 'name',         type: 'string', required: true },
      { key: 'address',     label: 'Dirección',         column: 'address',      type: 'string', required: false },
      { key: 'city',        label: 'Ciudad',            column: 'city',         type: 'string', required: false },
      { key: 'capacity',    label: 'Capacidad',         column: 'capacity',     type: 'number', required: false },
      { key: 'surfaceType', label: 'Tipo de superficie',column: 'surface_type', type: 'string', required: false },
      { key: 'phone',       label: 'Teléfono',          column: 'phone',        type: 'string', required: false },
      { key: 'email',       label: 'Email',             column: 'email',        type: 'email',  required: false },
      { key: 'locationUrl', label: 'Ubicación (Maps)',  column: 'location_url', type: 'url',    required: false },
      { key: 'imageUrl',    label: 'Imagen (URL)',      column: 'image_url',    type: 'url',    required: false },
    ],
  },
  {
    key: 'announcements',
    label: 'Comunicados',
    table: 'announcements',
    contextParams: [{ key: 'tournamentId', label: 'Torneo', column: 'tournament_id', required: false }],
    note: 'Los comunicados se publican a tu nombre.',
    fields: [
      { key: 'title',    label: 'Título',    column: 'title',    type: 'string', required: true },
      { key: 'content',  label: 'Contenido', column: 'content',  type: 'string', required: true },
      { key: 'priority', label: 'Prioridad', column: 'priority', type: 'string', required: false },
    ],
  },
  {
    key: 'sports',
    label: 'Deportes (solo admin)',
    table: 'sports',
    adminOnly: true,
    contextParams: [],
    note: 'Catálogo maestro de deportes. Solo el administrador puede importar.',
    fields: [
      { key: 'name',           label: 'Nombre',            column: 'name',             type: 'string', required: true },
      { key: 'slug',           label: 'Slug',              column: 'slug',             type: 'string', required: true },
      { key: 'playersPerTeam', label: 'Jugadores/equipo',  column: 'players_per_team', type: 'number', required: false },
    ],
  },
] as unknown as ImportEntity[];

/** Marks entities that only admins can import. */
export interface ImportEntityWithAccess extends ImportEntity {
  adminOnly?: boolean;
}

/** Finds an entity definition by key. */
export function getImportEntity(key: string): ImportEntityWithAccess | undefined {
  return (IMPORT_ENTITIES as ImportEntityWithAccess[]).find((e) => e.key === key);
}

/** Returns the catalog for the UI (without exposing raw column names beyond what's needed). */
export function listImportEntities(): ImportEntityWithAccess[] {
  return IMPORT_ENTITIES as ImportEntityWithAccess[];
}
