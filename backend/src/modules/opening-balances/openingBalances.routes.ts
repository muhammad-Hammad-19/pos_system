import { Router } from 'express';
import { z } from 'zod';
import { forbiddenError } from '../../common/errors/AppError';
import { validateZod } from '../../common/validation/zodValidate';
import {
  extractRequestId,
  requireAnyRoutePermission,
  requireAuth,
  requireRoutePermission,
} from '../../middleware/auth';
import {
  isRouteAllowed,
  openingCashSchema,
  openingContactSchema,
  openingStockSchema,
  type ContactRoleView,
  type RouteId,
} from '../../shared';
import { recordAudit } from '../audit/audit.service';
import { prisma } from '../../lib/prisma';
import {
  listOpeningRegister,
  postOpeningCash,
  postOpeningContact,
  postOpeningStock,
} from './openingBalances.service';

const openingContactBodySchema = z.object({
  roleView: z.enum(['customer', 'supplier', 'party']).default('party'),
  contactId: z.string().min(1),
  receivable: z.string().trim().default('0'),
  payable: z.string().trim().default('0'),
  date: z.string(),
  note: z.string(),
});

function getOpeningRouteForView(roleView: ContactRoleView): RouteId {
  return roleView === 'customer'
    ? 'openCustomer'
    : roleView === 'supplier'
      ? 'openSupplier'
      : 'openParty';
}

export const openingBalancesRouter = Router();

openingBalancesRouter.use(requireAuth);

openingBalancesRouter.get(
  '/',
  requireAnyRoutePermission([
    'openCustomer',
    'openSupplier',
    'openParty',
    'openStock',
    'openCash',
  ]),
  async (_req, res, next) => {
    try {
      const register = await listOpeningRegister();
      res.status(200).json(register);
    } catch (error) {
      next(error);
    }
  },
);

openingBalancesRouter.post(
  '/contact',
  requireAnyRoutePermission(['openCustomer', 'openSupplier', 'openParty']),
  validateZod(openingContactBodySchema),
  async (req, res, next) => {
    try {
      const { roleView, ...input } = req.body as z.infer<typeof openingContactBodySchema>;
      const requiredRoute = getOpeningRouteForView(roleView as ContactRoleView);
      const actor = req.auth!;
      if (!isRouteAllowed(actor, requiredRoute)) {
        await recordAudit(prisma, {
          actorUserId: actor.userId,
          actorUsername: actor.username,
          actorDisplayName: actor.displayName,
          action: 'AUTHZ_DENIED',
          entityType: 'Route',
          entityId: requiredRoute,
          outcome: 'DENIED',
          ipAddress: req.ip,
          requestId: extractRequestId(req) ?? undefined,
        });
        return next(forbiddenError(`You do not have permission to access ${requiredRoute}`));
      }

      const validatedInput = openingContactSchema.parse(input);
      const result = await postOpeningContact(
        validatedInput,
        roleView as ContactRoleView,
        actor,
        {
          requestId: extractRequestId(req) ?? undefined,
          ipAddress: req.ip,
        },
      );
      return res.status(result.statusCode).json({
        replayed: result.replayed,
        ...result.data,
      });
    } catch (error) {
      return next(error);
    }
  },
);

openingBalancesRouter.post(
  '/stock',
  requireRoutePermission('openStock'),
  validateZod(openingStockSchema),
  async (req, res, next) => {
    try {
      const result = await postOpeningStock(req.body, req.auth!, {
        requestId: extractRequestId(req) ?? undefined,
        ipAddress: req.ip,
      });
      res.status(result.statusCode).json({
        replayed: result.replayed,
        ...result.data,
      });
    } catch (error) {
      next(error);
    }
  },
);

openingBalancesRouter.post(
  '/cash',
  requireRoutePermission('openCash'),
  validateZod(openingCashSchema),
  async (req, res, next) => {
    try {
      const result = await postOpeningCash(req.body, req.auth!, {
        requestId: extractRequestId(req) ?? undefined,
        ipAddress: req.ip,
      });
      res.status(result.statusCode).json({
        replayed: result.replayed,
        ...result.data,
      });
    } catch (error) {
      next(error);
    }
  },
);
