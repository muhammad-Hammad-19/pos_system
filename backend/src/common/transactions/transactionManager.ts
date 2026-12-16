import crypto from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { prisma as defaultPrisma } from '../../lib/prisma';
import { AppError, conflictError, validationError } from '../errors/AppError';
import { assertBalancedJournalLines, toDbPaisa } from '../precision/money';

export type PrismaTx = Prisma.TransactionClient;

let writeChain: Promise<unknown> = Promise.resolve();
let activeReaders = 0;
let pendingWriters = 0;
let readerWaiters: Array<() => void> = [];
let writerWaiters: Array<() => void> = [];
let maintenanceActive = false;

export function isMaintenanceMode(): boolean {
  return maintenanceActive;
}

export function setMaintenanceMode(enabled: boolean): void {
  maintenanceActive = enabled;
}

async function acquireReadLock(): Promise<void> {
  while (pendingWriters > 0) {
    await new Promise<void>((resolve) => readerWaiters.push(resolve));
  }
  activeReaders += 1;
}

function releaseReadLock(): void {
  activeReaders = Math.max(0, activeReaders - 1);
  if (activeReaders === 0 && writerWaiters.length > 0) {
    const waiters = writerWaiters;
    writerWaiters = [];
    for (const w of waiters) w();
  }
}

export async function runConsistentRead<T>(task: () => Promise<T>): Promise<T> {
  await acquireReadLock();
  try {
    return await task();
  } finally {
    releaseReadLock();
  }
}

export async function runExclusiveDbOp<T>(task: () => Promise<T>): Promise<T> {
  return serializeSqliteWrite(task);
}

function serializeSqliteWrite<T>(task: () => Promise<T>, bypassMaintenance = false): Promise<T> {
  const run = async () => {
    if (maintenanceActive && !bypassMaintenance) {
      throw new AppError(503, 'CONFLICT', 'System is temporarily in restore maintenance mode');
    }
    pendingWriters += 1;
    try {
      while (activeReaders > 0) {
        await new Promise<void>((resolve) => writerWaiters.push(resolve));
      }
      return await task();
    } finally {
      pendingWriters = Math.max(0, pendingWriters - 1);
      if (pendingWriters === 0 && readerWaiters.length > 0) {
        const waiters = readerWaiters;
        readerWaiters = [];
        for (const r of waiters) r();
      }
    }
  };
  const next = writeChain.then(run, run);
  writeChain = next.catch(() => undefined);
  return next;
}

function isTransientSqliteBusy(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const msg = err.message.toLowerCase();
  return msg.includes('sqlite_busy') || msg.includes('database is locked');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Executes a database unit of work inside a single atomic Prisma transaction,
 * serialized for SQLite single-writer consistency with bounded busy retries.
 */
export async function runInTransaction<T>(
  work: (tx: PrismaTx) => Promise<T>,
  client: PrismaClient = defaultPrisma,
): Promise<T> {
  return serializeSqliteWrite(async () => {
    const maxRetries = 3;
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        return await client.$transaction(async (tx) => work(tx), {
          maxWait: 5000,
          timeout: 15000,
        });
      } catch (err) {
        if (attempt < maxRetries && isTransientSqliteBusy(err)) {
          await sleep(50 * attempt);
          continue;
        }
        throw err;
      }
    }
    throw new Error('Transaction failed after retries');
  });
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    const sorted: Record<string, unknown> = {};
    for (const [k, v] of entries) {
      sorted[k] = canonicalize(v);
    }
    return sorted;
  }
  return value;
}

