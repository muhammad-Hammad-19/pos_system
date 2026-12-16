import { Prisma } from '@prisma/client';
import crypto from 'node:crypto';
import {
  conflictError,
  forbiddenError,
  unauthorizedError,
  validationError,
} from '../../common/errors/AppError';
import { signAccessToken } from '../../common/security/jwt';
import {
  hashPassword,
  verifyDummyPassword,
  verifyPassword,
} from '../../common/security/password';
import { runInTransaction } from '../../common/transactions/transactionManager';
import { env } from '../../config/env';
import { ensureSystemInitialized, prisma } from '../../lib/prisma';
import {
  filterAssignablePrivileges,
  isRouteAllowed,
  type AuthSession,
  type ChangePasswordInput,
  type DemoUser,
  type LoginInput,
  type RouteId,
} from '../../shared';
import { recordAudit } from '../audit/audit.service';
import type { SetupOwnerInput } from './auth.schemas';

export interface LoginResult {
  token: string;
  sessionId: string;
  expiresAt: string;
  user: AuthSession;
}

export function parseDurationToMs(duration: string): number {
  const trimmed = duration.trim();
  if (/^\d+$/.test(trimmed)) {
    return Number(trimmed) * 1000;
  }
  const match = /^(\d+)\s*(ms|s|m|h|d)$/i.exec(trimmed);
  if (!match) {
    return 8 * 60 * 60 * 1000;
  }
  const amount = Number(match[1]);
  const unit = match[2]!.toLowerCase();
  const multipliers: Record<string, number> = {
    ms: 1,
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
  };
  return amount * (multipliers[unit] ?? 3600 * 1000);
}

export async function getSetupStatus(): Promise<{
  initialized: boolean;
  requiresOwnerSetup: boolean;
}> {
  const ownerCount = await prisma.user.count({
    where: { isProtectedOwner: true, active: true },
  });
  const initialized = ownerCount > 0;
  return {
    initialized,
    requiresOwnerSetup: !initialized,
  };
}

export async function setupOwner(
  input: SetupOwnerInput,
  ctx: { ipAddress?: string | null; requestId?: string | null },
): Promise<{ initialized: true; user: DemoUser }> {
  await ensureSystemInitialized(prisma);

  const normalizedUsername = input.username.trim().toLowerCase();
  const passwordHash = await hashPassword(input.password);

  try {
    const createdOwner = await runInTransaction(async (tx) => {
      const existingOwner = await tx.user.findFirst({
        where: { isProtectedOwner: true },
      });
      const config = await tx.workspaceConfig.findUnique({
        where: { id: 'ws_default' },
      });

      if (existingOwner || config?.isOwnerInitialized) {
        await recordAudit(tx, {
          actorUserId: null,
          actorUsername: normalizedUsername,
          actorDisplayName: input.displayName.trim(),
          action: 'OWNER_SETUP',
          entityType: 'User',
          entityId: existingOwner?.id ?? 'owner',
          outcome: 'FAILURE',
          metadata: { reason: 'ALREADY_INITIALIZED' },
          ipAddress: ctx.ipAddress ?? null,
          requestId: ctx.requestId ?? null,
        });
        throw conflictError('auth.ownerAlreadyInitialized');
      }

      const usernameConflict = await tx.user.findUnique({
        where: { username: normalizedUsername },
      });
      if (usernameConflict) {
        throw conflictError('utilities.duplicateUsername');
      }

      const user = await tx.user.create({
        data: {
          id: 'owner',
          username: normalizedUsername,
          displayName: input.displayName.trim(),
          passwordHash,
          isProtectedOwner: true,
          active: true,
          tokenVersion: 1,
        },
      });

      await tx.workspaceConfig.update({
        where: { id: 'ws_default' },
        data: { isOwnerInitialized: true },
      });

      const publicOwner: DemoUser = {
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        isProtectedOwner: true,
        active: true,
        privileges: [],
        linkedEmployeeId: undefined,
      };

      await recordAudit(tx, {
        actorUserId: user.id,
        actorUsername: user.username,
        actorDisplayName: user.displayName,
        action: 'OWNER_SETUP',
        entityType: 'User',
        entityId: user.id,
        outcome: 'SUCCESS',
        after: publicOwner,
        ipAddress: ctx.ipAddress ?? null,
        requestId: ctx.requestId ?? null,
      });

      return publicOwner;
    });

    return {
      initialized: true,
      user: createdOwner,
    };
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw conflictError('auth.ownerAlreadyInitialized');
    }
    throw err;
  }
}

