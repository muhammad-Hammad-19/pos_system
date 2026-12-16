import {
  assertBalancedJournalLines,
  assertSafePaisa,
  calculateFifoConsumption,
  computeTradeBillTotals,
  convertEntryToBaseQty,
  fromMinorUnits,
  parseStrictQtyString,
  toMinorUnits,
} from '../src/common/precision/money';
import { DEFAULT_COA, isRouteAllowed, loginSchema } from '../src/shared';

describe('Shared financial precision, calculation engines, and Zod contracts', () => {
  it('reuses canonical @isysware/shared integer paisa and Decimal.js calculations', () => {
    expect(toMinorUnits('1055.45')).toBe(105545);
    expect(fromMinorUnits(105545).toFixed(2)).toBe('1055.45');

    // Formula vector U1: 1.111 Kg * 950 = 1055.45
    const convU1 = convertEntryToBaseQty('Kg', '1.111', 'Kg');
    expect(convU1.ok).toBe(true);
    const billU1 = computeTradeBillTotals(
      [{ id: '1', paidQty: '1.111', ratePerEnteredUnit: '950', discountPaisa: 0 }],
      '0',
      '0',
    );
    expect(billU1.invoiceTotalPaisa).toBe(105545);

    // Formula vector U3: 1 Milligram of Kg stock remains 0.000001 Kg
    const convU3 = convertEntryToBaseQty('Kg', '1', 'Milligram');
    expect(convU3.ok).toBe(true);
    if (convU3.ok) {
      expect(convU3.baseQty.toString()).toBe('0.000001');
    }

    // Formula vector U4: reject incompatible dimension & half piece
    expect(convertEntryToBaseQty('Meter', '1', 'Kg').ok).toBe(false);
    expect(convertEntryToBaseQty('Piece', '0.5', 'Piece').ok).toBe(false);

    // Formula vector F1: 5@500 + 10@600, sell 7 -> COGS 3700
    const fifo = calculateFifoConsumption(
      [
        {
          id: 'L1',
          productId: 'p1',
          businessDate: '2026-11-01',
          seq: 1,
          remainingQty: '5',
          remainingValuePaisa: 250000,
        },
        {
          id: 'L2',
          productId: 'p1',
          businessDate: '2026-11-02',
          seq: 2,
          remainingQty: '10',
          remainingValuePaisa: 600000,
        },
      ],
      '7',
    );
    expect(fifo.ok).toBe(true);
    if (fifo.ok) {
      expect(fifo.data.totalCostPaisa).toBe(370000);
    }
  });

  it('enforces balanced journal lines (Total Debit === Total Credit) and safe paisa bounds', () => {
    const balanced = assertBalancedJournalLines([
      { accountCode: '1000', debitPaisa: 350000, creditPaisa: 0 },
      { accountCode: '3000', debitPaisa: 0, creditPaisa: 350000 },
    ]);
    expect(balanced).toEqual({ totalDebitPaisa: 350000, totalCreditPaisa: 350000 });

    expect(() =>
      assertBalancedJournalLines([
        { accountCode: '1000', debitPaisa: 350000, creditPaisa: 0 },
        { accountCode: '3000', debitPaisa: 0, creditPaisa: 340000 },
      ]),
    ).toThrow(/Unbalanced journal entry/);

    expect(() => assertSafePaisa(Number.MAX_SAFE_INTEGER + 1)).toThrow(/Unsafe/);
    expect(() => parseStrictQtyString('0.5', 'Piece')).toThrow(/Invalid quantity/);
  });

  it('exposes canonical 31 tax-free Chart of Accounts, RBAC helper, and Zod schemas', () => {
    expect(DEFAULT_COA).toHaveLength(31);
    expect(DEFAULT_COA.some((a) => ['1130', '2020', '6200'].includes(a.code))).toBe(false);

    expect(loginSchema.safeParse({ username: 'owner', password: 'secret' }).success).toBe(true);
    expect(
      isRouteAllowed({ isProtectedOwner: false, privileges: ['language'] }, 'users'),
    ).toBe(false);
    expect(
      isRouteAllowed({ isProtectedOwner: true, privileges: [] }, 'users'),
    ).toBe(true);
  });
});
