import { describe, expect, it } from 'vitest';
import { sanitizeSpreadsheetText } from '@shared/index';

describe('Export safety: spreadsheet formula injection', () => {
  it('neutralises text that a spreadsheet would execute as a formula', () => {
    for (const hostile of [
      '=HYPERLINK("http://example.invalid","Click")',
      '=1+1',
      '+SUM(A1:A9)',
      '-cmd|calc',
      '@SUM(1,2)',
      '  =A1',
    ]) {
      const safe = sanitizeSpreadsheetText(hostile);
      expect(safe.startsWith("'")).toBe(true);
      expect(safe.slice(1)).toBe(hostile);
    }
  });

  it('leaves ordinary names and plain signed numbers untouched', () => {
    for (const plain of ['Dinner Plate', 'A-1 Traders', 'Rs. -1,600.00', '-300.00', '+12', '0', '']) {
      expect(sanitizeSpreadsheetText(plain)).toBe(plain);
    }
    expect(sanitizeSpreadsheetText(null)).toBe('');
  });
});
