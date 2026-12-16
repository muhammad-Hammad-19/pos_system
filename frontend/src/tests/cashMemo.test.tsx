import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { prepareInvoicePrintData, type TradeDocument, type WorkspaceSettings } from '@shared/index';
import i18n from '@/lib/i18n';
import { buildCashMemoHtml, getCashMemoLabels } from '@/lib/cashMemo';
import { CashMemoSheet } from '@/components/common/CashMemoSheet';

const mockSettings: WorkspaceSettings = {
  schemaVersion: 6,
  id: 'ws-1',
  businessName: 'Junaid Traders',
  businessNameUr: 'جنید ٹریڈرز',
  address: 'Main Bazar, Lahore',
  addressUr: 'مین بازار، لاہور',
  phone: '+92 300 1234567',
  email: 'info@junaidtraders.pk',
  logoDataUrl: '',
  language: 'en',
  timezone: 'Asia/Karachi',
  printWidthMm: 80,
  currencyCode: 'PKR',
  businessDate: '2026-12-01',
  updatedAt: '2026-12-01T10:00:00Z',
};

function makeSaleDoc(overrides?: Partial<TradeDocument>): TradeDocument {
  return {
    id: 'doc-sale-1',
    ref: 'INV-0001',
    kind: 'sale',
    saleType: 'Retail',
    isOpening: false,
    contactId: 'c1',
    date: '2026-12-01',
    paymentAccountCode: '1000',
    note: '',
    billDiscountPct: '0.00',
    billDiscountPaisa: 0,
    chargesPaisa: 5000,
    grossPaisa: 100000,
    itemDiscountPaisa: 10000,
    netPaisa: 90000,
    totalPaisa: 95000,
    paidPaisa: 95000,
    tenderPaisa: 100000,
    changePaisa: 5000,
    previousBalancePaisa: 20000,
    offsetPaisa: 0,
    returned: false,
    returns: [],
    lines: [
      {
        id: 'l1',
        productId: 'p1',
        productName: 'Sugar 1kg',
        productNameUr: 'چینی ۱ کلو',
        stockUnit: 'Pcs',
        entryUnit: 'Box',
        paidEntryQty: '2',
        bonusEntryQty: '1',
        totalEntryQty: '3',
        basePaidQty: '2',
        baseBonusQty: '1',
        baseTotalQty: '3',
        stockFactor: '1',
        ratePerEnteredUnit: '300',
        grossPaisa: 60000,
        lineDiscountPct: '10',
        lineDiscountPaisa: 6000,
        billDiscountAllocatedPaisa: 0,
        chargesAllocatedPaisa: 0,
        netPaisa: 54000,
        totalPaisa: 54000,
      },
      {
        id: 'l2',
        productId: 'p2',
        productName: 'Tea Pack',
        productNameUr: 'چائے پیک',
        stockUnit: 'Pcs',
        entryUnit: 'Box',
        paidEntryQty: '1',
        bonusEntryQty: '0',
        totalEntryQty: '1',
        basePaidQty: '1',
        baseBonusQty: '0',
        baseTotalQty: '1',
        stockFactor: '1',
        ratePerEnteredUnit: '400',
        grossPaisa: 40000,
        lineDiscountPct: '10',
        lineDiscountPaisa: 4000,
        billDiscountAllocatedPaisa: 0,
        chargesAllocatedPaisa: 5000,
        netPaisa: 36000,
        totalPaisa: 41000,
      },
    ],
    actorName: 'Owner',
    createdAt: '2026-12-01T10:00:00Z',
    ...overrides,
  };
}

