import Decimal from 'decimal.js';
import type {
  BalanceSheetReport,
  BalanceSheetSection,
  ChartAccount,
  ContactSideBalances,
  DayClosingAccountSummary,
  InventoryMovement,
  JournalEntry,
  OpenDaySummary,
  ProfitAndLossReport,
  TradeDocument,
  TrialBalanceReport,
  TrialBalanceRow,
} from '../types/domain';
import { qtyRound } from './decimal';

export type CoaClassification = 'Asset' | 'Liability' | 'Income' | 'Equity' | 'Expense';

export const COA_SUBGROUPS: Record<CoaClassification, string[]> = {
  Asset: ['Current Assets', 'Fixed Assets'],
  Liability: ['Current Liabilities', 'Non-current Liabilities'],
  Income: ['Operating Revenue', 'Non-operating Income'],
  Equity: ['Owner Equity'],
  Expense: ['Operating Expenses', 'Finance Costs'],
};

export function getCoaClassification(type: ChartAccount['type']): CoaClassification {
  return type === 'COGS' ? 'Expense' : type;
}

export function generateNextAccountCode(
  accounts: ChartAccount[],
  type: ChartAccount['type'],
): string {
  const prefixMap: Record<ChartAccount['type'], string> = {
    Asset: '1',
    Liability: '2',
    Equity: '3',
    Income: '4',
    COGS: '5',
    Expense: '6',
  };
  const prefix = prefixMap[type];
  let seq = 1;
  while (accounts.some((a) => a.code === `${prefix}-${String(seq).padStart(3, '0')}`)) {
    seq += 1;
  }
  return `${prefix}-${String(seq).padStart(3, '0')}`;
}

export function sumAccountDrCr(
  journals: JournalEntry[],
  accountCode: string,
): { debitPaisa: number; creditPaisa: number; signedPaisa: number } {
  let debitPaisa = 0;
  let creditPaisa = 0;
  for (const entry of journals) {
    for (const line of entry.lines) {
      if (line.accountCode === accountCode) {
        debitPaisa += line.debitPaisa;
        creditPaisa += line.creditPaisa;
      }
    }
  }
  return {
    debitPaisa,
    creditPaisa,
    signedPaisa: debitPaisa - creditPaisa,
  };
}

export function computeTrialBalance(
  accounts: ChartAccount[],
  journals: JournalEntry[],
  fromDate?: string,
  toDate?: string,
): TrialBalanceReport {
  const asOf = toDate ? journals.filter((j) => j.date <= toDate) : journals;
  const prev = fromDate ? asOf.filter((j) => j.date < fromDate) : [];
  const period = fromDate ? asOf.filter((j) => j.date >= fromDate) : asOf;

  const rows: TrialBalanceRow[] = accounts.map((account) => {
    const open = sumAccountDrCr(prev, account.code);
    const cur = sumAccountDrCr(period, account.code);
    const closingSigned = open.signedPaisa + cur.signedPaisa;

    return {
      code: account.code,
      name: account.name,
      type: account.type,
      subGroup: account.subGroup,
      openingDrPaisa: Math.max(open.signedPaisa, 0),
      openingCrPaisa: Math.max(-open.signedPaisa, 0),
      periodDrPaisa: cur.debitPaisa,
      periodCrPaisa: cur.creditPaisa,
      closingDrPaisa: Math.max(closingSigned, 0),
      closingCrPaisa: Math.max(-closingSigned, 0),
      closingSignedPaisa: closingSigned,
    };
  });

  const totals = rows.reduce(
    (acc, r) => ({
      openingDrPaisa: acc.openingDrPaisa + r.openingDrPaisa,
      openingCrPaisa: acc.openingCrPaisa + r.openingCrPaisa,
      periodDrPaisa: acc.periodDrPaisa + r.periodDrPaisa,
      periodCrPaisa: acc.periodCrPaisa + r.periodCrPaisa,
      closingDrPaisa: acc.closingDrPaisa + r.closingDrPaisa,
      closingCrPaisa: acc.closingCrPaisa + r.closingCrPaisa,
    }),
    {
      openingDrPaisa: 0,
      openingCrPaisa: 0,
      periodDrPaisa: 0,
      periodCrPaisa: 0,
      closingDrPaisa: 0,
      closingCrPaisa: 0,
    },
  );

  return {
    rows,
    totals,
    isBalanced:
      totals.openingDrPaisa === totals.openingCrPaisa &&
      totals.periodDrPaisa === totals.periodCrPaisa &&
      totals.closingDrPaisa === totals.closingCrPaisa,
  };
}

