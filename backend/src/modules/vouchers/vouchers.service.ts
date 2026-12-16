import Decimal from 'decimal.js';
import { z } from 'zod';
import {
  conflictError,
  forbiddenError,
  notFoundError,
  validationError,
} from '../../common/errors/AppError';
import { fromDbPaisa, toDbPaisa, toMinorUnits } from '../../common/precision/money';
import {
  allocateNextSequence,
  assertOpenBusinessDate,
  createPostedJournalEntry,
  executeIdempotentCommand,
} from '../../common/transactions/transactionManager';
import { prisma } from '../../lib/prisma';
import {
  isRouteAllowed,
  postAccountTransferSchema,
  postOtherIncomeSchema,
  postVoucherSchema,
  PROTECTED_CONTROL_CODES,
  type JournalEntry,
  type JournalLine,
  type PostAccountTransferInput,
  type PostOtherIncomeInput,
  type PostVoucherInput,
  type RouteId,
} from '../../shared';
import type { AuthenticatedActor } from '../../types/express';
import { getPostedAccountBalancesMap } from '../accounts/accounts.service';
import { recordAudit } from '../audit/audit.service';

export const postCapitalContributionSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  accountCode: z.string().min(1),
  amount: z.string().trim().min(1),
  note: z.string().trim().max(240).default(''),
});

export type PostCapitalContributionInput = z.infer<typeof postCapitalContributionSchema>;

export const reverseJournalSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reason: z.string().trim().min(2).max(240),
});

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

export async function listJournalEntries(filters?: {
  fromDate?: string;
  toDate?: string;
  entryType?: string;
  includeReversed?: boolean;
}): Promise<JournalEntry[]> {
  const rows = await prisma.journalEntry.findMany({
    where: {
      status: filters?.includeReversed === false ? 'POSTED' : { in: ['POSTED', 'REVERSED'] },
      ...(filters?.entryType ? { entryType: filters.entryType } : {}),
      ...(filters?.fromDate || filters?.toDate
        ? {
            businessDate: {
              ...(filters.fromDate ? { gte: filters.fromDate } : {}),
              ...(filters.toDate ? { lte: filters.toDate } : {}),
            },
          }
        : {}),
    },
    include: { lines: { orderBy: { lineIndex: 'asc' } } },
    orderBy: [{ businessDate: 'asc' }, { createdAt: 'asc' }],
  });
  return rows.map(toJournalEntryDto);
}

