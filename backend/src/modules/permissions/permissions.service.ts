import {
  forbiddenError,
  notFoundError,
  validationError,
} from '../../common/errors/AppError';
import {
  executeIdempotentCommand,
  type PrismaTx,
} from '../../common/transactions/transactionManager';
import { prisma } from '../../lib/prisma';
import {
  ASSIGNABLE_PERMISSION_GROUPS,
  ASSIGNABLE_PERMISSION_IDS,
  ASSIGNABLE_PERMISSION_SET,
  filterAssignablePrivileges,
  PROTECTED_ADMIN_ONLY_ROUTES,
  REMOVED_TECHNICAL_ROUTES,
  ROUTE_DEFINITIONS,
  userPrivilegesSchema,
  type DemoUser,
  type RouteId,
} from '../../shared';
import type { AuthenticatedActor } from '../../types/express';
import { recordAudit } from '../audit/audit.service';

export function getPermissionsCatalog() {
  const protectedAdminRoutes = Array.from(PROTECTED_ADMIN_ONLY_ROUTES);
  const removedTechnicalRoutes = Array.from(REMOVED_TECHNICAL_ROUTES);

  return {
    protectedAdminRoutes,
    removedTechnicalRoutes,
    assignableRoutes: [...ASSIGNABLE_PERMISSION_IDS],
    assignableGroups: ASSIGNABLE_PERMISSION_GROUPS,
  };
}

export async function assignUserPrivileges(
  userId: string,
  rawPrivileges: unknown,
  actor: AuthenticatedActor,
  ctx: { ipAddress?: string | null; requestId?: string | null },
): Promise<DemoUser> {
  if (!Array.isArray(rawPrivileges)) {
    throw validationError('validation.invalidPrivilegesList', {
      privileges: 'validation.invalidPrivilegesList',
    });
  }

  if (userId === 'owner') {
    await recordAudit(prisma, {
      actorUserId: actor.userId,
      actorUsername: actor.username,
      actorDisplayName: actor.displayName,
      action: 'AUTHZ_DENIED',
      entityType: 'UserPermission',
      entityId: userId,
      outcome: 'DENIED',
      metadata: { reason: 'PROTECTED_OWNER_IMMUTABLE' },
      ipAddress: ctx.ipAddress ?? null,
      requestId: ctx.requestId ?? null,
    });
    throw forbiddenError('utilities.ownerProtected');
  }

  // Explicitly block privilege-escalation attempts targeting admin-only routes or invalid route IDs
  for (const item of rawPrivileges) {
    if (typeof item !== 'string' || !(item in ROUTE_DEFINITIONS)) {
      throw validationError('validation.invalidRouteId', {
        privileges: 'validation.invalidRouteId',
      });
    }
    if (PROTECTED_ADMIN_ONLY_ROUTES.has(item as RouteId)) {
      await recordAudit(prisma, {
        actorUserId: actor.userId,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        action: 'AUTHZ_DENIED',
        entityType: 'UserPermission',
        entityId: userId,
        outcome: 'DENIED',
        metadata: { reason: 'ADMIN_ROUTE_ESCALATION_BLOCKED', attemptedRoute: item },
        ipAddress: ctx.ipAddress ?? null,
        requestId: ctx.requestId ?? null,
      });
      throw forbiddenError('permissions.protectedAdminRouteNotAssignable');
    }
    if (REMOVED_TECHNICAL_ROUTES.has(item as RouteId)) {
      await recordAudit(prisma, {
        actorUserId: actor.userId,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        action: 'AUTHZ_DENIED',
        entityType: 'UserPermission',
        entityId: userId,
        outcome: 'DENIED',
        metadata: { reason: 'REMOVED_TECHNICAL_ROUTE_BLOCKED', attemptedRoute: item },
        ipAddress: ctx.ipAddress ?? null,
        requestId: ctx.requestId ?? null,
      });
      throw forbiddenError('permissions.removedRouteNotAssignable');
    }
    if (!ASSIGNABLE_PERMISSION_SET.has(item as RouteId)) {
      throw validationError('validation.invalidRouteId', {
        privileges: 'validation.invalidRouteId',
      });
    }
  }

  const parsed = userPrivilegesSchema.safeParse({
    userId,
    privileges: rawPrivileges,
  });
  if (!parsed.success) {
    throw validationError(parsed.error.issues[0]?.message ?? 'utilities.userRequired');
  }

  const execResult = await executeIdempotentCommand<DemoUser>({
    requestId: ctx.requestId ?? undefined,
    actorUserId: actor.userId,
    operation: 'permissions.assign',
    statusCode: 200,
    payload: {
      userId: parsed.data.userId,
      privileges: parsed.data.privileges,
    },
    handler: async (tx: PrismaTx) => {
      const target = await tx.user.findUnique({
        where: { id: parsed.data.userId },
        include: { permissions: { select: { routeId: true } } },
      });

      if (!target) {
        throw notFoundError('utilities.userNotFound');
      }
      if (target.isProtectedOwner || target.id === 'owner') {
        throw forbiddenError('utilities.ownerProtected');
      }

      const beforePrivileges = filterAssignablePrivileges(
        target.permissions.map((p) => p.routeId),
      );

      await tx.userPermission.deleteMany({
        where: { userId: target.id },
      });

      if (parsed.data.privileges.length > 0) {
        await tx.userPermission.createMany({
          data: parsed.data.privileges.map((routeId) => ({
            userId: target.id,
            routeId,
            grantedBy: actor.userId,
          })),
        });
      }

      const updated = await tx.user.findUniqueOrThrow({
        where: { id: target.id },
        include: { permissions: { select: { routeId: true } } },
      });

      const afterPrivileges = filterAssignablePrivileges(
        updated.permissions.map((p) => p.routeId),
      );

      const publicUser: DemoUser = {
        id: updated.id,
        username: updated.username,
        displayName: updated.displayName,
        isProtectedOwner: updated.isProtectedOwner,
        active: updated.active,
        privileges: afterPrivileges,
        linkedEmployeeId: updated.linkedEmployeeId ?? undefined,
      };

      await recordAudit(tx, {
        actorUserId: actor.userId,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        action: 'USER_PRIVILEGES_UPDATED',
        entityType: 'UserPermission',
        entityId: target.id,
        outcome: 'SUCCESS',
        before: { privileges: beforePrivileges },
        after: { privileges: afterPrivileges },
        ipAddress: ctx.ipAddress ?? null,
        requestId: ctx.requestId ?? null,
      });

      return publicUser;
    },
  });

  return execResult.data;
}
