import Decimal from 'decimal.js';
import { notFoundError } from '../../common/errors/AppError';
import { fromDbPaisa, qtyRound } from '../../common/precision/money';
import { runConsistentRead, type PrismaTx } from '../../common/transactions/transactionManager';
import { prisma } from '../../lib/prisma';
import {
  composeLedgerNarration,
  computeBalanceSheet,
  computeContactPositionAtDate,
  computeProductStockAtDate,
  computeProfitAndLoss,
  computeTrialBalance,
  isRouteAllowed,
  sumAccountDrCr,
  type BalanceSheetReport,
  type ChartAccount,
  type InventoryMovement,
  type JournalEntry,
  type JournalLine,
  type ProfitAndLossReport,
  type TrialBalanceReport,
} from '../../shared';
import type { AuthenticatedActor } from '../../types/express';

function toChartAccountDto(row: {
  code: string;
  name: string;
  type: string;
  subGroup: string;
  isCashBank: boolean;
  isProtectedControl: boolean;
  active: boolean;
}): ChartAccount {
  return {
    code: row.code,
    name: row.name,
    type: row.type as ChartAccount['type'],
    subGroup: row.subGroup,
    isCashBank: row.isCashBank,
    isProtectedControl: row.isProtectedControl,
    active: row.active,
  };
}

function toJournalEntryDto(row: {
  id: string;
  ref: string;
  businessDate: string;
  entryType: string;
  description: string;
  contactId: string | null;
  employeeId: string | null;
  sourceId: string | null;
  actorName: string;
  createdAt: Date;
  lines: Array<{
    accountCode: string;
    debitPaisa: bigint;
    creditPaisa: bigint;
    note: string;
  }>;
}): JournalEntry {
  return {
    id: row.id,
    ref: row.ref,
    date: row.businessDate,
    type: row.entryType as JournalEntry['type'],
    desc: row.description,
    contactId: row.contactId ?? row.employeeId ?? undefined,
    sourceId: row.sourceId ?? undefined,
    actorName: row.actorName,
    createdAt: row.createdAt.toISOString(),
    lines: row.lines.map(
      (l): JournalLine => ({
        accountCode: l.accountCode,
        debitPaisa: fromDbPaisa(l.debitPaisa, 'JournalLine.debitPaisa'),
        creditPaisa: fromDbPaisa(l.creditPaisa, 'JournalLine.creditPaisa'),
        note: l.note || undefined,
      }),
    ),
  };
}

function toMovementDto(row: {
  id: string;
  businessDate: string;
  ref: string;
  productId: string;
  unit: string;
  qtyChange: string;
  costPaisa: bigint;
  reason: string;
  kind: string;
  actorName: string;
  createdAt: Date;
}): InventoryMovement {
  return {
    id: row.id,
    date: row.businessDate,
    ref: row.ref,
    productId: row.productId,
    unit: row.unit,
    qtyChange: row.qtyChange,
    costPaisa: fromDbPaisa(row.costPaisa, 'InventoryMovement.costPaisa'),
    reason: row.reason,
    kind: row.kind as InventoryMovement['kind'],
    actorName: row.actorName,
    createdAt: row.createdAt.toISOString(),
  };
}

const runRead = <T>(fn: (tx: PrismaTx) => Promise<T>): Promise<T> =>
  runConsistentRead(() => fn(prisma as unknown as PrismaTx));

async function loadAccountsAndJournals(tx: PrismaTx | typeof prisma = prisma) {
  const [accountRows, journalRows] = await Promise.all([
    tx.chartAccount.findMany({ orderBy: [{ code: 'asc' }] }),
    tx.journalEntry.findMany({
      where: { status: { in: ['POSTED', 'REVERSED'] } },
      include: { lines: { orderBy: { lineIndex: 'asc' } } },
      orderBy: [{ businessDate: 'asc' }, { createdAt: 'asc' }],
    }),
  ]);
  return {
    accounts: accountRows.map(toChartAccountDto),
    journals: journalRows.map(toJournalEntryDto),
  };
}