export function computeProfitAndLoss(
  accounts: ChartAccount[],
  journals: JournalEntry[],
  fromDate?: string,
  toDate?: string,
): ProfitAndLossReport {
  const scoped = journals.filter(
    (j) => (!fromDate || j.date >= fromDate) && (!toDate || j.date <= toDate),
  );

  let retailSalesPaisa = 0;
  let wholesaleSalesPaisa = 0;
  let otherOperatingIncomePaisa = 0;
  let nonOperatingIncomePaisa = 0;
  let cogsPaisa = 0;
  let operatingExpensesPaisa = 0;
  let financeCostsPaisa = 0;
  const operatingExpenseLines: Array<{ code: string; name: string; amountPaisa: number }> = [];
  const otherOperatingIncomeLines: Array<{ code: string; name: string; amountPaisa: number }> = [];
  const nonOperatingIncomeLines: Array<{ code: string; name: string; amountPaisa: number }> = [];
  const financeCostLines: Array<{ code: string; name: string; amountPaisa: number }> = [];

  for (const account of accounts) {
    const { signedPaisa } = sumAccountDrCr(scoped, account.code);
    if (account.type === 'Income') {
      const creditNet = -signedPaisa;
      if (account.code === '4000') {
        retailSalesPaisa += creditNet;
      } else if (account.code === '4010') {
        wholesaleSalesPaisa += creditNet;
      } else if (account.subGroup === 'Non-operating Income') {
        nonOperatingIncomePaisa += creditNet;
        if (creditNet !== 0) {
          nonOperatingIncomeLines.push({ code: account.code, name: account.name, amountPaisa: creditNet });
        }
      } else {
        otherOperatingIncomePaisa += creditNet;
        if (creditNet !== 0) {
          otherOperatingIncomeLines.push({
            code: account.code,
            name: account.name,
            amountPaisa: creditNet,
          });
        }
      }
    } else if (account.type === 'COGS') {
      cogsPaisa += signedPaisa;
    } else if (account.type === 'Expense') {
      if (account.subGroup === 'Finance Costs') {
        financeCostsPaisa += signedPaisa;
        if (signedPaisa !== 0) {
          financeCostLines.push({ code: account.code, name: account.name, amountPaisa: signedPaisa });
        }
      } else {
        operatingExpensesPaisa += signedPaisa;
        if (signedPaisa !== 0) {
          operatingExpenseLines.push({
            code: account.code,
            name: account.name,
            amountPaisa: signedPaisa,
          });
        }
      }
    }
  }

  const netSalesPaisa = retailSalesPaisa + wholesaleSalesPaisa;
  const grossProfitPaisa = netSalesPaisa - cogsPaisa;
  const operatingProfitPaisa =
    grossProfitPaisa + otherOperatingIncomePaisa - operatingExpensesPaisa;
  const netProfitPaisa = operatingProfitPaisa + nonOperatingIncomePaisa - financeCostsPaisa;

  return {
    retailSalesPaisa,
    wholesaleSalesPaisa,
    netSalesPaisa,
    cogsPaisa,
    grossProfitPaisa,
    otherOperatingIncomePaisa,
    otherOperatingIncomeLines,
    operatingExpensesPaisa,
    operatingExpenseLines,
    operatingProfitPaisa,
    nonOperatingIncomePaisa,
    nonOperatingIncomeLines,
    financeCostsPaisa,
    financeCostLines,
    netProfitPaisa,
  };
}

