import { Router } from 'express';
import { validateZod } from '../../common/validation/zodValidate';
import {
  extractRequestId,
  requireAuth,
  requireRoutePermission,
} from '../../middleware/auth';
import { unitSettingsSchema } from '../../shared';
import { getUnitSettings, updateUnitSettings } from './units.service';

export const unitsRouter = Router();

unitsRouter.use(requireAuth);

unitsRouter.get(
  '/',
  async (_req, res, next) => {
    try {
      const settings = await getUnitSettings();
      res.status(200).json({ settings });
    } catch (error) {
      next(error);
    }
  },
);

unitsRouter.put(
  '/',
  requireRoutePermission('units'),
  validateZod(unitSettingsSchema),
  async (req, res, next) => {
    try {
      const result = await updateUnitSettings(req.body, req.auth!, {
        requestId: extractRequestId(req) ?? undefined,
        ipAddress: req.ip,
      });
      res.status(result.statusCode).json({
        replayed: result.replayed,
        settings: result.data,
      });
    } catch (error) {
      next(error);
    }
  },
);
