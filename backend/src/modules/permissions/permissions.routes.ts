import { Router } from 'express';
import { requireAuth, requireProtectedOwner } from '../../middleware/auth';
import { getPermissionsCatalog } from './permissions.service';

export const permissionsRouter = Router();

permissionsRouter.use(requireAuth, requireProtectedOwner);

/**
 * @openapi
 * /api/permissions/catalog:
 *   get:
 *     summary: Return assignable route permissions and protected owner-only routes
 *     responses:
 *       200:
 *         description: Permissions catalog
 */
permissionsRouter.get('/catalog', (_req, res) => {
  res.status(200).json(getPermissionsCatalog());
});