export async function getDashboardOverview(
  actor: AuthenticatedActor,
  filters?: { fromDate?: string; toDate?: string },
) {
  return runRead(async (tx) => {
    const [{ accounts, journals }, products, layers, docs, ws] = await Promise.all([
      loadAccountsAndJournals(tx),
      tx.product.findMany({ where: { active: true }, orderBy: [{ sku: 'asc' }] }),
      tx.fifoLayer.findMany(),
      tx.tradeDocument.findMany({
        where: {
          status: 'POSTED',
          isOpening: false,
          ...(filters?.fromDate || filters?.toDate
            ? {
                businessDate: {
                  ...(filters.fromDate ? { gte: filters.fromDate } : {}),
                  ...(filters.toDate ? { lte: filters.toDate } : {}),
                },
              }
            : {}),
        },
        include: { returns: { select: { totalPaisa: true } } },
        orderBy: [{ businessDate: 'desc' }, { createdAt: 'desc' }],
      }),
      tx.workspaceConfig.findUnique({ where: { id: 'ws_default' } }),
    ]);

    const asOfDate = filters?.toDate;
    const scopedJournals = asOfDate ? journals.filter((j) => j.date <= asOfDate) : journals;
    const pnl = computeProfitAndLoss(accounts, journals, filters?.fromDate, filters?.toDate);
    const cashBankBalances = accounts
      .filter((a) => a.isCashBank)
      .map((a) => ({
        code: a.code,
        name: a.name,
        balancePaisa: sumAccountDrCr(scopedJournals, a.code).signedPaisa,
      }));

    const arBalancePaisa = sumAccountDrCr(scopedJournals, '1100').signedPaisa;
    const apBalancePaisa = -sumAccountDrCr(scopedJournals, '2000').signedPaisa;
    const invGlPaisa = sumAccountDrCr(scopedJournals, '1200').signedPaisa;

    const stockByProd = new Map<string, { qty: Decimal; valPaisa: number }>();
    for (const l of layers) {
      const cur = stockByProd.get(l.productId) ?? { qty: new Decimal(0), valPaisa: 0 };
      cur.qty = cur.qty.plus(new Decimal(l.remainingQty));
      cur.valPaisa += fromDbPaisa(l.remainingValuePaisa, 'FifoLayer.remainingValuePaisa');
      stockByProd.set(l.productId, cur);
    }

    let totalInvValuePaisa = 0;
    const lowStockAlerts: Array<{ productId: string; sku: string; name: string; onHandQty: string; minStockQty: string }> = [];
    for (const p of products) {
      const s = stockByProd.get(p.id) ?? { qty: new Decimal(0), valPaisa: 0 };
      totalInvValuePaisa += s.valPaisa;
      if (s.qty.lte(new Decimal(p.minStockQty || '0'))) {
        lowStockAlerts.push({
          productId: p.id,
          sku: p.sku,
          name: p.name,
          onHandQty: s.qty.toString(),
          minStockQty: p.minStockQty,
        });
      }
    }

    const salesDocs = docs.filter((d) => d.kind === 'sale' && !d.isOtherIncome);
    const purchaseDocs = docs.filter((d) => d.kind === 'purchase');
    const canSeeProfit = isRouteAllowed(actor, 'profit');

    return {
      businessDate: ws?.businessDate ?? new Date().toISOString().slice(0, 10),
      filters: { fromDate: filters?.fromDate ?? null, toDate: filters?.toDate ?? null },
      salesCount: salesDocs.length,
      purchasesCount: purchaseDocs.length,
      netSalesPaisa: pnl.netSalesPaisa,
      operatingExpensesPaisa: pnl.operatingExpensesPaisa,
      ...(canSeeProfit
        ? {
            cogsPaisa: pnl.cogsPaisa,
            grossProfitPaisa: pnl.grossProfitPaisa,
            netProfitPaisa: pnl.netProfitPaisa,
          }
        : {}),
      cashBankBalances,
      totalCashBankPaisa: cashBankBalances.reduce((acc, a) => acc + a.balancePaisa, 0),
      receivablesPaisa: arBalancePaisa,
      payablesPaisa: apBalancePaisa,
      inventoryGlPaisa: invGlPaisa,
      fifoInventoryValuePaisa: totalInvValuePaisa,
      lowStockAlerts,
      recentDocuments: docs.slice(0, 10).map((d) => ({
        id: d.id,
        ref: d.ref,
        kind: d.kind,
        date: d.businessDate,
        totalPaisa: fromDbPaisa(d.totalPaisa, 'doc.totalPaisa'),
        actorName: d.actorName,
      })),
    };
  });
}

export async function getTrialBalanceReport(
  fromDate?: string,
  toDate?: string,
): Promise<TrialBalanceReport> {
  return runRead(async (tx) => {
    const { accounts, journals } = await loadAccountsAndJournals(tx);
    return computeTrialBalance(accounts, journals, fromDate, toDate);
  });
}

export async function getProfitAndLossReport(
  fromDate?: string,
  toDate?: string,
): Promise<ProfitAndLossReport> {
  return runRead(async (tx) => {
    const { accounts, journals } = await loadAccountsAndJournals(tx);
    return computeProfitAndLoss(accounts, journals, fromDate, toDate);
  });
}

export async function getBalanceSheetReport(
  fromDate?: string,
  toDate?: string,
): Promise<BalanceSheetReport> {
  return runRead(async (tx) => {
    const { accounts, journals } = await loadAccountsAndJournals(tx);
    return computeBalanceSheet(accounts, journals, fromDate, toDate);
  });
}

export async function getAccountLedgerReport(params: {
  accountCode: string;
  fromDate?: string;
  toDate?: string;
}) {
  return runRead(async (tx) => {
    const { accounts, journals } = await loadAccountsAndJournals(tx);
    const account = accounts.find((a) => a.code === params.accountCode);
    if (!account) {
      throw notFoundError(`Account "${params.accountCode}" not found`);
    }

    const asOf = params.toDate ? journals.filter((j) => j.date <= params.toDate!) : journals;
    const before = params.fromDate ? asOf.filter((j) => j.date < params.fromDate!) : [];
    const period = params.fromDate ? asOf.filter((j) => j.date >= params.fromDate!) : asOf;

    const openingSignedPaisa = sumAccountDrCr(before, account.code).signedPaisa;
    let runningSignedPaisa = openingSignedPaisa;
    let periodDebitPaisa = 0;
    let periodCreditPaisa = 0;

    const rows: Array<{
      entryId: string;
      ref: string;
      date: string;
      type: string;
      description: string;
      debitPaisa: number;
      creditPaisa: number;
      runningSignedPaisa: number;
      actorName: string;
    }> = [];

    for (const j of period) {
      for (const l of j.lines) {
        if (l.accountCode !== account.code) continue;
        periodDebitPaisa += l.debitPaisa;
        periodCreditPaisa += l.creditPaisa;
        runningSignedPaisa += l.debitPaisa - l.creditPaisa;
        rows.push({
          entryId: j.id,
          ref: j.ref,
          date: j.date,
          type: j.type,
          description: composeLedgerNarration(j.desc, l.note),
          debitPaisa: l.debitPaisa,
          creditPaisa: l.creditPaisa,
          runningSignedPaisa,
          actorName: j.actorName,
        });
      }
    }

    return {
      account,
      cashBankAccounts: accounts.filter((a) => a.isCashBank),
      filters: { fromDate: params.fromDate ?? null, toDate: params.toDate ?? null },
      openingSignedPaisa,
      periodDebitPaisa,
      periodCreditPaisa,
      closingSignedPaisa: runningSignedPaisa,
      rows,
    };
  });
}

