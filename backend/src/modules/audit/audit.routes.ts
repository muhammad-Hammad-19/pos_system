import { Router } from 'express';
import { z } from 'zod';
import { validateZod } from '../../common/validation/zodValidate';
import { requireAuth, requireProtectedOwner } from '../../middleware/auth';
import { listAuditLogs, type AuditListQuery } from './audit.service';

const auditQuerySchema = z.object({
  action: z.string().trim().min(1).optional(),
  entityType: z.string().trim().min(1).optional(),
  outcome: z.enum(['SUCCESS', 'FAILURE', 'DENIED']).optional(),
  actorUserId: z.string().trim().min(1).optional(),
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'validation.invalidDate')
    .optional(),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'validation.invalidDate')
    .optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const auditRouter = Router();

auditRouter.use(requireAuth, requireProtectedOwner);

/**
 * @openapi
 * /api/audit:
 *   get:
 *     summary: Query append-only security and operation audit logs (protected owner only)
 *     responses:
 *       200:
 *         description: Paginated audit records
 */
auditRouter.get('/', validateZod(auditQuerySchema, 'query'), async (req, res, next) => {
  try {
    const query = req.validatedQuery as AuditListQuery;
    const result = await listAuditLogs(query);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
});
