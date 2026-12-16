import { Router } from 'express';
import { READ_ACCESS } from '../../common/security/readAccess';
import { z } from 'zod';
import { forbiddenError } from '../../common/errors/AppError';
import { validateZod } from '../../common/validation/zodValidate';
import { prisma } from '../../lib/prisma';
import {
  extractRequestId,
  requireAnyRoutePermission,
  requireAuth,
  requireRoutePermission,
} from '../../middleware/auth';
import {
  isRouteAllowed,
  postPartySetoffSchema,
  postPaymentBatchSchema,
  postSalaryAccrualSchema,
  type PaymentRouteKind,
} from '../../shared';
import { recordAudit } from '../audit/audit.service';
import {
  getContactSideBalances,
  listEligibleOpenItems,
  listExpenseRecords,
  listPaymentJournals,
  listSalaryAccruals,
  listSettlementRecords,
  listStaffBalances,
  postAdvanceOffset,
  postAdvanceOffsetSchema,
  postPartySetoff,
  postPaymentBatch,
  postSalaryAccrual,
} from './payments.service';

const openItemsQuerySchema = z.object({
  contactId: z.string().trim().min(1),
  side: z.enum(['sale', 'purchase']),
});

const contactBalancesQuerySchema = z.object({
  contactId: z.string().trim().optional(),
});

const salaryQuerySchema = z.object({
  employeeId: z.string().trim().optional(),
});

const paymentJournalsQuerySchema = z.object({
  routeKind: z.enum([
    'cashReceipt',
    'customerPay',
    'cashPayment',
    'supplierRefund',
    'partyReceipt',
    'partyPayment',
    'staffPay',
    'expenses',
  ]),
});

export const paymentsRouter = Router();

paymentsRouter.use(requireAuth);

const ALL_PAYMENT_ROUTES = [
  'cashReceipt',
  'customerPay',
  'cashPayment',
  'supplierRefund',
  'partyReceipt',
  'partyPayment',
  'staffPay',
  'expenses',
] as const;

paymentsRouter.get(
  '/open-items',
  requireAnyRoutePermission([...ALL_PAYMENT_ROUTES, 'clientLedger', 'supplierLedger', 'partyLedger']),
  validateZod(openItemsQuerySchema, 'query'),
  async (req, res, next) => {
    try {
      const { contactId, side } = req.validatedQuery as { contactId: string; side: 'sale' | 'purchase' };
      const items = await listEligibleOpenItems(contactId, side);
      res.status(200).json({ items });
    } catch (error) {
      next(error);
    }
  },
);

paymentsRouter.get(
  '/contact-balances',
  requireAnyRoutePermission(READ_ACCESS.contactBalances),
  validateZod(contactBalancesQuerySchema, 'query'),
  async (req, res, next) => {
    try {
      const { contactId } = req.validatedQuery as { contactId?: string };
      const balances = await getContactSideBalances(contactId);
      res.status(200).json({ balances });
    } catch (error) {
      next(error);
    }
  },
);

paymentsRouter.get(
  '/staff-balances',
  requireAnyRoutePermission(READ_ACCESS.staffBalances),
  async (_req, res, next) => {
    try {
      const balances = await listStaffBalances();
      res.status(200).json({ balances });
    } catch (error) {
      next(error);
    }
  },
);

paymentsRouter.get(
  '/salary-accruals',
  requireAnyRoutePermission(READ_ACCESS.salaryAccruals),
  validateZod(salaryQuerySchema, 'query'),
  async (req, res, next) => {
    try {
      const { employeeId } = req.validatedQuery as { employeeId?: string };
      const accruals = await listSalaryAccruals(employeeId);
      res.status(200).json({ accruals });
    } catch (error) {
      next(error);
    }
  },
);

paymentsRouter.post(
  '/salary-accruals',
  requireRoutePermission('staffPay'),
  validateZod(postSalaryAccrualSchema),
  async (req, res, next) => {
    try {
      const result = await postSalaryAccrual(req.body, req.auth!, {
        requestId: extractRequestId(req) ?? undefined,
        ipAddress: req.ip,
      });
      res.status(result.statusCode).json({
        replayed: result.replayed,
        accrual: result.data,
      });
    } catch (error) {
      next(error);
    }
  },
);

paymentsRouter.get(
  '/expenses',
  requireAnyRoutePermission(['expenses', 'expenseDetail24']),
  async (_req, res, next) => {
    try {
      const expenses = await listExpenseRecords();
      res.status(200).json({ expenses });
    } catch (error) {
      next(error);
    }
  },
);

paymentsRouter.get(
  '/settlements',
  requireAnyRoutePermission(READ_ACCESS.settlements),
  async (_req, res, next) => {
    try {
      const settlements = await listSettlementRecords();
      res.status(200).json({ settlements });
    } catch (error) {
      next(error);
    }
  },
);

paymentsRouter.get(
  '/journals',
  requireAnyRoutePermission([...ALL_PAYMENT_ROUTES]),
  validateZod(paymentJournalsQuerySchema, 'query'),
  async (req, res, next) => {
    try {
      const routeKind = (req.validatedQuery as { routeKind: PaymentRouteKind }).routeKind;
      const journals = await listPaymentJournals(routeKind);
      res.status(200).json({ journals });
    } catch (error) {
      next(error);
    }
  },
);

paymentsRouter.post(
  '/batch',
  requireAnyRoutePermission([...ALL_PAYMENT_ROUTES]),
  validateZod(postPaymentBatchSchema),
  async (req, res, next) => {
    try {
      const routeKind = req.body.routeKind as PaymentRouteKind;
      const actor = req.auth!;
      if (!isRouteAllowed(actor, routeKind)) {
        await recordAudit(prisma, {
          actorUserId: actor.userId,
          actorUsername: actor.username,
          actorDisplayName: actor.displayName,
          action: 'AUTHZ_DENIED',
          entityType: 'Route',
          entityId: routeKind,
          outcome: 'DENIED',
          ipAddress: req.ip,
          requestId: extractRequestId(req) ?? undefined,
        });
        return next(forbiddenError(`You do not have permission to access ${routeKind}`));
      }

      const result = await postPaymentBatch(req.body, actor, {
        requestId: extractRequestId(req) ?? undefined,
        ipAddress: req.ip,
      });
      return res.status(result.statusCode).json({
        replayed: result.replayed,
        journals: result.data,
      });
    } catch (error) {
      return next(error);
    }
  },
);

paymentsRouter.post(
  '/party-setoff',
  requireAnyRoutePermission(['partyReceipt', 'partyPayment']),
  validateZod(postPartySetoffSchema),
  async (req, res, next) => {
    try {
      const result = await postPartySetoff(req.body, req.auth!, {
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

paymentsRouter.post(
  '/advance-offset',
  requireAnyRoutePermission(['cashReceipt', 'cashPayment', 'partyReceipt', 'partyPayment']),
  validateZod(postAdvanceOffsetSchema),
  async (req, res, next) => {
    try {
      const result = await postAdvanceOffset(req.body, req.auth!, {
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