export async function getDailyTransactionsReport(params: {
  fromDate?: string;
  toDate?: string;
  entryType?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}) {
  return runRead(async (tx) => {
    const { journals } = await loadAccountsAndJournals(tx);
    const q = params.search?.trim().toLowerCase();
    const filtered = journals.filter(
      (j) =>
        (!params.fromDate || j.date >= params.fromDate) &&
        (!params.toDate || j.date <= params.toDate) &&
        (!params.entryType || j.type === params.entryType) &&
        (!q ||
          `${j.ref} ${j.type} ${j.desc} ${j.actorName}`.toLowerCase().includes(q)),
    );

    const totalDebitPaisa = filtered.reduce(
      (acc, j) => acc + j.lines.reduce((la, l) => la + l.debitPaisa, 0),
      0,
    );
    const totalCreditPaisa = filtered.reduce(
      (acc, j) => acc + j.lines.reduce((la, l) => la + l.creditPaisa, 0),
      0,
    );

    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, params.pageSize ?? 50));
    const start = (page - 1) * pageSize;

    return {
      totalCount: filtered.length,
      page,
      pageSize,
      totalDebitPaisa,
      totalCreditPaisa,
      rows: filtered.slice(start, start + pageSize),
    };
  });
}

export async function getContactLedgerReport(params: {
  contactId: string;
  roleScope: 'client' | 'supplier' | 'party';
  fromDate?: string;
  toDate?: string;
}) {
  return runRead(async (tx) => {
    const contact = await tx.contact.findUnique({ where: { id: params.contactId } });
    if (!contact) {
      throw notFoundError('Contact not found');
    }

    const { journals } = await loadAccountsAndJournals(tx);
    const prevDate = params.fromDate
      ? new Date(new Date(`${params.fromDate}T00:00:00Z`).getTime() - 86400_000)
          .toISOString()
          .slice(0, 10)
      : undefined;

    const opening = prevDate
      ? computeContactPositionAtDate(contact.id, journals, prevDate, params.roleScope)
      : {
          receivablePaisa: 0,
          payablePaisa: 0,
          netPositionPaisa: 0,
          sides: {
            contactId: contact.id,
            receivableArPaisa: 0,
            payableApPaisa: 0,
            customerAdvancePaisa: 0,
            supplierAdvancePaisa: 0,
          },
        };

    const closing = computeContactPositionAtDate(
      contact.id,
      journals,
      params.toDate,
      params.roleScope,
    );

    const targetCodes =
      params.roleScope === 'client'
        ? new Set(['1100', '2010'])
        : params.roleScope === 'supplier'
          ? new Set(['2000', '1110'])
          : new Set(['1100', '2000', '2010', '1110']);

    const periodJournals = journals.filter(
      (j) =>
        j.contactId === contact.id &&
        (!params.fromDate || j.date >= params.fromDate) &&
        (!params.toDate || j.date <= params.toDate),
    );

    const returnRefs = periodJournals.map((j) => j.ref);
    const returnEvents =
      returnRefs.length > 0
        ? await tx.returnEvent.findMany({
            where: { returnRef: { in: returnRefs } },
            select: { returnRef: true, reason: true },
          })
        : [];
    const reasonByRef = new Map(returnEvents.map((r) => [r.returnRef, r.reason]));

    const journalIds = periodJournals.map((j) => j.id);
    const [settlements, journalSources] =
      journalIds.length > 0
        ? await Promise.all([
            tx.settlementRecord.findMany({
              where: { journalEntryId: { in: journalIds } },
              select: { journalEntryId: true, doc: { select: { ref: true } } },
              orderBy: { createdAt: 'asc' },
            }),
            tx.journalEntry.findMany({
              where: { id: { in: journalIds } },
              select: { id: true, sourceType: true, sourceId: true },
            }),
          ])
        : [[], []];
    const allocatedRefsByJournal = new Map<string, string[]>();
    for (const s of settlements) {
      const docRef = s.doc?.ref;
      if (!s.journalEntryId || !docRef) continue;
      const list = allocatedRefsByJournal.get(s.journalEntryId) ?? [];
      if (!list.includes(docRef)) list.push(docRef);
      allocatedRefsByJournal.set(s.journalEntryId, list);
    }

    const journalSourceById = new Map(journalSources.map((js) => [js.id, js]));
    const tradeDocSourceIds = Array.from(
      new Set(
        journalSources
          .filter(
            (js) =>
              js.sourceType === 'TradeDocument' &&
              js.sourceId &&
              !allocatedRefsByJournal.has(js.id),
          )
          .map((js) => js.sourceId!),
      ),
    );
    const returnEventSourceIds = Array.from(
      new Set(
        journalSources
          .filter(
            (js) =>
              js.sourceType === 'ReturnEvent' &&
              js.sourceId &&
              !allocatedRefsByJournal.has(js.id),
          )
          .map((js) => js.sourceId!),
      ),
    );
    const [sourceTradeDocs, sourceReturnDocs] = await Promise.all([
      tradeDocSourceIds.length > 0
        ? tx.tradeDocument.findMany({
            where: { id: { in: tradeDocSourceIds } },
            select: { id: true, ref: true, isOpening: true },
          })
        : Promise.resolve([]),
      returnEventSourceIds.length > 0
        ? tx.returnEvent.findMany({
            where: { id: { in: returnEventSourceIds } },
            select: { id: true, sourceDoc: { select: { ref: true, isOpening: true } } },
          })
        : Promise.resolve([]),
    ]);
    const tradeRefByDocId = new Map(
      sourceTradeDocs.filter((d) => !d.isOpening).map((d) => [d.id, d.ref]),
    );
    const returnSourceRefById = new Map(
      sourceReturnDocs
        .filter((r) => r.sourceDoc && !r.sourceDoc.isOpening)
        .map((r) => [r.id, r.sourceDoc.ref]),
    );

    const rows: Array<{
      entryId: string;
      ref: string;
      date: string;
      type: string;
      accountCode: string;
      description: string;
      returnReason?: string;
      sourceRefs?: string;
      debitPaisa: number;
      creditPaisa: number;
      actorName: string;
    }> = [];

    for (const j of periodJournals) {
      const returnReason = reasonByRef.get(j.ref);
      const allocatedRefs = allocatedRefsByJournal.get(j.id);
      const js = journalSourceById.get(j.id);
      let sourceRefs =
        allocatedRefs && allocatedRefs.length > 0 ? allocatedRefs.join(', ') : undefined;
      if (!sourceRefs && js?.sourceType === 'TradeDocument' && js.sourceId) {
        sourceRefs = tradeRefByDocId.get(js.sourceId);
      } else if (!sourceRefs && js?.sourceType === 'ReturnEvent' && js.sourceId) {
        sourceRefs = returnSourceRefById.get(js.sourceId);
      }

      if (j.type.toLowerCase() === 'adjustment') {
        const byAcct = new Map<string, { debitPaisa: number; creditPaisa: number; notes: string[] }>();
        for (const l of j.lines) {
          if (!targetCodes.has(l.accountCode)) continue;
          const cur = byAcct.get(l.accountCode) ?? { debitPaisa: 0, creditPaisa: 0, notes: [] };
          cur.debitPaisa += l.debitPaisa;
          cur.creditPaisa += l.creditPaisa;
          if (l.note && !/^Reverse\s+/i.test(l.note)) {
            cur.notes.push(l.note);
          }
          byAcct.set(l.accountCode, cur);
        }
        for (const [accountCode, agg] of byAcct.entries()) {
          const net = agg.debitPaisa - agg.creditPaisa;
          if (net === 0) continue;
          rows.push({
            entryId: j.id,
            ref: j.ref,
            date: j.date,
            type: j.type,
            accountCode,
            description: composeLedgerNarration(j.desc, ...agg.notes),
            ...(returnReason ? { returnReason } : {}),
            ...(sourceRefs ? { sourceRefs } : {}),
            debitPaisa: net > 0 ? net : 0,
            creditPaisa: net < 0 ? -net : 0,
            actorName: j.actorName,
          });
        }
        continue;
      }

      for (const l of j.lines) {
        if (!targetCodes.has(l.accountCode)) continue;
        rows.push({
          entryId: j.id,
          ref: j.ref,
          date: j.date,
          type: j.type,
          accountCode: l.accountCode,
          description: composeLedgerNarration(j.desc, l.note),
          ...(returnReason ? { returnReason } : {}),
          ...(sourceRefs ? { sourceRefs } : {}),
          debitPaisa: l.debitPaisa,
          creditPaisa: l.creditPaisa,
          actorName: j.actorName,
        });
      }
    }

    return {
      contact: {
        id: contact.id,
        code: contact.code,
        name: contact.name,
        nameUr: contact.nameUr,
        address: contact.address,
        phone: contact.phone,
      },
      roleScope: params.roleScope,
      opening,
      closing,
      rows,
    };
  });
}