export function computeBalanceSheet(
  accounts: ChartAccount[],
  journals: JournalEntry[],
  fromDate?: string,
  toDate?: string,
): BalanceSheetReport {
  const asOf = toDate ? journals.filter((j) => j.date <= toDate) : journals;
  const prev = fromDate ? asOf.filter((j) => j.date < fromDate) : [];
  const cur = fromDate ? asOf.filter((j) => j.date >= fromDate) : asOf;

  const buildSection = (type: 'Asset' | 'Liability' | 'Equity'): BalanceSheetSection => {
    const sign = type === 'Asset' ? 1 : -1;
    const typeAccounts = accounts.filter((a) => a.type === type);
    const subGroups = Array.from(new Set(typeAccounts.map((a) => a.subGroup)));

    const groups = subGroups.map((subGroup) => {
      const items = typeAccounts
        .filter((a) => a.subGroup === subGroup)
        .map((acc) => {
          const prevBal = sumAccountDrCr(prev, acc.code);
          const curBal = sumAccountDrCr(cur, acc.code);
          const endBal = sumAccountDrCr(asOf, acc.code);
          return {
            code: acc.code,
            name: acc.name,
            subGroup,
            previousDrPaisa: Math.max(prevBal.signedPaisa, 0),
            previousCrPaisa: Math.max(-prevBal.signedPaisa, 0),
            currentDrPaisa: curBal.debitPaisa,
            currentCrPaisa: curBal.creditPaisa,
            currentBalancePaisa: sign * curBal.signedPaisa,
            netBalancePaisa: sign * endBal.signedPaisa,
          };
        });

      return {
        subGroup,
        rows: items,
        currentSubtotalPaisa: items.reduce((acc, i) => acc + i.currentBalancePaisa, 0),
        netSubtotalPaisa: items.reduce((acc, i) => acc + i.netBalancePaisa, 0),
      };
    });

    return {
      type,
      groups,
      totalPaisa: groups.reduce((acc, g) => acc + g.netSubtotalPaisa, 0),
    };
  };

  const assets = buildSection('Asset');
  const liabilities = buildSection('Liability');
  const equity = buildSection('Equity');

  const priorProfitPaisa = fromDate
    ? computeProfitAndLoss(accounts, prev).netProfitPaisa
    : 0;
  const periodProfitPaisa = computeProfitAndLoss(accounts, cur).netProfitPaisa;
  const netProfitPaisa = computeProfitAndLoss(accounts, asOf).netProfitPaisa;

  const totalLiabilitiesAndEquityPaisa =
    liabilities.totalPaisa + equity.totalPaisa + netProfitPaisa;
  const balanceDifferencePaisa = assets.totalPaisa - totalLiabilitiesAndEquityPaisa;

  return {
    assets,
    liabilities,
    equity,
    priorProfitPaisa,
    periodProfitPaisa,
    netProfitPaisa,
    totalAssetsPaisa: assets.totalPaisa,
    totalLiabilitiesPaisa: liabilities.totalPaisa,
    totalEquityIncludingProfitPaisa: equity.totalPaisa + netProfitPaisa,
    totalLiabilitiesAndEquityPaisa,
    balanceDifferencePaisa,
    isBalanced: balanceDifferencePaisa === 0,
  };
}

export function computeContactPositionAtDate(
  contactId: string,
  journals: JournalEntry[],
  asOfDate?: string,
  roleScope: 'client' | 'supplier' | 'party' | 'employee' = 'party',
): {
  receivablePaisa: number;
  payablePaisa: number;
  netPositionPaisa: number;
  sides: ContactSideBalances;
} {
  const scoped = journals.filter(
    (j) => j.contactId === contactId && (!asOfDate || j.date <= asOfDate),
  );

  if (roleScope === 'employee') {
    const staffAdvance = sumAccountDrCr(scoped, '1120').signedPaisa;
    const salaryPayable = -sumAccountDrCr(scoped, '2040').signedPaisa;
    const receivablePaisa = Math.max(staffAdvance, 0) + Math.max(-salaryPayable, 0);
    const payablePaisa = Math.max(salaryPayable, 0) + Math.max(-staffAdvance, 0);
    return {
      receivablePaisa,
      payablePaisa,
      netPositionPaisa: staffAdvance - salaryPayable,
      sides: {
        contactId,
        receivableArPaisa: staffAdvance,
        payableApPaisa: salaryPayable,
        customerAdvancePaisa: 0,
        supplierAdvancePaisa: 0,
      },
    };
  }

  const ar = roleScope === 'supplier' ? 0 : sumAccountDrCr(scoped, '1100').signedPaisa;
  const ap = roleScope === 'client' ? 0 : -sumAccountDrCr(scoped, '2000').signedPaisa;
  const sa =
    roleScope === 'client' ? 0 : sumAccountDrCr(scoped, '1110').signedPaisa;
  const ca =
    roleScope === 'supplier' ? 0 : -sumAccountDrCr(scoped, '2010').signedPaisa;

  const receivablePaisa =
    Math.max(ar, 0) + Math.max(sa, 0) + Math.max(-ap, 0) + Math.max(-ca, 0);
  const payablePaisa =
    Math.max(ap, 0) + Math.max(ca, 0) + Math.max(-ar, 0) + Math.max(-sa, 0);
  const netPositionPaisa = ar + sa - ap - ca;

  return {
    receivablePaisa,
    payablePaisa,
    netPositionPaisa,
    sides: {
      contactId,
      receivableArPaisa: ar,
      payableApPaisa: ap,
      customerAdvancePaisa: ca,
      supplierAdvancePaisa: sa,
    },
  };
}

