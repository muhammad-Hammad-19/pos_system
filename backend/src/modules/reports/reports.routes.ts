import { Router } from 'express';
import { z } from 'zod';
import { forbiddenError } from '../../common/errors/AppError';
import { READ_ACCESS } from '../../common/security/readAccess';
import { forCostViewer } from '../../common/security/sensitiveData';
import { validateZod } from '../../common/validation/zodValidate';
import { prisma } from '../../lib/prisma';
import {
  extractRequestId,
  requireAnyRoutePermission,
  requireAuth,
  requireRoutePermission,
} from '../../middleware/auth';
import { isRouteAllowed, type RouteId } from '../../shared';
import { recordAudit } from '../audit/audit.service';
import {
  getAccountLedgerReport,
  getBalanceSheetReport,
  getContactBalancesSummaryReport,
  getContactLedgerReport,
  getDailyTransactionsReport,
  getDashboardOverview,
  getEmployeeLedgerReport,
  getExpensesDetailReport,
  getProductLedgerReport,
  getProductProfitabilityReport,
  getProfitAndLossReport,
  getPurchaseSummaryReport,
  getRecoveryReport,
  getSalesSummaryReport,
  getStockReport,
  getTrialBalanceReport,
} from './reports.service';

const dateRangeQuerySchema = z.object({
  fromDate: z.string().trim().optional(),
  toDate: z.string().trim().optional(),
});

const accountLedgerQuerySchema = dateRangeQuerySchema.extend({
  accountCode: z.string().trim().min(1).default('1000'),
});

const dailyQuerySchema = dateRangeQuerySchema.extend({
  entryType: z.string().trim().optional(),
  search: z.string().trim().optional(),
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().positive().optional(),
});

const contactLedgerQuerySchema = dateRangeQuerySchema.extend({
  contactId: z.string().trim().min(1),
  roleScope: z.enum(['client', 'supplier', 'party']).default('party'),
});

const contactBalancesQuerySchema = z.object({
  roleScope: z.enum(['client', 'supplier', 'party']).default('client'),
  asOfDate: z.string().trim().optional(),
  search: z.string().trim().optional(),
});

const employeeLedgerQuerySchema = dateRangeQuerySchema.extend({
  employeeId: z.string().trim().optional(),
});

const stockReportQuerySchema = z.object({
  asOfDate: z.string().trim().optional(),
  category: z.string().trim().optional(),
  search: z.string().trim().optional(),
});

const productLedgerQuerySchema = dateRangeQuerySchema.extend({
  productId: z.string().trim().min(1),
});

const salesSummaryQuerySchema = dateRangeQuerySchema.extend({
  saleType: z.enum(['Retail', 'Wholesale']).optional(),
  contactId: z.string().trim().optional(),
  search: z.string().trim().optional(),
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().positive().optional(),
});

const purchaseSummaryQuerySchema = dateRangeQuerySchema.extend({
  contactId: z.string().trim().optional(),
  search: z.string().trim().optional(),
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().positive().optional(),
});

const recoveryQuerySchema = dateRangeQuerySchema.extend({
  contactId: z.string().trim().optional(),
});

const expensesDetailQuerySchema = dateRangeQuerySchema.extend({
  accountCode: z.string().trim().optional(),
});

export const reportsRouter = Router();

reportsRouter.use(requireAuth);

reportsRouter.get(
  '/dashboard',
  requireAnyRoutePermission(READ_ACCESS.dashboard),
  validateZod(dateRangeQuerySchema, 'query'),
  async (req, res, next) => {
    try {
      const overview = await getDashboardOverview(
        req.auth!,
        req.validatedQuery as { fromDate?: string; toDate?: string },
      );
      res.status(200).json(overview);
    } catch (error) {
      next(error);
    }
  },
);

reportsRouter.get(
  '/trial-balance',
  requireRoutePermission('tb'),
  validateZod(dateRangeQuerySchema, 'query'),
  async (req, res, next) => {
    try {
      const { fromDate, toDate } = req.validatedQuery as { fromDate?: string; toDate?: string };
      const report = await getTrialBalanceReport(fromDate, toDate);
      res.status(200).json(report);
    } catch (error) {
      next(error);
    }
  },
);

