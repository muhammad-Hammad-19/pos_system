import { Router } from 'express';
import { validateZod } from '../../common/validation/zodValidate';
import {
  extractRequestId,
  requireAuth,
  requireRoutePermission,
} from '../../middleware/auth';
import { companyProfileSchema, languageSettingsSchema } from '../../shared';
import {
  getPublicBootstrapState,
  getWorkspaceSettings,
  updateCompanyProfile,
  updateLanguageSettings,
} from './system.service';

export const systemRouter = Router();

/**
 * @openapi
 * /api/system/bootstrap:
 *   get:
 *     summary: Return public pre-login workspace language/timezone/branding settings and setup flag
 *     responses:
 *       200:
 *         description: Public bootstrap payload
 */
systemRouter.get('/bootstrap', async (_req, res, next) => {
  try {
    const payload = await getPublicBootstrapState();
    res.status(200).json(payload);
  } catch (err) {
    next(err);
  }
});

/**
 * @openapi
 * /api/system/settings:
 *   get:
 *     summary: Return authenticated workspace settings
 *     responses:
 *       200:
 *         description: Workspace settings
 */
systemRouter.get('/settings', requireAuth, async (_req, res, next) => {
  try {
    const settings = await getWorkspaceSettings();
    res.status(200).json({ settings });
  } catch (err) {
    next(err);
  }
});

/**
 * @openapi
 * /api/system/language:
 *   put:
 *     summary: Update application language and timezone (requires 'language' permission)
 *     responses:
 *       200:
 *         description: Updated workspace settings
 */
systemRouter.put(
  '/language',
  requireAuth,
  requireRoutePermission('language'),
  validateZod(languageSettingsSchema),
  async (req, res, next) => {
    try {
      const settings = await updateLanguageSettings(req.body, req.auth!, {
        ipAddress: req.ip ?? null,
        requestId: extractRequestId(req),
      });
      res.status(200).json({ settings });
    } catch (err) {
      next(err);
    }
  },
);

/**
 * @openapi
 * /api/system/company:
 *   put:
 *     summary: Update Company Profile details and logo (requires 'company' permission)
 *     responses:
 *       200:
 *         description: Updated workspace settings
 */
systemRouter.put(
  '/company',
  requireAuth,
  requireRoutePermission('company'),
  validateZod(companyProfileSchema),
  async (req, res, next) => {
    try {
      const settings = await updateCompanyProfile(req.body, req.auth!, {
        ipAddress: req.ip ?? null,
        requestId: extractRequestId(req),
      });
      res.status(200).json({ settings });
    } catch (err) {
      next(err);
    }
  },
);
