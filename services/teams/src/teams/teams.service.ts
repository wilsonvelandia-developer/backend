import { Team, Player, PagedResult } from '@tournament/shared';
import { TeamsRepository } from './teams.repository.js';
import {
  CreateTeamDto, UpdateTeamDto,
  CreatePlayerDto, UpdatePlayerDto,
  ListTeamsQuery,
} from './teams.schema.js';

/**
 * Teams service — business logic for teams and players.
 */
export class TeamsService {
  constructor(private readonly repo: TeamsRepository) {}

  // ── Teams ─────────────────────────────────────────────────────────────────

  async getAll(filters: ListTeamsQuery): Promise<PagedResult<Team>> {
    return this.repo.findAll(filters);
  }

  async getTeamsForUser(userId: string): Promise<unknown[]> {
    return this.repo.findTeamsForUser(userId);
  }

  async getById(id: string): Promise<Team> {
    return this.repo.findById(id);
  }

  async create(dto: CreateTeamDto): Promise<Team> {
    return this.repo.create({
      tournamentId:   dto.tournamentId ?? null,
      name:           dto.name,
      shortName:      dto.shortName ?? null,
      clubName:       dto.clubName ?? null,
      imageUrl:       dto.imageUrl ?? null,
      phone:          dto.phone ?? null,
      email:          dto.email ?? null,
      instagramUrl:   dto.instagramUrl ?? null,
      facebookUrl:    dto.facebookUrl ?? null,
      tiktokUrl:      dto.tiktokUrl ?? null,
      youtubeUrl:     dto.youtubeUrl ?? null,
      colorPrimary:   dto.colorPrimary ?? null,
      colorSecondary: dto.colorSecondary ?? null,
      variant:        dto.variant ?? null,
    });
  }

  async update(id: string, dto: UpdateTeamDto): Promise<Team> {
    const input: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(dto)) {
      if (value !== undefined) input[key] = value;
    }
    return this.repo.update(id, input as import('./teams.types.js').UpdateTeamInput);
  }

  async delete(id: string): Promise<void> {
    return this.repo.delete(id);
  }

  // ── Players ───────────────────────────────────────────────────────────────

  async getPlayers(teamId: string): Promise<Player[]> {
    // Ensure team exists before listing
    await this.repo.findById(teamId);
    return this.repo.findPlayersByTeam(teamId);
  }

  async getPlayerById(teamId: string, playerId: string): Promise<Player> {
    return this.repo.findPlayerById(teamId, playerId);
  }

  async createPlayer(teamId: string, dto: CreatePlayerDto): Promise<Player> {
    return this.repo.createPlayer(teamId, {
      teamId,
      name:             dto.name,
      jerseyNumber:     dto.jerseyNumber,
      position:         dto.position ?? null,
      documentType:     dto.documentType ?? null,
      documentNumber:   dto.documentNumber ?? null,
      userId:           dto.userId ?? null,
      email:            dto.email ?? null,
      phone:            dto.phone ?? null,
      birthDate:        dto.birthDate ?? null,
      photoUrl:         dto.photoUrl ?? null,
      documentFrontUrl: dto.documentFrontUrl ?? null,
      documentBackUrl:  dto.documentBackUrl ?? null,
      epsFileUrl:       dto.epsFileUrl ?? null,
    });
  }

  async updatePlayer(teamId: string, playerId: string, dto: UpdatePlayerDto): Promise<Player> {
    return this.repo.updatePlayer(teamId, playerId, {
      ...(dto.name             !== undefined && { name:             dto.name }),
      ...(dto.jerseyNumber     !== undefined && { jerseyNumber:     dto.jerseyNumber }),
      ...(dto.position         !== undefined && { position:         dto.position }),
      ...(dto.isActive         !== undefined && { isActive:         dto.isActive }),
      ...(dto.documentType     !== undefined && { documentType:     dto.documentType }),
      ...(dto.documentNumber   !== undefined && { documentNumber:   dto.documentNumber }),
      ...(dto.email            !== undefined && { email:            dto.email }),
      ...(dto.phone            !== undefined && { phone:            dto.phone }),
      ...(dto.birthDate        !== undefined && { birthDate:        dto.birthDate }),
      ...(dto.photoUrl         !== undefined && { photoUrl:         dto.photoUrl }),
      ...(dto.documentFrontUrl !== undefined && { documentFrontUrl: dto.documentFrontUrl }),
      ...(dto.documentBackUrl  !== undefined && { documentBackUrl:  dto.documentBackUrl }),
      ...(dto.epsFileUrl       !== undefined && { epsFileUrl:       dto.epsFileUrl }),
    });
  }

  async deletePlayer(teamId: string, playerId: string): Promise<void> {
    return this.repo.deletePlayer(teamId, playerId);
  }

  // ── Player Statistics ─────────────────────────────────────────────────────

  async getPlayerStats(playerId: string): Promise<unknown> {
    return this.repo.getPlayerStats(playerId);
  }
}