reportsRouter.get(
  '/profit-loss',
  requireRoutePermission('profit'),
  validateZod(dateRangeQuerySchema, 'query'),
  async (req, res, next) => {
    try {
      const { fromDate, toDate } = req.validatedQuery as { fromDate?: string; toDate?: string };
      const report = await getProfitAndLossReport(fromDate, toDate);
      res.status(200).json(report);
    } catch (error) {
      next(error);
    }
  },
);

reportsRouter.get(
  '/balance-sheet',
  requireRoutePermission('bs'),
  validateZod(dateRangeQuerySchema, 'query'),
  async (req, res, next) => {
    try {
      const { fromDate, toDate } = req.validatedQuery as { fromDate?: string; toDate?: string };
      const report = await getBalanceSheetReport(fromDate, toDate);
      res.status(200).json(report);
    } catch (error) {
      next(error);
    }
  },
);

reportsRouter.get(
  '/general-ledger',
  requireRoutePermission('gl'),
  validateZod(accountLedgerQuerySchema, 'query'),
  async (req, res, next) => {
    try {
      const report = await getAccountLedgerReport(
        req.validatedQuery as { accountCode: string; fromDate?: string; toDate?: string },
      );
      res.status(200).json(report);
    } catch (error) {
      next(error);
    }
  },
);

reportsRouter.get(
  '/cash-book',
  requireRoutePermission('cashbook'),
  validateZod(accountLedgerQuerySchema, 'query'),
  async (req, res, next) => {
    try {
      const report = await getAccountLedgerReport(
        req.validatedQuery as { accountCode: string; fromDate?: string; toDate?: string },
      );
      res.status(200).json(report);
    } catch (error) {
      next(error);
    }
  },
);

reportsRouter.get(
  '/daily-transactions',
  requireRoutePermission('daily24'),
  validateZod(dailyQuerySchema, 'query'),
  async (req, res, next) => {
    try {
      const report = await getDailyTransactionsReport(
        req.validatedQuery as {
          fromDate?: string;
          toDate?: string;
          entryType?: string;
          search?: string;
          page?: number;
          pageSize?: number;
        },
      );
      res.status(200).json(report);
    } catch (error) {
      next(error);
    }
  },
);

reportsRouter.get(
  '/contact-ledger',
  requireAnyRoutePermission(['clientLedger', 'supplierLedger', 'partyLedger']),
  validateZod(contactLedgerQuerySchema, 'query'),
  async (req, res, next) => {
    try {
      const { contactId, roleScope, fromDate, toDate } = req.validatedQuery as z.infer<
        typeof contactLedgerQuerySchema
      >;
      const requiredRoute: RouteId =
        roleScope === 'client'
          ? 'clientLedger'
          : roleScope === 'supplier'
            ? 'supplierLedger'
            : 'partyLedger';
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
      const report = await getContactLedgerReport({ contactId, roleScope, fromDate, toDate });
      return res.status(200).json(report);
    } catch (error) {
      return next(error);
    }
  },
);

reportsRouter.get(
  '/contact-balances',
  requireAnyRoutePermission([
    'customerBalances24',
    'supplierBalances24',
    'partyBalances24',
    'customerList24',
    'clientLedger',
    'supplierLedger',
    'partyLedger',
  ]),
  validateZod(contactBalancesQuerySchema, 'query'),
  async (req, res, next) => {
    try {
      const query = req.validatedQuery as z.infer<typeof contactBalancesQuerySchema>;
      const actor = req.auth!;
      const allowedByScope: Record<'client' | 'supplier' | 'party', RouteId[]> = {
        client: ['customerBalances24', 'customerList24', 'clientLedger'],
        supplier: ['supplierBalances24', 'supplierLedger'],
        party: ['partyBalances24', 'partyLedger'],
      };
      if (!allowedByScope[query.roleScope].some((id) => isRouteAllowed(actor, id))) {
        await recordAudit(prisma, {
          actorUserId: actor.userId,
          actorUsername: actor.username,
          actorDisplayName: actor.displayName,
          action: 'AUTHZ_DENIED',
          entityType: 'Route',
          entityId: `contact-balances:${query.roleScope}`,
          outcome: 'DENIED',
          ipAddress: req.ip,
          requestId: extractRequestId(req) ?? undefined,
        });
        return next(forbiddenError(`You do not have permission to access ${query.roleScope} balances`));
      }
      const report = await getContactBalancesSummaryReport(query);
      return res.status(200).json(report);
    } catch (error) {
      return next(error);
    }
  },
);

