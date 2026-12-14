import { Team, Player } from '@tournament/shared';

// ── Team ──────────────────────────────────────────────────────────────────────

export interface TeamRow {
  id:              string;
  tournament_id:   string | null;
  name:            string;
  short_name:      string | null;
  image_url:       string | null;
  phone:           string | null;
  email:           string | null;
  instagram_url:   string | null;
  facebook_url:    string | null;
  tiktok_url:      string | null;
  youtube_url:     string | null;
  status:          string;
  color_primary:   string | null;
  color_secondary: string | null;
  variant:         string | null;
  created_at:      Date;
  updated_at:      Date;
}

export function mapTeamRow(row: TeamRow): Team {
  return {
    id:             row.id,
    tournamentId:   row.tournament_id,
    name:           row.name,
    shortName:      row.short_name,
    imageUrl:       row.image_url,
    phone:          row.phone,
    email:          row.email,
    instagramUrl:   row.instagram_url,
    facebookUrl:    row.facebook_url,
    tiktokUrl:      row.tiktok_url,
    youtubeUrl:     row.youtube_url,
    status:         row.status,
    colorPrimary:   row.color_primary,
    colorSecondary: row.color_secondary,
    variant:        row.variant,
    createdAt:      row.created_at.toISOString(),
    updatedAt:      row.updated_at.toISOString(),
  };
}

export interface CreateTeamInput {
  tournamentId: string | null;
  name:         string;
  shortName:    string | null;
  clubName?:    string | null;
  imageUrl?:    string | null;
  phone?:       string | null;
  email?:       string | null;
  instagramUrl?: string | null;
  facebookUrl?: string | null;
  tiktokUrl?:   string | null;
  youtubeUrl?:  string | null;
  colorPrimary?: string | null;
  colorSecondary?: string | null;
  variant?:     string | null;
}

export interface UpdateTeamInput {
  name?:           string;
  shortName?:      string | null;
  imageUrl?:       string | null;
  phone?:          string | null;
  email?:          string | null;
  instagramUrl?:   string | null;
  facebookUrl?:    string | null;
  tiktokUrl?:      string | null;
  youtubeUrl?:     string | null;
  status?:         string;
  colorPrimary?:   string | null;
  colorSecondary?: string | null;
  variant?:        string | null;
}

// ── Player ────────────────────────────────────────────────────────────────────

export interface PlayerRow {
  id:            string;
  team_id:       string;
  user_id?:      string | null;
  name:          string;
  jersey_number: number;
  position:      string | null;
  is_active:     boolean;
  created_at:    Date;
  // Optional joined fields from users table (present on detail/edit queries)
  document_type?:      string | null;
  document_number?:    string | null;
  email?:              string | null;
  phone?:              string | null;
  birth_date?:         Date | string | null;
  photo_url?:          string | null;
  document_front_url?: string | null;
  document_back_url?:  string | null;
  eps_file_url?:       string | null;
}

export function mapPlayerRow(row: PlayerRow): Player {
  return {
    id:           row.id,
    teamId:       row.team_id,
    name:         row.name,
    jerseyNumber: row.jersey_number,
    position:     row.position,
    isActive:     row.is_active,
    createdAt:    row.created_at.toISOString(),
    // Personal data from linked user (may be undefined on list queries)
    userId:           row.user_id ?? null,
    documentType:     row.document_type ?? null,
    documentNumber:   row.document_number ?? null,
    email:            row.email ?? null,
    phone:            row.phone ?? null,
    birthDate:        row.birth_date ? String(row.birth_date).slice(0, 10) : null,
    photoUrl:         row.photo_url ?? null,
    documentFrontUrl: row.document_front_url ?? null,
    documentBackUrl:  row.document_back_url ?? null,
    epsFileUrl:       row.eps_file_url ?? null,
  };
}

export interface CreatePlayerInput {
  teamId:         string;
  name:           string;
  jerseyNumber:   number;
  position:       string | null;
  // Player-user linking fields
  documentType?:   string | null;
  documentNumber?: string | null;
  userId?:         string | null;
  email?:          string | null;
  phone?:          string | null;
  birthDate?:      string | null;
  photoUrl?:          string | null;
  documentFrontUrl?:  string | null;
  documentBackUrl?:   string | null;
  epsFileUrl?:        string | null;
}

export interface UpdatePlayerInput {
  name?:         string;
  jerseyNumber?: number;
  position?:     string | null;
  isActive?:     boolean;
  // Personal data (persisted to the linked user account)
  documentType?:      string | null;
  documentNumber?:    string | null;
  email?:             string | null;
  phone?:             string | null;
  birthDate?:         string | null;
  photoUrl?:          string | null;
  documentFrontUrl?:  string | null;
  documentBackUrl?:   string | null;
  epsFileUrl?:        string | null;
}

/** Sport rule config needed to validate player roster limits. */
export interface SportRules {
  playersPerTeam: number;
  hasRotation:    boolean;
}