export async function postVoucher(
  rawInput: PostVoucherInput,
  actor: AuthenticatedActor,
  context: { requestId?: string; ipAddress?: string } = {},
): Promise<{ replayed: boolean; statusCode: number; data: JournalEntry }> {
  const input = postVoucherSchema.parse(rawInput);

  const voucherRouteMap: Record<PostVoucherInput['voucherType'], RouteId> = {
    JV: 'jv24',
    CPV: 'cpv24',
    CRV: 'crv24',
    BPV: 'bpv24',
    BRV: 'brv24',
  };
  const requiredRoute = voucherRouteMap[input.voucherType];
  if (!isRouteAllowed(actor, requiredRoute)) {
    await recordAudit(prisma, {
      actorUserId: actor.userId,
      actorUsername: actor.username,
      actorDisplayName: actor.displayName,
      action: 'AUTHZ_DENIED',
      entityType: 'Route',
      entityId: requiredRoute,
      outcome: 'DENIED',
      ipAddress: context.ipAddress,
      requestId: context.requestId,
    });
    throw forbiddenError(`You do not have permission to access ${requiredRoute}`);
  }

  return executeIdempotentCommand({
    requestId: context.requestId,
    actorUserId: actor.userId,
    operation: 'VOUCHER_POST',
    payload: input,
    statusCode: 201,
    handler: async (tx) => {
      await assertOpenBusinessDate(tx, input.date);
      const { voucherType, date: dt, cashBankAccountCode, narration, rows } = input;
      const allAccounts = await tx.chartAccount.findMany();
      const accountMap = new Map(allAccounts.map((a) => [a.code, a]));

      const lines: JournalLine[] = [];
      for (const row of rows) {
        const target = accountMap.get(row.accountCode);
        if (!target || !target.active) {
          throw validationError(`Valid active account "${row.accountCode}" is required`);
        }
        if (
          target.isProtectedControl ||
          PROTECTED_CONTROL_CODES.has(target.code) ||
          target.code === '6000'
        ) {
          throw forbiddenError(
            `Protected control or header account "${target.code}" cannot be posted in a manual voucher`,
          );
        }
        if (voucherType !== 'JV' && target.isCashBank) {
          throw validationError('Use Account Transfer for cash/bank-to-cash/bank movements');
        }

        let drDec: Decimal;
        let crDec: Decimal;
        try {
          drDec = new Decimal(row.debit || '0');
          crDec = new Decimal(row.credit || '0');
        } catch {
          throw validationError('Invalid voucher debit or credit amount');
        }
        if (
          !drDec.isFinite() ||
          !crDec.isFinite() ||
          drDec.lt(0) ||
          crDec.lt(0) ||
          drDec.decimalPlaces() > 2 ||
          crDec.decimalPlaces() > 2
        ) {
          throw validationError('Invalid monetary precision in voucher row');
        }

        const drPaisa = toMinorUnits(drDec);
        const crPaisa = toMinorUnits(crDec);

        if (voucherType === 'JV') {
          if ((drPaisa > 0 && crPaisa > 0) || (drPaisa === 0 && crPaisa === 0)) {
            throw validationError('Each JV row must have strictly one positive Debit or Credit');
          }
          lines.push({
            accountCode: target.code,
            debitPaisa: drPaisa,
            creditPaisa: crPaisa,
            note: row.note.trim() || undefined,
          });
        } else {
          if (drPaisa > 0 && crPaisa > 0) {
            throw validationError('Voucher row cannot have both Debit and Credit');
          }
          const amtPaisa = drPaisa > 0 ? drPaisa : crPaisa;
          if (amtPaisa <= 0) {
            throw validationError('Voucher row amount must be positive');
          }
          const isPay = voucherType.endsWith('PV');
          lines.push({
            accountCode: target.code,
            debitPaisa: isPay ? amtPaisa : 0,
            creditPaisa: isPay ? 0 : amtPaisa,
            note: row.note.trim() || undefined,
          });
        }
      }

      if (voucherType === 'JV') {
        if (lines.length < 2) {
          throw validationError('Journal Voucher requires at least two lines');
        }
        const totalDr = lines.reduce((acc, l) => acc + l.debitPaisa, 0);
        const totalCr = lines.reduce((acc, l) => acc + l.creditPaisa, 0);
        if (totalDr <= 0 || totalDr !== totalCr) {
          throw validationError('Journal Voucher must balance (Total Debit = Total Credit)');
        }
      } else {
        const payAcc = cashBankAccountCode ? accountMap.get(cashBankAccountCode) : undefined;
        const isCashVoucher = voucherType.startsWith('C');
        if (
          !payAcc ||
          !payAcc.isCashBank ||
          !payAcc.active ||
          (isCashVoucher ? payAcc.code !== '1000' : payAcc.code === '1000')
        ) {
          throw validationError(
            isCashVoucher
              ? 'Cash vouchers require Cash in Hand (1000)'
              : 'Bank vouchers require an active Bank/Online account',
          );
        }
        const totalPaisa = lines.reduce((acc, l) => acc + l.debitPaisa + l.creditPaisa, 0);
        const isPay = voucherType.endsWith('PV');
        const counterSummary = lines
          .map((l) => {
            const accName = accountMap.get(l.accountCode)?.name ?? l.accountCode;
            return l.note ? `${accName} — ${l.note}` : accName;
          })
          .join('; ');
        lines.push({
          accountCode: payAcc.code,
          debitPaisa: isPay ? 0 : totalPaisa,
          creditPaisa: isPay ? totalPaisa : 0,
          note: counterSummary || undefined,
        });
      }

      const balances = await getPostedAccountBalancesMap(tx);
      for (const cashAcc of allAccounts.filter((a) => a.isCashBank)) {
        const netOutflow = lines
          .filter((l) => l.accountCode === cashAcc.code)
          .reduce((acc, l) => acc + l.creditPaisa - l.debitPaisa, 0);
        if (netOutflow > 0) {
          const available = fromDbPaisa(
            balances.get(cashAcc.code) ?? 0n,
            `Account.${cashAcc.code}.balance`,
          );
          if (netOutflow > available) {
            throw conflictError(`Insufficient funds in "${cashAcc.code} (${cashAcc.name})"`);
          }
        }
      }

      const { ref } = await allocateNextSequence(tx, 'journal', voucherType, 4);
      const journalType: JournalEntry['type'] =
        voucherType === 'JV' ? 'JV' : voucherType.endsWith('PV') ? 'Payment' : 'Receipt';

      const journal = await createPostedJournalEntry(tx, {
        ref,
        businessDate: dt,
        entryType: journalType,
        description: narration.trim(),
        actorUserId: actor.userId,
        actorName: actor.displayName,
        lines,
      });

      await recordAudit(tx, {
        actorUserId: actor.userId,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        action: 'VOUCHER_POSTED',
        entityType: 'JournalEntry',
        entityId: journal.id,
        outcome: 'SUCCESS',
        metadata: { voucherType, ref, dt },
        ipAddress: context.ipAddress,
        requestId: context.requestId,
      });

      return toJournalEntryDto(journal);
    },
  });
}

