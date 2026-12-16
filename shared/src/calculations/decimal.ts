import Decimal from 'decimal.js';

Decimal.set({
  precision: 20,
  rounding: Decimal.ROUND_HALF_UP,
});

/**
 * Round a numeric or string monetary value half-up to 2 decimal places (PKR paisa boundary).
 */
export function roundMoney(value: Decimal.Value): Decimal {
  return new Decimal(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

/**
 * Convert an amount in PKR to integer paisa (minor units).
 */
export function toMinorUnits(value: Decimal.Value): number {
  const rounded = roundMoney(value);
  return rounded.mul(100).toNumber();
}

/**
 * Convert integer paisa (minor units) to a Decimal PKR amount.
 */
export function fromMinorUnits(paisa: number): Decimal {
  return new Decimal(paisa).div(100);
}

/**
 * Format a monetary value for en-PK display with 2 decimals.
 */
export function formatMoney(value: Decimal.Value): string {
  const num = roundMoney(value).toNumber();
  const safeNum = num === 0 ? 0 : num;
  return safeNum.toLocaleString('en-PK', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/**
 * Format a monetary value prefixed with Rs.
 */
export function formatPkr(value: Decimal.Value): string {
  return `Rs. ${formatMoney(value)}`;
}

/**
 * Format an integer paisa amount prefixed with Rs.
 */
export function formatPaisa(paisa: number): string {
  return formatPkr(fromMinorUnits(paisa));
}

/**
 * Round internal base quantities to 9 decimal places to preserve unit conversion precision.
 */
export function qtyRound(value: Decimal.Value): Decimal {
  return new Decimal(value).toDecimalPlaces(9, Decimal.ROUND_HALF_UP);
}

/**
 * Normalize Pakistani mobile numbers (e.g. +923001234567, 00923001234567 -> 03001234567) for lookup.
 */
export function normalizePakistaniPhone(phone: string): string {
  const digits = String(phone ?? '').replace(/[^0-9]/g, '');
  if (digits.startsWith('00923')) {
    return `0${digits.slice(4)}`;
  }
  if (digits.startsWith('923')) {
    return `0${digits.slice(2)}`;
  }
  return digits;
}