export async function loginWithPassword(
  input: LoginInput,
  ctx: { ipAddress?: string | null; requestId?: string | null },
): Promise<LoginResult> {
  const normalizedUsername = input.username.trim().toLowerCase();

  const user = await prisma.user.findUnique({
    where: { username: normalizedUsername },
    include: {
      permissions: {
        select: { routeId: true },
      },
    },
  });

  if (!user) {
    await verifyDummyPassword(input.password);
    await recordAudit(prisma, {
      actorUserId: null,
      actorUsername: normalizedUsername || 'unknown',
      actorDisplayName: 'Unknown',
      action: 'AUTH_LOGIN_FAILED',
      entityType: 'AuthSession',
      entityId: null,
      outcome: 'FAILURE',
      metadata: { reason: 'INVALID_CREDENTIALS' },
      ipAddress: ctx.ipAddress ?? null,
      requestId: ctx.requestId ?? null,
    });
    throw unauthorizedError('login.invalidCredentials');
  }

  const passwordValid = await verifyPassword(input.password, user.passwordHash);
  if (!passwordValid) {
    await recordAudit(prisma, {
      actorUserId: user.id,
      actorUsername: user.username,
      actorDisplayName: user.displayName,
      action: 'AUTH_LOGIN_FAILED',
      entityType: 'AuthSession',
      entityId: null,
      outcome: 'FAILURE',
      metadata: { reason: 'INVALID_CREDENTIALS' },
      ipAddress: ctx.ipAddress ?? null,
      requestId: ctx.requestId ?? null,
    });
    throw unauthorizedError('login.invalidCredentials');
  }

  if (!user.active) {
    await recordAudit(prisma, {
      actorUserId: user.id,
      actorUsername: user.username,
      actorDisplayName: user.displayName,
      action: 'AUTH_LOGIN_FAILED',
      entityType: 'AuthSession',
      entityId: null,
      outcome: 'DENIED',
      metadata: { reason: 'INACTIVE_ACCOUNT' },
      ipAddress: ctx.ipAddress ?? null,
      requestId: ctx.requestId ?? null,
    });
    throw forbiddenError('login.inactiveUser');
  }

  const sessionId = crypto.randomUUID();
  const nowMs = Date.now();
  const ttlMs = parseDurationToMs(env.JWT_EXPIRES_IN);
  const maxAgeMs = parseDurationToMs(env.SESSION_MAX_AGE);
  const effectiveTtlMs = Math.max(1000, Math.min(ttlMs, maxAgeMs));
  const expiresAt = new Date(nowMs + effectiveTtlMs);

  await runInTransaction(async (tx) => {
    await tx.authSession.create({
      data: {
        id: sessionId,
        userId: user.id,
        tokenVersion: user.tokenVersion,
        expiresAt,
      },
    });

    await recordAudit(tx, {
      actorUserId: user.id,
      actorUsername: user.username,
      actorDisplayName: user.displayName,
      action: 'AUTH_LOGIN_SUCCESS',
      entityType: 'AuthSession',
      entityId: sessionId,
      outcome: 'SUCCESS',
      metadata: { expiresAt: expiresAt.toISOString() },
      ipAddress: ctx.ipAddress ?? null,
      requestId: ctx.requestId ?? null,
    });
  });

  const token = signAccessToken(
    {
      sub: user.id,
      jti: sessionId,
      tv: user.tokenVersion,
      username: user.username,
    },
    Math.max(1, Math.floor(effectiveTtlMs / 1000)),
  );

  const privileges = filterAssignablePrivileges(user.permissions.map((p) => p.routeId));

  return {
    token,
    sessionId,
    expiresAt: expiresAt.toISOString(),
    user: {
      userId: user.id,
      username: user.username,
      displayName: user.displayName,
      isProtectedOwner: user.isProtectedOwner,
      privileges,
      loggedInAt: new Date().toISOString(),
    },
  };
}