export async function postAccountTransfer(
  rawInput: PostAccountTransferInput,
  actor: AuthenticatedActor,
  context: { requestId?: string; ipAddress?: string } = {},
): Promise<{ replayed: boolean; statusCode: number; data: JournalEntry }> {
  const input = postAccountTransferSchema.parse(rawInput);

  return executeIdempotentCommand({
    requestId: context.requestId,
    actorUserId: actor.userId,
    operation: 'ACCOUNT_TRANSFER_POST',
    payload: input,
    statusCode: 201,
    handler: async (tx) => {
      await assertOpenBusinessDate(tx, input.date);
      const [fromAcc, toAcc] = await Promise.all([
        tx.chartAccount.findUnique({ where: { code: input.fromAccountCode } }),
        tx.chartAccount.findUnique({ where: { code: input.toAccountCode } }),
      ]);
      if (!fromAcc || !fromAcc.isCashBank || !fromAcc.active) {
        throw validationError('Valid active source Cash/Bank account is required');
      }
      if (!toAcc || !toAcc.isCashBank || !toAcc.active) {
        throw validationError('Valid active destination Cash/Bank account is required');
      }

      const amountPaisa = toMinorUnits(input.amount);
      const balances = await getPostedAccountBalancesMap(tx);
      const available = fromDbPaisa(balances.get(fromAcc.code) ?? 0n, 'fromAcc.balance');
      if (amountPaisa > available) {
        throw conflictError(`Insufficient funds in "${fromAcc.code} (${fromAcc.name})"`);
      }

      const { ref } = await allocateNextSequence(tx, 'settlement', 'TRF', 4);
      const notePart = input.note ? ` · ${input.note}` : '';
      const journal = await createPostedJournalEntry(tx, {
        ref,
        businessDate: input.date,
        entryType: 'Adjustment',
        description: `Account transfer · ${fromAcc.name} → ${toAcc.name}${notePart}`,
        sourceType: 'ChartAccount',
        sourceId: fromAcc.code,
        actorUserId: actor.userId,
        actorName: actor.displayName,
        lines: [
          { accountCode: toAcc.code, debitPaisa: amountPaisa, creditPaisa: 0 },
          { accountCode: fromAcc.code, debitPaisa: 0, creditPaisa: amountPaisa },
        ],
      });

      await recordAudit(tx, {
        actorUserId: actor.userId,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        action: 'ACCOUNT_TRANSFER_POSTED',
        entityType: 'JournalEntry',
        entityId: journal.id,
        outcome: 'SUCCESS',
        metadata: { ref, fromAccountCode: fromAcc.code, toAccountCode: toAcc.code, amountPaisa },
        ipAddress: context.ipAddress,
        requestId: context.requestId,
      });

      return toJournalEntryDto(journal);
    },
  });
}

