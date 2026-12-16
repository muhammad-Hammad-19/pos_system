import Decimal from 'decimal.js';
import {
  allocatePaymentOldestFirst,
  calculateFifoConsumption,
  computeBalanceSheet,
  computeOpenDaySummary,
  computeProductStockAtDate,
  computeProfitAndLoss,
  computeTradeBillTotals,
  computeTrialBalance,
  convertBaseRateToEntryRate,
  convertEntryToBaseQty,
  distributeByLargestRemainder,
  formatMoney,
  formatPaisa,
  formatPkr,
  fromMinorUnits,
  isValidEntryQty,
  normalizePakistaniPhone,
  qtyRound,
  roundMoney,
  toMinorUnits,
} from '../../shared';

// Maximum supported safe integer monetary value (1 trillion PKR = 100 trillion paisa)
export const MAX_SAFE_PAISA = 100_000_000_000_000;
export const MAX_SAFE_PAISA_BIGINT = BigInt(MAX_SAFE_PAISA);

export function assertSafePaisa(paisa: number, label = 'amount'): number {
  if (!Number.isSafeInteger(paisa) || Math.abs(paisa) > MAX_SAFE_PAISA) {
    throw new Error(`Unsafe or out-of-bounds paisa integer for ${label}: ${String(paisa)}`);
  }
  return paisa;
}

export function toDbPaisa(paisa: number | bigint, label = 'amount'): bigint {
  if (typeof paisa === 'bigint') {
    if (paisa < -MAX_SAFE_PAISA_BIGINT || paisa > MAX_SAFE_PAISA_BIGINT) {
      throw new Error(`Out-of-bounds BigInt paisa for ${label}: ${paisa.toString()}`);
    }
    return paisa;
  }
  return BigInt(assertSafePaisa(paisa, label));
}

export function fromDbPaisa(paisa: bigint, label = 'amount'): number {
  if (paisa < -MAX_SAFE_PAISA_BIGINT || paisa > MAX_SAFE_PAISA_BIGINT) {
    throw new Error(`Database BigInt paisa exceeds safe JS bounds for ${label}: ${paisa.toString()}`);
  }
  const num = Number(paisa);
  if (!Number.isSafeInteger(num)) {
    throw new Error(`Database BigInt paisa is not a safe JS integer for ${label}: ${paisa.toString()}`);
  }
  return num;
}

export function sumBigIntPaisa(values: ReadonlyArray<bigint>, label = 'sum'): bigint {
  let total = 0n;
  for (const val of values) {
    total += val;
    if (total < -MAX_SAFE_PAISA_BIGINT || total > MAX_SAFE_PAISA_BIGINT) {
      throw new Error(`Aggregate BigInt paisa overflow for ${label}: ${total.toString()}`);
    }
  }
  return total;
}

export function assertBalancedJournalLines(
  lines: ReadonlyArray<{ accountCode: string; debitPaisa: number; creditPaisa: number }>,
): { totalDebitPaisa: number; totalCreditPaisa: number } {
  if (lines.length < 2) {
    throw new Error('Journal entry requires at least two lines');
  }

  let totalDebitPaisa = 0;
  let totalCreditPaisa = 0;

  for (const line of lines) {
    assertSafePaisa(line.debitPaisa, `${line.accountCode}.debit`);
    assertSafePaisa(line.creditPaisa, `${line.accountCode}.credit`);
    if (line.debitPaisa < 0 || line.creditPaisa < 0) {
      throw new Error('Journal line amounts cannot be negative');
    }
    if (line.debitPaisa > 0 && line.creditPaisa > 0) {
      throw new Error('Journal line cannot have both debit and credit');
    }
    if (line.debitPaisa === 0 && line.creditPaisa === 0) {
      throw new Error('Journal line cannot have zero debit and zero credit');
    }
    totalDebitPaisa = assertSafePaisa(totalDebitPaisa + line.debitPaisa, 'totalDebit');
    totalCreditPaisa = assertSafePaisa(totalCreditPaisa + line.creditPaisa, 'totalCredit');
  }

  if (totalDebitPaisa !== totalCreditPaisa) {
    throw new Error(
      `Unbalanced journal entry: debit=${totalDebitPaisa} !== credit=${totalCreditPaisa}`,
    );
  }

  return { totalDebitPaisa, totalCreditPaisa };
}

export function parseStrictQtyString(value: string, unit: string, allowZero = false): Decimal {
  if (!isValidEntryQty(value, unit, allowZero)) {
    throw new Error(`Invalid quantity "${value}" for unit "${unit}"`);
  }
  return qtyRound(value);
}

export {
  allocatePaymentOldestFirst,
  calculateFifoConsumption,
  computeBalanceSheet,
  computeOpenDaySummary,
  computeProductStockAtDate,
  computeProfitAndLoss,
  computeTradeBillTotals,
  computeTrialBalance,
  convertBaseRateToEntryRate,
  convertEntryToBaseQty,
  distributeByLargestRemainder,
  formatMoney,
  formatPaisa,
  formatPkr,
  fromMinorUnits,
  isValidEntryQty,
  normalizePakistaniPhone,
  qtyRound,
  roundMoney,
  toMinorUnits,
};
