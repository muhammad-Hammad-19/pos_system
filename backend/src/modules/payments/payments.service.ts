import { z } from 'zod';
import {
  conflictError,
  notFoundError,
  validationError,
} from '../../common/errors/AppError';
import { fromDbPaisa, toDbPaisa, toMinorUnits } from '../../common/precision/money';
import {
  allocateNextSequence,
  assertOpenBusinessDate,
  createPostedJournalEntry,
  executeIdempotentCommand,
  type PrismaTx,
} from '../../common/transactions/transactionManager';
import { prisma } from '../../lib/prisma';
import {
  allocatePaymentOldestFirst,
  postPartySetoffSchema,
  postPaymentBatchSchema,
  postSalaryAccrualSchema,
  PROTECTED_CONTROL_CODES,
  type ContactSideBalances,
  type ExpenseRecord,
  type JournalEntry,
  type JournalLine,
  type OpenItemPreview,
  type PaymentRouteKind,
  type PostPartySetoffInput,
  type PostPaymentBatchInput,
  type PostSalaryAccrualInput,
  type SettlementRecord,
  type StaffBalanceSummary,
  type StaffSalaryAccrual,
} from '../../shared';
import type { AuthenticatedActor } from '../../types/express';
import { getPostedAccountBalancesMap } from '../accounts/accounts.service';
import { recordAudit } from '../audit/audit.service';

export const postAdvanceOffsetSchema = z.object({
  contactId: z.string().min(1),
  side: z.enum(['sale', 'purchase']),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  amount: z.string().trim().min(1),
  note: z.string().trim().max(240).default(''),
});

export type PostAdvanceOffsetInput = z.infer<typeof postAdvanceOffsetSchema>;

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

function getDocOpenPaisa(doc: {
  totalPaisa: bigint;
  paidPaisa: bigint;
  offsetPaisa: bigint;
  returned: boolean;
  returns: Array<{ totalPaisa: bigint }>;
}): number {
  if (doc.returned) return 0;
  const returnedPaisa = doc.returns.reduce((acc, r) => acc + r.totalPaisa, 0n);
  const open = doc.totalPaisa - doc.paidPaisa - doc.offsetPaisa - returnedPaisa;
  return open > 0n ? fromDbPaisa(open, 'TradeDocument.openPaisa') : 0;
}

async function getEligibleOpenDocs(
  db: PrismaTx | typeof prisma,
  contactId: string,
  side: 'sale' | 'purchase',
  asOfDate?: string,
) {
  const docs = await db.tradeDocument.findMany({
    where: {
      contactId,
      kind: side,
      status: 'POSTED',
      returned: false,
      ...(asOfDate ? { businessDate: { lte: asOfDate } } : {}),
    },
    include: { returns: { select: { totalPaisa: true } } },
    orderBy: [{ businessDate: 'asc' }, { createdAt: 'asc' }, { ref: 'asc' }, { id: 'asc' }],
  });
  return docs.filter((d) => getDocOpenPaisa(d) > 0);
}

async function getPostedEntityAccountBalancePaisa(
  db: PrismaTx | typeof prisma,
  entity: { contactId?: string; employeeId?: string },
  accountCode: string,
  asOfDate?: string,
): Promise<number> {
  const lines = await db.journalLine.findMany({
    where: {
      accountCode,
      ...(entity.contactId ? { contactId: entity.contactId } : {}),
      ...(entity.employeeId ? { employeeId: entity.employeeId } : {}),
      entry: {
        status: { in: ['POSTED', 'REVERSED'] },
        ...(asOfDate ? { businessDate: { lte: asOfDate } } : {}),
      },
    },
    select: { debitPaisa: true, creditPaisa: true },
  });
  let net = 0n;
  for (const l of lines) {
    net += l.debitPaisa - l.creditPaisa;
  }
  return fromDbPaisa(net, `EntityBalance.${accountCode}`);
}

export async function listEligibleOpenItems(
  contactId: string,
  side: 'sale' | 'purchase',
): Promise<OpenItemPreview[]> {
  const docs = await getEligibleOpenDocs(prisma, contactId, side);
  return docs.map((d) => ({
    docId: d.id,
    ref: d.ref,
    date: d.businessDate,
    openPaisa: getDocOpenPaisa(d),
    isOpening: d.isOpening,
  }));
}

export async function getContactSideBalances(contactId?: string): Promise<ContactSideBalances[]> {
  const contacts = await prisma.contact.findMany({
    where: contactId ? { id: contactId } : undefined,
    orderBy: [{ code: 'asc' }],
  });

  const results: ContactSideBalances[] = [];
  for (const c of contacts) {
    const [saleDocs, purchaseDocs, custAdvSigned, supAdvSigned] = await Promise.all([
      getEligibleOpenDocs(prisma, c.id, 'sale'),
      getEligibleOpenDocs(prisma, c.id, 'purchase'),
      getPostedEntityAccountBalancePaisa(prisma, { contactId: c.id }, '2010'),
      getPostedEntityAccountBalancePaisa(prisma, { contactId: c.id }, '1110'),
    ]);
    results.push({
      contactId: c.id,
      receivableArPaisa: saleDocs.reduce((acc, d) => acc + getDocOpenPaisa(d), 0),
      payableApPaisa: purchaseDocs.reduce((acc, d) => acc + getDocOpenPaisa(d), 0),
      customerAdvancePaisa: Math.max(0, -custAdvSigned),
      supplierAdvancePaisa: Math.max(0, supAdvSigned),
    });
  }
  return results;
}