export async function postOtherIncome(
  rawInput: PostOtherIncomeInput,
  actor: AuthenticatedActor,
  context: { requestId?: string; ipAddress?: string } = {},
): Promise<{ replayed: boolean; statusCode: number; data: JournalEntry }> {
  const input = postOtherIncomeSchema.parse(rawInput);

  return executeIdempotentCommand({
    requestId: context.requestId,
    actorUserId: actor.userId,
    operation: 'OTHER_INCOME_POST',
    payload: input,
    statusCode: 201,
    handler: async (tx) => {
      await assertOpenBusinessDate(tx, input.date);
      const incAcc = await tx.chartAccount.findUnique({ where: { code: input.incomeAccountCode } });
      if (
        !incAcc ||
        incAcc.type !== 'Income' ||
        !incAcc.active ||
        incAcc.isProtectedControl ||
        PROTECTED_CONTROL_CODES.has(incAcc.code)
      ) {
        throw validationError('Valid non-protected active Income account is required');
      }

      const amountPaisa = toMinorUnits(input.amount);
      let debitCode: string;
      let contactId: string | null = null;
      let docId: string | null = null;

      if (input.receiptMode === 'cash_bank') {
        const cashAcc = input.cashBankAccountCode
          ? await tx.chartAccount.findUnique({ where: { code: input.cashBankAccountCode } })
          : null;
        if (!cashAcc || !cashAcc.isCashBank || !cashAcc.active) {
          throw validationError('Valid active Cash/Bank account is required');
        }
        debitCode = cashAcc.code;
      } else {
        const contact = input.contactId
          ? await tx.contact.findUnique({ where: { id: input.contactId } })
          : null;
        if (!contact || !contact.active || !contact.isCustomer) {
          throw validationError('Active customer is required for receivable other income');
        }
        await tx.contact.update({ where: { id: contact.id }, data: { hasActivity: true } });
        contactId = contact.id;
        debitCode = '1100';
      }

      const { ref } = await allocateNextSequence(tx, 'journal', 'INC', 4);
      if (input.receiptMode === 'receivable' && contactId) {
        const doc = await tx.tradeDocument.create({
          data: {
            ref,
            kind: 'sale',
            isOpening: false,
            isOtherIncome: true,
            status: 'POSTED',
            contactId,
            businessDate: input.date,
            paymentAccountCode: '1000',
            note: `${incAcc.name} · ${input.note}`,
            grossPaisa: toDbPaisa(amountPaisa, 'inc.grossPaisa'),
            netPaisa: toDbPaisa(amountPaisa, 'inc.netPaisa'),
            totalPaisa: toDbPaisa(amountPaisa, 'inc.totalPaisa'),
            paidPaisa: 0n,
            actorUserId: actor.userId,
            actorName: actor.displayName,
          },
        });
        docId = doc.id;
      }

      const journal = await createPostedJournalEntry(tx, {
        ref,
        businessDate: input.date,
        entryType: 'Adjustment',
        description: `Other income · ${incAcc.name} · ${input.note}`,
        contactId,
        sourceType: docId ? 'TradeDocument' : 'ChartAccount',
        sourceId: docId ?? incAcc.code,
        actorUserId: actor.userId,
        actorName: actor.displayName,
        lines: [
          {
            accountCode: debitCode,
            debitPaisa: amountPaisa,
            creditPaisa: 0,
            contactId,
          },
          { accountCode: incAcc.code, debitPaisa: 0, creditPaisa: amountPaisa },
        ],
      });

      await recordAudit(tx, {
        actorUserId: actor.userId,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        action: 'OTHER_INCOME_POSTED',
        entityType: 'JournalEntry',
        entityId: journal.id,
        outcome: 'SUCCESS',
        metadata: { ref, incomeAccountCode: incAcc.code, amountPaisa },
        ipAddress: context.ipAddress,
        requestId: context.requestId,
      });

      return toJournalEntryDto(journal);
    },
  });
}

