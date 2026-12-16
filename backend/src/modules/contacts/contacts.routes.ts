import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { forbiddenError } from '../../common/errors/AppError';
import { validateZod } from '../../common/validation/zodValidate';
import {
  extractRequestId,
  requireAnyRoutePermission,
  requireAuth,
} from '../../middleware/auth';
import { prisma } from '../../lib/prisma';
import {
  contactUpsertSchema,
  isRouteAllowed,
  type ContactRoleView,
  type RouteId,
} from '../../shared';
import { recordAudit } from '../audit/audit.service';
import {
  deleteContact,
  getContactById,
  listContacts,
  setContactActive,
  upsertContact,
} from './contacts.service';

const listContactsQuerySchema = z.object({
  roleView: z.enum(['customer', 'supplier', 'party']).optional(),
  search: z.string().trim().optional(),
  activeOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

const contactIdParamSchema = z.object({
  id: z.string().trim().min(1),
});

const activeBodySchema = z.object({
  active: z.boolean(),
});

function getContactRouteForView(roleView: ContactRoleView): RouteId {
  return roleView === 'customer'
    ? 'customers'
    : roleView === 'supplier'
      ? 'suppliers'
      : 'parties';
}

async function assertContactRolePermission(req: Request, _res: Response, next: NextFunction) {
  const actor = req.auth!;
  const roleView = req.body.roleView as ContactRoleView;
  const requiredRoute = getContactRouteForView(roleView);
  if (!isRouteAllowed(actor, requiredRoute)) {
    await recordAudit(prisma, {
      actorUserId: actor.userId,
      actorUsername: actor.username,
      actorDisplayName: actor.displayName,
      action: 'AUTHZ_DENIED',
      entityType: 'RoutePermission',
      entityId: requiredRoute,
      outcome: 'DENIED',
      metadata: { requiredRoute, method: req.method, path: req.originalUrl },
      ipAddress: req.ip ?? null,
      requestId: extractRequestId(req),
    });
    next(forbiddenError('common.accessDenied'));
    return;
  }
  next();
}

export const contactsRouter = Router();

contactsRouter.use(requireAuth);

/**
 * @openapi
 * /api/contacts:
 *   get:
 *     summary: List canonical contacts with optional roleView, search, and activeOnly filters
 *     responses:
 *       200:
 *         description: List of Contact DTOs
 */
contactsRouter.get('/', validateZod(listContactsQuerySchema, 'query'), async (req, res, next) => {
  try {
    const query = req.validatedQuery as z.infer<typeof listContactsQuerySchema>;
    const contacts = await listContacts(query);
    res.status(200).json({ contacts });
  } catch (err) {
    next(err);
  }
});

contactsRouter.get('/:id', validateZod(contactIdParamSchema, 'params'), async (req, res, next) => {
  try {
    const id = Array.isArray(req.params.id) ? req.params.id[0]! : req.params.id!;
    const contact = await getContactById(id);
    res.status(200).json({ contact });
  } catch (err) {
    next(err);
  }
});

contactsRouter.post(
  '/',
  validateZod(contactUpsertSchema),
  assertContactRolePermission,
  async (req, res, next) => {
    try {
      const result = await upsertContact(req.body, req.auth!, {
        ipAddress: req.ip ?? null,
        requestId: extractRequestId(req),
      });
      res.status(result.statusCode).json(result.outcome);
    } catch (err) {
      next(err);
    }
  },
);

contactsRouter.put(
  '/:id',
  validateZod(contactIdParamSchema, 'params'),
  validateZod(contactUpsertSchema),
  assertContactRolePermission,
  async (req, res, next) => {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0]! : req.params.id!;
      const result = await upsertContact({ ...req.body, id }, req.auth!, {
        ipAddress: req.ip ?? null,
        requestId: extractRequestId(req),
      });
      res.status(result.statusCode).json(result.outcome);
    } catch (err) {
      next(err);
    }
  },
);

contactsRouter.patch(
  '/:id/active',
  requireAnyRoutePermission(['customers', 'suppliers', 'parties']),
  validateZod(contactIdParamSchema, 'params'),
  validateZod(activeBodySchema),
  async (req, res, next) => {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0]! : req.params.id!;
      const contact = await setContactActive(id, req.body.active, req.auth!, {
        ipAddress: req.ip ?? null,
        requestId: extractRequestId(req),
      });
      res.status(200).json({ contact });
    } catch (err) {
      next(err);
    }
  },
);

contactsRouter.delete(
  '/:id',
  requireAnyRoutePermission(['customers', 'suppliers', 'parties']),
  validateZod(contactIdParamSchema, 'params'),
  async (req, res, next) => {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0]! : req.params.id!;
      await deleteContact(id, req.auth!, {
        ipAddress: req.ip ?? null,
        requestId: extractRequestId(req),
      });
      res.status(200).json({ ok: true });
    } catch (err) {
      next(err);
    }
  },
);
