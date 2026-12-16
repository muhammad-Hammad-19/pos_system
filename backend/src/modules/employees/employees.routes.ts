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
import { employeeUpsertSchema } from '../../shared';
import {
  deleteEmployee,
  getEmployeeById,
  listEmployees,
  setEmployeeActive,
  upsertEmployee,
} from './employees.service';

const listEmployeesQuerySchema = z.object({
  search: z.string().trim().optional(),
  activeOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

const employeeIdParamSchema = z.object({
  id: z.string().trim().min(1),
});

const activeBodySchema = z.object({
  active: z.boolean(),
});

export const employeesRouter = Router();

employeesRouter.use(requireAuth);

employeesRouter.get(
  '/',
  requireAnyRoutePermission(READ_ACCESS.employees),
  validateZod(listEmployeesQuerySchema, 'query'),
  async (req, res, next) => {
    try {
      const query = req.validatedQuery as z.infer<typeof listEmployeesQuerySchema>;
      const employees = await listEmployees(query);
      res.status(200).json({ employees });
    } catch (err) {
      next(err);
    }
  },
);

employeesRouter.get(
  '/:id',
  requireAnyRoutePermission(['employees', 'staffPay', 'employeeLedger24', 'users']),
  validateZod(employeeIdParamSchema, 'params'),
  async (req, res, next) => {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0]! : req.params.id!;
      const employee = await getEmployeeById(id);
      res.status(200).json({ employee });
    } catch (err) {
      next(err);
    }
  },
);

employeesRouter.post(
  '/',
  requireRoutePermission('employees'),
  validateZod(employeeUpsertSchema),
  async (req, res, next) => {
    try {
      const result = await upsertEmployee(req.body, req.auth!, {
        ipAddress: req.ip ?? null,
        requestId: extractRequestId(req),
      });
      res.status(result.statusCode).json({ employee: result.employee });
    } catch (err) {
      next(err);
    }
  },
);

employeesRouter.put(
  '/:id',
  requireRoutePermission('employees'),
  validateZod(employeeIdParamSchema, 'params'),
  validateZod(employeeUpsertSchema),
  async (req, res, next) => {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0]! : req.params.id!;
      const result = await upsertEmployee({ ...req.body, id }, req.auth!, {
        ipAddress: req.ip ?? null,
        requestId: extractRequestId(req),
      });
      res.status(result.statusCode).json({ employee: result.employee });
    } catch (err) {
      next(err);
    }
  },
);

employeesRouter.patch(
  '/:id/active',
  requireRoutePermission('employees'),
  validateZod(employeeIdParamSchema, 'params'),
  validateZod(activeBodySchema),
  async (req, res, next) => {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0]! : req.params.id!;
      const employee = await setEmployeeActive(id, req.body.active, req.auth!, {
        ipAddress: req.ip ?? null,
        requestId: extractRequestId(req),
      });
      res.status(200).json({ employee });
    } catch (err) {
      next(err);
    }
  },
);

employeesRouter.delete(
  '/:id',
  requireRoutePermission('employees'),
  validateZod(employeeIdParamSchema, 'params'),
  async (req, res, next) => {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0]! : req.params.id!;
      await deleteEmployee(id, req.auth!, {
        ipAddress: req.ip ?? null,
        requestId: extractRequestId(req),
      });
      res.status(200).json({ ok: true });
    } catch (err) {
      next(err);
    }
  },
);