describe('Monochrome Cash Memo Invoice (80mm, A5, A4)', () => {
  it('prepares Paid Sale with unit-grouped T. Qty, change returned, and historical balances', () => {
    const doc = makeSaleDoc();
    const payload = prepareInvoicePrintData(doc, mockSettings, null, '80mm', 'en', {
      paymentAccountName: 'Cash in Hand',
    });

    expect(payload.docType).toBe('paid_sale');
    expect(payload.itemCount).toBe(2);
    expect(payload.unitSummaries).toEqual([{ unit: 'Box', qty: '4' }]);
    expect(payload.changePaisa).toBe(5000);
    expect(payload.previousBalancePaisa).toBe(20000);
    expect(payload.outstandingBalancePaisa).toBe(20000);
    expect(payload.paymentAccountName).toBe('Cash in Hand');

    const html = buildCashMemoHtml(payload, getCashMemoLabels(i18n.t.bind(i18n)));
    expect(html).toContain('erp-cash-memo--80mm');
    expect(html).toContain('INVOICE');
    expect(html).toContain('Item Name');
    expect(html).toContain('Dis%');
    expect(html).toContain('T. Item');
    expect(html).toContain('4 Box');
    expect(html).toContain('Change Returned');
    expect(html).toContain('Cash in Hand (1000)');
    expect(html).toContain('Contact for Billing Software: iSysware');
    expect(html).toContain('+92 314 8843707');
  });

  it('never classifies unpaid amount as change returned on Credit Sale', () => {
    const creditDoc = makeSaleDoc({
      paidPaisa: 0,
      tenderPaisa: 0,
      changePaisa: 0,
      previousBalancePaisa: 50000,
    });
    const payload = prepareInvoicePrintData(creditDoc, mockSettings, null, 'A5', 'en');

    expect(payload.docType).toBe('credit_sale');
    expect(payload.changePaisa).toBe(0);
    expect(payload.previousBalancePaisa).toBe(50000);
    expect(payload.outstandingBalancePaisa).toBe(145000);
    expect(payload.paymentAccountCode).toBe('');

    const html = buildCashMemoHtml(payload, getCashMemoLabels(i18n.t.bind(i18n)));
    expect(html).toContain('erp-cash-memo--A5');
    expect(html).not.toContain('Change Returned');
    expect(html).toContain('Credit (Unpaid)');
  });

  it('renders Sales Return and Purchase Return with original invoice reference across A4', () => {
    const doc = makeSaleDoc({
      returned: true,
      returns: [
        {
          id: 'ret-1',
          returnRef: 'SR-0001',
          returnDate: '2026-12-01',
          reason: 'Damaged pack',
          disposition: 'damaged',
          totalPaisa: 54000,
          costPaisa: 40000,
          variancePaisa: 0,
          refundPaisa: 54000,
          refundMode: 'account',
          refundAccountCode: '1000',
          previousBalancePaisa: 20000,
          lines: [
            {
              lineIndex: 0,
              productId: 'p1',
              productName: 'Sugar 1kg',
              entryUnit: 'Box',
              returnedEntryQty: '2',
              returnedBaseQty: '2',
              totalPaisa: 54000,
              costPaisa: 40000,
              disposition: 'damaged',
            },
          ],
          createdAt: '2026-12-01T11:00:00Z',
        },
      ],
    });

    const payload = prepareInvoicePrintData(doc, mockSettings, null, 'A4', 'en', {
      returnEvent: doc.returns[0],
      paymentAccountName: 'Cash in Hand',
    });

    expect(payload.docType).toBe('sale_return');
    expect(payload.originalRef).toBe('INV-0001');
    expect(payload.refundedPaisa).toBe(54000);

    const { container } = render(<CashMemoSheet payload={payload} />);
    expect(screen.getByText('INV-0001')).toBeInTheDocument();
    expect(container.querySelector('.erp-cm-digit-boxes')?.textContent).toBe('0001');
    expect(screen.getByText(/Contact for Billing Software: iSysware/i)).toBeInTheDocument();
  });

  it('generates 80mm, A5, and A4 return invoice HTML for both Sales Return and Purchase Return', () => {
    const saleDoc = makeSaleDoc({
      returned: true,
      returns: [
        {
          id: 'ret-s1',
          returnRef: 'SR-0002',
          returnDate: '2026-12-01',
          reason: 'Defective',
          disposition: 'resellable',
          totalPaisa: 30000,
          costPaisa: 20000,
          variancePaisa: 0,
          refundPaisa: 30000,
          refundMode: 'account',
          refundAccountCode: '1000',
          previousBalancePaisa: 0,
          lines: [
            {
              lineIndex: 0,
              productId: 'p1',
              productName: 'Sugar 1kg',
              entryUnit: 'Box',
              returnedEntryQty: '1',
              returnedBaseQty: '1',
              totalPaisa: 30000,
              costPaisa: 20000,
              disposition: 'resellable',
            },
          ],
          createdAt: '2026-12-01T11:00:00Z',
        },
      ],
    });
    const purchaseDoc = makeSaleDoc({
      id: 'doc-pur-1',
      ref: 'PUR-0001',
      kind: 'purchase',
      returned: true,
      returns: [
        {
          id: 'ret-p1',
          returnRef: 'PR-0001',
          returnDate: '2026-12-01',
          reason: 'Expired stock',
          disposition: 'resellable',
          totalPaisa: 20000,
          costPaisa: 20000,
          variancePaisa: 0,
          refundPaisa: 0,
          refundMode: 'credit_only',
          refundAccountCode: '',
          previousBalancePaisa: 0,
          lines: [
            {
              lineIndex: 0,
              productId: 'p1',
              productName: 'Sugar 1kg',
              entryUnit: 'Box',
              returnedEntryQty: '1',
              returnedBaseQty: '1',
              totalPaisa: 20000,
              costPaisa: 20000,
              disposition: 'resellable',
            },
          ],
          createdAt: '2026-12-01T11:30:00Z',
        },
      ],
    });

    for (const fmt of ['80mm', 'A5', 'A4'] as const) {
      const srPayload = prepareInvoicePrintData(saleDoc, mockSettings, null, fmt, 'en', {
        returnEvent: saleDoc.returns[0],
        paymentAccountName: 'Cash in Hand',
      });
      const prPayload = prepareInvoicePrintData(purchaseDoc, mockSettings, null, fmt, 'en', {
        returnEvent: purchaseDoc.returns[0],
      });
      const srHtml = buildCashMemoHtml(srPayload, getCashMemoLabels(i18n.t.bind(i18n)));
      const prHtml = buildCashMemoHtml(prPayload, getCashMemoLabels(i18n.t.bind(i18n)));
      expect(srHtml).toContain(`erp-cash-memo--${fmt}`);
      expect(srHtml).toContain('INV-0001');
      expect(prHtml).toContain(`erp-cash-memo--${fmt}`);
      expect(prHtml).toContain('PUR-0001');
    }
  });
});
