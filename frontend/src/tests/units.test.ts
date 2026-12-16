import { describe, expect, it } from 'vitest';
import {
  ALL_UNITS,
  convertBaseRateToEntryRate,
  convertEntryToBaseQty,
  getCompatibleUnits,
  getProductStockFactor,
  isValidEntryQty,
  normalizeUnitAlias,
} from '@shared/index';

describe('Unit conversion & validation rules (FORMULAS_AND_CALCULATIONS vectors U1-U4)', () => {
  it('U1/U2: converts compatible measured units accurately', () => {
    // 250 cm of Meter stock -> 2.5 m
    const cmRes = convertEntryToBaseQty('Meter', '250', 'Centimeter');
    expect(cmRes.ok).toBe(true);
    if (cmRes.ok) {
      expect(cmRes.baseQty.toNumber()).toBe(2.5);
    }

    // 1.111 kg -> 1111 g
    const gRes = convertEntryToBaseQty('Kg', '1111', 'Gram');
    expect(gRes.ok).toBe(true);
    if (gRes.ok) {
      expect(gRes.baseQty.toNumber()).toBe(1.111);
    }

    // Gaz configured as 1 yard (0.9144 m)
    const gazFactor = getProductStockFactor('Meter', 'Gaz');
    expect(gazFactor?.toString()).toBe('0.9144');
  });

  it('U3: preserves 1 mg in Kg stock as 0.000001 kg without rounding away', () => {
    const res = convertEntryToBaseQty('Kg', '1', 'Milligram');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.baseQty.toFixed(6)).toBe('0.000001');
    }
  });

  it('U4: blocks cross-dimension conversions, fractional counts, and >3 input decimals', () => {
    // Cross-dimension blocked
    expect(getProductStockFactor('Meter', 'Kg')).toBeNull();
    expect(convertEntryToBaseQty('Meter', '1', 'Kg').ok).toBe(false);

    // Unmapped packaging blocked
    expect(getProductStockFactor('Piece', 'Box')).toBeNull();

    // Product-specific packaging allowed when configured
    expect(getProductStockFactor('Piece', 'Carton', { Carton: 12 })?.toNumber()).toBe(12);
    expect(convertBaseRateToEntryRate('Piece', '100', 'Carton', { Carton: 12 })?.toFixed(2)).toBe(
      '1200.00',
    );

    // Half piece blocked; >3 decimals blocked
    expect(isValidEntryQty('0.5', 'Piece')).toBe(false);
    expect(isValidEntryQty('1.2345', 'Kg')).toBe(false);
    expect(isValidEntryQty('1.111', 'Kg')).toBe(true);
  });

  it('filters compatible units and normalizes spreadsheet unit aliases', () => {
    const weightCompat = getCompatibleUnits('Kg', ALL_UNITS);
    expect(weightCompat).toContain('Gram');
    expect(weightCompat).not.toContain('Meter');

    expect(normalizeUnitAlias('kilograms', ['Kg', 'Gram'])).toBe('Kg');
    expect(normalizeUnitAlias('pcs', ['Piece', 'Dozen'])).toBe('Piece');
  });
});
