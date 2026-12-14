import { GalleryRepository } from './gallery.repository.js';
import { CreateGalleryPhotoDto } from './gallery.schema.js';
import { GalleryPhoto } from './gallery.types.js';
import { ForbiddenError } from '@tournament/shared';

/**
 * Gallery service — business logic layer.
 */
export class GalleryService {
  constructor(private readonly repo: GalleryRepository) {}

  async getAll(tournamentId?: string, matchId?: string, teamId?: string, ownerUserId?: string): Promise<GalleryPhoto[]> {
    return this.repo.findAll(tournamentId, matchId, teamId, ownerUserId);
  }

  async getById(id: string): Promise<GalleryPhoto> {
    return this.repo.findById(id);
  }

  async create(dto: CreateGalleryPhotoDto, uploadedBy: string | null): Promise<GalleryPhoto> {
    return this.repo.create({
      tournamentId: dto.tournamentId,
      matchId:      dto.matchId,
      teamId:       dto.teamId,
      uploadedBy,
      url:          dto.url ?? dto.coverUrl ?? null,
      title:        dto.title ?? null,
      description:  dto.description ?? null,
      coverUrl:     dto.coverUrl ?? null,
      thumbnailUrl: dto.thumbnailUrl,
      caption:      dto.caption,
    });
  }

  async delete(id: string, userId?: string, isAdmin?: boolean): Promise<void> {
    if (!isAdmin && userId) {
      const existing = await this.repo.findById(id);
      const uploadedBy = (existing as unknown as Record<string, unknown>)['uploadedBy'] as string | undefined;
      if (uploadedBy && uploadedBy !== userId) {
        throw new ForbiddenError('Solo quien subió el álbum o un administrador puede eliminarlo');
      }
    }
    return this.repo.delete(id);
  }

  // ── Album Photos ────────────────────────────────────────────────────────

  async getAlbumPhotos(albumId: string): Promise<Array<{ id: string; imageUrl: string; createdAt: string }>> {
    return this.repo.getAlbumPhotos(albumId);
  }

  async addPhotoToAlbum(albumId: string, imageUrl: string, uploadedBy: string | null): Promise<{ id: string; imageUrl: string }> {
    return this.repo.addPhotoToAlbum(albumId, imageUrl, uploadedBy);
  }

  async removePhotoFromAlbum(albumId: string, imageUrl: string): Promise<void> {
    return this.repo.removePhotoFromAlbum(albumId, imageUrl);
  }
}