export async function getContactBalancesSummaryReport(params: {
  roleScope: 'client' | 'supplier' | 'party';
  asOfDate?: string;
  search?: string;
}) {
  return runRead(async (tx) => {
    const [contacts, { journals }] = await Promise.all([
      tx.contact.findMany({ orderBy: [{ code: 'asc' }] }),
      loadAccountsAndJournals(tx),
    ]);

    const scopedContacts = contacts.filter((c) => {
      if (params.roleScope === 'client') return c.isCustomer;
      if (params.roleScope === 'supplier') return c.isSupplier;
      return c.isCustomer && c.isSupplier;
    });

    const q = params.search?.trim().toLowerCase();
    const rows = scopedContacts
      .filter(
        (c) =>
          !q ||
          `${c.code} ${c.name} ${c.nameUr} ${c.phone} ${c.address}`.toLowerCase().includes(q),
      )
      .map((c) => {
        const pos = computeContactPositionAtDate(c.id, journals, params.asOfDate, params.roleScope);
        return {
          ...pos.sides,
          code: c.code,
          name: c.name,
          nameUr: c.nameUr,
          phone: c.phone,
          address: c.address,
          active: c.active,
          receivablePaisa: pos.receivablePaisa,
          payablePaisa: pos.payablePaisa,
        };
      });

    return {
      roleScope: params.roleScope,
      asOfDate: params.asOfDate ?? null,
      totals: {
        receivableArPaisa: rows.reduce((acc, r) => acc + r.receivableArPaisa, 0),
        payableApPaisa: rows.reduce((acc, r) => acc + r.payableApPaisa, 0),
        customerAdvancePaisa: rows.reduce((acc, r) => acc + r.customerAdvancePaisa, 0),
        supplierAdvancePaisa: rows.reduce((acc, r) => acc + r.supplierAdvancePaisa, 0),
      },
      rows,
    };
  });
}

