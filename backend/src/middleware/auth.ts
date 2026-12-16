import { NextFunction, Request, Response } from 'express';
import { forbiddenError, unauthorizedError } from '../common/errors/AppError';
import { signAccessToken, verifyAccessToken } from '../common/security/jwt';
import { env } from '../config/env';
import { prisma } from '../lib/prisma';
import { recordAudit } from '../modules/audit/audit.service';
import { parseDurationToMs } from '../modules/auth/auth.service';
import { filterAssignablePrivileges, isRouteAllowed, type RouteId } from '../shared';

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1]?.trim() || null;
}

export function extractRequestId(req: Request): string | null {
  const raw = req.headers['x-idempotency-key'] ?? req.headers['x-request-id'];
  if (typeof raw === 'string' && raw.trim().length > 0) {
    return raw.trim();
  }
  return null;
}

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const token = extractBearerToken(req);
    if (!token) {
      next(unauthorizedError('auth.tokenRequired'));
      return;
    }

    let claims;
    try {
      claims = verifyAccessToken(token);
    } catch {
      next(unauthorizedError('auth.invalidOrExpiredToken'));
      return;
    }

    const session = await prisma.authSession.findUnique({
      where: { id: claims.jti },
      include: {
        user: {
          include: {
            permissions: {
              select: { routeId: true },
            },
          },
        },
      },
    });

    if (!session || session.userId !== claims.sub) {
      next(unauthorizedError('auth.invalidOrExpiredToken'));
      return;
    }

    if (!session.user.active) {
      next(forbiddenError('login.inactiveUser'));
      return;
    }

    const nowMs = Date.now();
    const maxAgeMs = parseDurationToMs(env.SESSION_MAX_AGE);

    if (
      session.revokedAt !== null ||
      session.expiresAt.getTime() <= nowMs ||
      session.createdAt.getTime() + maxAgeMs <= nowMs
    ) {
      next(unauthorizedError('auth.sessionExpired'));
      return;
    }

    if (
      session.tokenVersion !== session.user.tokenVersion ||
      claims.tv !== session.user.tokenVersion
    ) {
      next(unauthorizedError('auth.sessionInvalidated'));
      return;
    }

    let effectiveExpiresAt = session.expiresAt;
    const isAuthLifecyclePath =
      req.originalUrl.startsWith('/api/auth/logout') ||
      req.originalUrl.startsWith('/api/auth/refresh');

    if (!isAuthLifecyclePath) {
      const ttlMs = parseDurationToMs(env.JWT_EXPIRES_IN);
      const remainingMs = session.expiresAt.getTime() - nowMs;
      const targetExpiresMs = Math.min(nowMs + ttlMs, session.createdAt.getTime() + maxAgeMs);
      const minGainMs = Math.min(60_000, Math.floor(ttlMs / 4));

      if (remainingMs <= Math.floor(ttlMs / 2) && targetExpiresMs > session.expiresAt.getTime() + minGainMs) {
        const nextExpiresAt = new Date(targetExpiresMs);
        const updated = await prisma.authSession.updateMany({
          where: { id: session.id, userId: session.user.id, revokedAt: null },
          data: {
            expiresAt: nextExpiresAt,
            lastSeenAt: new Date(nowMs),
          },
        });
        if (updated.count > 0) {
          effectiveExpiresAt = nextExpiresAt;
          const refreshedToken = signAccessToken(
            {
              sub: session.user.id,
              jti: session.id,
              tv: session.user.tokenVersion,
              username: session.user.username,
            },
            Math.max(1, Math.floor((targetExpiresMs - nowMs) / 1000)),
          );
          res.setHeader('X-Refreshed-Token', refreshedToken);
        }
      }
    }

    const privileges = filterAssignablePrivileges(
      session.user.permissions.map((p) => p.routeId),
    );

    req.auth = {
      userId: session.user.id,
      sessionId: session.id,
      username: session.user.username,
      displayName: session.user.displayName,
      isProtectedOwner: session.user.isProtectedOwner,
      privileges,
      expiresAt: effectiveExpiresAt.toISOString(),
    };

    next();
  } catch (err) {
    next(err);
  }
}

export async function requireProtectedOwner(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.auth) {
      next(unauthorizedError('auth.tokenRequired'));
      return;
    }

    if (!req.auth.isProtectedOwner) {
      await recordAudit(prisma, {
        actorUserId: req.auth.userId,
        actorUsername: req.auth.username,
        actorDisplayName: req.auth.displayName,
        action: 'AUTHZ_DENIED',
        entityType: 'Security',
        entityId: `${req.method} ${req.originalUrl}`,
        outcome: 'DENIED',
        metadata: { reason: 'PROTECTED_OWNER_REQUIRED', method: req.method, path: req.originalUrl },
        ipAddress: req.ip ?? null,
        requestId: extractRequestId(req),
      });
      next(forbiddenError('common.accessDenied'));
      return;
    }

    next();
  } catch (err) {
    next(err);
  }
}

export function requireRoutePermission(routeId: RouteId) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.auth) {
        next(unauthorizedError('auth.tokenRequired'));
        return;
      }

      if (!isRouteAllowed(req.auth, routeId)) {
        await recordAudit(prisma, {
          actorUserId: req.auth.userId,
          actorUsername: req.auth.username,
          actorDisplayName: req.auth.displayName,
          action: 'AUTHZ_DENIED',
          entityType: 'RoutePermission',
          entityId: routeId,
          outcome: 'DENIED',
          metadata: {
            requiredRoute: routeId,
            method: req.method,
            path: req.originalUrl,
          },
          ipAddress: req.ip ?? null,
          requestId: extractRequestId(req),
        });
        next(forbiddenError('common.accessDenied'));
        return;
      }

      next();
    } catch (err) {
      next(err);
    }
  };
}

export function requireAnyRoutePermission(routeIds: ReadonlyArray<RouteId>) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.auth) {
        next(unauthorizedError('auth.tokenRequired'));
        return;
      }

      const allowed = routeIds.some((id) => isRouteAllowed(req.auth!, id));
      if (!allowed) {
        await recordAudit(prisma, {
          actorUserId: req.auth.userId,
          actorUsername: req.auth.username,
          actorDisplayName: req.auth.displayName,
          action: 'AUTHZ_DENIED',
          entityType: 'RoutePermission',
          entityId: routeIds.join(','),
          outcome: 'DENIED',
          metadata: {
            requiredAnyRoute: routeIds,
            method: req.method,
            path: req.originalUrl,
          },
          ipAddress: req.ip ?? null,
          requestId: extractRequestId(req),
        });
        next(forbiddenError('common.accessDenied'));
        return;
      }

      next();
    } catch (err) {
      next(err);
    }
  };
}