export function computePayloadHash(operation: string, payload: unknown): string {
  const canonical = JSON.stringify({ operation, payload: canonicalize(payload) });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export interface IdempotentExecutionOptions<T> {
  requestId?: string;
  actorUserId?: string | null;
  operation: string;
  payload: unknown;
  statusCode?: number;
  client?: PrismaClient;
  handler: (tx: PrismaTx) => Promise<T>;
}

export interface IdempotentExecutionResult<T> {
  replayed: boolean;
  statusCode: number;
  data: T;
}

/**
 * Atomically executes a mutating command with requestId idempotency protection:
 * - Same requestId + same payloadHash -> replays prior response without re-executing
 * - Same requestId + different payloadHash -> rejects with 409 CONFLICT
 */
export async function executeIdempotentCommand<T>(
  opts: IdempotentExecutionOptions<T>,
): Promise<IdempotentExecutionResult<T>> {
  const client = opts.client ?? defaultPrisma;
  const reqId = opts.requestId?.trim();
  const successStatus = opts.statusCode ?? 200;

  return runInTransaction(async (tx) => {
    if (!reqId) {
      const data = await opts.handler(tx);
      return { replayed: false, statusCode: successStatus, data };
    }

    const payloadHash = computePayloadHash(opts.operation, opts.payload);
    const existing = await tx.idempotencyRecord.findUnique({
      where: { requestId: reqId },
    });

    if (existing) {
      if (existing.operation !== opts.operation || existing.payloadHash !== payloadHash) {
        throw conflictError('Duplicate request ID conflict');
      }
      return {
        replayed: true,
        statusCode: existing.statusCode,
        data: JSON.parse(existing.responseJson) as T,
      };
    }

    const data = await opts.handler(tx);

    await tx.idempotencyRecord.create({
      data: {
        requestId: reqId,
        actorUserId: opts.actorUserId ?? null,
        operation: opts.operation,
        payloadHash,
        statusCode: successStatus,
        responseJson: JSON.stringify(data),
      },
    });

    return {
      replayed: false,
      statusCode: successStatus,
      data,
    };
  }, client);
}

/**
 * Atomically increments and formats a workspace-wide sequential reference code.
 */
export async function allocateNextSequence(
  tx: PrismaTx,
  key: string,
  prefix: string,
  padLength = 4,
): Promise<{ seq: number; ref: string }> {
  const row = await tx.sequenceCounter.upsert({
    where: { key },
    update: { currentValue: { increment: 1 } },
    create: { key, currentValue: 1 },
  });
  return {
    seq: row.currentValue,
    ref: `${prefix}-${String(row.currentValue).padStart(padLength, '0')}`,
  };
}

/**
 * Validates YYYY-MM-DD business date against workspace open business date
 * (rejects invalid or future dates; closed-day hook ready for D1 DayClosing model).
 */
export async function assertOpenBusinessDate(tx: PrismaTx, dateStr: string): Promise<void> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    throw validationError('validation.invalidDate');
  }
  const parsed = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== dateStr) {
    throw validationError('validation.invalidDate');
  }
  const config = await tx.workspaceConfig.findUnique({ where: { id: 'ws_default' } });
  if (config && dateStr > config.businessDate) {
    throw validationError('validation.futureDateNotAllowed');
  }
  const closedDay = await tx.dayClosing.findFirst({
    where: { closedDate: { gte: dateStr } },
    select: { closedDate: true },
  });
  if (closedDay) {
    throw conflictError(
      `Business date ${dateStr} is locked by Day End closing on ${closedDay.closedDate}`,
    );
  }
}


export interface CreatePostedJournalInput {
  ref: string;
  businessDate: string;
  entryType: string;
  description: string;
  contactId?: string | null;
  employeeId?: string | null;
  sourceType?: string | null;
  sourceId?: string | null;
  reversalOfEntryId?: string | null;
  actorUserId: string;
  actorName: string;
  lines: ReadonlyArray<{
    accountCode: string;
    debitPaisa: number;
    creditPaisa: number;
    contactId?: string | null;
    employeeId?: string | null;
    note?: string;
  }>;
}

/**
 * Persists a balanced journal entry using the database-enforced
 * DRAFT -> lines -> POSTED lifecycle inside an existing transaction.
 */
export async function createPostedJournalEntry(
  tx: PrismaTx,
  input: CreatePostedJournalInput,
) {
  assertBalancedJournalLines(input.lines);

  const draft = await tx.journalEntry.create({
    data: {
      ref: input.ref,
      businessDate: input.businessDate,
      entryType: input.entryType,
      status: 'DRAFT',
      description: input.description,
      contactId: input.contactId ?? null,
      employeeId: input.employeeId ?? null,
      sourceType: input.sourceType ?? null,
      sourceId: input.sourceId ?? null,
      reversalOfEntryId: input.reversalOfEntryId ?? null,
      actorUserId: input.actorUserId,
      actorName: input.actorName,
    },
  });

  for (let i = 0; i < input.lines.length; i++) {
    const line = input.lines[i]!;
    await tx.journalLine.create({
      data: {
        entryId: draft.id,
        lineIndex: i,
        accountCode: line.accountCode,
        debitPaisa: toDbPaisa(line.debitPaisa, `line[${i}].debit`),
        creditPaisa: toDbPaisa(line.creditPaisa, `line[${i}].credit`),
        contactId: line.contactId ?? null,
        employeeId: line.employeeId ?? null,
        note: line.note ?? '',
      },
    });
  }

  return tx.journalEntry.update({
    where: { id: draft.id },
    data: { status: 'POSTED' },
    include: {
      lines: { orderBy: { lineIndex: 'asc' } },
    },
  });
}
