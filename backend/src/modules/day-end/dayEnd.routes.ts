import { Router } from 'express';
import { z } from 'zod';
import { validateZod } from '../../common/validation/zodValidate';
import {
  extractRequestId,
  requireAuth,
  requireRoutePermission,
} from '../../middleware/auth';
import { closeBusinessDay, getDayEndState, listDayEndHistory } from './dayEnd.service';

const dayEndCloseRequestSchema = z.object({
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'validation.invalidDate'),
  hasActiveDraft: z.boolean().default(false),
  createAutoBackup: z.boolean().default(true),
  actualCashPaisa: z.number().int().min(0).optional(),
  varianceReason: z.string().trim().max(240).optional(),
  actualAccountBalances: z.record(z.string(), z.number().int().min(0)).optional(),
});

export const dayEndRouter = Router();

dayEndRouter.get('/', requireAuth, requireRoutePermission('dayEnd'), async (_req, res, next) => {
  try {
    const state = await getDayEndState();
    res.status(200).json(state);
  } catch (err) {
    next(err);
  }
});

dayEndRouter.get('/history', requireAuth, requireRoutePermission('dayEnd'), async (req, res, next) => {
  try {
    const fromDate = typeof req.query.fromDate === 'string' ? req.query.fromDate : undefined;
    const toDate = typeof req.query.toDate === 'string' ? req.query.toDate : undefined;
    const closedByUserId =
      typeof req.query.closedByUserId === 'string' ? req.query.closedByUserId : undefined;
    const history = await listDayEndHistory({ fromDate, toDate, closedByUserId });
    res.status(200).json({ history });
  } catch (err) {
    next(err);
  }
});

dayEndRouter.post(
  '/close',
  requireAuth,
  requireRoutePermission('dayEnd'),
  validateZod(dayEndCloseRequestSchema),
  async (req, res, next) => {
    try {
      const result = await closeBusinessDay(req.body, req.auth!, {
        ipAddress: req.ip ?? null,
        requestId: extractRequestId(req),
      });
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  },
);