reportsRouter.get(
  '/employee-ledger',
  requireRoutePermission('employeeLedger24'),
  validateZod(employeeLedgerQuerySchema, 'query'),
  async (req, res, next) => {
    try {
      const report = await getEmployeeLedgerReport(
        req.validatedQuery as { employeeId?: string; fromDate?: string; toDate?: string },
      );
      res.status(200).json(report);
    } catch (error) {
      next(error);
    }
  },
);

reportsRouter.get(
  '/stock',
  requireAnyRoutePermission(['stockReport', 'productList24']),
  validateZod(stockReportQuerySchema, 'query'),
  async (req, res, next) => {
    try {
      const report = await getStockReport(
        req.validatedQuery as { asOfDate?: string; category?: string; search?: string },
      );
      res.status(200).json(report);
    } catch (error) {
      next(error);
    }
  },
);

reportsRouter.get(
  '/product-ledger',
  requireRoutePermission('productLedger24'),
  validateZod(productLedgerQuerySchema, 'query'),
  async (req, res, next) => {
    try {
      const report = await getProductLedgerReport(
        req.validatedQuery as { productId: string; fromDate?: string; toDate?: string },
      );
      res.status(200).json(report);
    } catch (error) {
      next(error);
    }
  },
);

reportsRouter.get(
  '/sales-summary',
  requireRoutePermission('salesReport24'),
  validateZod(salesSummaryQuerySchema, 'query'),
  async (req, res, next) => {
    try {
      const report = await getSalesSummaryReport(
        req.validatedQuery as z.infer<typeof salesSummaryQuerySchema>,
      );
      res.status(200).json(forCostViewer(req.auth!, report));
    } catch (error) {
      next(error);
    }
  },
);

reportsRouter.get(
  '/purchase-summary',
  requireRoutePermission('purchaseReport24'),
  validateZod(purchaseSummaryQuerySchema, 'query'),
  async (req, res, next) => {
    try {
      const report = await getPurchaseSummaryReport(
        req.validatedQuery as z.infer<typeof purchaseSummaryQuerySchema>,
      );
      res.status(200).json(report);
    } catch (error) {
      next(error);
    }
  },
);

reportsRouter.get(
  '/recovery',
  requireRoutePermission('recovery24'),
  validateZod(recoveryQuerySchema, 'query'),
  async (req, res, next) => {
    try {
      const report = await getRecoveryReport(
        req.validatedQuery as { fromDate?: string; toDate?: string; contactId?: string },
      );
      res.status(200).json(report);
    } catch (error) {
      next(error);
    }
  },
);

const productProfitabilityQuerySchema = z.object({
  fromDate: z.string().trim().optional(),
  toDate: z.string().trim().optional(),
  category: z.string().trim().optional(),
  productId: z.string().trim().optional(),
});

reportsRouter.get(
  '/product-profitability',
  requireRoutePermission('profit'),
  validateZod(productProfitabilityQuerySchema, 'query'),
  async (req, res, next) => {
    try {
      const report = await getProductProfitabilityReport(
        req.validatedQuery as {
          fromDate?: string;
          toDate?: string;
          category?: string;
          productId?: string;
        },
      );
      res.status(200).json(report);
    } catch (error) {
      next(error);
    }
  },
);

reportsRouter.get(
  '/expenses-detail',
  requireRoutePermission('expenseDetail24'),
  validateZod(expensesDetailQuerySchema, 'query'),
  async (req, res, next) => {
    try {
      const report = await getExpensesDetailReport(
        req.validatedQuery as { fromDate?: string; toDate?: string; accountCode?: string },
      );
      res.status(200).json(report);
    } catch (error) {
      next(error);
    }
  },
);
