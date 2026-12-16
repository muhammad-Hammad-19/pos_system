import { conflictError, validationError } from '../../common/errors/AppError';
import { fromDbPaisa, toDbPaisa } from '../../common/precision/money';
import {
  executeIdempotentCommand,
  runConsistentRead,
  type PrismaTx,
} from '../../common/transactions/transactionManager';
import { ensureSystemInitialized, prisma } from '../../lib/prisma';
import {
  computeOpenDaySummary,
  getNextCalendarDate,
  type ChartAccount,
  type DayClosingAccountSummary,
  type DayClosingRecord,
  type DemoBackupMeta,
  type JournalEntry,
  type OpenDaySummary,
  type TradeDocument,
} from '../../shared';
import type { AuthenticatedActor } from '../../types/express';
import { recordAudit } from '../audit/audit.service';
import { createBackupSnapshot, getBackupPreferences } from '../backup/backup.service';

export interface DayEndCloseCommandInput {
  businessDate: string;
  hasActiveDraft?: boolean;
  createAutoBackup?: boolean;
  actualCashPaisa?: number;
  varianceReason?: string;
  actualAccountBalances?: Record<string, number>;
}

export interface ExtendedDayClosingRecord extends DayClosingRecord {
  expectedCashPaisa: number;
  actualCashPaisa: number;
  variancePaisa: number;
  varianceReason?: string;
  accounts: Array<
    DayClosingAccountSummary & {
      actualPaisa?: number;
      variancePaisa?: number;
    }
  >;
}

async function loadDayEndInputs(tx: PrismaTx | typeof prisma, businessDate: string) {
  const [accountRows, journalRows, docRows] = await Promise.all([
    tx.chartAccount.findMany({ orderBy: [{ code: 'asc' }] }),
    tx.journalEntry.findMany({
      where: { status: { in: ['POSTED', 'REVERSED'] } },
      include: { lines: { orderBy: { lineIndex: 'asc' } } },
      orderBy: [{ businessDate: 'asc' }, { createdAt: 'asc' }],
    }),
    tx.tradeDocument.findMany({
      where: { businessDate },
      include: { returns: true },
    }),
  ]);

  const accounts: ChartAccount[] = accountRows.map((row) => ({
    code: row.code,
    name: row.name,
    nameUr: row.nameUr,
    type: row.type as ChartAccount['type'],
    subGroup: row.subGroup,
    parentCode: row.parentCode ?? undefined,
    isCashBank: row.isCashBank,
    isProtectedControl: row.isProtectedControl,
    isPostable: row.isPostable,
    active: row.active,
  }));

  const journals: JournalEntry[] = journalRows.map((row) => ({
    id: row.id,
    ref: row.ref,
    date: row.businessDate,
    type: row.entryType as JournalEntry['type'],
    desc: row.description,
    description: row.description,
    contactId: row.contactId ?? undefined,
    employeeId: row.employeeId ?? undefined,
    sourceType: row.sourceType ?? undefined,
    sourceId: row.sourceId ?? undefined,
    actorName: row.actorName,
    createdBy: row.actorName,
    createdAt: row.createdAt.toISOString(),
    lines: row.lines.map((l) => ({
      accountCode: l.accountCode,
      debitPaisa: fromDbPaisa(l.debitPaisa, 'DayEnd.debitPaisa'),
      creditPaisa: fromDbPaisa(l.creditPaisa, 'DayEnd.creditPaisa'),
      contactId: l.contactId ?? undefined,
      employeeId: l.employeeId ?? undefined,
      note: l.note || undefined,
    })),
  }));

  const docs: TradeDocument[] = docRows.map((row) => ({
    id: row.id,
    ref: row.ref,
    kind: row.kind as TradeDocument['kind'],
    saleType: (row.saleType as TradeDocument['saleType']) ?? undefined,
    printName: row.printName ?? undefined,
    isOpening: row.isOpening,
    isOtherIncome: row.isOtherIncome,
    contactId: row.contactId ?? '',
    supplierRef: row.supplierRef ?? undefined,
    supplierPurchaseRef: row.supplierPurchaseRef ?? undefined,
    date: row.businessDate,
    paymentAccountCode: row.paymentAccountCode ?? '',
    note: row.note,
    billDiscountPct: row.billDiscountPct,
    billDiscountPaisa: fromDbPaisa(row.billDiscountPaisa, 'DayEnd.billDiscountPaisa'),
    chargesPaisa: fromDbPaisa(row.chargesPaisa, 'DayEnd.chargesPaisa'),
    grossPaisa: fromDbPaisa(row.grossPaisa, 'DayEnd.grossPaisa'),
    itemDiscountPaisa: fromDbPaisa(row.itemDiscountPaisa, 'DayEnd.itemDiscountPaisa'),
    netPaisa: fromDbPaisa(row.netPaisa, 'DayEnd.netPaisa'),
    totalPaisa: fromDbPaisa(row.totalPaisa, 'DayEnd.totalPaisa'),
    paidPaisa: fromDbPaisa(row.paidPaisa, 'DayEnd.paidPaisa'),
    tenderPaisa: fromDbPaisa(row.tenderPaisa, 'DayEnd.tenderPaisa'),
    changePaisa: fromDbPaisa(row.changePaisa, 'DayEnd.changePaisa'),
    previousBalancePaisa: fromDbPaisa(row.previousBalancePaisa, 'DayEnd.previousBalancePaisa'),
    costPaisa: fromDbPaisa(row.costPaisa, 'DayEnd.costPaisa'),
    offsetPaisa: fromDbPaisa(row.offsetPaisa, 'DayEnd.offsetPaisa'),
    returned: row.returned,
    lines: [],
    returns: row.returns.map((r) => ({
      id: r.id,
      returnRef: r.returnRef,
      returnDate: r.returnDate,
      reason: r.reason,
      disposition: (r.disposition as 'resellable' | 'damaged') ?? undefined,
      totalPaisa: fromDbPaisa(r.totalPaisa, 'DayEnd.returnTotal'),
      costPaisa: fromDbPaisa(r.costPaisa, 'DayEnd.returnCost'),
      variancePaisa: fromDbPaisa(r.variancePaisa, 'DayEnd.returnVar'),
      refundPaisa: fromDbPaisa(r.refundPaisa, 'DayEnd.returnRefund'),
      refundMode: (r.refundMode === 'account' || r.refundMode === 'credit_only'
        ? r.refundMode
        : r.refundAccountCode
          ? 'account'
          : 'credit_only') as 'account' | 'credit_only',
      refundAccountCode: r.refundAccountCode ?? undefined,
      previousBalancePaisa: fromDbPaisa(r.previousBalancePaisa, 'DayEnd.returnPrevBal'),
      actorName: r.actorName,
      createdBy: r.actorName,
      createdAt: r.createdAt.toISOString(),
      lines: [],
    })),
    actorName: row.actorName,
    createdBy: row.actorName,
    createdAt: row.createdAt.toISOString(),
  }));

  // Also include standalone ReturnEvents whose returnDate === businessDate
  const dayReturns = await tx.returnEvent.findMany({
    where: { returnDate: businessDate },
    select: { id: true, sourceDocId: true, returnDate: true },
  });

  const summary = computeOpenDaySummary(accounts, docs, journals, businessDate);
  const distinctReturnIds = new Set<string>(dayReturns.map((r) => r.id));
  for (const d of docs) {
    for (const r of d.returns) {
      if (r.returnDate === businessDate) distinctReturnIds.add(r.id);
    }
  }
  summary.returnsCount = distinctReturnIds.size;

  return summary;
}

