import { Router } from 'express';
import { READ_ACCESS } from '../../common/security/readAccess';
import { redactAccountBalances } from '../../common/security/sensitiveData';
import { z } from 'zod';
import { validateZod } from '../../common/validation/zodValidate';
import {
  extractRequestId,
  requireAnyRoutePermission,
  requireAuth,
  requireRoutePermission,
} from '../../middleware/auth';
import { upsertCoaAccountSchema, type ChartAccount } from '../../shared';
import { listAccounts, upsertAccount } from './accounts.service';

const listAccountsQuerySchema = z.object({
  activeOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  type: z.enum(['Asset', 'Liability', 'Equity', 'Income', 'COGS', 'Expense']).optional(),
  search: z.string().trim().optional(),
});

const accountCodeParamSchema = z.object({
  code: z.string().trim().min(1),
});

export const accountsRouter = Router();

accountsRouter.use(requireAuth);

accountsRouter.get(
  '/',
  requireAnyRoutePermission(READ_ACCESS.accounts),
  validateZod(listAccountsQuerySchema, 'query'),
  async (req, res, next) => {
    try {
      const { activeOnly, type, search } = req.validatedQuery as {
        activeOnly?: boolean;
        type?: ChartAccount['type'];
        search?: string;
      };
      const accounts = await listAccounts({ activeOnly, type, search });
      res.status(200).json({ accounts: redactAccountBalances(req.auth!, accounts) });
    } catch (error) {
      next(error);
    }
  },
);

accountsRouter.post(
  '/',
  requireRoutePermission('coa'),
  validateZod(upsertCoaAccountSchema),
  async (req, res, next) => {
    try {
      const result = await upsertAccount(req.body, req.auth!, {
        requestId: extractRequestId(req) ?? undefined,
        ipAddress: req.ip,
      });
      res.status(result.statusCode).json({
        replayed: result.replayed,
        account: result.data,
      });
    } catch (error) {
      next(error);
    }
  },
);

accountsRouter.put(
  '/:code',
  requireRoutePermission('coa'),
  validateZod(accountCodeParamSchema, 'params'),
  validateZod(upsertCoaAccountSchema),
  async (req, res, next) => {
    try {
      const result = await upsertAccount(
        { ...req.body, code: req.params.code },
        req.auth!,
        {
          requestId: extractRequestId(req) ?? undefined,
          ipAddress: req.ip,
        },
      );
      res.status(result.statusCode).json({
        replayed: result.replayed,
        account: result.data,
      });
    } catch (error) {
      next(error);
    }
  },
);
