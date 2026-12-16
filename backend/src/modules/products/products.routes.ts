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
import { productUpsertSchema } from '../../shared';
import {
  bulkImportProducts,
  bulkImportRowSchema,
  deleteProduct,
  getProductById,
  listProducts,
  setProductActive,
  updateProductPackageSizes,
  upsertProduct,
} from './products.service';

const listProductsQuerySchema = z.object({
  search: z.string().trim().optional(),
  category: z.string().trim().optional(),
  activeOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

const productIdParamSchema = z.object({
  id: z.string().trim().min(1),
});

const activeBodySchema = z.object({
  active: z.boolean(),
});

const packRatiosBodySchema = z.object({
  packRatios: z.record(z.string(), z.number().int().positive()),
});

const bulkImportBodySchema = z.object({
  rows: z.array(bulkImportRowSchema).min(1).max(1000),
  openingDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format')
    .optional(),
});

export const productsRouter = Router();

productsRouter.use(requireAuth);

productsRouter.get(
  '/',
  requireAnyRoutePermission(READ_ACCESS.products),
  validateZod(listProductsQuerySchema, 'query'),
  async (req, res, next) => {
    try {
      const { search, category, activeOnly } = req.validatedQuery as {
        search?: string;
        category?: string;
        activeOnly?: boolean;
      };
      const products = await listProducts({ search, category, activeOnly });
      res.status(200).json({ products });
    } catch (error) {
      next(error);
    }
  },
);

productsRouter.post(
  '/bulk-import',
  requireRoutePermission('products'),
  validateZod(bulkImportBodySchema),
  async (req, res, next) => {
    try {
      const result = await bulkImportProducts(
        req.body.rows,
        req.body.openingDate,
        req.auth!,
        {
          requestId: extractRequestId(req) ?? undefined,
          ipAddress: req.ip,
        },
      );
      res.status(result.statusCode).json({
        replayed: result.replayed,
        ...result.data,
      });
    } catch (error) {
      next(error);
    }
  },
);

productsRouter.get(
  '/:id',
  requireAnyRoutePermission(['products', 'openStock']),
  validateZod(productIdParamSchema, 'params'),
  async (req, res, next) => {
    try {
      const product = await getProductById(String(req.params.id));
      res.status(200).json({ product });
    } catch (error) {
      next(error);
    }
  },
);

productsRouter.post(
  '/',
  requireRoutePermission('products'),
  validateZod(productUpsertSchema),
  async (req, res, next) => {
    try {
      const result = await upsertProduct(req.body, req.auth!, {
        requestId: extractRequestId(req) ?? undefined,
        ipAddress: req.ip,
      });
      res.status(result.statusCode).json({
        replayed: result.replayed,
        product: result.data,
      });
    } catch (error) {
      next(error);
    }
  },
);

productsRouter.put(
  '/:id',
  requireRoutePermission('products'),
  validateZod(productIdParamSchema, 'params'),
  validateZod(productUpsertSchema),
  async (req, res, next) => {
    try {
      const result = await upsertProduct({ ...req.body, id: req.params.id }, req.auth!, {
        requestId: extractRequestId(req) ?? undefined,
        ipAddress: req.ip,
      });
      res.status(result.statusCode).json({
        replayed: result.replayed,
        product: result.data,
      });
    } catch (error) {
      next(error);
    }
  },
);

productsRouter.patch(
  '/:id/package-sizes',
  requireRoutePermission('products'),
  validateZod(productIdParamSchema, 'params'),
  validateZod(packRatiosBodySchema),
  async (req, res, next) => {
    try {
      const result = await updateProductPackageSizes(
        String(req.params.id),
        req.body.packRatios,
        req.auth!,
        {
          requestId: extractRequestId(req) ?? undefined,
          ipAddress: req.ip,
        },
      );
      res.status(result.statusCode).json({
        replayed: result.replayed,
        product: result.data,
      });
    } catch (error) {
      next(error);
    }
  },
);

productsRouter.patch(
  '/:id/active',
  requireRoutePermission('products'),
  validateZod(productIdParamSchema, 'params'),
  validateZod(activeBodySchema),
  async (req, res, next) => {
    try {
      const result = await setProductActive(String(req.params.id), req.body.active, req.auth!, {
        requestId: extractRequestId(req) ?? undefined,
        ipAddress: req.ip,
      });
      res.status(result.statusCode).json({
        replayed: result.replayed,
        product: result.data,
      });
    } catch (error) {
      next(error);
    }
  },
);

productsRouter.delete(
  '/:id',
  requireRoutePermission('products'),
  validateZod(productIdParamSchema, 'params'),
  async (req, res, next) => {
    try {
      const result = await deleteProduct(String(req.params.id), req.auth!, {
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
