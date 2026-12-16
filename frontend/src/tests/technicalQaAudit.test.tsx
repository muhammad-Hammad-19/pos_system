import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import {
  computeBalanceSheet,
  computeContactPositionAtDate,
  computeProductStockAtDate,
  computeProfitAndLoss,
  computeTrialBalance,
  toMinorUnits,
} from '@shared/index';
import { erpService } from '@/services/erpService';
import { clearMemoryDemoFallback } from '@/mocks/demoDb';
import { seedTestSampleWorkspace } from './testFixtures';
import { createRequestId } from '@/lib/utils';
import { useAppStore } from '@/store/useAppStore';
import { ContactLedgersReportPage } from '@/features/reports/ContactLedgersReportPage';
import { BalancesReportPage } from '@/features/reports/BalancesReportPage';
import { InventoryReportsPage } from '@/features/reports/InventoryReportsPage';
import { TradingReportsPage } from '@/features/reports/TradingReportsPage';
import { GeneralLedgerPage } from '@/features/accounts/GeneralLedgerPage';
import { FinancialStatementsPage } from '@/features/accounts/FinancialStatementsPage';
import { DailyTransactionsPage } from '@/features/accounts/DailyTransactionsPage';
import { InvoicePrintPage } from '@/features/reports/InvoicePrintPage';

async function setupCleanOwnerWorkspace() {
  await seedTestSampleWorkspace();
  const loginRes = await erpService.login(
    { username: 'owner', password: 'demo123' },
    { requestId: createRequestId() },
  );
  if (!loginRes.ok) throw new Error(loginRes.error.message);

  const resetRes = await erpService.resetDemoWorkspace(
    { mode: 'transactions', confirmation: 'CLEAR' },
    { requestId: createRequestId() },
  );
  if (!resetRes.ok) throw new Error(resetRes.error.message);
  useAppStore.setState({
    initialized: true,
    settings: resetRes.data.settings,
    session: loginRes.data,
  });
  return resetRes.data.settings.businessDate;
}