function toDayClosingDto(row: {
  id: string;
  closedDate: string;
  salesCount: number;
  purchasesCount: number;
  returnsCount: number;
  voucherCount: number;
  expectedCashPaisa: bigint | null;
  actualCashPaisa: bigint | null;
  variancePaisa: bigint | null;
  varianceReason: string | null;
  closedByName: string;
  closedAt: Date;
  autoBackupStatus: string;
  autoBackupError: string | null;
  accounts: Array<{
    accountCode: string;
    accountName: string;
    openingPaisa: bigint;
    receivedPaisa: bigint;
    paidPaisa: bigint;
    closingPaisa: bigint;
    actualPaisa: bigint | null;
    variancePaisa: bigint | null;
  }>;
}): ExtendedDayClosingRecord {
  const cashAcc = row.accounts.find((a) => a.accountCode === '1000');
  const expectedCash =
    row.expectedCashPaisa !== null
      ? fromDbPaisa(row.expectedCashPaisa, 'DayClosing.expectedCashPaisa')
      : cashAcc
        ? fromDbPaisa(cashAcc.closingPaisa, 'DayClosingAccount.closingPaisa')
        : 0;
  const actualCash =
    row.actualCashPaisa !== null
      ? fromDbPaisa(row.actualCashPaisa, 'DayClosing.actualCashPaisa')
      : expectedCash;
  const variance =
    row.variancePaisa !== null
      ? fromDbPaisa(row.variancePaisa, 'DayClosing.variancePaisa')
      : actualCash - expectedCash;

  return {
    id: row.id,
    date: row.closedDate,
    salesCount: row.salesCount,
    purchasesCount: row.purchasesCount,
    returnsCount: row.returnsCount,
    voucherCount: row.voucherCount,
    expectedCashPaisa: expectedCash,
    actualCashPaisa: actualCash,
    variancePaisa: variance,
    ...(row.varianceReason ? { varianceReason: row.varianceReason } : {}),
    accounts: row.accounts.map((a) => ({
      accountCode: a.accountCode,
      accountName: a.accountName,
      openingPaisa: fromDbPaisa(a.openingPaisa, 'DayClosingAccount.openingPaisa'),
      receivedPaisa: fromDbPaisa(a.receivedPaisa, 'DayClosingAccount.receivedPaisa'),
      paidPaisa: fromDbPaisa(a.paidPaisa, 'DayClosingAccount.paidPaisa'),
      closingPaisa: fromDbPaisa(a.closingPaisa, 'DayClosingAccount.closingPaisa'),
      ...(a.actualPaisa !== null
        ? { actualPaisa: fromDbPaisa(a.actualPaisa, 'DayClosingAccount.actualPaisa') }
        : {}),
      ...(a.variancePaisa !== null
        ? { variancePaisa: fromDbPaisa(a.variancePaisa, 'DayClosingAccount.variancePaisa') }
        : {}),
    })),
    closedBy: row.closedByName,
    closedAt: row.closedAt.toISOString(),
    autoBackupStatus: row.autoBackupStatus as 'saved' | 'skipped' | 'failed',
    ...(row.autoBackupError ? { autoBackupError: row.autoBackupError } : {}),
  };
}

