import { Router, Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { ValidationError } from '@tournament/shared';
import { VenuesService } from './venues.service.js';
import { createVenueSchema, updateVenueSchema, venueIdSchema, venueQuerySchema } from './venues.schema.js';

export function buildVenuesRouter(service: VenuesService): Router {
  const router = Router();

  function parseZodError(err: ZodError): Record<string, string> {
    return Object.fromEntries(err.errors.map((e) => [e.path.join('.'), e.message]));
  }

  function requireRole(...roles: string[]) {
    return (req: Request, _res: Response, next: NextFunction): void => {
      const role = req.headers['x-user-role'] as string | undefined;
      if (!role || !roles.includes(role)) {
        return next(new ValidationError('Insufficient permissions'));
      }
      next();
    };
  }

  // GET /venues
  router.get('/', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const q = venueQuerySchema.parse(req.query);
      // Data isolation: non-admin users only see their own venues + venues in their tournaments
      const roles = JSON.parse((req.headers['x-user-roles'] as string) ?? '[]') as string[];
      const ownerUserId = roles.includes('admin') ? undefined : (req.headers['x-user-id'] as string | undefined);
      const venues = await service.getAll(q.tournamentId, q.search, ownerUserId);
      res.json({ data: venues });
    } catch (err) {
      if (err instanceof ZodError) return next(new ValidationError('Invalid query', parseZodError(err)));
      next(err);
    }
  });

  // GET /venues/by-tournament/:tournamentId — venues linked to a tournament (many-to-many)
  router.get('/by-tournament/:tournamentId', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const tournamentId = req.params['tournamentId'] as string;
      const venues = await service.getByTournament(tournamentId);
      res.json({ data: venues });
    } catch (err) {
      next(err);
    }
  });

  // GET /venues/:id
  router.get('/:id', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { id } = venueIdSchema.parse(req.params);
      const venue = await service.getById(id);
      res.json({ data: venue });
    } catch (err) {
      if (err instanceof ZodError) return next(new ValidationError('Invalid id', parseZodError(err)));
      next(err);
    }
  });

  // POST /venues
  router.post('/', requireRole('admin', 'organizer'), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const dto = createVenueSchema.parse(req.body);
      const userId = req.headers['x-user-id'] as string | undefined;
      const venue = await service.create(dto, userId);
      res.status(201).json({ data: venue });
    } catch (err) {
      if (err instanceof ZodError) return next(new ValidationError('Invalid venue data', parseZodError(err)));
      next(err);
    }
  });

  // PUT /venues/:id — only creator or admin can edit
  router.put('/:id', requireRole('admin', 'organizer'), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { id } = venueIdSchema.parse(req.params);
      const dto = updateVenueSchema.parse(req.body);
      const roles = JSON.parse((req.headers['x-user-roles'] as string) ?? '[]') as string[];
      const userId = req.headers['x-user-id'] as string | undefined;
      const venue = await service.update(id, dto, userId, roles.includes('admin'));
      res.json({ data: venue });
    } catch (err) {
      if (err instanceof ZodError) return next(new ValidationError('Invalid venue data', parseZodError(err)));
      next(err);
    }
  });

  // DELETE /venues/:id — only creator or admin can delete
  router.delete('/:id', requireRole('admin', 'organizer'), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { id } = venueIdSchema.parse(req.params);
      const roles = JSON.parse((req.headers['x-user-roles'] as string) ?? '[]') as string[];
      const userId = req.headers['x-user-id'] as string | undefined;
      await service.delete(id, userId, roles.includes('admin'));
      res.status(204).send();
    } catch (err) {
      if (err instanceof ZodError) return next(new ValidationError('Invalid id', parseZodError(err)));
      next(err);
    }
  });

  // ── Tournament-Venue associations (many-to-many) ──────────────────────────

  // POST /venues/link — link a venue to a tournament
  router.post('/link', requireRole('admin', 'organizer'), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { tournamentId, venueId } = req.body as { tournamentId: string; venueId: string };
      if (!tournamentId || !venueId) {
        return next(new ValidationError('tournamentId and venueId are required'));
      }
      await service.linkToTournament(tournamentId, venueId);
      res.status(201).json({ data: { tournamentId, venueId }, success: true });
    } catch (err) {
      next(err);
    }
  });

  // POST /venues/unlink — unlink a venue from a tournament
  router.post('/unlink', requireRole('admin', 'organizer'), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { tournamentId, venueId } = req.body as { tournamentId: string; venueId: string };
      if (!tournamentId || !venueId) {
        return next(new ValidationError('tournamentId and venueId are required'));
      }
      await service.unlinkFromTournament(tournamentId, venueId);
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  });

  return router;
}
