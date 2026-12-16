import { Router } from 'express';
import { READ_ACCESS } from '../../common/security/readAccess';
import { z } from 'zod';
import { validateZod } from '../../common/validation/zodValidate';
import {
  extractRequestId,
  requireAnyRoutePermission,
  requireAuth,
  requireProtectedOwner,
  requireRoutePermission,
} from '../../middleware/auth';
import {
  postAccountTransferSchema,
  postOtherIncomeSchema,
  postVoucherSchema,
} from '../../shared';
import {
  listJournalEntries,
  postAccountTransfer,
  postCapitalContribution,
  postCapitalContributionSchema,
  postOtherIncome,
  postVoucher,
  reverseJournalEntry,
  reverseJournalSchema,
} from './vouchers.service';

const listVouchersQuerySchema = z.object({
  fromDate: z.string().trim().optional(),
  toDate: z.string().trim().optional(),
  entryType: z.string().trim().optional(),
  includeReversed: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

const idParamSchema = z.object({
  id: z.string().trim().min(1),
});

export const vouchersRouter = Router();

vouchersRouter.use(requireAuth);

vouchersRouter.get(
  '/',
  requireAnyRoutePermission(READ_ACCESS.journals),
  validateZod(listVouchersQuerySchema, 'query'),
  async (req, res, next) => {
    try {
      const journals = await listJournalEntries(
        req.validatedQuery as {
          fromDate?: string;
          toDate?: string;
          entryType?: string;
          includeReversed?: boolean;
        },
      );
      res.status(200).json({ journals });
    } catch (error) {
      next(error);
    }
  },
);

vouchersRouter.post(
  '/',
  requireAnyRoutePermission(['jv24', 'cpv24', 'crv24', 'bpv24', 'brv24']),
  validateZod(postVoucherSchema),
  async (req, res, next) => {
    try {
      const result = await postVoucher(req.body, req.auth!, {
        requestId: extractRequestId(req) ?? undefined,
        ipAddress: req.ip,
      });
      res.status(result.statusCode).json({
        replayed: result.replayed,
        journal: result.data,
      });
    } catch (error) {
      next(error);
    }
  },
);

vouchersRouter.post(
  '/transfer',
  requireRoutePermission('bankAccounts24'),
  validateZod(postAccountTransferSchema),
  async (req, res, next) => {
    try {
      const result = await postAccountTransfer(req.body, req.auth!, {
        requestId: extractRequestId(req) ?? undefined,
        ipAddress: req.ip,
      });
      res.status(result.statusCode).json({
        replayed: result.replayed,
        journal: result.data,
      });
    } catch (error) {
      next(error);
    }
  },
);

vouchersRouter.post(
  '/other-income',
  requireRoutePermission('otherIncome'),
  validateZod(postOtherIncomeSchema),
  async (req, res, next) => {
    try {
      const result = await postOtherIncome(req.body, req.auth!, {
        requestId: extractRequestId(req) ?? undefined,
        ipAddress: req.ip,
      });
      res.status(result.statusCode).json({
        replayed: result.replayed,
        journal: result.data,
      });
    } catch (error) {
      next(error);
    }
  },
);

vouchersRouter.post(
  '/capital-contribution',
  requireProtectedOwner,
  validateZod(postCapitalContributionSchema),
  async (req, res, next) => {
    try {
      const result = await postCapitalContribution(req.body, req.auth!, {
        requestId: extractRequestId(req) ?? undefined,
        ipAddress: req.ip,
      });
      res.status(result.statusCode).json({
        replayed: result.replayed,
        journal: result.data,
      });
    } catch (error) {
      next(error);
    }
  },
);

vouchersRouter.post(
  '/:id/reverse',
  requireProtectedOwner,
  validateZod(idParamSchema, 'params'),
  validateZod(reverseJournalSchema),
  async (req, res, next) => {
    try {
      const result = await reverseJournalEntry(String(req.params.id), req.body, req.auth!, {
        requestId: extractRequestId(req) ?? undefined,
        ipAddress: req.ip,
      });
      res.status(result.statusCode).json({
        replayed: result.replayed,
        journal: result.data,
      });
    } catch (error) {
      next(error);
    }
  },
);
