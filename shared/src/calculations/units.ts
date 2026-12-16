import Decimal from 'decimal.js';
import {
  ALL_UNITS,
  PACKAGING_UNITS,
  SINGLE_COUNT_UNITS,
  UNIT_ALIASES,
  UOM_GROUPS,
  UOM_MAP,
  type MeasurementCategory,
  type UnitDefinition,
} from '../constants/units';
import { qtyRound } from './decimal';

export function getUnitDef(unit: string): UnitDefinition {
  return (
    UOM_MAP[unit] ?? {
      name: unit,
      category: 'Count',
      groupKey: `legacy:${unit}`,
      factor: '1',
      integer: false,
    }
  );
}

export function getUnitCategory(unit: string): MeasurementCategory {
  return getUnitDef(unit).category;
}

export function isSingleCountUnit(unit: string): boolean {
  return SINGLE_COUNT_UNITS.has(unit) && getUnitDef(unit).factor === '1';
}

export function getUnitStep(unit: string): string {
  return getUnitDef(unit).integer ? '1' : '0.001';
}

export function isValidEntryQty(
  value: string | number,
  unit: string,
  allowZero = false,
): boolean {
  const str = String(value ?? '').trim();
  if (!str) return false;
  let dec: Decimal;
  try {
    dec = new Decimal(str);
  } catch {
    return false;
  }
  if (!dec.isFinite()) return false;
  if (allowZero ? dec.lt(0) : dec.lte(0)) return false;

  const def = getUnitDef(unit);
  if (def.integer) {
    return dec.isInteger();
  }
  return dec.decimalPlaces() <= 3;
}

export function getProductStockFactor(
  baseUnit: string,
  entryUnit: string,
  packRatios?: Record<string, number>,
): Decimal | null {
  const baseDef = getUnitDef(baseUnit);
  const entryDef = getUnitDef(entryUnit);

  if (baseDef.groupKey === entryDef.groupKey) {
    const ratio = new Decimal(entryDef.factor).div(new Decimal(baseDef.factor));
    if (baseDef.category === 'Count' && !ratio.isInteger()) {
      return null;
    }
    return ratio;
  }

  if (isSingleCountUnit(baseUnit) && PACKAGING_UNITS.includes(entryUnit)) {
    const size = packRatios?.[entryUnit];
    if (typeof size === 'number' && Number.isSafeInteger(size) && size > 0) {
      return new Decimal(size);
    }
  }

  return null;
}

export function getCompatibleUnits(
  baseUnit: string,
  enabledUnits: string[] = ALL_UNITS,
  packRatios?: Record<string, number>,
): string[] {
  const list = enabledUnits.filter(
    (u) => getProductStockFactor(baseUnit, u, packRatios) !== null,
  );
  return Array.from(new Set([baseUnit, ...list]));
}

export function convertEntryToBaseQty(
  baseUnit: string,
  entryQty: string | number,
  entryUnit: string,
  packRatios?: Record<string, number>,
): { ok: true; baseQty: Decimal; factor: Decimal } | { ok: false; error: string } {
  const factor = getProductStockFactor(baseUnit, entryUnit, packRatios);
  if (!factor) {
    return { ok: false, error: 'Incompatible unit conversion' };
  }
  if (!isValidEntryQty(entryQty, entryUnit, false)) {
    return { ok: false, error: 'Invalid quantity for selected unit' };
  }
  const baseQty = qtyRound(new Decimal(entryQty).mul(factor));
  if (getUnitDef(baseUnit).integer && !baseQty.isInteger()) {
    return { ok: false, error: 'Base stock unit requires a whole count' };
  }
  return { ok: true, baseQty, factor };
}

export function convertBaseRateToEntryRate(
  baseUnit: string,
  baseRate: string | number,
  entryUnit: string,
  packRatios?: Record<string, number>,
): Decimal | null {
  const factor = getProductStockFactor(baseUnit, entryUnit, packRatios);
  if (!factor) return null;
  return new Decimal(baseRate).mul(factor).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

export function getMeasurementGroups(enabledUnits: string[] = ALL_UNITS) {
  const enabledSet = new Set(enabledUnits);
  return UOM_GROUPS.map((g) => ({
    category: g.category,
    units: g.units.map((u) => u.name).filter((name) => enabledSet.has(name)),
  })).filter((g) => g.units.length > 0);
}

export function normalizeUnitAlias(raw: string, allowedUnits: string[]): string {
  const trimmed = String(raw ?? '').trim();
  const lower = trimmed.toLowerCase();
  const canonical = UNIT_ALIASES[lower] ?? trimmed;
  return allowedUnits.find((u) => u.toLowerCase() === canonical.toLowerCase()) ?? trimmed;
}

export function sanitizeSpreadsheetText(value: unknown): string {
  const str = String(value ?? '');
  if (/^\s*[=+@-]/.test(str) && !/^[-+]?\d+(\.\d+)?$/.test(str.trim())) {
    return `'${str}`;
  }
  return str;
}