export async function listStaffBalances(): Promise<StaffBalanceSummary[]> {
  const employees = await prisma.employee.findMany({ orderBy: [{ code: 'asc' }] });
  const results: StaffBalanceSummary[] = [];
  for (const emp of employees) {
    const [payableSigned, advanceSigned] = await Promise.all([
      getPostedEntityAccountBalancePaisa(prisma, { employeeId: emp.id }, '2040'),
      getPostedEntityAccountBalancePaisa(prisma, { employeeId: emp.id }, '1120'),
    ]);
    results.push({
      employeeId: emp.id,
      salaryPayablePaisa: Math.max(0, -payableSigned),
      staffAdvancePaisa: Math.max(0, advanceSigned),
    });
  }
  return results;
}

export async function listSalaryAccruals(employeeId?: string): Promise<StaffSalaryAccrual[]> {
  const rows = await prisma.staffSalaryAccrual.findMany({
    where: employeeId ? { employeeId } : undefined,
    orderBy: [{ businessDate: 'desc' }, { createdAt: 'desc' }],
  });
  return rows.map((r) => ({
    id: r.id,
    ref: r.ref,
    employeeId: r.employeeId,
    date: r.businessDate,
    amountPaisa: fromDbPaisa(r.amountPaisa, 'StaffSalaryAccrual.amountPaisa'),
    paidPaisa: fromDbPaisa(r.paidPaisa, 'StaffSalaryAccrual.paidPaisa'),
    note: r.note,
    actorName: r.actorName,
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function postSalaryAccrual(
  rawInput: PostSalaryAccrualInput,
  actor: AuthenticatedActor,
  context: { requestId?: string; ipAddress?: string } = {},
): Promise<{ replayed: boolean; statusCode: number; data: StaffSalaryAccrual }> {
  const input = postSalaryAccrualSchema.parse(rawInput);

  return executeIdempotentCommand({
    requestId: context.requestId,
    actorUserId: actor.userId,
    operation: 'SALARY_ACCRUAL_POST',
    payload: input,
    statusCode: 201,
    handler: async (tx) => {
      await assertOpenBusinessDate(tx, input.date);
      const emp = await tx.employee.findUnique({ where: { id: input.employeeId } });
      if (!emp || !emp.active) {
        throw notFoundError('Active employee not found');
      }

      const amountPaisa = toMinorUnits(input.amount);
      const { ref } = await allocateNextSequence(tx, 'salary_accrual', 'SAL', 4);

      const accrual = await tx.staffSalaryAccrual.create({
        data: {
          ref,
          employeeId: emp.id,
          businessDate: input.date,
          amountPaisa: toDbPaisa(amountPaisa, 'StaffSalaryAccrual.amountPaisa'),
          paidPaisa: 0n,
          note: input.note || `Salary accrued · ${emp.name}`,
          actorUserId: actor.userId,
          actorName: actor.displayName,
        },
      });

      const journal = await createPostedJournalEntry(tx, {
        ref,
        businessDate: input.date,
        entryType: 'Adjustment',
        description: `Salary accrued · ${emp.name}${input.note ? ` · ${input.note}` : ''}`,
        employeeId: emp.id,
        sourceType: 'StaffSalaryAccrual',
        sourceId: accrual.id,
        actorUserId: actor.userId,
        actorName: actor.displayName,
        lines: [
          { accountCode: '6010', debitPaisa: amountPaisa, creditPaisa: 0, employeeId: emp.id },
          { accountCode: '2040', debitPaisa: 0, creditPaisa: amountPaisa, employeeId: emp.id },
        ],
      });

      await tx.staffSalaryAccrual.update({
        where: { id: accrual.id },
        data: { journalEntryId: journal.id },
      });
      await tx.employee.update({
        where: { id: emp.id },
        data: { hasActivity: true },
      });

      await recordAudit(tx, {
        actorUserId: actor.userId,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        action: 'SALARY_ACCRUAL_POSTED',
        entityType: 'StaffSalaryAccrual',
        entityId: accrual.id,
        outcome: 'SUCCESS',
        metadata: { ref, employeeId: emp.id, amountPaisa },
        ipAddress: context.ipAddress,
        requestId: context.requestId,
      });

      return {
        id: accrual.id,
        ref: accrual.ref,
        employeeId: accrual.employeeId,
        date: accrual.businessDate,
        amountPaisa,
        paidPaisa: 0,
        note: accrual.note,
        actorName: accrual.actorName,
        createdAt: accrual.createdAt.toISOString(),
      };
    },
  });
}

export async function listExpenseRecords(): Promise<ExpenseRecord[]> {
  const rows = await prisma.expenseRecord.findMany({
    orderBy: [{ businessDate: 'desc' }, { createdAt: 'desc' }],
  });
  return rows.map((r) => ({
    id: r.id,
    ref: r.ref,
    date: r.businessDate,
    accountCode: r.accountCode,
    accountName: r.accountName,
    description: r.description,
    amountPaisa: fromDbPaisa(r.amountPaisa, 'ExpenseRecord.amountPaisa'),
    paidPaisa: fromDbPaisa(r.paidPaisa, 'ExpenseRecord.paidPaisa'),
    paymentAccountCode: r.paymentAccountCode,
    actorName: r.actorName,
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function listSettlementRecords(): Promise<SettlementRecord[]> {
  const rows = await prisma.settlementRecord.findMany({
    orderBy: [{ businessDate: 'desc' }, { createdAt: 'desc' }],
  });
  return rows.map((r) => ({
    id: r.id,
    date: r.businessDate,
    ref: r.ref,
    contactId: r.contactId ?? r.employeeId ?? '',
    docId: r.docId ?? undefined,
    kind: r.kind as SettlementRecord['kind'],
    allocationKind: r.allocationKind as SettlementRecord['allocationKind'],
    batchId: r.batchId ?? undefined,
    accountCode: r.accountCode,
    amountPaisa: fromDbPaisa(r.amountPaisa, 'SettlementRecord.amountPaisa'),
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function listPaymentJournals(routeKind: PaymentRouteKind): Promise<JournalEntry[]> {
  const [cashAccounts, expenses, contacts, employees, journals] = await Promise.all([
    prisma.chartAccount.findMany({ where: { isCashBank: true }, select: { code: true } }),
    prisma.expenseRecord.findMany({ select: { ref: true } }),
    prisma.contact.findMany({ select: { id: true, isCustomer: true, isSupplier: true } }),
    prisma.employee.findMany({ select: { id: true } }),
    prisma.journalEntry.findMany({
      where: { status: { in: ['POSTED', 'REVERSED'] } },
      include: { lines: { orderBy: { lineIndex: 'asc' } } },
      orderBy: [{ businessDate: 'desc' }, { createdAt: 'desc' }],
    }),
  ]);

  const cashCodes = new Set(cashAccounts.map((a) => a.code));
  const expenseRefs = new Set(expenses.map((e) => e.ref));
  const contactMap = new Map(contacts.map((c) => [c.id, c]));
  const empSet = new Set(employees.map((e) => e.id));

  return journals
    .filter((j) => {
      if ((routeKind === 'partyReceipt' || routeKind === 'partyPayment') && j.ref.startsWith('OFF-')) {
        const c = j.contactId ? contactMap.get(j.contactId) : undefined;
        return Boolean(c && c.isCustomer && c.isSupplier);
      }
      if (routeKind === 'staffPay' && j.ref.startsWith('OFF-')) {
        return Boolean(j.employeeId && empSet.has(j.employeeId));
      }

      const hasCash = j.lines.some(
        (l) => cashCodes.has(l.accountCode) && (l.debitPaisa > 0n || l.creditPaisa > 0n),
      );
      if (!hasCash) return false;
      const incoming = j.lines.some((l) => cashCodes.has(l.accountCode) && l.debitPaisa > 0n);
      const outgoing = j.lines.some((l) => cashCodes.has(l.accountCode) && l.creditPaisa > 0n);

      if (routeKind === 'expenses') return expenseRefs.has(j.ref);
      if (routeKind === 'staffPay') return Boolean(j.employeeId && empSet.has(j.employeeId)) && outgoing;

      const contact = j.contactId ? contactMap.get(j.contactId) : undefined;
      if (!contact) return false;

      if (routeKind === 'partyReceipt') {
        return (
          contact.isCustomer &&
          contact.isSupplier &&
          incoming &&
          j.lines.some((l) => ['1100', '2010', '1110'].includes(l.accountCode) && l.creditPaisa > 0n)
        );
      }
      if (routeKind === 'partyPayment') {
        return (
          contact.isCustomer &&
          contact.isSupplier &&
          outgoing &&
          j.lines.some((l) => ['2000', '1110', '2010'].includes(l.accountCode) && l.debitPaisa > 0n)
        );
      }
      if (routeKind === 'cashReceipt') {
        return (
          contact.isCustomer &&
          incoming &&
          j.lines.some((l) => ['1100', '2010'].includes(l.accountCode) && l.creditPaisa > 0n)
        );
      }
      if (routeKind === 'customerPay') {
        return (
          contact.isCustomer &&
          outgoing &&
          j.lines.some((l) => l.accountCode === '2010' && l.debitPaisa > 0n)
        );
      }
      if (routeKind === 'cashPayment') {
        return (
          contact.isSupplier &&
          outgoing &&
          j.lines.some((l) => ['2000', '1110'].includes(l.accountCode) && l.debitPaisa > 0n)
        );
      }
      if (routeKind === 'supplierRefund') {
        return (
          contact.isSupplier &&
          incoming &&
          j.lines.some((l) => l.accountCode === '1110' && l.creditPaisa > 0n)
        );
      }
      return false;
    })
    .map(toJournalEntryDto);
}

export async function postPaymentBatch(
  rawInput: PostPaymentBatchInput,
  actor: AuthenticatedActor,
  context: { requestId?: string; ipAddress?: string } = {},
): Promise<{ replayed: boolean; statusCode: number; data: JournalEntry[] }> {
  const input = postPaymentBatchSchema.parse(rawInput);

  return executeIdempotentCommand({
    requestId: context.requestId,
    actorUserId: actor.userId,
    operation: 'PAYMENT_BATCH_POST',
    payload: input,
    statusCode: 201,
    handler: async (tx) => {
      await assertOpenBusinessDate(tx, input.date);

      const payAccount = await tx.chartAccount.findUnique({
        where: { code: input.paymentAccountCode },
      });
      if (!payAccount || !payAccount.isCashBank || !payAccount.active) {
        throw validationError('Valid active Cash/Bank payment account is required');
      }

      const allowedByRoute: Record<PaymentRouteKind, Set<string>> = {
        cashReceipt: new Set(['sale', 'clientAdvance']),
        customerPay: new Set(['clientRefund']),
        expenses: new Set(['expense']),
        cashPayment: new Set(['purchase', 'supplierAdvance']),
        staffPay: new Set(['salary', 'staffAdvance', 'staffAdvanceOffset']),
        partyReceipt: new Set(['sale', 'clientAdvance', 'supplierRefund']),
        partyPayment: new Set(['purchase', 'supplierAdvance', 'clientRefund']),
        supplierRefund: new Set(['supplierRefund']),
      };

      const dt = input.date;
      const shadowDocs = new Map<string, number>();
      const shadowSalaries = new Map<string, number>();
      const shadowClientAdv = new Map<string, number>();
      const shadowSupAdv = new Map<string, number>();
      const shadowStaffAdv = new Map<string, number>();

      let totalCashDeltaPaisa = 0;
      const balances = await getPostedAccountBalancesMap(tx);
      const startCashBalancePaisa = fromDbPaisa(
        balances.get(payAccount.code) ?? 0n,
        'payAccount.balance',
      );

      for (const row of input.rows) {
        if (!allowedByRoute[input.routeKind].has(row.transactionType)) {
          throw validationError(`Transaction type "${row.transactionType}" is not allowed on "${input.routeKind}"`);
        }
        const amountPaisa = toMinorUnits(row.amount);

        if (row.transactionType === 'expense') {
          const expAcc = await tx.chartAccount.findUnique({ where: { code: row.targetId } });
          if (
            !expAcc ||
            expAcc.type !== 'Expense' ||
            expAcc.isProtectedControl ||
            PROTECTED_CONTROL_CODES.has(expAcc.code) ||
            expAcc.code === '6000' ||
            !expAcc.active
          ) {
            throw validationError(`Invalid or protected expense account "${row.targetId}"`);
          }
          totalCashDeltaPaisa -= amountPaisa;
          continue;
        }

        if (
          row.transactionType === 'salary' ||
          row.transactionType === 'staffAdvance' ||
          row.transactionType === 'staffAdvanceOffset'
        ) {
          const emp = await tx.employee.findUnique({ where: { id: row.targetId } });
          if (!emp || !emp.active) {
            throw notFoundError(`Active employee "${row.targetId}" not found`);
          }

          if (row.transactionType === 'salary' || row.transactionType === 'staffAdvanceOffset') {
            const accruals = await tx.staffSalaryAccrual.findMany({
              where: { employeeId: emp.id, businessDate: { lte: dt } },
              orderBy: [{ businessDate: 'asc' }, { createdAt: 'asc' }, { ref: 'asc' }, { id: 'asc' }],
            });
            const unpaidAccruals = accruals.filter((s) => s.amountPaisa > s.paidPaisa);
            const alloc = allocatePaymentOldestFirst(
              unpaidAccruals.map((s) => ({
                docId: s.id,
                ref: s.ref,
                date: s.businessDate,
                openPaisa: fromDbPaisa(s.amountPaisa - s.paidPaisa, 'salary.openPaisa'),
                isOpening: false,
              })),
              amountPaisa,
              shadowSalaries,
            );
            if (alloc.unallocatedPaisa > 0) {
              throw validationError('Payment exceeds employee unpaid accrued salary');
            }
            if (row.transactionType === 'staffAdvanceOffset') {
              const curAdv = await getPostedEntityAccountBalancePaisa(
                tx,
                { employeeId: emp.id },
                '1120',
                dt,
              );
              const usedAdv = shadowStaffAdv.get(emp.id) ?? 0;
              if (amountPaisa > Math.max(0, curAdv - usedAdv)) {
                throw validationError('Offset exceeds available staff advance balance');
              }
              shadowStaffAdv.set(emp.id, usedAdv + amountPaisa);
            } else {
              totalCashDeltaPaisa -= amountPaisa;
            }
          } else {
            shadowStaffAdv.set(emp.id, (shadowStaffAdv.get(emp.id) ?? 0) - amountPaisa);
            totalCashDeltaPaisa -= amountPaisa;
          }
          continue;
        }

        const contact = await tx.contact.findUnique({ where: { id: row.targetId } });
        if (!contact || !contact.active) {
          throw notFoundError(`Active contact "${row.targetId}" not found`);
        }
        if (
          (input.routeKind === 'partyReceipt' || input.routeKind === 'partyPayment') &&
          !(contact.isCustomer && contact.isSupplier)
        ) {
          throw validationError('Dual-role party contact is required');
        }
        if (
          (input.routeKind === 'cashReceipt' || input.routeKind === 'customerPay') &&
          !contact.isCustomer
        ) {
          throw validationError('Customer contact is required');
        }
        if (
          (input.routeKind === 'cashPayment' || input.routeKind === 'supplierRefund') &&
          !contact.isSupplier
        ) {
          throw validationError('Supplier contact is required');
        }

        if (row.transactionType === 'sale' || row.transactionType === 'purchase') {
          const side = row.transactionType;
          const contactDocs = await tx.tradeDocument.findMany({
            where: { contactId: contact.id, kind: side, status: 'POSTED' },
            include: {
              settlements: { select: { businessDate: true } },
              returns: { select: { returnDate: true } },
            },
          });
          const hasFuture = contactDocs.some(
            (d) =>
              d.settlements.some((s) => s.businessDate > dt) ||
              d.returns.some((r) => r.returnDate > dt),
          );
          if (hasFuture) {
            throw conflictError('Payment date cannot precede later document settlements or returns');
          }

          const openDocs = await getEligibleOpenDocs(tx, contact.id, side, dt);
          const candidateDocs = row.targetDocId
            ? openDocs.filter((d) => d.id === row.targetDocId)
            : openDocs;
          if (row.targetDocId && candidateDocs.length === 0) {
            throw validationError('Selected invoice is not open or does not belong to this contact');
          }
          const alloc = allocatePaymentOldestFirst(
            candidateDocs.map((d) => ({
              docId: d.id,
              ref: d.ref,
              date: d.businessDate,
              openPaisa: getDocOpenPaisa(d),
              isOpening: d.isOpening,
            })),
            amountPaisa,
            shadowDocs,
          );
          if (alloc.unallocatedPaisa > 0) {
            throw validationError('Payment exceeds eligible outstanding balance');
          }
          totalCashDeltaPaisa += side === 'sale' ? amountPaisa : -amountPaisa;
        } else if (row.transactionType === 'clientAdvance') {
          shadowClientAdv.set(contact.id, (shadowClientAdv.get(contact.id) ?? 0) + amountPaisa);
          totalCashDeltaPaisa += amountPaisa;
        } else if (row.transactionType === 'clientRefund') {
          const baseAdv = Math.max(
            0,
            -(await getPostedEntityAccountBalancePaisa(tx, { contactId: contact.id }, '2010', dt)),
          );
          const delta = shadowClientAdv.get(contact.id) ?? 0;
          if (amountPaisa > baseAdv + delta) {
            throw validationError('Refund exceeds available customer advance balance');
          }
          shadowClientAdv.set(contact.id, delta - amountPaisa);
          totalCashDeltaPaisa -= amountPaisa;
        } else if (row.transactionType === 'supplierAdvance') {
          shadowSupAdv.set(contact.id, (shadowSupAdv.get(contact.id) ?? 0) + amountPaisa);
          totalCashDeltaPaisa -= amountPaisa;
        } else if (row.transactionType === 'supplierRefund') {
          const baseAdv = Math.max(
            0,
            await getPostedEntityAccountBalancePaisa(tx, { contactId: contact.id }, '1110', dt),
          );
          const delta = shadowSupAdv.get(contact.id) ?? 0;
          if (amountPaisa > baseAdv + delta) {
            throw validationError('Refund exceeds available supplier advance balance');
          }
          shadowSupAdv.set(contact.id, delta - amountPaisa);
          totalCashDeltaPaisa += amountPaisa;
        }
      }

      if (totalCashDeltaPaisa < 0 && startCashBalancePaisa + totalCashDeltaPaisa < 0) {
        throw validationError(`Insufficient funds in "${payAccount.code} (${payAccount.name})"`);
      }

      const { ref: batchRef } = await allocateNextSequence(tx, 'settlement', 'BCH', 4);
      const createdJournals: JournalEntry[] = [];

      for (const row of input.rows) {
        const amountPaisa = toMinorUnits(row.amount);
        const narrationSuffix = row.narration.trim() ? ` · ${row.narration.trim()}` : '';

        if (row.transactionType === 'expense') {
          const expAcc = await tx.chartAccount.findUniqueOrThrow({ where: { code: row.targetId } });
          const { ref } = await allocateNextSequence(tx, 'expense', 'EXP', 4);

          const expRecord = await tx.expenseRecord.create({
            data: {
              ref,
              businessDate: dt,
              accountCode: expAcc.code,
              accountName: expAcc.name,
              description: row.narration.trim() || expAcc.name,
              amountPaisa: toDbPaisa(amountPaisa, 'ExpenseRecord.amountPaisa'),
              paidPaisa: toDbPaisa(amountPaisa, 'ExpenseRecord.paidPaisa'),
              paymentAccountCode: payAccount.code,
              actorUserId: actor.userId,
              actorName: actor.displayName,
            },
          });

          const journal = await createPostedJournalEntry(tx, {
            ref,
            businessDate: dt,
            entryType: 'Payment',
            description: `${expAcc.name}${narrationSuffix}`,
            sourceType: 'ExpenseRecord',
            sourceId: expRecord.id,
            actorUserId: actor.userId,
            actorName: actor.displayName,
            lines: [
              { accountCode: expAcc.code, debitPaisa: amountPaisa, creditPaisa: 0 },
              { accountCode: payAccount.code, debitPaisa: 0, creditPaisa: amountPaisa },
            ],
          });

          await tx.expenseRecord.update({
            where: { id: expRecord.id },
            data: { journalEntryId: journal.id },
          });

          await tx.settlementRecord.create({
            data: {
              businessDate: dt,
              ref,
              batchId: batchRef,
              journalEntryId: journal.id,
              kind: 'Payment',
              allocationKind: 'expense',
              accountCode: payAccount.code,
              amountPaisa: toDbPaisa(amountPaisa, 'SettlementRecord.amountPaisa'),
              actorUserId: actor.userId,
            },
          });

          createdJournals.push(toJournalEntryDto(journal));
          continue;
        }

        if (
          row.transactionType === 'salary' ||
          row.transactionType === 'staffAdvance' ||
          row.transactionType === 'staffAdvanceOffset'
        ) {
          const emp = await tx.employee.findUniqueOrThrow({ where: { id: row.targetId } });
          await tx.employee.update({ where: { id: emp.id }, data: { hasActivity: true } });

          if (row.transactionType === 'staffAdvance') {
            const { ref } = await allocateNextSequence(tx, 'settlement', 'PAY', 4);
            const journal = await createPostedJournalEntry(tx, {
              ref,
              businessDate: dt,
              entryType: 'Payment',
              description: `Staff advance · ${emp.name}${narrationSuffix}`,
              employeeId: emp.id,
              sourceType: 'Employee',
              sourceId: emp.id,
              actorUserId: actor.userId,
              actorName: actor.displayName,
              lines: [
                { accountCode: '1120', debitPaisa: amountPaisa, creditPaisa: 0, employeeId: emp.id },
                { accountCode: payAccount.code, debitPaisa: 0, creditPaisa: amountPaisa },
              ],
            });

            await tx.settlementRecord.create({
              data: {
                businessDate: dt,
                ref,
                batchId: batchRef,
                employeeId: emp.id,
                journalEntryId: journal.id,
                kind: 'Payment',
                allocationKind: 'advance',
                accountCode: payAccount.code,
                amountPaisa: toDbPaisa(amountPaisa, 'SettlementRecord.amountPaisa'),
                actorUserId: actor.userId,
              },
            });
            createdJournals.push(toJournalEntryDto(journal));
          } else {
            const isOffset = row.transactionType === 'staffAdvanceOffset';
            const { ref } = await allocateNextSequence(
              tx,
              'settlement',
              isOffset ? 'OFF' : 'SP',
              4,
            );
            const accruals = await tx.staffSalaryAccrual.findMany({
              where: { employeeId: emp.id, businessDate: { lte: dt } },
              orderBy: [{ businessDate: 'asc' }, { createdAt: 'asc' }, { ref: 'asc' }, { id: 'asc' }],
            });
            const unpaidAccruals = accruals.filter((s) => s.amountPaisa > s.paidPaisa);
            const alloc = allocatePaymentOldestFirst(
              unpaidAccruals.map((s) => ({
                docId: s.id,
                ref: s.ref,
                date: s.businessDate,
                openPaisa: fromDbPaisa(s.amountPaisa - s.paidPaisa, 'salary.openPaisa'),
                isOpening: false,
              })),
              amountPaisa,
            );

            const journal = await createPostedJournalEntry(tx, {
              ref,
              businessDate: dt,
              entryType: isOffset ? 'Adjustment' : 'Payment',
              description: `${isOffset ? 'Salary offset against advance' : 'Staff salary payment'} · ${emp.name}${narrationSuffix}`,
              employeeId: emp.id,
              sourceType: 'Employee',
              sourceId: emp.id,
              actorUserId: actor.userId,
              actorName: actor.displayName,
              lines: isOffset
                ? [
                    { accountCode: '2040', debitPaisa: amountPaisa, creditPaisa: 0, employeeId: emp.id },
                    { accountCode: '1120', debitPaisa: 0, creditPaisa: amountPaisa, employeeId: emp.id },
                  ]
                : [
                    { accountCode: '2040', debitPaisa: amountPaisa, creditPaisa: 0, employeeId: emp.id },
                    { accountCode: payAccount.code, debitPaisa: 0, creditPaisa: amountPaisa },
                  ],
            });

            for (const sl of alloc.allocations) {
              const target = await tx.staffSalaryAccrual.findUnique({ where: { id: sl.docId } });
              if (target) {
                await tx.staffSalaryAccrual.update({
                  where: { id: target.id },
                  data: {
                    paidPaisa: target.paidPaisa + toDbPaisa(sl.allocatedPaisa, 'salary.alloc'),
                  },
                });
              }
              if (!isOffset) {
                await tx.settlementRecord.create({
                  data: {
                    businessDate: dt,
                    ref,
                    batchId: batchRef,
                    employeeId: emp.id,
                    journalEntryId: journal.id,
                    kind: 'Payment',
                    allocationKind: 'salary',
                    accountCode: payAccount.code,
                    amountPaisa: toDbPaisa(sl.allocatedPaisa, 'SettlementRecord.amountPaisa'),
                    actorUserId: actor.userId,
                  },
                });
              }
            }
            createdJournals.push(toJournalEntryDto(journal));
          }
          continue;
        }

        const contact = await tx.contact.findUniqueOrThrow({ where: { id: row.targetId } });
        await tx.contact.update({ where: { id: contact.id }, data: { hasActivity: true } });

        if (row.transactionType === 'sale' || row.transactionType === 'purchase') {
          const side = row.transactionType;
          const { ref } = await allocateNextSequence(
            tx,
            'settlement',
            side === 'sale' ? 'RCV' : 'PAY',
            4,
          );
          const openDocs = await getEligibleOpenDocs(tx, contact.id, side, dt);
          const candidateDocs = row.targetDocId
            ? openDocs.filter((d) => d.id === row.targetDocId)
            : openDocs;
          const alloc = allocatePaymentOldestFirst(
            candidateDocs.map((d) => ({
              docId: d.id,
              ref: d.ref,
              date: d.businessDate,
              openPaisa: getDocOpenPaisa(d),
              isOpening: d.isOpening,
            })),
            amountPaisa,
          );

          const journal = await createPostedJournalEntry(tx, {
            ref,
            businessDate: dt,
            entryType: side === 'sale' ? 'Receipt' : 'Payment',
            description: `${side === 'sale' ? 'Customer recovery' : 'Supplier payment'} · ${contact.name}${narrationSuffix}`,
            contactId: contact.id,
            sourceType: 'Contact',
            sourceId: contact.id,
            actorUserId: actor.userId,
            actorName: actor.displayName,
            lines:
              side === 'sale'
                ? [
                    { accountCode: payAccount.code, debitPaisa: amountPaisa, creditPaisa: 0 },
                    { accountCode: '1100', debitPaisa: 0, creditPaisa: amountPaisa, contactId: contact.id },
                  ]
                : [
                    { accountCode: '2000', debitPaisa: amountPaisa, creditPaisa: 0, contactId: contact.id },
                    { accountCode: payAccount.code, debitPaisa: 0, creditPaisa: amountPaisa },
                  ],
          });

          for (const sl of alloc.allocations) {
            const targetDoc = await tx.tradeDocument.findUnique({ where: { id: sl.docId } });
            if (targetDoc) {
              await tx.tradeDocument.update({
                where: { id: targetDoc.id },
                data: {
                  paidPaisa: targetDoc.paidPaisa + toDbPaisa(sl.allocatedPaisa, 'doc.paidPaisa'),
                },
              });
            }
            await tx.settlementRecord.create({
              data: {
                businessDate: dt,
                ref,
                batchId: batchRef,
                contactId: contact.id,
                docId: sl.docId,
                journalEntryId: journal.id,
                kind: side === 'sale' ? 'Receipt' : 'Payment',
                allocationKind: sl.isOpening ? 'opening' : 'document',
                accountCode: payAccount.code,
                amountPaisa: toDbPaisa(sl.allocatedPaisa, 'SettlementRecord.amountPaisa'),
                actorUserId: actor.userId,
              },
            });
          }

          createdJournals.push(toJournalEntryDto(journal));
        } else {
          const advanceCfg: Record<
            'clientAdvance' | 'clientRefund' | 'supplierAdvance' | 'supplierRefund',
            {
              code: string;
              incoming: boolean;
              kind: SettlementRecord['kind'];
              label: string;
              prefix: string;
            }
          > = {
            clientAdvance: {
              code: '2010',
              incoming: true,
              kind: 'Receipt',
              label: 'Customer advance',
              prefix: 'RCV',
            },
            clientRefund: {
              code: '2010',
              incoming: false,
              kind: 'Refund paid',
              label: 'Customer advance refund',
              prefix: 'PAY',
            },
            supplierAdvance: {
              code: '1110',
              incoming: false,
              kind: 'Payment',
              label: 'Supplier advance',
              prefix: 'PAY',
            },
            supplierRefund: {
              code: '1110',
              incoming: true,
              kind: 'Refund received',
              label: 'Supplier advance refund',
              prefix: 'RCV',
            },
          };
          const cfg = advanceCfg[row.transactionType];
          const { ref } = await allocateNextSequence(tx, 'settlement', cfg.prefix, 4);

          const journal = await createPostedJournalEntry(tx, {
            ref,
            businessDate: dt,
            entryType: cfg.incoming ? 'Receipt' : 'Payment',
            description: `${cfg.label} · ${contact.name}${narrationSuffix}`,
            contactId: contact.id,
            sourceType: 'Contact',
            sourceId: contact.id,
            actorUserId: actor.userId,
            actorName: actor.displayName,
            lines: cfg.incoming
              ? [
                  { accountCode: payAccount.code, debitPaisa: amountPaisa, creditPaisa: 0 },
                  { accountCode: cfg.code, debitPaisa: 0, creditPaisa: amountPaisa, contactId: contact.id },
                ]
              : [
                  { accountCode: cfg.code, debitPaisa: amountPaisa, creditPaisa: 0, contactId: contact.id },
                  { accountCode: payAccount.code, debitPaisa: 0, creditPaisa: amountPaisa },
                ],
          });

          await tx.settlementRecord.create({
            data: {
              businessDate: dt,
              ref,
              batchId: batchRef,
              contactId: contact.id,
              journalEntryId: journal.id,
              kind: cfg.kind,
              allocationKind: 'advance',
              accountCode: payAccount.code,
              amountPaisa: toDbPaisa(amountPaisa, 'SettlementRecord.amountPaisa'),
              actorUserId: actor.userId,
            },
          });

          createdJournals.push(toJournalEntryDto(journal));
        }
      }

      await recordAudit(tx, {
        actorUserId: actor.userId,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        action: 'PAYMENT_BATCH_POSTED',
        entityType: 'SettlementRecord',
        entityId: batchRef,
        outcome: 'SUCCESS',
        metadata: { routeKind: input.routeKind, rows: input.rows.length, batchRef },
        ipAddress: context.ipAddress,
        requestId: context.requestId,
      });

      return createdJournals;
    },
  });
}

export async function postPartySetoff(
  rawInput: PostPartySetoffInput,
  actor: AuthenticatedActor,
  context: { requestId?: string; ipAddress?: string } = {},
): Promise<{ replayed: boolean; statusCode: number; data: JournalEntry }> {
  const input = postPartySetoffSchema.parse(rawInput);

  return executeIdempotentCommand({
    requestId: context.requestId,
    actorUserId: actor.userId,
    operation: 'PARTY_SETOFF_POST',
    payload: input,
    statusCode: 201,
    handler: async (tx) => {
      await assertOpenBusinessDate(tx, input.date);
      const party = await tx.contact.findUnique({ where: { id: input.contactId } });
      if (!party || !party.active || !party.isCustomer || !party.isSupplier) {
        throw validationError('Active dual-role party contact is required');
      }

      const dt = input.date;
      const amountPaisa = toMinorUnits(input.amount);
      const [arDocs, apDocs] = await Promise.all([
        getEligibleOpenDocs(tx, party.id, 'sale', dt),
        getEligibleOpenDocs(tx, party.id, 'purchase', dt),
      ]);
      const maxAr = arDocs.reduce((acc, d) => acc + getDocOpenPaisa(d), 0);
      const maxAp = apDocs.reduce((acc, d) => acc + getDocOpenPaisa(d), 0);
      if (amountPaisa > Math.min(maxAr, maxAp)) {
        throw validationError('Set-off amount exceeds minimum of open receivable and open payable');
      }

      for (const sideDocs of [arDocs, apDocs]) {
        const alloc = allocatePaymentOldestFirst(
          sideDocs.map((d) => ({
            docId: d.id,
            ref: d.ref,
            date: d.businessDate,
            openPaisa: getDocOpenPaisa(d),
            isOpening: d.isOpening,
          })),
          amountPaisa,
        );
        for (const sl of alloc.allocations) {
          const targetDoc = await tx.tradeDocument.findUnique({ where: { id: sl.docId } });
          if (targetDoc) {
            await tx.tradeDocument.update({
              where: { id: targetDoc.id },
              data: {
                offsetPaisa: targetDoc.offsetPaisa + toDbPaisa(sl.allocatedPaisa, 'doc.offsetPaisa'),
              },
            });
          }
        }
      }

      const { ref } = await allocateNextSequence(tx, 'settlement', 'OFF', 4);
      const journal = await createPostedJournalEntry(tx, {
        ref,
        businessDate: dt,
        entryType: 'JV',
        description: `Agreed party set-off · ${party.name}${input.note ? ` · ${input.note}` : ''}`,
        contactId: party.id,
        sourceType: 'Contact',
        sourceId: party.id,
        actorUserId: actor.userId,
        actorName: actor.displayName,
        lines: [
          { accountCode: '2000', debitPaisa: amountPaisa, creditPaisa: 0, contactId: party.id },
          { accountCode: '1100', debitPaisa: 0, creditPaisa: amountPaisa, contactId: party.id },
        ],
      });

      await recordAudit(tx, {
        actorUserId: actor.userId,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        action: 'PARTY_SETOFF_POSTED',
        entityType: 'JournalEntry',
        entityId: journal.id,
        outcome: 'SUCCESS',
        metadata: { ref, contactId: party.id, amountPaisa },
        ipAddress: context.ipAddress,
        requestId: context.requestId,
      });

      return toJournalEntryDto(journal);
    },
  });
}

export async function postAdvanceOffset(
  rawInput: PostAdvanceOffsetInput,
  actor: AuthenticatedActor,
  context: { requestId?: string; ipAddress?: string } = {},
): Promise<{ replayed: boolean; statusCode: number; data: JournalEntry }> {
  const input = postAdvanceOffsetSchema.parse(rawInput);

  return executeIdempotentCommand({
    requestId: context.requestId,
    actorUserId: actor.userId,
    operation: 'ADVANCE_OFFSET_POST',
    payload: input,
    statusCode: 201,
    handler: async (tx) => {
      await assertOpenBusinessDate(tx, input.date);
      const contact = await tx.contact.findUnique({ where: { id: input.contactId } });
      if (!contact || !contact.active) {
        throw notFoundError('Active contact not found');
      }

      const amountPaisa = toMinorUnits(input.amount);
      if (amountPaisa <= 0) {
        throw validationError('Positive allocation amount is required');
      }

      const dt = input.date;
      if (input.side === 'sale') {
        const custAdv = Math.max(
          0,
          -(await getPostedEntityAccountBalancePaisa(tx, { contactId: contact.id }, '2010', dt)),
        );
        if (amountPaisa > custAdv) {
          throw validationError('Allocation exceeds available customer advance balance');
        }
        const openDocs = await getEligibleOpenDocs(tx, contact.id, 'sale', dt);
        const alloc = allocatePaymentOldestFirst(
          openDocs.map((d) => ({
            docId: d.id,
            ref: d.ref,
            date: d.businessDate,
            openPaisa: getDocOpenPaisa(d),
            isOpening: d.isOpening,
          })),
          amountPaisa,
        );
        if (alloc.unallocatedPaisa > 0) {
          throw validationError('Allocation exceeds open customer receivable documents');
        }

        const { ref } = await allocateNextSequence(tx, 'settlement', 'OFF', 4);
        const journal = await createPostedJournalEntry(tx, {
          ref,
          businessDate: dt,
          entryType: 'Adjustment',
          description: `Customer advance applied · ${contact.name}${input.note ? ` · ${input.note}` : ''}`,
          contactId: contact.id,
          sourceType: 'Contact',
          sourceId: contact.id,
          actorUserId: actor.userId,
          actorName: actor.displayName,
          lines: [
            { accountCode: '2010', debitPaisa: amountPaisa, creditPaisa: 0, contactId: contact.id },
            { accountCode: '1100', debitPaisa: 0, creditPaisa: amountPaisa, contactId: contact.id },
          ],
        });

        for (const sl of alloc.allocations) {
          const targetDoc = await tx.tradeDocument.findUnique({ where: { id: sl.docId } });
          if (targetDoc) {
            await tx.tradeDocument.update({
              where: { id: targetDoc.id },
              data: {
                offsetPaisa: targetDoc.offsetPaisa + toDbPaisa(sl.allocatedPaisa, 'doc.offsetPaisa'),
              },
            });
          }
        }
        return toJournalEntryDto(journal);
      }

      const supAdv = Math.max(
        0,
        await getPostedEntityAccountBalancePaisa(tx, { contactId: contact.id }, '1110', dt),
      );
      if (amountPaisa > supAdv) {
        throw validationError('Allocation exceeds available supplier advance balance');
      }
      const openDocs = await getEligibleOpenDocs(tx, contact.id, 'purchase', dt);
      const alloc = allocatePaymentOldestFirst(
        openDocs.map((d) => ({
          docId: d.id,
          ref: d.ref,
          date: d.businessDate,
          openPaisa: getDocOpenPaisa(d),
          isOpening: d.isOpening,
        })),
        amountPaisa,
      );
      if (alloc.unallocatedPaisa > 0) {
        throw validationError('Allocation exceeds open supplier payable documents');
      }

      const { ref } = await allocateNextSequence(tx, 'settlement', 'OFF', 4);
      const journal = await createPostedJournalEntry(tx, {
        ref,
        businessDate: dt,
        entryType: 'Adjustment',
        description: `Supplier advance applied · ${contact.name}${input.note ? ` · ${input.note}` : ''}`,
        contactId: contact.id,
        sourceType: 'Contact',
        sourceId: contact.id,
        actorUserId: actor.userId,
        actorName: actor.displayName,
        lines: [
          { accountCode: '2000', debitPaisa: amountPaisa, creditPaisa: 0, contactId: contact.id },
          { accountCode: '1110', debitPaisa: 0, creditPaisa: amountPaisa, contactId: contact.id },
        ],
      });

      for (const sl of alloc.allocations) {
        const targetDoc = await tx.tradeDocument.findUnique({ where: { id: sl.docId } });
        if (targetDoc) {
          await tx.tradeDocument.update({
            where: { id: targetDoc.id },
            data: {
              offsetPaisa: targetDoc.offsetPaisa + toDbPaisa(sl.allocatedPaisa, 'doc.offsetPaisa'),
            },
          });
        }
      }
      return toJournalEntryDto(journal);
    },
  });
}
