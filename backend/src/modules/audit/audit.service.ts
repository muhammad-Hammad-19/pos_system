import type { Prisma, PrismaClient } from '@prisma/client';
import { safeJsonStringify } from '../../common/security/sanitize';
import { prisma as defaultPrisma } from '../../lib/prisma';

export type AuditOutcome = 'SUCCESS' | 'FAILURE' | 'DENIED';

export interface RecordAuditInput {
  actorUserId?: string | null;
  actorUsername: string;
  actorDisplayName: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  outcome: AuditOutcome;
  metadata?: unknown;
  before?: unknown;
  after?: unknown;
  ipAddress?: string | null;
  requestId?: string | null;
}

type DbClient = PrismaClient | Prisma.TransactionClient;

export async function recordAudit(
  db: DbClient,
  input: RecordAuditInput,
): Promise<{ id: string; createdAt: Date }> {
  const created = await db.auditLog.create({
    data: {
      actorUserId: input.actorUserId ?? null,
      actorUsername: input.actorUsername,
      actorDisplayName: input.actorDisplayName,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      outcome: input.outcome,
      metadataJson: safeJsonStringify(input.metadata),
      beforeJson: safeJsonStringify(input.before),
      afterJson: safeJsonStringify(input.after),
      ipAddress: input.ipAddress ?? null,
      requestId: input.requestId ?? null,
    },
    select: { id: true, createdAt: true },
  });
  return created;
}

export interface AuditListQuery {
  action?: string;
  entityType?: string;
  outcome?: AuditOutcome;
  actorUserId?: string;
  from?: string;
  to?: string;
  limit: number;
  offset: number;
}

export async function listAuditLogs(
  query: AuditListQuery,
  client: PrismaClient = defaultPrisma,
) {
  const where: Prisma.AuditLogWhereInput = {};
  if (query.action) where.action = query.action;
  if (query.entityType) where.entityType = query.entityType;
  if (query.outcome) where.outcome = query.outcome;
  if (query.actorUserId) where.actorUserId = query.actorUserId;
  if (query.from || query.to) {
    where.createdAt = {};
    if (query.from) {
      where.createdAt.gte = new Date(`${query.from}T00:00:00.000Z`);
    }
    if (query.to) {
      where.createdAt.lte = new Date(`${query.to}T23:59:59.999Z`);
    }
  }

  const [total, items] = await Promise.all([
    client.auditLog.count({ where }),
    client.auditLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: query.limit,
      skip: query.offset,
    }),
  ]);

  return {
    total,
    limit: query.limit,
    offset: query.offset,
    items: items.map((row) => ({
      id: row.id,
      actorUserId: row.actorUserId,
      actorUsername: row.actorUsername,
      actorDisplayName: row.actorDisplayName,
      action: row.action,
      entityType: row.entityType,
      entityId: row.entityId,
      outcome: row.outcome as AuditOutcome,
      metadata: row.metadataJson ? (JSON.parse(row.metadataJson) as unknown) : null,
      before: row.beforeJson ? (JSON.parse(row.beforeJson) as unknown) : null,
      after: row.afterJson ? (JSON.parse(row.afterJson) as unknown) : null,
      ipAddress: row.ipAddress,
      requestId: row.requestId,
      createdAt: row.createdAt.toISOString(),
    })),
  };
}