export async function getDayEndState(): Promise<{
  openDay: OpenDaySummary;
  history: ExtendedDayClosingRecord[];
}> {
  await ensureSystemInitialized(prisma);
  return runConsistentRead(async () => {
    const ws = await prisma.workspaceConfig.findUniqueOrThrow({ where: { id: 'ws_default' } });
    const [openDay, historyRows] = await Promise.all([
      loadDayEndInputs(prisma, ws.businessDate),
      prisma.dayClosing.findMany({
        include: { accounts: { orderBy: { accountCode: 'asc' } } },
        orderBy: [{ closedDate: 'desc' }],
      }),
    ]);
    return {
      openDay,
      history: historyRows.map(toDayClosingDto),
    };
  });
}

export async function listDayEndHistory(filters?: {
  fromDate?: string;
  toDate?: string;
  closedByUserId?: string;
}): Promise<ExtendedDayClosingRecord[]> {
  await ensureSystemInitialized(prisma);
  return runConsistentRead(async () => {
    const rows = await prisma.dayClosing.findMany({
      where: {
        ...(filters?.fromDate || filters?.toDate
          ? {
              closedDate: {
                ...(filters.fromDate ? { gte: filters.fromDate } : {}),
                ...(filters.toDate ? { lte: filters.toDate } : {}),
              },
            }
          : {}),
        ...(filters?.closedByUserId ? { closedByUserId: filters.closedByUserId } : {}),
      },
      include: { accounts: { orderBy: { accountCode: 'asc' } } },
      orderBy: [{ closedDate: 'desc' }],
    });
    return rows.map(toDayClosingDto);
  });
}