export async function getEmployeeLedgerReport(params: {
  employeeId?: string;
  fromDate?: string;
  toDate?: string;
}) {
  return runRead(async (tx) => {
    const [employees, { journals }, accruals] = await Promise.all([
      tx.employee.findMany({
        where: params.employeeId ? { id: params.employeeId } : undefined,
        orderBy: [{ code: 'asc' }],
      }),
      loadAccountsAndJournals(tx),
      tx.staffSalaryAccrual.findMany({
        where: {
          ...(params.employeeId ? { employeeId: params.employeeId } : {}),
          ...(params.fromDate || params.toDate
            ? {
                businessDate: {
                  ...(params.fromDate ? { gte: params.fromDate } : {}),
                  ...(params.toDate ? { lte: params.toDate } : {}),
                },
              }
            : {}),
        },
        orderBy: [{ businessDate: 'asc' }, { ref: 'asc' }],
      }),
    ]);

    const summaries = employees.map((emp) => {
      const pos = computeContactPositionAtDate(emp.id, journals, params.toDate, 'employee');
      return {
        employeeId: emp.id,
        code: emp.code,
        name: emp.name,
        staffAdvancePaisa: pos.sides.receivableArPaisa,
        salaryPayablePaisa: pos.sides.payableApPaisa,
      };
    });

    const empIds = new Set(employees.map((e) => e.id));
    const entries = journals.filter(
      (j) =>
        j.contactId &&
        empIds.has(j.contactId) &&
        (!params.fromDate || j.date >= params.fromDate) &&
        (!params.toDate || j.date <= params.toDate),
    );

    return {
      summaries,
      totals: {
        staffAdvancePaisa: summaries.reduce((acc, s) => acc + s.staffAdvancePaisa, 0),
        salaryPayablePaisa: summaries.reduce((acc, s) => acc + s.salaryPayablePaisa, 0),
      },
      accruals: accruals.map((a) => ({
        id: a.id,
        ref: a.ref,
        employeeId: a.employeeId,
        date: a.businessDate,
        amountPaisa: fromDbPaisa(a.amountPaisa, 'accrual.amountPaisa'),
        paidPaisa: fromDbPaisa(a.paidPaisa, 'accrual.paidPaisa'),
        note: a.note,
      })),
      entries,
    };
  });
}

export async function getStockReport(params: {
  asOfDate?: string;
  category?: string;
  search?: string;
}) {
  return runRead(async (tx) => {
    const [products, layers, movements] = await Promise.all([
      tx.product.findMany({
        where: params.category ? { category: params.category } : undefined,
        orderBy: [{ sku: 'asc' }],
      }),
      tx.fifoLayer.findMany(),
      params.asOfDate
        ? tx.inventoryMovement.findMany({
            where: { businessDate: { lte: params.asOfDate } },
            orderBy: [{ businessDate: 'asc' }, { createdAt: 'asc' }],
          })
        : Promise.resolve([]),
    ]);

    const movementDtos = movements.map(toMovementDto);
    const q = params.search?.trim().toLowerCase();

    const rows = products
      .filter(
        (p) =>
          !q ||
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          p.barcode.toLowerCase().includes(q),
      )
      .map((p) => {
        if (params.asOfDate) {
          const hist = computeProductStockAtDate(p.id, movementDtos, params.asOfDate);
          return {
            productId: p.id,
            sku: p.sku,
            name: p.name,
            nameUr: p.nameUr,
            barcode: p.barcode,
            category: p.category,
            unit: p.unit,
            retailPrice: (fromDbPaisa(p.retailPaisa, 'Product.retailPaisa') / 100).toFixed(2),
            wholesalePrice: (fromDbPaisa(p.wholesalePaisa, 'Product.wholesalePaisa') / 100).toFixed(2),
            active: p.active,
            onHandQty: hist.qtyText,
            totalValuePaisa: hist.valuePaisa,
            avgCostPaisa: hist.costRatePaisa,
            minStockQty: p.minStockQty,
          };
        }

        const pLayers = layers.filter((l) => l.productId === p.id);
        const qtyDec = qtyRound(
          pLayers.reduce((acc, l) => acc.plus(new Decimal(l.remainingQty)), new Decimal(0)),
        );
        const valPaisa = pLayers.reduce(
          (acc, l) => acc + fromDbPaisa(l.remainingValuePaisa, 'layer.remainingValuePaisa'),
          0,
        );
        const avgCostPaisa = qtyDec.gt(0)
          ? new Decimal(valPaisa).div(qtyDec).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber()
          : 0;
        return {
          productId: p.id,
          sku: p.sku,
          name: p.name,
          nameUr: p.nameUr,
          barcode: p.barcode,
          category: p.category,
          unit: p.unit,
          retailPrice: (fromDbPaisa(p.retailPaisa, 'Product.retailPaisa') / 100).toFixed(2),
          wholesalePrice: (fromDbPaisa(p.wholesalePaisa, 'Product.wholesalePaisa') / 100).toFixed(2),
          active: p.active,
          onHandQty: qtyDec.toString(),
          totalValuePaisa: valPaisa,
          avgCostPaisa,
          minStockQty: p.minStockQty,
        };
      });

    return {
      asOfDate: params.asOfDate ?? null,
      totalValuePaisa: rows.reduce((acc, r) => acc + r.totalValuePaisa, 0),
      rows,
    };
  });
}

