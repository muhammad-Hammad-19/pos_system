import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { rateLimitError } from '../../common/errors/AppError';
import { validateZod } from '../../common/validation/zodValidate';
import { extractRequestId, requireAuth } from '../../middleware/auth';
import { changePasswordSchema, loginSchema } from '../../shared';
import { checkRouteSchema, setupOwnerSchema } from './auth.schemas';
import {
  changeOwnPassword,
  checkRoutePermissionForActor,
  getSetupStatus,
  loginWithPassword,
  logoutSession,
  refreshActiveSession,
  setupOwner,
} from './auth.service';

export interface AuthRouterOptions {
  loginRateLimitWindowMs: number;
  loginRateLimitMax: number;
}

export function createAuthRouter(options: AuthRouterOptions): Router {
  const router = Router();

  const loginLimiter = rateLimit({
    windowMs: options.loginRateLimitWindowMs,
    max: options.loginRateLimitMax,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, _res, next) => {
      next(rateLimitError('auth.tooManyAttempts'));
    },
  });

  /**
   * @openapi
   * /api/auth/setup-status:
   *   get:
   *     summary: Check whether initial protected owner setup has been completed
   *     responses:
   *       200:
   *         description: Setup status
   */
  router.get('/setup-status', async (_req, res, next) => {
    try {
      const status = await getSetupStatus();
      res.status(200).json(status);
    } catch (err) {
      next(err);
    }
  });

  /**
   * @openapi
   * /api/auth/setup-owner:
   *   post:
   *     summary: Provision first-run protected owner account when workspace is uninitialized
   *     responses:
   *       201:
   *         description: Owner provisioned
   *       409:
   *         description: Owner already initialized
   */
  router.post('/setup-owner', validateZod(setupOwnerSchema), async (req, res, next) => {
    try {
      const result = await setupOwner(req.body, {
        ipAddress: req.ip ?? null,
        requestId: extractRequestId(req),
      });
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  /**
   * @openapi
   * /api/auth/login:
   *   post:
   *     summary: Authenticate user with username and password
   *     responses:
   *       200:
   *         description: Authenticated JWT session
   *       401:
   *         description: Invalid credentials
   *       403:
   *         description: Inactive account
   *       429:
   *         description: Rate limit exceeded
   */
  router.post('/login', loginLimiter, validateZod(loginSchema), async (req, res, next) => {
    try {
      const result = await loginWithPassword(req.body, {
        ipAddress: req.ip ?? null,
        requestId: extractRequestId(req),
      });
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  /**
   * @openapi
   * /api/auth/me:
   *   get:
   *     summary: Return current authenticated user and privileges
   *     responses:
   *       200:
   *         description: Current authenticated actor
   */
  router.get('/me', requireAuth, (req, res) => {
    const auth = req.auth!;
    res.status(200).json({
      user: {
        userId: auth.userId,
        username: auth.username,
        displayName: auth.displayName,
        isProtectedOwner: auth.isProtectedOwner,
        privileges: auth.privileges,
      },
      sessionId: auth.sessionId,
      expiresAt: auth.expiresAt,
    });
  });

  /**
   * @openapi
   * /api/auth/refresh:
   *   post:
   *     summary: Slide active session expiration forward (within absolute max age) and issue a fresh token
   *     responses:
   *       200:
   *         description: Refreshed JWT session
   *       401:
   *         description: Session expired or revoked
   */
  router.post('/refresh', requireAuth, async (req, res, next) => {
    try {
      const auth = req.auth!;
      const result = await refreshActiveSession({
        sessionId: auth.sessionId,
        userId: auth.userId,
        ipAddress: req.ip ?? null,
        requestId: extractRequestId(req),
      });
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  /**
   * @openapi
   * /api/auth/logout:
   *   post:
   *     summary: Revoke current JWT session
   *     responses:
   *       200:
   *         description: Session revoked
   */
  router.post('/logout', requireAuth, async (req, res, next) => {
    try {
      const auth = req.auth!;
      await logoutSession({
        sessionId: auth.sessionId,
        userId: auth.userId,
        username: auth.username,
        displayName: auth.displayName,
        ipAddress: req.ip ?? null,
        requestId: extractRequestId(req),
      });
      res.status(200).json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  /**
   * @openapi
   * /api/auth/check-route:
   *   post:
   *     summary: Verify whether authenticated actor is allowed to access a routeId
   *     responses:
   *       200:
   *         description: Route authorization decision
   */
  router.post(
    '/check-route',
    requireAuth,
    validateZod(checkRouteSchema),
    (req, res) => {
      const auth = req.auth!;
      const result = checkRoutePermissionForActor(auth, req.body.routeId);
      res.status(200).json(result);
    },
  );

  router.post(
    '/change-password',
    requireAuth,
    validateZod(changePasswordSchema),
    async (req, res, next) => {
      try {
        const auth = req.auth!;
        const result = await changeOwnPassword(req.body, {
          userId: auth.userId,
          ipAddress: req.ip ?? null,
          requestId: extractRequestId(req),
        });
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
