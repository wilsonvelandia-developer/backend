import { VenuesRepository } from './venues.repository.js';
import { CreateVenueDto, UpdateVenueDto } from './venues.schema.js';
import { Venue } from './venues.types.js';
import { ForbiddenError } from '@tournament/shared';

/**
 * Venues service — business logic layer.
 */
export class VenuesService {
  constructor(private readonly repo: VenuesRepository) {}

  async getAll(tournamentId?: string, search?: string, ownerUserId?: string): Promise<Venue[]> {
    return this.repo.findAll(tournamentId, search, ownerUserId);
  }

  async getById(id: string): Promise<Venue> {
    return this.repo.findById(id);
  }

  async create(dto: CreateVenueDto, createdBy?: string): Promise<Venue> {
    return this.repo.create({
      tournamentId: dto.tournamentId,
      name:         dto.name,
      address:      dto.address,
      city:         dto.city ?? null,
      locationUrl:  dto.locationUrl,
      mapUrl:       dto.mapUrl ?? null,
      capacity:     dto.capacity,
      surfaceType:  dto.surfaceType,
      imageUrl:     dto.imageUrl ?? null,
      phone:        dto.phone ?? null,
      email:        dto.email ?? null,
      description:  dto.description ?? null,
    }, createdBy);
  }

  /**
   * Updates a venue after verifying ownership.
   * Only the creator or an admin can edit. Throws if not authorized.
   */
  async update(id: string, dto: UpdateVenueDto, userId?: string, isAdmin?: boolean): Promise<Venue> {
    if (!isAdmin && userId) {
      const owner = await this.repo.getOwner(id);
      // Allow if user is the creator, OR if venue has no owner (legacy venues)
      if (owner && owner !== userId) {
        throw new ForbiddenError('No tienes permiso para editar esta sede. Solo el creador o un administrador pueden modificarla.');
      }
    }
    return this.repo.update(id, { ...dto });
  }

  async delete(id: string, userId?: string, isAdmin?: boolean): Promise<void> {
    if (!isAdmin && userId) {
      const owner = await this.repo.getOwner(id);
      if (owner && owner !== userId) {
        throw new ForbiddenError('No tienes permiso para eliminar esta sede.');
      }
    }
    return this.repo.delete(id);
  }

  async getByTournament(tournamentId: string): Promise<Venue[]> {
    return this.repo.findByTournament(tournamentId);
  }

  async linkToTournament(tournamentId: string, venueId: string): Promise<void> {
    return this.repo.linkToTournament(tournamentId, venueId);
  }

  async unlinkFromTournament(tournamentId: string, venueId: string): Promise<void> {
    return this.repo.unlinkFromTournament(tournamentId, venueId);
  }
}
