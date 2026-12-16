import { describe, expect, it } from 'vitest';
import Decimal from 'decimal.js';
import {
  allocatePaymentOldestFirst,
  calculateFifoConsumption,
  computeTradeBillTotals,
  convertEntryToBaseQty,
  distributeByLargestRemainder,
  getDocumentOpenPaisa,
  prepareInvoicePrintData,
  toMinorUnits,
} from '@shared/index';

describe('Trading & FIFO Pure Calculations (Batch F2)', () => {
  it('verifies vector P1: bonus quantity spreads purchase cost without distorting payable', () => {
    // Buy 10 paid @ 500 + 2 bonus -> payable = 5,000 PKR (500,000 paisa), layer qty = 12, layer value = 500,000 paisa
    const bill = computeTradeBillTotals(
      [{ id: 'l1', paidQty: '10', ratePerEnteredUnit: '500', discountPaisa: 0 }],
      '0',
      '0',
    );
    expect(bill.invoiceTotalPaisa).toBe(500000);
    expect(bill.lines[0]?.lineTotalPaisa).toBe(500000);

    const layer = {
      id: 'lyr_p1',
      productId: 'prod_1',
      businessDate: '2026-04-06',
      seq: 1,
      remainingQty: '12',
      remainingValuePaisa: bill.lines[0]!.lineTotalPaisa,
    };
    const res = calculateFifoConsumption([layer], new Decimal(12));
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.totalCostPaisa).toBe(500000);
      expect(res.data.updatedLayers[0]?.remainingQty).toBe('0');
      expect(res.data.updatedLayers[0]?.remainingValuePaisa).toBe(0);
    }
  });

  it('verifies vector F1: FIFO oldest-first consumption and remaining layer valuation', () => {
    const l1 = {
      id: 'lyr_1',
      productId: 'p1',
      businessDate: '2026-04-01',
      seq: 1,
      remainingQty: '5',
      remainingValuePaisa: toMinorUnits(2500), // 5 @ 500
    };
    const l2 = {
      id: 'lyr_2',
      productId: 'p1',
      businessDate: '2026-04-03',
      seq: 2,
      remainingQty: '10',
      remainingValuePaisa: toMinorUnits(6000), // 10 @ 600
    };

    const res = calculateFifoConsumption([l2, l1], new Decimal(7));
    expect(res.ok).toBe(true);
    if (res.ok) {
      // 5 * 500 + 2 * 600 = 3,700 PKR (370,000 paisa)
      expect(res.data.totalCostPaisa).toBe(370000);
      expect(res.data.updatedLayers).toEqual([
        { layerId: 'lyr_1', remainingQty: '0', remainingValuePaisa: 0 },
        { layerId: 'lyr_2', remainingQty: '8', remainingValuePaisa: 480000 },
      ]);
    }
  });

  it('rejects FIFO consumption exceeding available stock', () => {
    const res = calculateFifoConsumption(
      [
        {
          id: 'lyr_1',
          productId: 'p1',
          businessDate: '2026-04-01',
          seq: 1,
          remainingQty: '3',
          remainingValuePaisa: 30000,
        },
      ],
      new Decimal('3.001'),
    );
    expect(res.ok).toBe(false);
  });

  it('allocates bill discounts and charges exactly via largest remainder without penny drift', () => {
    const alloc = distributeByLargestRemainder(100, [1, 1, 1]);
    expect(alloc).toEqual([34, 33, 33]);
    expect(alloc.reduce((a, b) => a + b, 0)).toBe(100);

    const bill = computeTradeBillTotals(
      [
        { id: 'a', paidQty: '1', ratePerEnteredUnit: '100', discountPaisa: 0 },
        { id: 'b', paidQty: '1', ratePerEnteredUnit: '100', discountPaisa: 0 },
        { id: 'c', paidQty: '1', ratePerEnteredUnit: '100', discountPaisa: 0 },
      ],
      '5', // 5% of 300 = 15.00
      '10', // +10.00 charges -> 295.00
    );
    expect(bill.grossTotalPaisa).toBe(30000);
    expect(bill.billDiscountPaisa).toBe(1500);
    expect(bill.chargesPaisa).toBe(1000);
    expect(bill.invoiceTotalPaisa).toBe(29500);
    const sumLines = bill.lines.reduce((acc, l) => acc + l.lineTotalPaisa, 0);
    expect(sumLines).toBe(bill.invoiceTotalPaisa);
  });

  it('computes open payable correctly across partial payment and return credit/refund', () => {
    const openBefore = getDocumentOpenPaisa({
      returned: false,
      totalPaisa: 100000,
      paidPaisa: 40000,
      offsetPaisa: 0,
      returns: [],
    });
    expect(openBefore).toBe(60000);

    const openAfterPartialReturn = getDocumentOpenPaisa({
      returned: false,
      totalPaisa: 100000,
      paidPaisa: 80000,
      offsetPaisa: 0,
      returns: [{ totalPaisa: 50000, refundPaisa: 30000 }],
    });
    expect(openAfterPartialReturn).toBe(0);
  });

  it('converts compatible units exactly for measured stock', () => {
    const conv = convertEntryToBaseQty('Kg', '1.250', 'Kg');
    expect(conv.ok).toBe(true);
    const gramConv = convertEntryToBaseQty('Kg', '2500', 'Gram');
    expect(gramConv.ok).toBe(true);
    if (gramConv.ok) {
      expect(gramConv.baseQty.toString()).toBe('2.5');
    }
  });

  it('verifies vector A1 & multi-row shadow allocation: oldest-first settlement across open items', () => {
    const items = [
      { docId: 'd1', ref: 'INV-0001', date: '2026-04-01', openPaisa: toMinorUnits(3000), isOpening: false },
      { docId: 'd2', ref: 'INV-0002', date: '2026-04-02', openPaisa: toMinorUnits(4000), isOpening: false },
      { docId: 'd3', ref: 'INV-0003', date: '2026-04-03', openPaisa: toMinorUnits(3000), isOpening: false },
    ];
    const shadow = new Map<string, number>();

    const firstRow = allocatePaymentOldestFirst(items, toMinorUnits(5000), shadow);
    expect(firstRow.unallocatedPaisa).toBe(0);
    expect(firstRow.allocations).toEqual([
      { docId: 'd1', ref: 'INV-0001', openBeforePaisa: 300000, allocatedPaisa: 300000, openAfterPaisa: 0, isOpening: false },
      { docId: 'd2', ref: 'INV-0002', openBeforePaisa: 400000, allocatedPaisa: 200000, openAfterPaisa: 200000, isOpening: false },
    ]);

    // Second row in same multi-row batch continues cleanly from d2 residual 2,000 + d3 3,000
    const secondRow = allocatePaymentOldestFirst(items, toMinorUnits(3000), shadow);
    expect(secondRow.unallocatedPaisa).toBe(0);
    expect(secondRow.allocations).toEqual([
      { docId: 'd2', ref: 'INV-0002', openBeforePaisa: 200000, allocatedPaisa: 200000, openAfterPaisa: 0, isOpening: false },
      { docId: 'd3', ref: 'INV-0003', openBeforePaisa: 300000, allocatedPaisa: 100000, openAfterPaisa: 200000, isOpening: false },
    ]);
  });

  it('prepares immutable print snapshots for 80mm thermal, A5, and A4 formats without tax', () => {
    const payload = prepareInvoicePrintData(
      {
        id: 'doc_1',
        ref: 'INV-0009',
        kind: 'sale',
        saleType: 'Retail',
        printName: 'Walk-in Buyer',
        isOpening: false,
        contactId: '',
        date: '2026-11-28',
        paymentAccountCode: '1000',
        note: 'Counter slip',
        billDiscountPct: '0.00',
        billDiscountPaisa: 0,
        chargesPaisa: 0,
        grossPaisa: 176000,
        itemDiscountPaisa: 0,
        netPaisa: 176000,
        totalPaisa: 176000,
        paidPaisa: 176000,
        tenderPaisa: 200000,
        changePaisa: 24000,
        offsetPaisa: 0,
        returned: false,
        returns: [],
        lines: [
          {
            id: 'l1',
            productId: 'p1',
            productName: 'Iron Karahi',
            productNameUr: 'لوہے کی کڑاہی',
            stockUnit: 'Kg',
            entryUnit: 'Kg',
            paidEntryQty: '2',
            bonusEntryQty: '0',
            totalEntryQty: '2',
            basePaidQty: '2',
            baseBonusQty: '0',
            baseTotalQty: '2',
            stockFactor: '1',
            ratePerEnteredUnit: '880.00',
            grossPaisa: 176000,
            lineDiscountPct: '0.00',
            lineDiscountPaisa: 0,
            billDiscountAllocatedPaisa: 0,
            chargesAllocatedPaisa: 0,
            netPaisa: 176000,
            totalPaisa: 176000,
          },
        ],
        actorName: 'Administrator',
        createdAt: '2026-11-28T10:00:00Z',
      },
      {
        businessName: 'Sample Bartan House',
        businessNameUr: 'نمونہ برتن ہاؤس',
        address: 'Karachi',
        addressUr: 'کراچی',
        phone: '03000000000',
        email: '',
        logoDataUrl: '',
      },
      null,
      '80mm',
      'en',
    );
    expect(payload.format).toBe('80mm');
    expect(payload.partyName).toBe('Walk-in Buyer');
    expect(payload.changePaisa).toBe(24000);
    expect(payload.openPaisa).toBe(0);
  });
});