export async function getProductLedgerReport(params: {
  productId: string;
  fromDate?: string;
  toDate?: string;
}) {
  return runRead(async (tx) => {
    const product = await tx.product.findUnique({ where: { id: params.productId } });
    if (!product) {
      throw notFoundError('Product not found');
    }

    const movements = await tx.inventoryMovement.findMany({
      where: {
        productId: product.id,
        ...(params.toDate ? { businessDate: { lte: params.toDate } } : {}),
      },
      orderBy: [{ businessDate: 'asc' }, { createdAt: 'asc' }],
    });
    const dtos = movements.map(toMovementDto);

    const prevDate = params.fromDate
      ? new Date(new Date(`${params.fromDate}T00:00:00Z`).getTime() - 86400_000)
          .toISOString()
          .slice(0, 10)
      : undefined;

    const opening = prevDate
      ? computeProductStockAtDate(product.id, dtos, prevDate)
      : { qtyDec: new Decimal(0), qtyText: '0', valuePaisa: 0, costRatePaisa: 0 };

    const period = params.fromDate ? dtos.filter((m) => m.date >= params.fromDate!) : dtos;
    let runningQty = opening.qtyDec;
    let runningValPaisa = opening.valuePaisa;

    const rows = period.map((m) => {
      const ch = new Decimal(m.qtyChange);
      const absCost = Math.abs(m.costPaisa);
      runningQty = qtyRound(runningQty.plus(ch));
      if (ch.gt(0)) runningValPaisa += absCost;
      else if (ch.lt(0)) runningValPaisa -= absCost;
      return {
        ...m,
        costPaisa: absCost,
        runningQty: runningQty.toString(),
        runningValuePaisa: runningValPaisa,
      };
    });

    return {
      product: { id: product.id, sku: product.sku, name: product.name, unit: product.unit },
      openingQty: opening.qtyText,
      openingValuePaisa: opening.valuePaisa,
      closingQty: runningQty.toString(),
      closingValuePaisa: runningValPaisa,
      rows,
    };
  });
}

export async function getSalesSummaryReport(params: {
  fromDate?: string;
  toDate?: string;
  saleType?: 'Retail' | 'Wholesale';
  contactId?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}) {
  return runRead(async (tx) => {
    const rawDocs = await tx.tradeDocument.findMany({
      where: {
        kind: 'sale',
        isOpening: false,
        isOtherIncome: false,
        status: 'POSTED',
        ...(params.saleType ? { saleType: params.saleType } : {}),
        ...(params.contactId ? { contactId: params.contactId } : {}),
        ...(params.fromDate || params.toDate
          ? {
              businessDate: {
                ...(params.fromDate ? { gte: params.fromDate } : {}),
                ...(params.toDate ? { lte: params.toDate } : {}),
              },
            }
          : {}),
      },
      include: { returns: true, contact: { select: { name: true, nameUr: true, code: true } } },
      orderBy: [{ businessDate: 'desc' }, { createdAt: 'desc' }],
    });
    const q = params.search?.trim().toLowerCase();
    const docs = q
      ? rawDocs.filter((d) =>
          `${d.ref} ${d.printName ?? ''} ${d.actorName} ${d.contact?.name ?? ''} ${d.contact?.nameUr ?? ''} ${d.contact?.code ?? ''}`
            .toLowerCase()
            .includes(q),
        )
      : rawDocs;

    let grossSalesPaisa = 0;
    let discountsPaisa = 0;
    let chargesPaisa = 0;
    let returnsPaisa = 0;
    let netSalesPaisa = 0;
    let retailSalesPaisa = 0;
    let wholesaleSalesPaisa = 0;
    let cogsPaisa = 0;
    let paidPaisa = 0;

    for (const d of docs) {
      const retTotal = d.returns.reduce(
        (acc, r) => acc + fromDbPaisa(r.totalPaisa, 'ret.total'),
        0,
      );
      const retCost = d.returns.reduce(
        (acc, r) => acc + fromDbPaisa(r.costPaisa, 'ret.cost'),
        0,
      );
      const docNet = fromDbPaisa(d.netPaisa, 'doc.netPaisa') - retTotal;
      grossSalesPaisa += fromDbPaisa(d.grossPaisa, 'doc.grossPaisa');
      discountsPaisa +=
        fromDbPaisa(d.itemDiscountPaisa, 'doc.itemDisc') +
        fromDbPaisa(d.billDiscountPaisa, 'doc.billDisc');
      chargesPaisa += fromDbPaisa(d.chargesPaisa, 'doc.charges');
      returnsPaisa += retTotal;
      netSalesPaisa += docNet;
      if (d.saleType === 'Wholesale') wholesaleSalesPaisa += docNet;
      else retailSalesPaisa += docNet;
      cogsPaisa += fromDbPaisa(d.costPaisa, 'doc.costPaisa') - retCost;
      paidPaisa += fromDbPaisa(d.paidPaisa, 'doc.paidPaisa');
    }

    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, params.pageSize ?? 50));
    const start = (page - 1) * pageSize;

    return {
      totalCount: docs.length,
      page,
      pageSize,
      totals: {
        grossSalesPaisa,
        discountsPaisa,
        chargesPaisa,
        returnsPaisa,
        netSalesPaisa,
        retailSalesPaisa,
        wholesaleSalesPaisa,
        cogsPaisa,
        grossProfitPaisa: netSalesPaisa - cogsPaisa,
        paidPaisa,
      },
      rows: docs.slice(start, start + pageSize).map((d) => ({
        id: d.id,
        ref: d.ref,
        date: d.businessDate,
        saleType: d.saleType,
        contactId: d.contactId,
        totalPaisa: fromDbPaisa(d.totalPaisa, 'doc.totalPaisa'),
        paidPaisa: fromDbPaisa(d.paidPaisa, 'doc.paidPaisa'),
        costPaisa: fromDbPaisa(d.costPaisa, 'doc.costPaisa'),
        returnedPaisa: d.returns.reduce((acc, r) => acc + fromDbPaisa(r.totalPaisa, 'r.total'), 0),
        actorName: d.actorName,
      })),
    };
  });
}

