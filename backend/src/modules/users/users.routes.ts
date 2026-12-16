import { Router } from 'express';
import { z } from 'zod';
import { forbiddenError } from '../../common/errors/AppError';
import { validateZod } from '../../common/validation/zodValidate';
import {
  extractRequestId,
  requireAuth,
  requireProtectedOwner,
} from '../../middleware/auth';
import { prisma } from '../../lib/prisma';
import { userUpsertSchema } from '../../shared';
import { recordAudit } from '../audit/audit.service';
import { assignUserPrivileges } from '../permissions/permissions.service';
import { listUsers, upsertUser } from './users.service';

const userIdParamSchema = z.object({
  id: z.string().trim().min(1, 'utilities.userRequired'),
});

export const usersRouter = Router();

usersRouter.use(requireAuth, requireProtectedOwner);

/**
 * @openapi
 * /api/users:
 *   get:
 *     summary: List all user accounts (protected owner only)
 *     responses:
 *       200:
 *         description: Public user DTOs without password hashes
 */
usersRouter.get('/', async (_req, res, next) => {
  try {
    const users = await listUsers();
    res.status(200).json({ users });
  } catch (err) {
    next(err);
  }
});

/**
 * @openapi
 * /api/users:
 *   post:
 *     summary: Create a new operator account (protected owner only)
 *     responses:
 *       201:
 *         description: Created user DTO
 */
usersRouter.post('/', validateZod(userUpsertSchema), async (req, res, next) => {
  try {
    const result = await upsertUser(req.body, req.auth!, {
      ipAddress: req.ip ?? null,
      requestId: extractRequestId(req),
    });
    res.status(result.statusCode).json({ user: result.user });
  } catch (err) {
    next(err);
  }
});

/**
 * @openapi
 * /api/users/{id}:
 *   put:
 *     summary: Update an existing operator account (protected owner cannot be modified)
 *     responses:
 *       200:
 *         description: Updated user DTO
 */
usersRouter.put(
  '/:id',
  validateZod(userIdParamSchema, 'params'),
  async (req, res, next) => {
    try {
      const targetId = Array.isArray(req.params.id) ? req.params.id[0]! : req.params.id!;
      if (targetId === 'owner') {
        const actor = req.auth!;
        await recordAudit(prisma, {
          actorUserId: actor.userId,
          actorUsername: actor.username,
          actorDisplayName: actor.displayName,
          action: 'AUTHZ_DENIED',
          entityType: 'User',
          entityId: 'owner',
          outcome: 'DENIED',
          metadata: { reason: 'PROTECTED_OWNER_IMMUTABLE' },
          ipAddress: req.ip ?? null,
          requestId: extractRequestId(req),
        });
        throw forbiddenError('utilities.ownerProtected');
      }

      const parsed = userUpsertSchema.parse({
        ...req.body,
        id: targetId,
      });
      const result = await upsertUser(parsed, req.auth!, {
        ipAddress: req.ip ?? null,
        requestId: extractRequestId(req),
      });
      res.status(result.statusCode).json({ user: result.user });
    } catch (err) {
      next(err);
    }
  },
);

/**
 * @openapi
 * /api/users/{id}/privileges:
 *   put:
 *     summary: Replace assignable route permissions for an operator (protected owner only)
 *     responses:
 *       200:
 *         description: Updated user DTO with assigned privileges
 */
usersRouter.put(
  '/:id/privileges',
  validateZod(userIdParamSchema, 'params'),
  async (req, res, next) => {
    try {
      const userId = Array.isArray(req.params.id) ? req.params.id[0]! : req.params.id!;
      const rawPrivileges = req.body?.privileges;
      const user = await assignUserPrivileges(userId, rawPrivileges, req.auth!, {
        ipAddress: req.ip ?? null,
        requestId: extractRequestId(req),
      });
      res.status(200).json({ user });
    } catch (err) {
      next(err);
    }
  },
);