export async function closeBusinessDay(
  input: DayEndCloseCommandInput,
  actor: AuthenticatedActor,
  ctx: { ipAddress?: string | null; requestId?: string | null },
): Promise<{
  closedRecord: ExtendedDayClosingRecord;
  nextBusinessDate: string;
  backupCreated?: DemoBackupMeta;
}> {
  await ensureSystemInitialized(prisma);
  const prefs = await getBackupPreferences();
  const shouldAutoBackup = Boolean(input.createAutoBackup ?? true) && prefs.autoBackupEnabled;

  const exec = await executeIdempotentCommand<{
    closedRecord: ExtendedDayClosingRecord;
    nextBusinessDate: string;
  }>({
    requestId: ctx.requestId ?? undefined,
    actorUserId: actor.userId,
    operation: 'dayEnd.close',
    statusCode: 201,
    payload: input,
    handler: async (tx: PrismaTx) => {
      if (input.hasActiveDraft) {
        throw conflictError('utilities.activeDraftBeforeDayEnd');
      }

      const ws = await tx.workspaceConfig.findUniqueOrThrow({ where: { id: 'ws_default' } });
      const openDate = ws.businessDate;

      if (input.businessDate !== openDate) {
        throw conflictError('utilities.dayAlreadyClosedOrChanged');
      }

      const existingClosing = await tx.dayClosing.findFirst({
        where: { closedDate: { gte: openDate } },
      });
      if (existingClosing) {
        throw conflictError('utilities.dayAlreadyClosedOrChanged');
      }

      const summary = await loadDayEndInputs(tx, openDate);
      if (summary.hasFutureEntries) {
        throw conflictError('utilities.futureEntriesBeforeClose');
      }

      const cashSummary = summary.accounts.find((a) => a.accountCode === '1000');
      const expectedCashPaisa = cashSummary ? cashSummary.closingPaisa : 0;

      let actualCashPaisa = expectedCashPaisa;
      if (input.actualCashPaisa !== undefined) {
        if (!Number.isInteger(input.actualCashPaisa) || input.actualCashPaisa < 0) {
          throw validationError('utilities.invalidPhysicalCashAmount');
        }
        actualCashPaisa = input.actualCashPaisa;
      }

      const variancePaisa = actualCashPaisa - expectedCashPaisa;
      const varianceReason = input.varianceReason?.trim() ?? '';
      if (variancePaisa !== 0 && !varianceReason) {
        throw validationError('utilities.cashVarianceReasonRequired');
      }

      if (input.actualAccountBalances) {
        for (const [code, val] of Object.entries(input.actualAccountBalances)) {
          if (!Number.isInteger(val) || val < 0) {
            throw validationError(`utilities.invalidAccountCount:${code}`);
          }
        }
      }

      const nextBusinessDate = getNextCalendarDate(openDate);

      const created = await tx.dayClosing.create({
        data: {
          closedDate: openDate,
          nextBusinessDate,
          salesCount: summary.salesCount,
          purchasesCount: summary.purchasesCount,
          returnsCount: summary.returnsCount,
          voucherCount: summary.voucherCount,
          expectedCashPaisa: toDbPaisa(expectedCashPaisa, 'DayClosing.expectedCashPaisa'),
          actualCashPaisa: toDbPaisa(actualCashPaisa, 'DayClosing.actualCashPaisa'),
          variancePaisa: toDbPaisa(variancePaisa, 'DayClosing.variancePaisa'),
          varianceReason: varianceReason || null,
          closedByUserId: actor.userId,
          closedByName: actor.displayName,
          autoBackupStatus: shouldAutoBackup ? 'saved' : 'skipped',
          accounts: {
            create: summary.accounts.map((a) => {
              const actualAcc =
                a.accountCode === '1000'
                  ? actualCashPaisa
                  : input.actualAccountBalances?.[a.accountCode];
              const accVariance = actualAcc !== undefined ? actualAcc - a.closingPaisa : null;
              return {
                accountCode: a.accountCode,
                accountName: a.accountName,
                openingPaisa: toDbPaisa(a.openingPaisa, 'DayClosingAccount.openingPaisa'),
                receivedPaisa: toDbPaisa(a.receivedPaisa, 'DayClosingAccount.receivedPaisa'),
                paidPaisa: toDbPaisa(a.paidPaisa, 'DayClosingAccount.paidPaisa'),
                closingPaisa: toDbPaisa(a.closingPaisa, 'DayClosingAccount.closingPaisa'),
                actualPaisa: actualAcc !== undefined ? toDbPaisa(actualAcc, 'DayClosingAccount.actualPaisa') : null,
                variancePaisa:
                  accVariance !== null ? toDbPaisa(accVariance, 'DayClosingAccount.variancePaisa') : null,
              };
            }),
          },
        },
        include: { accounts: { orderBy: { accountCode: 'asc' } } },
      });

      await tx.workspaceConfig.update({
        where: { id: 'ws_default' },
        data: { businessDate: nextBusinessDate },
      });

      await recordAudit(tx, {
        actorUserId: actor.userId,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        action: variancePaisa !== 0 ? 'DAY_END_CLOSED_WITH_VARIANCE' : 'DAY_END_CLOSED',
        entityType: 'DayClosing',
        entityId: created.id,
        outcome: 'SUCCESS',
        after: {
          closedDate: openDate,
          nextBusinessDate,
          expectedCashPaisa,
          actualCashPaisa,
          variancePaisa,
          ...(varianceReason ? { varianceReason } : {}),
        },
        ipAddress: ctx.ipAddress ?? null,
        requestId: ctx.requestId ?? null,
      });

      return {
        closedRecord: toDayClosingDto(created),
        nextBusinessDate,
      };
    },
  });

  let backupCreated: DemoBackupMeta | undefined;
  if (!exec.replayed && shouldAutoBackup) {
    try {
      backupCreated = await createBackupSnapshot({
        backupType: 'Day End',
        actor,
        businessDate: exec.data.closedRecord.date,
        ipAddress: ctx.ipAddress,
        requestId: ctx.requestId,
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Auto backup failed';
      const updated = await prisma.dayClosing.update({
        where: { id: exec.data.closedRecord.id },
        data: { autoBackupStatus: 'failed', autoBackupError: errMsg },
        include: { accounts: { orderBy: { accountCode: 'asc' } } },
      });
      return {
        closedRecord: toDayClosingDto(updated),
        nextBusinessDate: exec.data.nextBusinessDate,
      };
    }
  }

  return {
    closedRecord: exec.data.closedRecord,
    nextBusinessDate: exec.data.nextBusinessDate,
    ...(backupCreated ? { backupCreated } : {}),
  };
}