export async function getPurchaseSummaryReport(params: {
  fromDate?: string;
  toDate?: string;
  contactId?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}) {
  return runRead(async (tx) => {
    const rawDocs = await tx.tradeDocument.findMany({
      where: {
        kind: 'purchase',
        isOpening: false,
        status: 'POSTED',
        ...(params.contactId ? { contactId: params.contactId } : {}),
        ...(params.fromDate || params.toDate
          ? {
              businessDate: {
                ...(params.fromDate ? { gte: params.fromDate } : {}),
                ...(params.toDate ? { lte: params.toDate } : {}),
              },
            }
          : {}),
      },
      include: { returns: true, contact: { select: { name: true, nameUr: true, code: true } } },
      orderBy: [{ businessDate: 'desc' }, { createdAt: 'desc' }],
    });
    const q = params.search?.trim().toLowerCase();
    const docs = q
      ? rawDocs.filter((d) =>
          `${d.ref} ${d.supplierRef ?? ''} ${d.supplierPurchaseRef ?? ''} ${d.actorName} ${d.contact?.name ?? ''} ${d.contact?.nameUr ?? ''} ${d.contact?.code ?? ''}`
            .toLowerCase()
            .includes(q),
        )
      : rawDocs;

    let grossPurchasesPaisa = 0;
    let discountsPaisa = 0;
    let returnsPaisa = 0;
    let netPurchasesPaisa = 0;
    let paidPaisa = 0;

    for (const d of docs) {
      const retTotal = d.returns.reduce(
        (acc, r) => acc + fromDbPaisa(r.totalPaisa, 'ret.total'),
        0,
      );
      grossPurchasesPaisa += fromDbPaisa(d.grossPaisa, 'doc.grossPaisa');
      discountsPaisa +=
        fromDbPaisa(d.itemDiscountPaisa, 'doc.itemDisc') +
        fromDbPaisa(d.billDiscountPaisa, 'doc.billDisc');
      returnsPaisa += retTotal;
      netPurchasesPaisa += fromDbPaisa(d.totalPaisa, 'doc.totalPaisa') - retTotal;
      paidPaisa += fromDbPaisa(d.paidPaisa, 'doc.paidPaisa');
    }

    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, params.pageSize ?? 50));
    const start = (page - 1) * pageSize;

    return {
      totalCount: docs.length,
      page,
      pageSize,
      totals: {
        grossPurchasesPaisa,
        discountsPaisa,
        returnsPaisa,
        netPurchasesPaisa,
        paidPaisa,
      },
      rows: docs.slice(start, start + pageSize).map((d) => ({
        id: d.id,
        ref: d.ref,
        date: d.businessDate,
        contactId: d.contactId,
        supplierRef: d.supplierRef,
        supplierPurchaseRef: d.supplierPurchaseRef,
        totalPaisa: fromDbPaisa(d.totalPaisa, 'doc.totalPaisa'),
        paidPaisa: fromDbPaisa(d.paidPaisa, 'doc.paidPaisa'),
        returnedPaisa: d.returns.reduce((acc, r) => acc + fromDbPaisa(r.totalPaisa, 'r.total'), 0),
        actorName: d.actorName,
      })),
    };
  });
}

export async function getRecoveryReport(params: {
  fromDate?: string;
  toDate?: string;
  contactId?: string;
}) {
  const rows = await prisma.settlementRecord.findMany({
    where: {
      kind: 'Receipt',
      allocationKind: { in: ['document', 'opening'] },
      ...(params.contactId ? { contactId: params.contactId } : {}),
      ...(params.fromDate || params.toDate
        ? {
            businessDate: {
              ...(params.fromDate ? { gte: params.fromDate } : {}),
              ...(params.toDate ? { lte: params.toDate } : {}),
            },
          }
        : {}),
    },
    orderBy: [{ businessDate: 'desc' }, { createdAt: 'desc' }],
  });

  const mapped = rows.map((r) => ({
    id: r.id,
    ref: r.ref,
    date: r.businessDate,
    contactId: r.contactId,
    docId: r.docId,
    accountCode: r.accountCode,
    amountPaisa: fromDbPaisa(r.amountPaisa, 'stl.amountPaisa'),
  }));

  return {
    totalRecoveredPaisa: mapped.reduce((acc, r) => acc + r.amountPaisa, 0),
    rows: mapped,
  };
}

export async function getExpensesDetailReport(params: {
  fromDate?: string;
  toDate?: string;
  accountCode?: string;
}) {
  return runRead(async (tx) => {
    const [{ accounts, journals }, expenses] = await Promise.all([
      loadAccountsAndJournals(tx),
      tx.expenseRecord.findMany({
        where: {
          ...(params.accountCode ? { accountCode: params.accountCode } : {}),
          ...(params.fromDate || params.toDate
            ? {
                businessDate: {
                  ...(params.fromDate ? { gte: params.fromDate } : {}),
                  ...(params.toDate ? { lte: params.toDate } : {}),
                },
              }
            : {}),
        },
        orderBy: [{ businessDate: 'desc' }, { createdAt: 'desc' }],
      }),
    ]);

    const pnl = computeProfitAndLoss(accounts, journals, params.fromDate, params.toDate);
    return {
      operatingExpensesPaisa: pnl.operatingExpensesPaisa,
      operatingExpenseLines: pnl.operatingExpenseLines,
      rows: expenses.map((e) => ({
        id: e.id,
        ref: e.ref,
        date: e.businessDate,
        accountCode: e.accountCode,
        accountName: e.accountName,
        description: e.description,
        amountPaisa: fromDbPaisa(e.amountPaisa, 'exp.amountPaisa'),
        paymentAccountCode: e.paymentAccountCode,
        actorName: e.actorName,
      })),
    };
  });
}

