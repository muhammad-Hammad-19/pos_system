import { Router } from 'express';
import { READ_ACCESS } from '../../common/security/readAccess';
import { z } from 'zod';
import { validateZod } from '../../common/validation/zodValidate';
import {
  extractRequestId,
  requireAnyRoutePermission,
  requireAuth,
  requireRoutePermission,
} from '../../middleware/auth';
import { stockEventSchema } from '../../shared';
import {
  getInventorySummary,
  listFifoLayers,
  listInventoryMovements,
  postStockEvent,
} from './inventory.service';

const movementsQuerySchema = z.object({
  productId: z.string().trim().optional(),
  kind: z.string().trim().optional(),
  fromDate: z.string().trim().optional(),
  toDate: z.string().trim().optional(),
});

const layersQuerySchema = z.object({
  productId: z.string().trim().optional(),
  onlyRemaining: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

export const inventoryRouter = Router();

inventoryRouter.use(requireAuth);

inventoryRouter.get(
  '/summary',
  requireAnyRoutePermission(READ_ACCESS.inventorySummary),
  async (_req, res, next) => {
    try {
      const summary = await getInventorySummary();
      res.status(200).json({ summary });
    } catch (error) {
      next(error);
    }
  },
);

inventoryRouter.get(
  '/movements',
  requireAnyRoutePermission(READ_ACCESS.inventoryMovements),
  validateZod(movementsQuerySchema, 'query'),
  async (req, res, next) => {
    try {
      const movements = await listInventoryMovements(
        req.validatedQuery as { productId?: string; kind?: string; fromDate?: string; toDate?: string },
      );
      res.status(200).json({ movements });
    } catch (error) {
      next(error);
    }
  },
);

inventoryRouter.get(
  '/layers',
  requireAnyRoutePermission(['stockEvents', 'stockReport', 'purchase', 'purchaseReturns']),
  validateZod(layersQuerySchema, 'query'),
  async (req, res, next) => {
    try {
      const layers = await listFifoLayers(
        req.validatedQuery as { productId?: string; onlyRemaining?: boolean },
      );
      res.status(200).json({ layers });
    } catch (error) {
      next(error);
    }
  },
);

inventoryRouter.post(
  '/events',
  requireRoutePermission('stockEvents'),
  validateZod(stockEventSchema),
  async (req, res, next) => {
    try {
      const result = await postStockEvent(req.body, req.auth!, {
        requestId: extractRequestId(req) ?? undefined,
        ipAddress: req.ip,
      });
      res.status(result.statusCode).json({
        replayed: result.replayed,
        movement: result.data,
      });
    } catch (error) {
      next(error);
    }
  },
);
