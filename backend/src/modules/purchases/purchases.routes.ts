import { Router } from 'express';
import { READ_ACCESS } from '../../common/security/readAccess';
import {
  editInvoice,
  listInvoiceRevisions,
} from '../revisions/invoiceRevision.service';
import { z } from 'zod';
import { validateZod } from '../../common/validation/zodValidate';
import {
  extractRequestId,
  requireAnyRoutePermission,
  requireAuth,
  requireRoutePermission,
} from '../../middleware/auth';
import { postPurchaseReturnSchema, postPurchaseSchema } from '../../shared';
import {
  getPurchaseById,
  getSupplierPurchaseReferences,
  listPurchases,
  postPurchase,
  postPurchaseReturn,
} from './purchases.service';

const listPurchasesQuerySchema = z.object({
  contactId: z.string().trim().optional(),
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

const supplierIdParamSchema = z.object({
  contactId: z.string().trim().min(1),
});

export const purchasesRouter = Router();

purchasesRouter.use(requireAuth);

purchasesRouter.get(
  '/',
  requireAnyRoutePermission(READ_ACCESS.purchases),
  validateZod(listPurchasesQuerySchema, 'query'),
  async (req, res, next) => {
    try {
      const purchases = await listPurchases(
        req.validatedQuery as {
          contactId?: string;
          fromDate?: string;
          toDate?: string;
          search?: string;
          includeOpening?: boolean;
        },
      );
      res.status(200).json({ purchases });
    } catch (error) {
      next(error);
    }
  },
);

purchasesRouter.get(
  '/supplier-refs/:contactId',
  requireRoutePermission('purchase'),
  validateZod(supplierIdParamSchema, 'params'),
  async (req, res, next) => {
    try {
      const refs = await getSupplierPurchaseReferences(String(req.params.contactId));
      res.status(200).json(refs);
    } catch (error) {
      next(error);
    }
  },
);

purchasesRouter.get(
  '/:id',
  requireAnyRoutePermission(['purchase', 'purchaseHistory', 'purchaseReturns']),
  validateZod(idParamSchema, 'params'),
  async (req, res, next) => {
    try {
      const purchase = await getPurchaseById(String(req.params.id));
      res.status(200).json({ purchase });
    } catch (error) {
      next(error);
    }
  },
);

purchasesRouter.post(
  '/',
  requireRoutePermission('purchase'),
  validateZod(postPurchaseSchema),
  async (req, res, next) => {
    try {
      const result = await postPurchase(req.body, req.auth!, {
        requestId: extractRequestId(req) ?? undefined,
        ipAddress: req.ip,
      });
      res.status(result.statusCode).json({
        replayed: result.replayed,
        purchase: result.data,
      });
    } catch (error) {
      next(error);
    }
  },
);

purchasesRouter.post(
  '/returns',
  requireRoutePermission('purchaseReturns'),
  validateZod(postPurchaseReturnSchema),
  async (req, res, next) => {
    try {
      const result = await postPurchaseReturn(req.body, req.auth!, {
        requestId: extractRequestId(req) ?? undefined,
        ipAddress: req.ip,
      });
      res.status(result.statusCode).json({
        replayed: result.replayed,
        returnEvent: result.data,
      });
    } catch (error) {
      next(error);
    }
  },
);

purchasesRouter.get(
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

purchasesRouter.put(
  '/:id',
  requireRoutePermission('editPurchaseInvoice'),
  validateZod(idParamSchema, 'params'),
  validateZod(
    z.object({
      editReason: z.string().trim().min(1, 'Edit reason is required').max(240),
      expectedRevision: z.number().int().positive().optional(),
      contactId: z.string().min(1).optional(),
      supplierRef: z.string().trim().max(60).optional(),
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
      const updated = await editInvoice('purchase', String(req.params.id), req.body, req.auth!, {
        requestId: extractRequestId(req) ?? undefined,
        ipAddress: req.ip,
      });
      res.status(200).json({ purchase: updated });
    } catch (error) {
      next(error);
    }
  },
);