export async function getProductProfitabilityReport(params: {
  fromDate?: string;
  toDate?: string;
  category?: string;
  productId?: string;
}) {
  return runRead(async (tx) => {
    const [products, saleDocs, saleReturns] = await Promise.all([
      tx.product.findMany({
        where: {
          ...(params.category ? { category: params.category } : {}),
          ...(params.productId ? { id: params.productId } : {}),
        },
        orderBy: [{ category: 'asc' }, { name: 'asc' }],
      }),
      tx.tradeDocument.findMany({
        where: {
          kind: 'sale',
          isOpening: false,
          isOtherIncome: false,
          status: 'POSTED',
          ...(params.fromDate || params.toDate
            ? {
                businessDate: {
                  ...(params.fromDate ? { gte: params.fromDate } : {}),
                  ...(params.toDate ? { lte: params.toDate } : {}),
                },
              }
            : {}),
        },
        include: { lines: true },
      }),
      tx.returnEvent.findMany({
        where: {
          sourceDoc: { kind: 'sale', isOpening: false, isOtherIncome: false, status: 'POSTED' },
          ...(params.fromDate || params.toDate
            ? {
                returnDate: {
                  ...(params.fromDate ? { gte: params.fromDate } : {}),
                  ...(params.toDate ? { lte: params.toDate } : {}),
                },
              }
            : {}),
        },
        include: { lines: true },
      }),
    ]);

    const productMap = new Map(products.map((p) => [p.id, p]));
    const accMap = new Map<
      string,
      {
        soldQty: Decimal;
        returnedQty: Decimal;
        grossSalesPaisa: number;
        returnsPaisa: number;
        cogsPaisa: number;
      }
    >();

    for (const doc of saleDocs) {
      for (const line of doc.lines) {
        if (!productMap.has(line.productId)) continue;
        const cur = accMap.get(line.productId) ?? {
          soldQty: new Decimal(0),
          returnedQty: new Decimal(0),
          grossSalesPaisa: 0,
          returnsPaisa: 0,
          cogsPaisa: 0,
        };
        cur.soldQty = cur.soldQty.plus(new Decimal(line.baseTotalQty));
        cur.grossSalesPaisa += fromDbPaisa(line.totalPaisa, 'TradeDocumentLine.totalPaisa');
        cur.cogsPaisa += fromDbPaisa(line.costPaisa ?? 0n, 'TradeDocumentLine.costPaisa');
        accMap.set(line.productId, cur);
      }
    }

    for (const ret of saleReturns) {
      for (const rl of ret.lines) {
        if (!productMap.has(rl.productId)) continue;
        const cur = accMap.get(rl.productId) ?? {
          soldQty: new Decimal(0),
          returnedQty: new Decimal(0),
          grossSalesPaisa: 0,
          returnsPaisa: 0,
          cogsPaisa: 0,
        };
        cur.returnedQty = cur.returnedQty.plus(new Decimal(rl.returnedBaseQty));
        cur.returnsPaisa += fromDbPaisa(rl.totalPaisa, 'ReturnLine.totalPaisa');
        cur.cogsPaisa -= fromDbPaisa(rl.costPaisa, 'ReturnLine.costPaisa');
        accMap.set(rl.productId, cur);
      }
    }

    const rows = Array.from(accMap.entries()).map(([productId, m]) => {
      const p = productMap.get(productId)!;
      const netSoldQty = qtyRound(m.soldQty.minus(m.returnedQty));
      const netSalesPaisa = m.grossSalesPaisa - m.returnsPaisa;
      const grossProfitPaisa = netSalesPaisa - m.cogsPaisa;
      const grossMarginPct =
        netSalesPaisa > 0
          ? Number(((grossProfitPaisa / netSalesPaisa) * 100).toFixed(2))
          : null;
      return {
        productId,
        sku: p.sku,
        name: p.name,
        nameUr: p.nameUr,
        category: p.category,
        unit: p.unit,
        soldQty: qtyRound(m.soldQty).toString(),
        returnedQty: qtyRound(m.returnedQty).toString(),
        netSoldQty: netSoldQty.toString(),
        grossSalesPaisa: m.grossSalesPaisa,
        returnsPaisa: m.returnsPaisa,
        netSalesPaisa,
        fifoCogsPaisa: m.cogsPaisa,
        grossProfitPaisa,
        grossMarginPct,
      };
    });

    const totals = rows.reduce(
      (acc, r) => ({
        grossSalesPaisa: acc.grossSalesPaisa + r.grossSalesPaisa,
        returnsPaisa: acc.returnsPaisa + r.returnsPaisa,
        netSalesPaisa: acc.netSalesPaisa + r.netSalesPaisa,
        fifoCogsPaisa: acc.fifoCogsPaisa + r.fifoCogsPaisa,
        grossProfitPaisa: acc.grossProfitPaisa + r.grossProfitPaisa,
      }),
      {
        grossSalesPaisa: 0,
        returnsPaisa: 0,
        netSalesPaisa: 0,
        fifoCogsPaisa: 0,
        grossProfitPaisa: 0,
      },
    );

    return { rows, totals };
  });
}
