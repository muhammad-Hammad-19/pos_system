import {
  conflictError,
  forbiddenError,
  notFoundError,
} from '../../common/errors/AppError';
import { hashPassword } from '../../common/security/password';
import {
  executeIdempotentCommand,
  type PrismaTx,
} from '../../common/transactions/transactionManager';
import { prisma } from '../../lib/prisma';
import {
  filterAssignablePrivileges,
  type DemoUser,
  type UserUpsertInput,
} from '../../shared';
import type { AuthenticatedActor } from '../../types/express';
import { recordAudit } from '../audit/audit.service';

function toPublicUser(row: {
  id: string;
  username: string;
  displayName: string;
  isProtectedOwner: boolean;
  active: boolean;
  linkedEmployeeId: string | null;
  permissions: Array<{ routeId: string }>;
}): DemoUser {
  return {
    id: row.id,
    username: row.username,
    displayName: row.displayName,
    isProtectedOwner: row.isProtectedOwner,
    active: row.active,
    privileges: filterAssignablePrivileges(row.permissions.map((p) => p.routeId)),
    linkedEmployeeId: row.linkedEmployeeId ?? undefined,
  };
}

export async function listUsers(): Promise<DemoUser[]> {
  const users = await prisma.user.findMany({
    orderBy: [{ isProtectedOwner: 'desc' }, { createdAt: 'asc' }],
    include: {
      permissions: {
        select: { routeId: true },
      },
    },
  });
  return users.map(toPublicUser);
}

export async function upsertUser(
  input: UserUpsertInput,
  actor: AuthenticatedActor,
  ctx: { ipAddress?: string | null; requestId?: string | null },
): Promise<{ statusCode: number; user: DemoUser }> {
  const editId = input.id?.trim() || undefined;
  const normalizedUsername = input.username.trim().toLowerCase();

  if (editId === 'owner' || normalizedUsername === 'owner') {
    await recordAudit(prisma, {
      actorUserId: actor.userId,
      actorUsername: actor.username,
      actorDisplayName: actor.displayName,
      action: 'AUTHZ_DENIED',
      entityType: 'User',
      entityId: editId ?? 'owner',
      outcome: 'DENIED',
      metadata: { reason: 'PROTECTED_OWNER_IMMUTABLE' },
      ipAddress: ctx.ipAddress ?? null,
      requestId: ctx.requestId ?? null,
    });
    throw forbiddenError('utilities.ownerProtected');
  }

  const passwordHash = input.password ? await hashPassword(input.password) : null;

  const execResult = await executeIdempotentCommand<DemoUser>({
    requestId: ctx.requestId ?? undefined,
    actorUserId: actor.userId,
    operation: editId ? 'users.update' : 'users.create',
    statusCode: editId ? 200 : 201,
    payload: {
      id: editId ?? null,
      displayName: input.displayName.trim(),
      username: normalizedUsername,
      active: input.active,
      linkedEmployeeId: input.linkedEmployeeId?.trim() || null,
      hasPasswordChange: Boolean(passwordHash),
    },
    handler: async (tx: PrismaTx) => {
      const dup = await tx.user.findFirst({
        where: {
          username: normalizedUsername,
          ...(editId ? { id: { not: editId } } : {}),
        },
      });
      if (dup) {
        throw conflictError('utilities.duplicateUsername');
      }

      const linkedEmployeeId = input.linkedEmployeeId?.trim() || null;

      if (editId) {
        const existing = await tx.user.findUnique({
          where: { id: editId },
          include: { permissions: { select: { routeId: true } } },
        });
        if (!existing) {
          throw notFoundError('utilities.userNotFound');
        }
        if (existing.isProtectedOwner || existing.id === 'owner') {
          throw forbiddenError('utilities.ownerProtected');
        }

        const beforePublic = toPublicUser(existing);
        const shouldInvalidateSessions =
          !input.active || Boolean(passwordHash) || existing.active !== input.active;

        const updated = await tx.user.update({
          where: { id: editId },
          data: {
            displayName: input.displayName.trim(),
            username: normalizedUsername,
            active: input.active,
            linkedEmployeeId,
            ...(passwordHash ? { passwordHash } : {}),
            ...(shouldInvalidateSessions ? { tokenVersion: { increment: 1 } } : {}),
          },
          include: { permissions: { select: { routeId: true } } },
        });

        if (shouldInvalidateSessions) {
          await tx.authSession.updateMany({
            where: { userId: updated.id, revokedAt: null },
            data: {
              revokedAt: new Date(),
              revokeReason: !input.active ? 'USER_DEACTIVATED' : 'PASSWORD_CHANGED',
            },
          });
        }

        const afterPublic = toPublicUser(updated);
        const action =
          existing.active !== updated.active ? 'USER_STATUS_CHANGED' : 'USER_UPDATED';

        await recordAudit(tx, {
          actorUserId: actor.userId,
          actorUsername: actor.username,
          actorDisplayName: actor.displayName,
          action,
          entityType: 'User',
          entityId: updated.id,
          outcome: 'SUCCESS',
          before: beforePublic,
          after: afterPublic,
          metadata: {
            passwordChanged: Boolean(passwordHash),
            sessionsRevoked: shouldInvalidateSessions,
          },
          ipAddress: ctx.ipAddress ?? null,
          requestId: ctx.requestId ?? null,
        });

        return afterPublic;
      }

      const created = await tx.user.create({
        data: {
          username: normalizedUsername,
          displayName: input.displayName.trim(),
          passwordHash: passwordHash!,
          isProtectedOwner: false,
          active: input.active,
          linkedEmployeeId,
          tokenVersion: 1,
        },
        include: { permissions: { select: { routeId: true } } },
      });

      const afterPublic = toPublicUser(created);

      await recordAudit(tx, {
        actorUserId: actor.userId,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        action: 'USER_CREATED',
        entityType: 'User',
        entityId: created.id,
        outcome: 'SUCCESS',
        after: afterPublic,
        ipAddress: ctx.ipAddress ?? null,
        requestId: ctx.requestId ?? null,
      });

      return afterPublic;
    },
  });

  return {
    statusCode: execResult.statusCode,
    user: execResult.data,
  };
}