describe('Frontend Technical QA & Accounting Verification (Batches 1–6)', () => {
  beforeEach(() => {
    window.localStorage?.clear?.();
    window.sessionStorage?.clear?.();
    clearMemoryDemoFallback();
  });

  it('Batch 5: Controlled Accounting Scenario reconciles every number to exact expected totals', async () => {
    const businessDate = await setupCleanOwnerWorkspace();

    // Pick a Pcs product and a customer & supplier with zero balances
    const [prodListRes, supListRes, custListRes] = await Promise.all([
      erpService.listProducts(),
      erpService.listContacts('supplier'),
      erpService.listContacts('customer'),
    ]);
    expect(prodListRes.ok && supListRes.ok && custListRes.ok).toBe(true);
    if (!prodListRes.ok || !supListRes.ok || !custListRes.ok) return;

    const pcsProd = prodListRes.data.find((p) => p.unit === 'Pcs') ?? prodListRes.data[0]!;
    const supplier = supListRes.data[0]!;
    const customer = custListRes.data.find((c) => c.id !== supplier.id)!;

    // 1. Opening cash and capital: PKR 50,000
    const openCash = await erpService.postOpeningCash(
      { accountCode: '1000', amount: '50000', date: businessDate, note: 'Initial Capital' },
      { requestId: createRequestId() },
    );
    expect(openCash.ok).toBe(true);

    // 2. Cash purchase: 100 pieces at PKR 100
    const p1 = await erpService.postPurchase(
      {
        contactId: supplier.id,
        supplierRef: 'QA-P1',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '10000',
        note: 'Lot 1 @ 100',
        items: [
          {
            productId: pcsProd.id,
            entryUnit: pcsProd.unit,
            paidQty: '100',
            bonusQty: '0',
            ratePerEnteredUnit: '100',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(p1.ok).toBe(true);

    // 3. Cash purchase: 100 pieces at PKR 150
    const p2 = await erpService.postPurchase(
      {
        contactId: supplier.id,
        supplierRef: 'QA-P2',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '15000',
        note: 'Lot 2 @ 150',
        items: [
          {
            productId: pcsProd.id,
            entryUnit: pcsProd.unit,
            paidQty: '100',
            bonusQty: '0',
            ratePerEnteredUnit: '150',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(p2.ok).toBe(true);

    // 4. Cash sale: 120 pieces at PKR 200 (consumes 100 @ 100 + 20 @ 150 = COGS 13,000)
    const s1 = await erpService.postSale(
      {
        mode: 'cash',
        saleType: 'Retail',
        contactId: '',
        inlineCustomerName: '',
        inlineCustomerPhone: '',
        printName: 'Walk-in QA',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        tenderAmount: '24000',
        note: 'Cash sale 120 pcs',
        items: [
          {
            productId: pcsProd.id,
            entryUnit: pcsProd.unit,
            paidQty: '120',
            bonusQty: '0',
            ratePerEnteredUnit: '200',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(s1.ok).toBe(true);

    // 5. Credit sale: 20 pieces at PKR 200 (consumes 20 @ 150 = COGS 3,000)
    const s2 = await erpService.postSale(
      {
        mode: 'credit',
        saleType: 'Retail',
        contactId: customer.id,
        inlineCustomerName: '',
        inlineCustomerPhone: '',
        printName: '',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        tenderAmount: '0',
        note: 'Credit sale 20 pcs',
        items: [
          {
            productId: pcsProd.id,
            entryUnit: pcsProd.unit,
            paidQty: '20',
            bonusQty: '0',
            ratePerEnteredUnit: '200',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(s2.ok).toBe(true);

    // 6. Customer recovery: PKR 2,000
    const rec = await erpService.postPaymentBatch(
      {
        routeKind: 'cashReceipt',
        date: businessDate,
        paymentAccountCode: '1000',
        rows: [
          {
            targetId: customer.id,
            transactionType: 'sale',
            narration: 'Recovery 2000',
            amount: '2000',
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(rec.ok).toBe(true);

    // 7. Cash expense: PKR 1,000
    const exp = await erpService.postPaymentBatch(
      {
        routeKind: 'expenses',
        date: businessDate,
        paymentAccountCode: '1000',
        rows: [
          {
            targetId: '6-001',
            transactionType: 'expense',
            narration: 'Shop Rent 1000',
            amount: '1000',
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(exp.ok).toBe(true);

    // Verify every expected amount
    const [accRes, jrnRes, stkRes, movRes] = await Promise.all([
      erpService.listAccounts(),
      erpService.listJournalEntries(),
      erpService.listProductStockSummaries(),
      erpService.listInventoryMovements(),
    ]);
    expect(accRes.ok && jrnRes.ok && stkRes.ok && movRes.ok).toBe(true);
    if (!accRes.ok || !jrnRes.ok || !stkRes.ok || !movRes.ok) return;

    // Every posted journal entry must balance (Dr === Cr)
    for (const j of jrnRes.data) {
      const dr = j.lines.reduce((s, l) => s + l.debitPaisa, 0);
      const cr = j.lines.reduce((s, l) => s + l.creditPaisa, 0);
      expect(dr).toBe(cr);
    }

    const pnl = computeProfitAndLoss(accRes.data, jrnRes.data, businessDate, businessDate);
    expect(pnl.netSalesPaisa).toBe(toMinorUnits(28000));
    expect(pnl.cogsPaisa).toBe(toMinorUnits(16000));
    expect(pnl.grossProfitPaisa).toBe(toMinorUnits(12000));
    expect(pnl.netProfitPaisa).toBe(toMinorUnits(11000));

    const cashAcc = accRes.data.find((a) => a.code === '1000')!;
    expect(cashAcc.balancePaisa).toBe(toMinorUnits(50000));

    const prodStock = stkRes.data.find((s) => s.productId === pcsProd.id)!;
    expect(prodStock.onHandQty).toBe('60');
    expect(prodStock.stockValuePaisa).toBe(toMinorUnits(9000));

    const stockReportCalc = computeProductStockAtDate(pcsProd.id, movRes.data, businessDate);
    expect(stockReportCalc.qtyText).toBe('60');
    expect(stockReportCalc.valuePaisa).toBe(toMinorUnits(9000));

    const custPos = computeContactPositionAtDate(customer.id, jrnRes.data, businessDate, 'client');
    expect(custPos.receivablePaisa).toBe(toMinorUnits(2000));
    expect(custPos.payablePaisa).toBe(0);

    const tb = computeTrialBalance(accRes.data, jrnRes.data, businessDate, businessDate);
    expect(tb.isBalanced).toBe(true);
    expect(tb.totals.closingDrPaisa - tb.totals.closingCrPaisa).toBe(0);

    const bs = computeBalanceSheet(accRes.data, jrnRes.data, businessDate, businessDate);
    expect(bs.totalAssetsPaisa).toBe(toMinorUnits(61000));
    expect(bs.totalLiabilitiesPaisa).toBe(0);
    expect(bs.totalEquityIncludingProfitPaisa).toBe(toMinorUnits(61000));
    expect(bs.balanceDifferencePaisa).toBe(0);
    expect(bs.isBalanced).toBe(true);

    // Batch 4 smoke check: render all key report views against this dataset with 0 errors
    for (const ui of [
      <ContactLedgersReportPage role="client" />,
      <ContactLedgersReportPage role="supplier" />,
      <ContactLedgersReportPage role="party" />,
      <ContactLedgersReportPage role="employee" />,
      <BalancesReportPage kind="customer" />,
      <BalancesReportPage kind="supplier" />,
      <BalancesReportPage kind="party" />,
      <InventoryReportsPage kind="stockReport" />,
      <InventoryReportsPage kind="productLedger" />,
      <InventoryReportsPage kind="productList" />,
      <TradingReportsPage kind="recovery" />,
      <TradingReportsPage kind="profit" />,
      <TradingReportsPage kind="salesSummary" />,
      <TradingReportsPage kind="purchaseSummary" />,
      <TradingReportsPage kind="expenseDetail" />,
      <TradingReportsPage kind="customerList" />,
      <GeneralLedgerPage mode="gl" />,
      <GeneralLedgerPage mode="cashbook" />,
      <DailyTransactionsPage />,
      <FinancialStatementsPage kind="tb" />,
      <FinancialStatementsPage kind="bs" />,
      <InvoicePrintPage />,
    ]) {
      const { unmount } = render(<MemoryRouter>{ui}</MemoryRouter>);
      await waitFor(() => {
        expect(screen.queryByText(/Loading/i)).not.toBeInTheDocument();
      });
      unmount();
    }
  });

  it('Batches 1–3 & 6: verifies damaged sale return valuation, Other Income receivable collection, parent 6000 block, and security/utilities', async () => {
    const businessDate = await setupCleanOwnerWorkspace();

    const [prodListRes, supListRes, custListRes] = await Promise.all([
      erpService.listProducts(),
      erpService.listContacts('supplier'),
      erpService.listContacts('customer'),
    ]);
    if (!prodListRes.ok || !supListRes.ok || !custListRes.ok) return;
    const prod = prodListRes.data.find((p) => p.unit === 'Pcs') ?? prodListRes.data[0]!;
    const sup = supListRes.data[0]!;
    const cus = custListRes.data.find((c) => c.id !== sup.id)!;

    // Seed opening cash and purchase 10 @ 100
    await erpService.postOpeningCash(
      { accountCode: '1000', amount: '10000', date: businessDate, note: 'Open cash' },
      { requestId: createRequestId() },
    );
    await erpService.postPurchase(
      {
        contactId: sup.id,
        supplierRef: 'SUP-DMG-1',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '1000',
        note: 'Stock in',
        items: [
          {
            productId: prod.id,
            entryUnit: prod.unit,
            paidQty: '10',
            bonusQty: '0',
            ratePerEnteredUnit: '100',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      },
      { requestId: createRequestId() },
    );

    // Sell 4 @ 150 on credit, then return 1 as DAMAGED
    const saleRes = await erpService.postSale(
      {
        mode: 'credit',
        saleType: 'Retail',
        contactId: cus.id,
        inlineCustomerName: '',
        inlineCustomerPhone: '',
        printName: '',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        tenderAmount: '0',
        note: 'Credit sale',
        items: [
          {
            productId: prod.id,
            entryUnit: prod.unit,
            paidQty: '4',
            bonusQty: '0',
            ratePerEnteredUnit: '150',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(saleRes.ok).toBe(true);
    if (!saleRes.ok) return;

    const dmgRet = await erpService.postSaleReturn(
      {
        saleDocId: saleRes.data.id,
        reason: 'Broken in transit',
        disposition: 'damaged',
        refundMode: 'credit_only',
        refundAccountCode: '',
        items: [{ lineIndex: 0, returnEntryQty: '1' }],
      },
      { requestId: createRequestId() },
    );
    expect(dmgRet.ok).toBe(true);

    // Remaining saleable stock = 6 @ 100 = 600; damaged return (qtyChange = '0') MUST NOT inflate Stock Report value!
    const [stkRes, movRes, accRes, jrnRes] = await Promise.all([
      erpService.listProductStockSummaries(),
      erpService.listInventoryMovements(),
      erpService.listAccounts(),
      erpService.listJournalEntries(),
    ]);
    expect(stkRes.ok && movRes.ok && accRes.ok && jrnRes.ok).toBe(true);
    if (!stkRes.ok || !movRes.ok || !accRes.ok || !jrnRes.ok) return;

    const summary = stkRes.data.find((s) => s.productId === prod.id)!;
    expect(summary.onHandQty).toBe('6');
    expect(summary.stockValuePaisa).toBe(toMinorUnits(600));

    const stockReport = computeProductStockAtDate(prod.id, movRes.data, businessDate);
    expect(stockReport.qtyText).toBe('6');
    expect(stockReport.valuePaisa).toBe(toMinorUnits(600));
    expect(accRes.data.find((a) => a.code === '1200')!.balancePaisa).toBe(toMinorUnits(600));

    // Other Income in 'receivable' mode must create an open AR item collectable via cashReceipt, without polluting Sale Summary
    const incRes = await erpService.postOtherIncome(
      {
        date: businessDate,
        incomeAccountCode: '4200',
        receiptMode: 'receivable',
        contactId: cus.id,
        amount: '500',
        note: 'Service fee receivable',
      },
      { requestId: createRequestId() },
    );
    expect(incRes.ok).toBe(true);

    const saleListRes = await erpService.listTradeDocuments('sale', { includeOpening: true });
    expect(saleListRes.ok).toBe(true);
    if (saleListRes.ok) {
      expect(saleListRes.data.some((d) => d.isOtherIncome)).toBe(false);
    }

    const openItemsRes = await erpService.listEligibleOpenItems(cus.id, 'sale');
    expect(openItemsRes.ok).toBe(true);
    if (openItemsRes.ok) {
      expect(openItemsRes.data.some((item) => item.ref.startsWith('INC-'))).toBe(true);
    }

    // Collect full customer open balance (450 remaining from sale + 500 other income = 950)
    const fullRec = await erpService.postPaymentBatch(
      {
        routeKind: 'cashReceipt',
        date: businessDate,
        paymentAccountCode: '1000',
        rows: [{ targetId: cus.id, transactionType: 'sale', narration: 'Settle all', amount: '950' }],
      },
      { requestId: createRequestId() },
    );
    expect(fullRec.ok).toBe(true);

    // Parent expense group 6000 must be blocked in postPaymentBatch AND CPV/BPV type mismatch must be rejected
    const exp6000 = await erpService.postPaymentBatch(
      {
        routeKind: 'expenses',
        date: businessDate,
        paymentAccountCode: '1000',
        rows: [{ targetId: '6000', transactionType: 'expense', narration: 'Parent group', amount: '10' }],
      },
      { requestId: createRequestId() },
    );
    expect(exp6000.ok).toBe(false);

    const cpvWithBank = await erpService.postVoucher(
      {
        voucherType: 'CPV',
        date: businessDate,
        cashBankAccountCode: '1010',
        narration: 'Wrong bank on CPV',
        rows: [{ accountCode: '6-001', note: 'Rent', debit: '100', credit: '0' }],
      },
      { requestId: createRequestId() },
    );
    expect(cpvWithBank.ok).toBe(false);

    // Final Trial Balance & Balance Sheet check
    const [accFinal, jrnFinal] = await Promise.all([
      erpService.listAccounts(),
      erpService.listJournalEntries(),
    ]);
    expect(accFinal.ok && jrnFinal.ok).toBe(true);
    if (accFinal.ok && jrnFinal.ok) {
      const tb = computeTrialBalance(accFinal.data, jrnFinal.data, businessDate, businessDate);
      const bs = computeBalanceSheet(accFinal.data, jrnFinal.data, businessDate, businessDate);
      expect(tb.isBalanced).toBe(true);
      expect(bs.isBalanced).toBe(true);
      expect(bs.balanceDifferencePaisa).toBe(0);
    }
  });
});