export async function refreshActiveSession(ctx: {
  sessionId: string;
  userId: string;
  ipAddress?: string | null;
  requestId?: string | null;
}): Promise<LoginResult> {
  const session = await prisma.authSession.findUnique({
    where: { id: ctx.sessionId },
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

  const nowMs = Date.now();
  const maxAgeMs = parseDurationToMs(env.SESSION_MAX_AGE);
  const ttlMs = parseDurationToMs(env.JWT_EXPIRES_IN);

  if (!session || session.userId !== ctx.userId) {
    throw unauthorizedError('auth.invalidOrExpiredToken');
  }
  if (!session.user.active) {
    throw forbiddenError('login.inactiveUser');
  }
  if (
    session.revokedAt !== null ||
    session.expiresAt.getTime() <= nowMs ||
    session.createdAt.getTime() + maxAgeMs <= nowMs
  ) {
    throw unauthorizedError('auth.sessionExpired');
  }
  if (session.tokenVersion !== session.user.tokenVersion) {
    throw unauthorizedError('auth.sessionInvalidated');
  }

  const targetExpiresMs = Math.min(nowMs + ttlMs, session.createdAt.getTime() + maxAgeMs);
  const expiresAt = new Date(targetExpiresMs);

  const updated = await prisma.authSession.updateMany({
    where: { id: session.id, userId: session.userId, revokedAt: null },
    data: {
      expiresAt,
      lastSeenAt: new Date(nowMs),
    },
  });
  if (updated.count === 0) {
    throw unauthorizedError('auth.sessionExpired');
  }

  const token = signAccessToken(
    {
      sub: session.user.id,
      jti: session.id,
      tv: session.user.tokenVersion,
      username: session.user.username,
    },
    Math.max(1, Math.floor((targetExpiresMs - nowMs) / 1000)),
  );
  const privileges = filterAssignablePrivileges(session.user.permissions.map((p) => p.routeId));

  return {
    token,
    sessionId: session.id,
    expiresAt: expiresAt.toISOString(),
    user: {
      userId: session.user.id,
      username: session.user.username,
      displayName: session.user.displayName,
      isProtectedOwner: session.user.isProtectedOwner,
      privileges,
      loggedInAt: session.createdAt.toISOString(),
    },
  };
}

export async function logoutSession(ctx: {
  sessionId: string;
  userId: string;
  username: string;
  displayName: string;
  ipAddress?: string | null;
  requestId?: string | null;
}): Promise<void> {
  await runInTransaction(async (tx) => {
    await tx.authSession.updateMany({
      where: { id: ctx.sessionId, userId: ctx.userId, revokedAt: null },
      data: {
        revokedAt: new Date(),
        revokeReason: 'LOGOUT',
      },
    });

    await recordAudit(tx, {
      actorUserId: ctx.userId,
      actorUsername: ctx.username,
      actorDisplayName: ctx.displayName,
      action: 'AUTH_LOGOUT',
      entityType: 'AuthSession',
      entityId: ctx.sessionId,
      outcome: 'SUCCESS',
      ipAddress: ctx.ipAddress ?? null,
      requestId: ctx.requestId ?? null,
    });
  });
}

export function checkRoutePermissionForActor(
  actor: { isProtectedOwner: boolean; privileges: RouteId[] },
  routeId: RouteId,
): { allowed: boolean; reason?: string } {
  const allowed = isRouteAllowed(actor, routeId);
  return {
    allowed,
    reason: allowed ? undefined : 'FORBIDDEN',
  };
}

export async function changeOwnPassword(
  input: ChangePasswordInput,
  ctx: {
    userId: string;
    ipAddress?: string | null;
    requestId?: string | null;
  },
): Promise<LoginResult> {
  const user = await prisma.user.findUnique({
    where: { id: ctx.userId },
    include: {
      permissions: {
        select: { routeId: true },
      },
    },
  });

  if (!user || !user.active) {
    throw unauthorizedError('auth.invalidOrExpiredToken');
  }

  const currentValid = await verifyPassword(input.currentPassword, user.passwordHash);
  if (!currentValid) {
    await recordAudit(prisma, {
      actorUserId: user.id,
      actorUsername: user.username,
      actorDisplayName: user.displayName,
      action: 'AUTH_PASSWORD_CHANGE_FAILED',
      entityType: 'User',
      entityId: user.id,
      outcome: 'FAILURE',
      metadata: { reason: 'INVALID_CURRENT_PASSWORD' },
      ipAddress: ctx.ipAddress ?? null,
      requestId: ctx.requestId ?? null,
    });
    throw unauthorizedError('auth.currentPasswordInvalid');
  }

  if (input.currentPassword === input.newPassword) {
    throw validationError('auth.newPasswordMustDiffer');
  }

  const nextHash = await hashPassword(input.newPassword);
  const newSessionId = crypto.randomUUID();
  const nowMs = Date.now();
  const ttlMs = parseDurationToMs(env.JWT_EXPIRES_IN);
  const maxAgeMs = parseDurationToMs(env.SESSION_MAX_AGE);
  const effectiveTtlMs = Math.max(1000, Math.min(ttlMs, maxAgeMs));
  const expiresAt = new Date(nowMs + effectiveTtlMs);

  const updatedUser = await runInTransaction(async (tx) => {
    const updated = await tx.user.update({
      where: { id: user.id },
      data: {
        passwordHash: nextHash,
        tokenVersion: { increment: 1 },
      },
      include: {
        permissions: {
          select: { routeId: true },
        },
      },
    });

    await tx.authSession.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: {
        revokedAt: new Date(nowMs),
        revokeReason: 'PASSWORD_CHANGED',
      },
    });

    await tx.authSession.create({
      data: {
        id: newSessionId,
        userId: updated.id,
        tokenVersion: updated.tokenVersion,
        expiresAt,
      },
    });

    await recordAudit(tx, {
      actorUserId: updated.id,
      actorUsername: updated.username,
      actorDisplayName: updated.displayName,
      action: 'AUTH_PASSWORD_CHANGED',
      entityType: 'User',
      entityId: updated.id,
      outcome: 'SUCCESS',
      metadata: { sessionId: newSessionId },
      ipAddress: ctx.ipAddress ?? null,
      requestId: ctx.requestId ?? null,
    });

    return updated;
  });

  const token = signAccessToken(
    {
      sub: updatedUser.id,
      jti: newSessionId,
      tv: updatedUser.tokenVersion,
      username: updatedUser.username,
    },
    Math.max(1, Math.floor(effectiveTtlMs / 1000)),
  );
  const privileges = filterAssignablePrivileges(updatedUser.permissions.map((p) => p.routeId));

  return {
    token,
    sessionId: newSessionId,
    expiresAt: expiresAt.toISOString(),
    user: {
      userId: updatedUser.id,
      username: updatedUser.username,
      displayName: updatedUser.displayName,
      isProtectedOwner: updatedUser.isProtectedOwner,
      privileges,
      loggedInAt: new Date(nowMs).toISOString(),
    },
  };
}
