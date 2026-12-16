import { Router } from 'express';
import { READ_ACCESS } from '../../common/security/readAccess';
import {
  editInvoice,
  listInvoiceRevisions,
} from '../revisions/invoiceRevision.service';
import { forCostViewer } from '../../common/security/sensitiveData';
import { z } from 'zod';
import { validateZod } from '../../common/validation/zodValidate';
import {
  extractRequestId,
  requireAnyRoutePermission,
  requireAuth,
  requireRoutePermission,
} from '../../middleware/auth';
import { postSaleReturnSchema, postSaleSchema } from '../../shared';
import {
  getLastSoldRates,
  getSaleById,
  listSales,
  postSale,
  postSaleReturn,
} from './sales.service';

const listSalesQuerySchema = z.object({
  contactId: z.string().trim().optional(),
  saleType: z.enum(['retail', 'wholesale']).optional(),
  fromDate: z.string().trim().optional(),
  toDate: z.string().trim().optional(),
  search: z.string().trim().optional(),
  includeOpening: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

const idParamSchema = z.object({
  id: z.string().trim().min(1),
});

export const salesRouter = Router();

salesRouter.use(requireAuth);

salesRouter.get(
  '/',
  requireAnyRoutePermission(READ_ACCESS.sales),
  validateZod(listSalesQuerySchema, 'query'),
  async (req, res, next) => {
    try {
      const sales = await listSales(
        req.validatedQuery as {
          contactId?: string;
          saleType?: 'retail' | 'wholesale';
          fromDate?: string;
          toDate?: string;
          search?: string;
          includeOpening?: boolean;
        },
      );
      res.status(200).json({ sales: forCostViewer(req.auth!, sales) });
    } catch (error) {
      next(error);
    }
  },
);

salesRouter.get(
  '/last-rates',
  requireAnyRoutePermission(READ_ACCESS.lastSoldRates),
  async (_req, res, next) => {
    try {
      const rates = await getLastSoldRates();
      res.status(200).json({ rates });
    } catch (error) {
      next(error);
    }
  },
);

salesRouter.get(
  '/:id',
  requireAnyRoutePermission(['cashSale', 'creditSale', 'saleHistory', 'returnItem22', 'returnInvoice22']),
  validateZod(idParamSchema, 'params'),
  async (req, res, next) => {
    try {
      const sale = await getSaleById(String(req.params.id));
      res.status(200).json({ sale: forCostViewer(req.auth!, sale) });
    } catch (error) {
      next(error);
    }
  },
);

salesRouter.post(
  '/',
  requireAnyRoutePermission(['cashSale', 'creditSale']),
  validateZod(postSaleSchema),
  async (req, res, next) => {
    try {
      const result = await postSale(req.body, req.auth!, {
        requestId: extractRequestId(req) ?? undefined,
        ipAddress: req.ip,
      });
      res.status(result.statusCode).json({
        replayed: result.replayed,
        sale: forCostViewer(req.auth!, result.data),
      });
    } catch (error) {
      next(error);
    }
  },
);

salesRouter.post(
  '/returns',
  requireAnyRoutePermission(['returnItem22', 'returnInvoice22']),
  validateZod(
    postSaleReturnSchema.extend({
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'validation.invalidDate').optional(),
    }),
  ),
  async (req, res, next) => {
    try {
      const result = await postSaleReturn(req.body, req.auth!, {
        requestId: extractRequestId(req) ?? undefined,
        ipAddress: req.ip,
      });
      res.status(result.statusCode).json({
        replayed: result.replayed,
        returnEvent: forCostViewer(req.auth!, result.data),
      });
    } catch (error) {
      next(error);
    }
  },
);

salesRouter.get(
  '/:id/revisions',
  requireRoutePermission('viewInvoiceRevisionHistory'),
  validateZod(idParamSchema, 'params'),
  async (req, res, next) => {
    try {
      const revisions = await listInvoiceRevisions(String(req.params.id));
      res.status(200).json({ revisions });
    } catch (error) {
      next(error);
    }
  },
);

salesRouter.put(
  '/:id',
  requireRoutePermission('editSalesInvoice'),
  validateZod(idParamSchema, 'params'),
  validateZod(
    z.object({
      editReason: z.string().trim().min(1, 'Edit reason is required').max(240),
      expectedRevision: z.number().int().positive().optional(),
      saleType: z.enum(['Retail', 'Wholesale']).optional(),
      contactId: z.string().optional(),
      printName: z.string().trim().max(120).optional(),
      date: z.string().optional(),
      billDiscountPct: z.string().trim().optional(),
      charges: z.string().trim().default('0'),
      chargesReason: z.string().trim().max(240).optional(),
      note: z.string().trim().max(240).optional(),
      items: z
        .array(
          z.object({
            productId: z.string().min(1),
            entryUnit: z.string().min(1),
            paidQty: z.string().trim(),
            bonusQty: z.string().trim().optional().default('0'),
            ratePerEnteredUnit: z.string().trim(),
            discountPct: z.string().trim().optional().default('0'),
            discountAmount: z.string().trim().optional().default('0'),
          }),
        )
        .min(1)
        .optional(),
    }),
  ),
  async (req, res, next) => {
    try {
      const updated = await editInvoice('sale', String(req.params.id), req.body, req.auth!, {
        requestId: extractRequestId(req) ?? undefined,
        ipAddress: req.ip,
      });
      res.status(200).json({ sale: forCostViewer(req.auth!, updated) });
    } catch (error) {
      next(error);
    }
  },
);
