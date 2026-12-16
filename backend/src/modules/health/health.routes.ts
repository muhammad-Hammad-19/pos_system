import { Request, Response, Router } from 'express';
import fs from 'fs';
import path from 'path';
import { BACKEND_ROOT, env } from '../../config/env';
import { logger } from '../../lib/logger';
import { checkDatabaseHealth } from '../../lib/prisma';

function getAppVersion(): string {
  try {
    const pkgPath = path.join(BACKEND_ROOT, 'package.json');
    const raw = fs.readFileSync(pkgPath, 'utf-8');
    const pkg = JSON.parse(raw) as { version?: string };
    return pkg.version ?? '1.0.0';
  } catch {
    return '1.0.0';
  }
}

export const healthRouter = Router();

/**
 * @openapi
 * /api/health:
 *   get:
 *     summary: Health check endpoint
 *     description: Checks application status, SQLite connectivity, and owner setup readiness.
 *     responses:
 *       200:
 *         description: Service and database are healthy
 *       503:
 *         description: Database is unavailable
 */
healthRouter.get('/', async (_req: Request, res: Response) => {
  const version = getAppVersion();
  const timestamp = new Date().toISOString();
  try {
    const health = await checkDatabaseHealth();
    res.status(200).json({
      status: 'ok',
      db: 'up',
      initialized: health.initialized,
      version,
      environment: env.NODE_ENV,
      timestamp,
    });
  } catch (err) {
    logger.error(
      { err: err instanceof Error ? err.message : 'Database check failed' },
      'Health check database query failed',
    );
    res.status(503).json({
      status: 'error',
      db: 'down',
      initialized: false,
      version,
      environment: env.NODE_ENV,
      timestamp,
    });
  }
});