export async function postCapitalContribution(
  rawInput: PostCapitalContributionInput,
  actor: AuthenticatedActor,
  context: { requestId?: string; ipAddress?: string } = {},
): Promise<{ replayed: boolean; statusCode: number; data: JournalEntry }> {
  const input = postCapitalContributionSchema.parse(rawInput);

  return executeIdempotentCommand({
    requestId: context.requestId,
    actorUserId: actor.userId,
    operation: 'CAPITAL_CONTRIBUTION_POST',
    payload: input,
    statusCode: 201,
    handler: async (tx) => {
      await assertOpenBusinessDate(tx, input.date);
      const cashAcc = await tx.chartAccount.findUnique({ where: { code: input.accountCode } });
      if (!cashAcc || !cashAcc.isCashBank || !cashAcc.active) {
        throw validationError('Valid active Cash/Bank account is required');
      }
      const amountPaisa = toMinorUnits(input.amount);
      if (amountPaisa <= 0) {
        throw validationError('Positive capital contribution amount is required');
      }

      const { ref } = await allocateNextSequence(tx, 'journal', 'CAP', 4);
      const journal = await createPostedJournalEntry(tx, {
        ref,
        businessDate: input.date,
        entryType: 'Adjustment',
        description: `Owner capital contribution · ${cashAcc.name}${input.note ? ` · ${input.note}` : ''}`,
        sourceType: 'ChartAccount',
        sourceId: '3000',
        actorUserId: actor.userId,
        actorName: actor.displayName,
        lines: [
          { accountCode: cashAcc.code, debitPaisa: amountPaisa, creditPaisa: 0 },
          { accountCode: '3000', debitPaisa: 0, creditPaisa: amountPaisa },
        ],
      });

      await recordAudit(tx, {
        actorUserId: actor.userId,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        action: 'CAPITAL_CONTRIBUTION_POSTED',
        entityType: 'JournalEntry',
        entityId: journal.id,
        outcome: 'SUCCESS',
        metadata: { ref, accountCode: cashAcc.code, amountPaisa },
        ipAddress: context.ipAddress,
        requestId: context.requestId,
      });

      return toJournalEntryDto(journal);
    },
  });
}

export async function reverseJournalEntry(
  journalId: string,
  rawInput: { date: string; reason: string },
  actor: AuthenticatedActor,
  context: { requestId?: string; ipAddress?: string } = {},
): Promise<{ replayed: boolean; statusCode: number; data: JournalEntry }> {
  const input = reverseJournalSchema.parse(rawInput);

  return executeIdempotentCommand({
    requestId: context.requestId,
    actorUserId: actor.userId,
    operation: 'JOURNAL_REVERSE',
    payload: { journalId, ...input },
    statusCode: 201,
    handler: async (tx) => {
      await assertOpenBusinessDate(tx, input.date);
      const orig = await tx.journalEntry.findUnique({
        where: { id: journalId },
        include: { lines: { orderBy: { lineIndex: 'asc' } } },
      });
      if (!orig) {
        throw notFoundError('Journal entry not found');
      }
      if (orig.status !== 'POSTED') {
        throw conflictError('Only POSTED journal entries can be reversed');
      }

      const { ref } = await allocateNextSequence(tx, 'journal', 'REV', 4);
      const compJournal = await createPostedJournalEntry(tx, {
        ref,
        businessDate: input.date,
        entryType: 'Adjustment',
        description: `Reversal of ${orig.ref} · ${input.reason}`,
        contactId: orig.contactId,
        employeeId: orig.employeeId,
        sourceType: 'JournalEntry',
        sourceId: orig.id,
        reversalOfEntryId: orig.id,
        actorUserId: actor.userId,
        actorName: actor.displayName,
        lines: orig.lines.map((l) => ({
          accountCode: l.accountCode,
          debitPaisa: fromDbPaisa(l.creditPaisa, 'rev.debit'),
          creditPaisa: fromDbPaisa(l.debitPaisa, 'rev.credit'),
          contactId: l.contactId,
          employeeId: l.employeeId,
          note: l.note || undefined,
        })),
      });

      await tx.journalEntry.update({
        where: { id: orig.id },
        data: { status: 'REVERSED' },
      });

      await recordAudit(tx, {
        actorUserId: actor.userId,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        action: 'JOURNAL_REVERSED',
        entityType: 'JournalEntry',
        entityId: orig.id,
        outcome: 'SUCCESS',
        metadata: { origRef: orig.ref, reversalRef: ref, reversalId: compJournal.id, reason: input.reason },
        ipAddress: context.ipAddress,
        requestId: context.requestId,
      });

      return toJournalEntryDto(compJournal);
    },
  });
}
