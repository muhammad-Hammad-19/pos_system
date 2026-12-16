import { describe, expect, it } from 'vitest';
import {
  DEFAULT_COA,
  computeBalanceSheet,
  computeContactPositionAtDate,
  computeProductStockAtDate,
  computeProfitAndLoss,
  computeTrialBalance,
  generateNextAccountCode,
  type ChartAccount,
  type InventoryMovement,
  type JournalEntry,
} from '@shared/index';

const BASE_ACCOUNTS: ChartAccount[] = DEFAULT_COA.map((a) => ({
  ...a,
  active: true,
}));

function mkJournal(
  id: string,
  date: string,
  ref: string,
  type: JournalEntry['type'],
  lines: Array<{ accountCode: string; debitPaisa?: number; creditPaisa?: number }>,
  contactId?: string,
): JournalEntry {
  return {
    id,
    ref,
    date,
    type,
    desc: ref,
    contactId,
    actorName: 'Tester',
    createdAt: `${date}T10:00:00Z`,
    lines: lines.map((l) => ({
      accountCode: l.accountCode,
      debitPaisa: l.debitPaisa ?? 0,
      creditPaisa: l.creditPaisa ?? 0,
    })),
  };
}

describe('Accounting & Report Calculations (F5/F6)', () => {
  it('generates next unique prefixed leaf account codes', () => {
    expect(generateNextAccountCode(BASE_ACCOUNTS, 'Expense')).toBe('6-008');
    expect(generateNextAccountCode(BASE_ACCOUNTS, 'Asset')).toBe('1-001');
    expect(generateNextAccountCode(BASE_ACCOUNTS, 'Liability')).toBe('2-001');
  });

  it('matches Profit & Loss vector (Net Sales 24900, COGS 15200, OpEx 19000 -> Net Loss -9300)', () => {
    const journals: JournalEntry[] = [
      mkJournal('j1', '2026-11-28', 'INV-1', 'Invoice', [
        { accountCode: '1000', debitPaisa: 14900_00 },
        { accountCode: '4000', creditPaisa: 14900_00 },
      ]),
      mkJournal('j2', '2026-11-28', 'INV-2', 'Invoice', [
        { accountCode: '1100', debitPaisa: 10000_00 },
        { accountCode: '4010', creditPaisa: 10000_00 },
      ]),
      mkJournal('j3', '2026-11-28', 'COGS-1', 'Invoice', [
        { accountCode: '5000', debitPaisa: 15200_00 },
        { accountCode: '1200', creditPaisa: 15200_00 },
      ]),
      mkJournal('j4', '2026-11-28', 'EXP-1', 'Payment', [
        { accountCode: '6-001', debitPaisa: 19000_00 },
        { accountCode: '1000', creditPaisa: 19000_00 },
      ]),
    ];

    const pnl = computeProfitAndLoss(BASE_ACCOUNTS, journals, '2026-11-28', '2026-11-28');
    expect(pnl.netSalesPaisa).toBe(24900_00);
    expect(pnl.cogsPaisa).toBe(15200_00);
    expect(pnl.grossProfitPaisa).toBe(9700_00);
    expect(pnl.operatingExpensesPaisa).toBe(19000_00);
    expect(pnl.operatingProfitPaisa).toBe(-9300_00);
    expect(pnl.netProfitPaisa).toBe(-9300_00);
  });

  it('matches Balance Sheet vector (Cash 50k + Bank 100k + Fixed 200k = AP 150k + Equity 200k)', () => {
    const journals: JournalEntry[] = [
      mkJournal('j1', '2026-11-01', 'OB-1', 'Opening', [
        { accountCode: '1000', debitPaisa: 50000_00 },
        { accountCode: '1010', debitPaisa: 100000_00 },
        { accountCode: '1300', debitPaisa: 200000_00 },
        { accountCode: '2000', creditPaisa: 150000_00 },
        { accountCode: '3000', creditPaisa: 200000_00 },
      ]),
    ];

    const tb = computeTrialBalance(BASE_ACCOUNTS, journals, '2026-11-01', '2026-11-28');
    expect(tb.isBalanced).toBe(true);
    expect(tb.totals.closingDrPaisa).toBe(350000_00);
    expect(tb.totals.closingCrPaisa).toBe(350000_00);

    const bs = computeBalanceSheet(BASE_ACCOUNTS, journals, '2026-11-01', '2026-11-28');
    expect(bs.totalAssetsPaisa).toBe(350000_00);
    expect(bs.totalLiabilitiesPaisa).toBe(150000_00);
    expect(bs.totalLiabilitiesAndEquityPaisa).toBe(350000_00);
    expect(bs.balanceDifferencePaisa).toBe(0);
    expect(bs.isBalanced).toBe(true);
  });

  it('carries prior opening balance when date window excludes invoice but includes receipt (Vector L1)', () => {
    const journals: JournalEntry[] = [
      mkJournal(
        'j1',
        '2026-11-20',
        'INV-1',
        'Invoice',
        [
          { accountCode: '1100', debitPaisa: 10000_00 },
          { accountCode: '4000', creditPaisa: 10000_00 },
        ],
        'c_1',
      ),
      mkJournal(
        'j2',
        '2026-11-28',
        'RCV-1',
        'Receipt',
        [
          { accountCode: '1000', debitPaisa: 4000_00 },
          { accountCode: '1100', creditPaisa: 4000_00 },
        ],
        'c_1',
      ),
    ];

    const tb = computeTrialBalance(BASE_ACCOUNTS, journals, '2026-11-28', '2026-11-28');
    const ar = tb.rows.find((r) => r.code === '1100')!;
    expect(ar.openingDrPaisa).toBe(10000_00);
    expect(ar.periodCrPaisa).toBe(4000_00);
    expect(ar.closingDrPaisa).toBe(6000_00);

    const pos = computeContactPositionAtDate('c_1', journals, '2026-11-28', 'client');
    expect(pos.receivablePaisa).toBe(6000_00);
    expect(pos.payablePaisa).toBe(0);
    expect(pos.netPositionPaisa).toBe(6000_00);
  });

  it('computes accurate stock qty, value, and cost rate even if legacy reversal movements stored negative costPaisa (B-UAT-03)', () => {
    const movements: InventoryMovement[] = [
      {
        id: 'm1',
        date: '2026-12-11',
        ref: 'PUR-0001',
        productId: 'p1',
        unit: 'Piece',
        qtyChange: '10',
        costPaisa: 200000,
        reason: 'Purchase',
        kind: 'purchase',
        actorName: 'Owner',
        createdAt: '2026-12-11T10:00:00Z',
      },
      {
        id: 'm2',
        date: '2026-12-11',
        ref: 'PUR-0001',
        productId: 'p1',
        unit: 'Piece',
        qtyChange: '-10',
        costPaisa: -200000,
        reason: 'Invoice Edit Reversal · PUR-0001',
        kind: 'adjustment',
        actorName: 'Owner',
        createdAt: '2026-12-11T10:01:00Z',
      },
      {
        id: 'm3',
        date: '2026-12-11',
        ref: 'PUR-0001',
        productId: 'p1',
        unit: 'Piece',
        qtyChange: '10',
        costPaisa: 100000,
        reason: 'Invoice Edit Revised · PUR-0001',
        kind: 'adjustment',
        actorName: 'Owner',
        createdAt: '2026-12-11T10:02:00Z',
      },
    ];

    const stock = computeProductStockAtDate('p1', movements, '2026-12-11');
    expect(stock.qtyText).toBe('10');
    expect(stock.valuePaisa).toBe(100000);
    expect(stock.costRatePaisa).toBe(10000);
  });
});
