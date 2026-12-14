import { AnnouncementsRepository } from './announcements.repository.js';
import { CreateAnnouncementDto, UpdateAnnouncementDto } from './announcements.schema.js';
import { Announcement } from './announcements.types.js';
import { ForbiddenError } from '@tournament/shared';

/**
 * Announcements service — business logic layer.
 */
export class AnnouncementsService {
  constructor(private readonly repo: AnnouncementsRepository) {}

  async getAll(tournamentId?: string, priority?: string, ownerUserId?: string): Promise<Announcement[]> {
    return this.repo.findAll(tournamentId, priority, ownerUserId);
  }

  async getById(id: string): Promise<Announcement> {
    return this.repo.findById(id);
  }

  async create(dto: CreateAnnouncementDto, authorId: string): Promise<Announcement> {
    return this.repo.create({
      tournamentId: dto.tournamentId,
      authorId,
      title:        dto.title,
      content:      dto.content,
      priority:     dto.priority,
      isPinned:     dto.isPinned,
      imageUrl:     dto.imageUrl ?? null,
      expiresAt:    dto.expiresAt,
    });
  }

  async update(id: string, dto: UpdateAnnouncementDto, userId?: string, isAdmin?: boolean): Promise<Announcement> {
    await this.assertOwnership(id, userId, isAdmin);
    return this.repo.update(id, { ...dto });
  }

  async delete(id: string, userId?: string, isAdmin?: boolean): Promise<void> {
    await this.assertOwnership(id, userId, isAdmin);
    return this.repo.delete(id);
  }

  /** Throws ForbiddenError if the user is not the author and not an admin. */
  private async assertOwnership(id: string, userId?: string, isAdmin?: boolean): Promise<void> {
    if (isAdmin || !userId) return;
    const existing = await this.repo.findById(id);
    if (existing.authorId && existing.authorId !== userId) {
      throw new ForbiddenError('Solo el autor o un administrador puede modificar este comunicado');
    }
  }
}
