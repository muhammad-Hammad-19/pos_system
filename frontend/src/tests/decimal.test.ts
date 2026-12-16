import { describe, expect, it } from 'vitest';
import {
  formatMoney,
  formatPkr,
  fromMinorUnits,
  normalizePakistaniPhone,
  qtyRound,
  roundMoney,
  toMinorUnits,
} from '@shared/index';

describe('shared decimal & Pakistani phone helpers', () => {
  it('rounds half-up at paisa boundary using Decimal.js', () => {
    expect(roundMoney('1055.445').toFixed(2)).toBe('1055.45');
    expect(toMinorUnits('1055.45')).toBe(105545);
    expect(fromMinorUnits(105545).toFixed(2)).toBe('1055.45');
    expect(formatMoney('1760')).toBe('1,760.00');
    expect(formatPkr('1760')).toBe('Rs. 1,760.00');
  });

  it('preserves 9-decimal precision for internal unit conversions (1mg in kg)', () => {
    expect(qtyRound('0.000001').toFixed(6)).toBe('0.000001');
  });

  it('normalizes Pakistani mobile phone formats consistently', () => {
    expect(normalizePakistaniPhone('+92 300 1234567')).toBe('03001234567');
    expect(normalizePakistaniPhone('00923001234567')).toBe('03001234567');
    expect(normalizePakistaniPhone('0300-1234567')).toBe('03001234567');
  });
});