export function sumBaseQtySigned(values: string[]): string {
  return qtyRound(
    values.reduce((acc, q) => acc.plus(new Decimal(q || '0')), new Decimal(0)),
  ).toString();
}

export function computeProductStockAtDate(
  productId: string,
  movements: InventoryMovement[],
  upTo?: string,
): {
  qtyDec: Decimal;
  qtyText: string;
  valuePaisa: number;
  costRatePaisa: number;
} {
  const scoped = movements.filter((m) => m.productId === productId && (!upTo || m.date <= upTo));
  const qtyDec = scoped.reduce((acc, m) => acc.plus(new Decimal(m.qtyChange || '0')), new Decimal(0));
  const valuePaisa = scoped.reduce((acc, m) => {
    const ch = new Decimal(m.qtyChange || '0');
    const absCost = Math.abs(m.costPaisa);
    if (ch.gt(0)) return acc + absCost;
    if (ch.lt(0)) return acc - absCost;
    return acc;
  }, 0);
  const onHandNum = qtyRound(qtyDec);
  const costRatePaisa = onHandNum.gt(0)
    ? new Decimal(valuePaisa).div(onHandNum).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber()
    : 0;
  return {
    qtyDec: onHandNum,
    qtyText: onHandNum.toString(),
    valuePaisa,
    costRatePaisa,
  };
}

export function getNextCalendarDate(dateStr: string): string {
  const dt = new Date(`${dateStr}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + 1);
  return dt.toISOString().slice(0, 10);
}

/**
 * Joins ledger narration fragments using ' · ' while eliminating duplicate segments
 * (for example, when a journal description already contains the contact name).
 */
export function composeLedgerNarration(
  ...parts: Array<string | undefined | null>
): string {
  const seen = new Set<string>();
  const kept: string[] = [];

  for (const part of parts) {
    const trimmed = part?.trim();
    if (!trimmed) continue;
    for (const seg of trimmed.split(/\s*·\s*/)) {
      const clean = seg.trim();
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        kept.push(clean);
      }
    }
  }

  return kept.join(' · ');
}

export function computeOpenDaySummary(
  accounts: ChartAccount[],
  docs: TradeDocument[],
  journals: JournalEntry[],
  businessDate: string,
): OpenDaySummary {
  const before = journals.filter((j) => j.date < businessDate);
  const onDay = journals.filter((j) => j.date === businessDate);

  const cashBankAccounts = accounts.filter((a) => a.isCashBank);
  const accountSummaries: DayClosingAccountSummary[] = cashBankAccounts.map((acc) => {
    const openingPaisa = sumAccountDrCr(before, acc.code).signedPaisa;
    const { debitPaisa, creditPaisa } = sumAccountDrCr(onDay, acc.code);
    return {
      accountCode: acc.code,
      accountName: acc.name,
      openingPaisa,
      receivedPaisa: debitPaisa,
      paidPaisa: creditPaisa,
      closingPaisa: openingPaisa + debitPaisa - creditPaisa,
    };
  });

  const salesCount = docs.filter(
    (d) => d.kind === 'sale' && !d.isOpening && !d.isOtherIncome && d.date === businessDate,
  ).length;
  const purchasesCount = docs.filter(
    (d) => d.kind === 'purchase' && !d.isOpening && d.date === businessDate,
  ).length;
  const returnsCount = docs
    .flatMap((d) => d.returns)
    .filter((r) => r.returnDate === businessDate).length;
  const voucherCount = new Set(onDay.map((j) => j.ref)).size;
  const hasFutureEntries = journals.some((j) => j.date > businessDate);

  return {
    businessDate,
    nextBusinessDate: getNextCalendarDate(businessDate),
    salesCount,
    purchasesCount,
    returnsCount,
    voucherCount,
    accounts: accountSummaries,
    hasFutureEntries,
  };
}
