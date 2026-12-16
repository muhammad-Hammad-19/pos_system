import express, { Router } from 'express';
import { z } from 'zod';
import { validateZod } from '../../common/validation/zodValidate';
import { env } from '../../config/env';
import {
  extractRequestId,
  requireAuth,
  requireProtectedOwner,
  requireRoutePermission,
} from '../../middleware/auth';
import {
  createBackupSnapshot,
  ensureDailyAutomaticBackup,
  getBackupDownloadFile,
  getBackupPreferences,
  listBackupHistory,
  restoreFromBackup,
  setAutoBackupEnabled,
  validateRestoreCandidate,
} from './backup.service';

const createBackupSchema = z.object({
  type: z.enum(['Manual', 'Automatic', 'Day End', 'Before Restore']).default('Manual'),
});

const backupPrefSchema = z.object({
  autoBackupEnabled: z.boolean(),
});

const restoreValidateSchema = z.object({
  backupId: z.string().trim().min(1).optional(),
  base64Db: z.string().min(1).optional(),
  expectedChecksum: z.string().trim().min(1).optional(),
});

const restoreExecuteSchema = restoreValidateSchema.extend({
  confirmation: z.string(),
  simulateFailureStage: z.enum(['activation', 'post_validation']).optional(),
});

export const backupRouter = Router();

// A restore candidate is the whole SQLite file (base64) and legitimately exceeds the normal 1 MB body
// limit. It is parsed here, after authentication and the Owner check, never for anonymous callers.
const restoreBodyParser = express.json({ limit: '512mb' });

backupRouter.get('/history', requireAuth, requireRoutePermission('backup'), async (_req, res, next) => {
  try {
    const history = await listBackupHistory();
    res.status(200).json({ history });
  } catch (err) {
    next(err);
  }
});

backupRouter.get('/preferences', requireAuth, requireRoutePermission('backup'), async (_req, res, next) => {
  try {
    const preferences = await getBackupPreferences();
    res.status(200).json(preferences);
  } catch (err) {
    next(err);
  }
});

backupRouter.put(
  '/preferences',
  requireAuth,
  requireRoutePermission('backup'),
  validateZod(backupPrefSchema),
  async (req, res, next) => {
    try {
      const result = await setAutoBackupEnabled(req.body.autoBackupEnabled, req.auth!, {
        ipAddress: req.ip ?? null,
        requestId: extractRequestId(req),
      });
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },
);

backupRouter.post(
  '/',
  requireAuth,
  requireRoutePermission('backup'),
  validateZod(createBackupSchema),
  async (req, res, next) => {
    try {
      if (req.body.type === 'Automatic') {
        const result = await ensureDailyAutomaticBackup({
          actor: req.auth!,
          ipAddress: req.ip ?? null,
          requestId: extractRequestId(req),
        });
        res.status(result.created ? 201 : 200).json(result);
        return;
      }
      const meta = await createBackupSnapshot({
        backupType: req.body.type,
        actor: req.auth!,
        ipAddress: req.ip ?? null,
        requestId: extractRequestId(req),
      });
      res.status(201).json({ meta });
    } catch (err) {
      next(err);
    }
  },
);

backupRouter.get('/:id/download', requireAuth, requireRoutePermission('backup'), async (req, res, next) => {
  try {
    const dl = await getBackupDownloadFile(String(req.params.id));
    res.setHeader('Content-Type', 'application/x-sqlite3');
    res.setHeader('Content-Disposition', `attachment; filename="${dl.fileName}"`);
    res.setHeader('X-Backup-Checksum-Sha256', dl.checksumSha256);
    res.sendFile(dl.absPath);
  } catch (err) {
    next(err);
  }
});

backupRouter.post(
  '/restore/validate',
  requireAuth,
  requireProtectedOwner,
  restoreBodyParser,
  validateZod(restoreValidateSchema),
  async (req, res, next) => {
    try {
      const inspection = await validateRestoreCandidate(req.body, req.auth!, {
        ipAddress: req.ip ?? null,
        requestId: extractRequestId(req),
      });
      res.status(200).json({ valid: true, inspection });
    } catch (err) {
      next(err);
    }
  },
);

backupRouter.post(
  '/restore',
  requireAuth,
  requireProtectedOwner,
  restoreBodyParser,
  validateZod(restoreExecuteSchema),
  async (req, res, next) => {
    try {
      // The failure-injection hook exists only for the isolated automated suite.
      const { simulateFailureStage, ...restoreInput } = req.body as z.infer<typeof restoreExecuteSchema>;
      const result = await restoreFromBackup(
        env.NODE_ENV === 'test' ? { ...restoreInput, simulateFailureStage } : restoreInput,
        req.auth!,
        {
          ipAddress: req.ip ?? null,
          requestId: extractRequestId(req),
        },
      );
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },
);
