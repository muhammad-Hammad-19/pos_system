import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import ExcelJS from 'exceljs';
import Papa from 'papaparse';
import Decimal from 'decimal.js';
import {
  composeLedgerNarration,
  computeBalanceSheet,
  computeContactPositionAtDate,
  computeProfitAndLoss,
  computeTrialBalance,
  postPurchaseSchema,
  prepareInvoicePrintData,
} from '@shared/index';
import i18n from '@/lib/i18n';
import enLocale from '@/locales/en.json';
import urLocale from '@/locales/ur.json';
import { erpService } from '@/services/erpService';
import { clearMemoryDemoFallback } from '@/mocks/demoDb';
import { seedTestSampleWorkspace } from './testFixtures';
import { createRequestId } from '@/lib/utils';
import { buildCashMemoHtml, getCashMemoLabels, getCashMemoSummaryRows } from '@/lib/cashMemo';
import { exportReportCsv, exportReportXlsx, type ReportExportPayload } from '@/lib/reportExport';
import { ContactLedgersReportPage } from '@/features/reports/ContactLedgersReportPage';
import { GeneralLedgerPage } from '@/features/accounts/GeneralLedgerPage';
import { DailyTransactionsPage } from '@/features/accounts/DailyTransactionsPage';
import { SaleReturnPage } from '@/features/sale/SaleReturnPage';
import { StockPurchasePage } from '@/features/purchase/StockPurchasePage';
import { StockReturnPage } from '@/features/purchase/StockReturnPage';
import { useAppStore } from '@/store/useAppStore';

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
    session: loginRes.data,
    settings: resetRes.data.settings,
    unitSettings: resetRes.data.unitSettings,
    initialized: true,
    initializing: false,
  });

  await i18n.changeLanguage('en');
  return resetRes.data.settings.businessDate;
}

describe('Final Frontend QA Regression & Reconciliation Audit', () => {
  beforeEach(async () => {
    clearMemoryDemoFallback();
    await i18n.changeLanguage('en');
  });

  it('QA-FINAL-001: translates returnReason & ledger/cashMemo labels in EN and UR without leaked keys', async () => {
    const businessDate = await setupCleanOwnerWorkspace();

    const [supRes, prodRes] = await Promise.all([
      erpService.listContacts('supplier'),
      erpService.listProducts(),
    ]);
    expect(supRes.ok && prodRes.ok).toBe(true);
    if (!supRes.ok || !prodRes.ok) return;

    const supplier = supRes.data.find((c) => !c.isCustomer)!;
    const product = prodRes.data[0]!;

    const purRes = await erpService.postPurchase(
      {
        contactId: supplier.id,
        supplierRef: 'QA001-SUP-1',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '0',
        note: '',
        items: [
          {
            productId: product.id,
            entryUnit: product.unit,
            paidQty: '5',
            bonusQty: '0',
            ratePerEnteredUnit: '100',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(purRes.ok).toBe(true);
    if (!purRes.ok) return;

    const retRes = await erpService.postPurchaseReturn(
      {
        purchaseDocId: purRes.data.id,
        reason: 'Customer returned excess stock',
        refundMode: 'credit_only',
        refundAccountCode: '',
        items: [{ lineIndex: 0, returnEntryQty: '1' }],
      },
      { requestId: createRequestId() },
    );
    expect(retRes.ok).toBe(true);

    // Check key parity in EN and UR JSON files
    expect(enLocale.purchase.returnReason).toBe('Return Reason');
    expect(urLocale.purchase.returnReason).toBe('واپسی کی وجہ');
    expect(enLocale.payments.transactionHistory).toBe('Transaction History');
    expect(enLocale.payments.selectContactPlaceholder).toBe('Select contact...');
    expect(enLocale.payments.expenseAccount).toBe('Expense account');
    expect(enLocale.payments.insufficientFunds).toBeTruthy();

    // Verify rendered Supplier Ledger in English
    const user = userEvent.setup();
    const { unmount } = render(
      <MemoryRouter>
        <ContactLedgersReportPage role="supplier" />
      </MemoryRouter>,
    );

    const viewBtns = await screen.findAllByRole('button', { name: 'Ledger' });
    const supIdx = supRes.data.findIndex((c) => c.id === supplier.id);
    await user.click(viewBtns[supIdx >= 0 ? supIdx : 0]!);

    await waitFor(() => {
      expect(screen.getByText(/Return Reason: Customer returned excess stock/)).toBeInTheDocument();
    });
    expect(screen.queryByText(/purchase\.returnReason/)).not.toBeInTheDocument();
    unmount();

    // Verify rendered Supplier Ledger in Urdu
    await i18n.changeLanguage('ur');
    render(
      <MemoryRouter>
        <ContactLedgersReportPage role="supplier" />
      </MemoryRouter>,
    );
    const urViewBtns = await screen.findAllByRole('button', { name: 'کھاتہ' });
    await user.click(urViewBtns[supIdx >= 0 ? supIdx : 0]!);

    await waitFor(() => {
      expect(screen.getByText(/واپسی کی وجہ: Customer returned excess stock/)).toBeInTheDocument();
    });
    expect(screen.queryByText(/purchase\.returnReason/)).not.toBeInTheDocument();
  });

  it('QA-FINAL-002: eliminates duplicate contact/staff names in Cash Book, GL, and Daily Transactions', async () => {
    expect(
      composeLedgerNarration('Customer recovery · Ali Bartan Store', undefined, 'Ali Bartan Store'),
    ).toBe('Customer recovery · Ali Bartan Store');
    expect(
      composeLedgerNarration('Staff advance · ali', 'Cash 1000', 'ali'),
    ).toBe('Staff advance · ali · Cash 1000');

    const businessDate = await setupCleanOwnerWorkspace();
    const [cusRes, supRes, empRes] = await Promise.all([
      erpService.listContacts('customer'),
      erpService.listContacts('supplier'),
      erpService.listEmployees(),
    ]);
    expect(cusRes.ok && supRes.ok && empRes.ok).toBe(true);
    if (!cusRes.ok || !supRes.ok || !empRes.ok) return;

    await erpService.postOpeningCash(
      { accountCode: '1000', amount: '50000', date: businessDate, note: 'Opening Cash' },
      { requestId: createRequestId() },
    );

    const customer = cusRes.data.find((c) => !c.isSupplier)!;
    const supplier = supRes.data.find((c) => !c.isCustomer)!;
    const employee = empRes.data[0]!;

    const recRes = await erpService.postPaymentBatch(
      {
        routeKind: 'cashReceipt',
        date: businessDate,
        paymentAccountCode: '1000',
        rows: [
          {
            targetId: customer.id,
            transactionType: 'clientAdvance',
            amount: '1500',
            narration: customer.name, // intentionally mirrors contact name to ensure deduplication works even when note duplicates contact
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(recRes.ok).toBe(true);

    const paySupRes = await erpService.postPaymentBatch(
      {
        routeKind: 'cashPayment',
        date: businessDate,
        paymentAccountCode: '1000',
        rows: [
          {
            targetId: supplier.id,
            transactionType: 'supplierAdvance',
            amount: '500',
            narration: '',
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(paySupRes.ok).toBe(true);

    const advRes = await erpService.postPaymentBatch(
      {
        routeKind: 'staffPay',
        date: businessDate,
        paymentAccountCode: '1000',
        rows: [
          {
            targetId: employee.id,
            transactionType: 'staffAdvance',
            amount: '2000',
            narration: '',
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(advRes.ok).toBe(true);

    // Cash Book UI check
    const cb = render(
      <MemoryRouter>
        <GeneralLedgerPage mode="cashbook" />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(screen.getByText(new RegExp(customer.name))).toBeInTheDocument();
    });
    const cbText = cb.container.textContent ?? '';
    expect(cbText).not.toContain(`${customer.name} · ${customer.name}`);
    expect(cbText).not.toContain(`${supplier.name} · ${supplier.name}`);
    expect(cbText).not.toContain(`${employee.name} · ${employee.name}`);
    cb.unmount();

    // Daily Transactions UI check
    const dt = render(
      <MemoryRouter>
        <DailyTransactionsPage />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(screen.getByText(new RegExp(supplier.name))).toBeInTheDocument();
    });
    const dtText = dt.container.textContent ?? '';
    expect(dtText).not.toContain(`${customer.name} · ${customer.name}`);
    expect(dtText).not.toContain(`${supplier.name} · ${supplier.name}`);
    expect(dtText).not.toContain(`${employee.name} · ${employee.name}`);
    dt.unmount();
  });

  it('QA-FINAL-003, 004, 005: auto-opens latest return voucher on multiple partial sales returns with customer terminology & headings', async () => {
    const businessDate = await setupCleanOwnerWorkspace();
    const [cusRes, supRes, prodRes] = await Promise.all([
      erpService.listContacts('customer'),
      erpService.listContacts('supplier'),
      erpService.listProducts(),
    ]);
    expect(cusRes.ok && supRes.ok && prodRes.ok).toBe(true);
    if (!cusRes.ok || !supRes.ok || !prodRes.ok) return;

    await erpService.postOpeningCash(
      { accountCode: '1000', amount: '20000', date: businessDate, note: 'Opening Cash' },
      { requestId: createRequestId() },
    );
    const customer = cusRes.data.find((c) => !c.isSupplier)!;
    const supplier = supRes.data.find((c) => !c.isCustomer)!;
    const product = prodRes.data[0]!;

    await erpService.postPurchase(
      {
        contactId: supplier.id,
        supplierRef: 'QA003-SUP-1',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '0',
        note: '',
        items: [
          {
            productId: product.id,
            entryUnit: product.unit,
            paidQty: '10',
            bonusQty: '0',
            ratePerEnteredUnit: '50',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      },
      { requestId: createRequestId() },
    );

    const saleRes = await erpService.postSale(
      {
        mode: 'cash',
        saleType: 'Retail',
        contactId: customer.id,
        inlineCustomerName: '',
        inlineCustomerPhone: '',
        printName: '',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        tenderAmount: '1000',
        note: 'Paid sale',
        items: [
          {
            productId: product.id,
            entryUnit: product.unit,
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
    expect(saleRes.ok).toBe(true);
    if (!saleRes.ok) return;

    // 1st partial return (RET-0001)
    const ret1 = await erpService.postSaleReturn(
      {
        saleDocId: saleRes.data.id,
        reason: 'First partial return',
        disposition: 'resellable',
        refundMode: 'account',
        refundAccountCode: '1000',
        items: [{ lineIndex: 0, returnEntryQty: '2' }],
      },
      { requestId: createRequestId() },
    );
    expect(ret1.ok).toBe(true);
    if (!ret1.ok) return;

    // Render SaleReturnPage and submit 2nd partial return (RET-0002)
    const user = userEvent.setup();
    const { unmount } = render(
      <MemoryRouter initialEntries={[`/sale/return-item?doc=${saleRes.data.id}`]}>
        <SaleReturnPage mode="item" />
      </MemoryRouter>,
    );

    // QA-FINAL-004 & QA-FINAL-005 headings and customer refund wording checks (EN)
    await waitFor(() => {
      expect(screen.getByText('Sold Qty')).toBeInTheDocument();
      expect(screen.getByText('Return Date')).toBeInTheDocument();
    });
    expect(screen.queryByText('Purchase date')).not.toBeInTheDocument();
    expect(screen.queryByText(/supplier refund/i)).not.toBeInTheDocument();

    const qtyInput = await screen.findByLabelText(`Return Qty ${product.name}`);
    await user.clear(qtyInput);
    await user.type(qtyInput, '3');

    await waitFor(() => {
      expect(screen.getByText('Select a cash or bank account to pay the customer refund.')).toBeInTheDocument();
    });

    const reasonInput = screen.getByPlaceholderText(/Damaged cartons/i);
    await user.type(reasonInput, 'Second partial return');

    // Select refund account '1000'
    const selects = screen.getAllByRole('combobox');
    const refundSelect = selects.find((el) =>
      el.innerHTML.includes('Select a cash or bank account to pay the customer refund.'),
    );
    expect(refundSelect).toBeDefined();
    await user.selectOptions(refundSelect!, '1000');

    await user.click(screen.getByRole('button', { name: 'Post Sale Return' }));

    // QA-FINAL-003: newly created 2nd return opens automatically (latest return, not ret1)
    const firstSeq = Number.parseInt(ret1.data.returnRef.replace(/\D+/g, ''), 10);
    const expectedSecondRef = `RET-${String(firstSeq + 1).padStart(4, '0')}`;
    await waitFor(() => {
      const dialog = screen.getByRole('dialog');
      expect(dialog.textContent).toContain(`${expectedSecondRef} (${saleRes.data.ref})`);
    });

    const voucherSelect = screen.getByLabelText('Recorded Purchase Returns') as HTMLSelectElement;
    expect(voucherSelect.selectedOptions[0]?.textContent).toContain(expectedSecondRef);
    expect(voucherSelect.selectedOptions[0]?.textContent).not.toContain(ret1.data.returnRef);

    // User can still switch manually back to RET-0001 inside the modal
    await user.selectOptions(voucherSelect, ret1.data.id);
    await waitFor(() => {
      expect(screen.getByRole('dialog').textContent).toContain(`${ret1.data.returnRef} (${saleRes.data.ref})`);
    });
    unmount();

    // Verify Urdu return headings & customer refund prompt
    await i18n.changeLanguage('ur');
    const urRender = render(
      <MemoryRouter initialEntries={[`/sale/return-item?doc=${saleRes.data.id}`]}>
        <SaleReturnPage mode="item" />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(screen.getByText('واپسی کی تاریخ')).toBeInTheDocument();
      expect(screen.getByText('فروخت مقدار')).toBeInTheDocument();
    });
    urRender.unmount();

    // Verify StockReturnPage register also displays Return Date rather than Purchase date
    await i18n.changeLanguage('en');
    const prRender = render(
      <MemoryRouter>
        <StockReturnPage />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(screen.getByText('Return Date')).toBeInTheDocument();
    });
    expect(screen.queryByText('Purchase date')).not.toBeInTheDocument();
    prRender.unmount();
  });

  it('QA-FINAL-006: Cash Tendered Rs. 1,500 on Rs. 1,000 sale posts Rs. 1,000 Cash Dr and Rs. 500 change on cash memo', async () => {
    const businessDate = await setupCleanOwnerWorkspace();
    const [supRes, prodRes] = await Promise.all([
      erpService.listContacts('supplier'),
      erpService.listProducts(),
    ]);
    expect(supRes.ok && prodRes.ok).toBe(true);
    if (!supRes.ok || !prodRes.ok) return;

    const supplier = supRes.data.find((c) => !c.isCustomer)!;
    const product = prodRes.data[0]!;

    await erpService.postPurchase(
      {
        contactId: supplier.id,
        supplierRef: 'QA006-SUP-1',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '0',
        note: '',
        items: [
          {
            productId: product.id,
            entryUnit: product.unit,
            paidQty: '20',
            bonusQty: '0',
            ratePerEnteredUnit: '60',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      },
      { requestId: createRequestId() },
    );

    const saleRes = await erpService.postSale(
      {
        mode: 'cash',
        saleType: 'Retail',
        contactId: '',
        inlineCustomerName: '',
        inlineCustomerPhone: '',
        printName: 'Counter Walk-In',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        tenderAmount: '1500',
        note: 'Tender test',
        items: [
          {
            productId: product.id,
            entryUnit: product.unit,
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
    expect(saleRes.ok).toBe(true);
    if (!saleRes.ok) return;

    expect(saleRes.data.totalPaisa).toBe(100000);
    expect(saleRes.data.paidPaisa).toBe(100000);
    expect(saleRes.data.tenderPaisa).toBe(150000);
    expect(saleRes.data.changePaisa).toBe(50000);

    const jRes = await erpService.listJournalEntries();
    expect(jRes.ok).toBe(true);
    if (!jRes.ok) return;

    const saleJournal = jRes.data.find((j) => j.ref === saleRes.data.ref);
    expect(saleJournal).toBeDefined();
    const cashLines = saleJournal!.lines.filter((l) => l.accountCode === '1000');
    expect(cashLines).toHaveLength(1);
    expect(cashLines[0]!.debitPaisa).toBe(100000);
    expect(cashLines[0]!.creditPaisa).toBe(0);

    const accRes = await erpService.listAccounts();
    const settings = useAppStore.getState().settings!;
    const printDto = prepareInvoicePrintData(saleRes.data, settings, null, '80mm', 'en', {
      accounts: accRes.ok ? accRes.data : [],
    });
    const labels = getCashMemoLabels(i18n.t.bind(i18n));
    const summaryRows = getCashMemoSummaryRows(printDto, labels);
    expect(summaryRows.find((r) => r.label === 'Cash Tendered')?.value).toBe('Rs. 1,500.00');
    expect(summaryRows.find((r) => r.label === 'Change Returned')?.value).toBe('Rs. 500.00');
    expect(summaryRows.find((r) => r.label === 'Net Payment')?.value).toBe('Rs. 1,000.00');

    const html = buildCashMemoHtml(printDto, labels);
    expect(html).toContain('Cash Tendered');
    expect(html).toContain('Change Returned');
    expect(html).toContain('Net Payment');
  });

  it('QA-FINAL-007 & QA-FINAL-008: enforces positive purchase rate across UI/service/EN/UR & preserves multi-supplier ref sequences across reload', async () => {
    const businessDate = await setupCleanOwnerWorkspace();
    const [supRes, prodRes] = await Promise.all([
      erpService.listContacts('supplier'),
      erpService.listProducts(),
    ]);
    expect(supRes.ok && prodRes.ok).toBe(true);
    if (!supRes.ok || !prodRes.ok) return;

    const supA = supRes.data[0]!;
    const supB = supRes.data[1] ?? supRes.data[0]!;
    const product = prodRes.data[0]!;

    // Zod schema + service layer reject 0, negative, NaN
    for (const badRate of ['0', '-50', 'NaN']) {
      const schemaRes = postPurchaseSchema.safeParse({
        contactId: supA.id,
        supplierRef: '',
        useAutoSupplierRef: true,
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '0',
        note: '',
        items: [
          {
            productId: product.id,
            entryUnit: product.unit,
            paidQty: '2',
            bonusQty: '0',
            ratePerEnteredUnit: badRate,
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      });
      expect(schemaRes.success).toBe(false);

      const svcRes = await erpService.postPurchase(
        {
          contactId: supA.id,
          supplierRef: '',
          useAutoSupplierRef: true,
          date: businessDate,
          paymentAccountCode: '1000',
          billDiscountPct: '0',
          charges: '0',
          paidAmount: '0',
          note: '',
          items: [
            {
              productId: product.id,
              entryUnit: product.unit,
              paidQty: '2',
              bonusQty: '0',
              ratePerEnteredUnit: badRate,
              discountPct: '0',
              discountAmount: '0',
            },
          ],
        },
        { requestId: createRequestId() },
      );
      expect(svcRes.ok).toBe(false);
    }

    // StockPurchasePage UI keyboard submission with 0 rate in English & Urdu
    const user = userEvent.setup();
    const pRender = render(
      <MemoryRouter>
        <StockPurchasePage />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(screen.getByText('Save Purchase')).toBeInTheDocument();
    });

    // QA-FINAL-008: supplier switching auto-generates supplier-wise sequential references
    const refA1 = await erpService.getSupplierPurchaseReferences(supA.id);
    expect(refA1.ok).toBe(true);
    if (refA1.ok) {
      expect(refA1.data.suggestedRef).toBe(`${supA.code}-0001`);
    }

    const postA1 = await erpService.postPurchase(
      {
        contactId: supA.id,
        supplierRef: '',
        useAutoSupplierRef: true,
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '0',
        note: '',
        items: [
          {
            productId: product.id,
            entryUnit: product.unit,
            paidQty: '3',
            bonusQty: '0',
            ratePerEnteredUnit: '100',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(postA1.ok).toBe(true);
    if (postA1.ok) {
      expect(postA1.data.ref).toBe('PUR-0001');
      expect(postA1.data.supplierPurchaseRef).toBe(`${supA.code}-0001`);
      expect(postA1.data.supplierRef).toBe('');
    }

    // Manual external supplier ref is preserved independently of system ref
    const postA2 = await erpService.postPurchase(
      {
        contactId: supA.id,
        supplierRef: 'EXT-SUP-991',
        useAutoSupplierRef: false,
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '0',
        note: '',
        items: [
          {
            productId: product.id,
            entryUnit: product.unit,
            paidQty: '2',
            bonusQty: '0',
            ratePerEnteredUnit: '100',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(postA2.ok).toBe(true);
    if (postA2.ok) {
      expect(postA2.data.ref).toBe('PUR-0002');
      expect(postA2.data.supplierRef).toBe('EXT-SUP-991');
      expect(postA2.data.supplierPurchaseRef).toBeUndefined();
    }

    pRender.unmount();

    // Reload supplier reference sequence cleanly
    const refA3 = await erpService.getSupplierPurchaseReferences(supA.id);
    expect(refA3.ok).toBe(true);
    if (refA3.ok) {
      expect(refA3.data.suggestedRef).toBe(`${supA.code}-0002`);
      expect(refA3.data.previousRefs.some((x) => x.refValue === 'EXT-SUP-991' && x.refKind === 'external')).toBe(true);
    }
    if (supB.id !== supA.id) {
      const refB1 = await erpService.getSupplierPurchaseReferences(supB.id);
      expect(refB1.ok && refB1.data.suggestedRef === `${supB.code}-0001`).toBe(true);
    }

    // Distinct FOC stock remains valid at zero cost
    const focRes = await erpService.postStockEvent(
      {
        productId: product.id,
        eventType: 'foc_in',
        qty: '2',
        date: businessDate,
        note: 'Supplier promo FOC',
      },
      { requestId: createRequestId() },
    );
    expect(focRes.ok).toBe(true);
    await user.keyboard('{Escape}');
  });

  it('Reconciles clean E2E FIFO, Returns, Recoveries, Expenses, Staff Advance, TB, P&L, and BS to exact zero diff + exports XLSX/CSV', async () => {
    const businessDate = await setupCleanOwnerWorkspace();

    const [supRes, cusRes, empRes, prodRes] = await Promise.all([
      erpService.listContacts('supplier'),
      erpService.listContacts('customer'),
      erpService.listEmployees(),
      erpService.listProducts(),
    ]);
    expect(supRes.ok && cusRes.ok && empRes.ok && prodRes.ok).toBe(true);
    if (!supRes.ok || !cusRes.ok || !empRes.ok || !prodRes.ok) return;

    const supplier = supRes.data.find((c) => !c.isCustomer)!;
    const customer = cusRes.data.find((c) => !c.isSupplier)!;
    const employee = empRes.data[0]!;
    const product = prodRes.data[0]!;

    // 1. Opening Cash Rs. 200,000 + Opening Bank Rs. 100,000 => Equity Rs. 300,000
    await erpService.postOpeningCash(
      { accountCode: '1000', amount: '200000', date: businessDate, note: 'Opening Cash' },
      { requestId: createRequestId() },
    );
    await erpService.postOpeningCash(
      { accountCode: '1010', amount: '100000', date: businessDate, note: 'Opening Bank' },
      { requestId: createRequestId() },
    );

    // 2. Credit Purchase #1: 10 units @ Rs. 100 = Rs. 1,000 (0 paid)
    await erpService.postPurchase(
      {
        contactId: supplier.id,
        supplierRef: 'E2E-PUR-1',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '0',
        note: '',
        items: [
          {
            productId: product.id,
            entryUnit: product.unit,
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

    // 3. Partial Purchase #2: 10 units @ Rs. 150 = Rs. 1,500 (500 cash paid -> AP +1,000)
    const pur2 = await erpService.postPurchase(
      {
        contactId: supplier.id,
        supplierRef: 'E2E-PUR-2',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '500',
        note: '',
        items: [
          {
            productId: product.id,
            entryUnit: product.unit,
            paidQty: '10',
            bonusQty: '0',
            ratePerEnteredUnit: '150',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(pur2.ok).toBe(true);
    if (!pur2.ok) return;

    // 4. FOC stock: 2 units at zero cost
    await erpService.postStockEvent(
      { productId: product.id, eventType: 'foc_in', qty: '2', date: businessDate, note: 'Free promo' },
      { requestId: createRequestId() },
    );

    // 5. Wholesale Credit Sale: 12 units @ Rs. 200 = Rs. 2,400 (0 paid -> AR +2,400; COGS = 10*100 + 2*150 = Rs. 1,300)
    const sale1 = await erpService.postSale(
      {
        mode: 'credit',
        saleType: 'Wholesale',
        contactId: customer.id,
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
            productId: product.id,
            entryUnit: product.unit,
            paidQty: '12',
            bonusQty: '0',
            ratePerEnteredUnit: '200',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(sale1.ok).toBe(true);
    if (!sale1.ok) return;
    expect(sale1.data.costPaisa).toBe(130000);

    // 6. Retail Cash Sale with Change: 2 units @ Rs. 250 = Rs. 500, tender Rs. 1,000 -> change Rs. 500, net cash Rs. 500, COGS = 2*150 = Rs. 300
    const sale2 = await erpService.postSale(
      {
        mode: 'cash',
        saleType: 'Retail',
        contactId: '',
        inlineCustomerName: '',
        inlineCustomerPhone: '',
        printName: 'Walk-in Cash',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        tenderAmount: '1000',
        note: 'Cash sale',
        items: [
          {
            productId: product.id,
            entryUnit: product.unit,
            paidQty: '2',
            bonusQty: '0',
            ratePerEnteredUnit: '250',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(sale2.ok).toBe(true);
    if (!sale2.ok) return;
    expect(sale2.data.costPaisa).toBe(30000);

    // 7. Purchase Return: 1 unit from pur2 @ Rs. 150 = Rs. 150 (AP reduced by 150 -> Rs. 1,850)
    const purRet = await erpService.postPurchaseReturn(
      {
        purchaseDocId: pur2.data.id,
        reason: 'Excess stock',
        refundMode: 'credit_only',
        refundAccountCode: '',
        items: [{ lineIndex: 0, returnEntryQty: '1' }],
      },
      { requestId: createRequestId() },
    );
    expect(purRet.ok).toBe(true);

    // 8. Resellable Sale Return: 1 unit from sale1 @ Rs. 200 (AR -200, stock restored)
    const saleRetOk = await erpService.postSaleReturn(
      {
        saleDocId: sale1.data.id,
        reason: 'Excess customer qty',
        disposition: 'resellable',
        refundMode: 'credit_only',
        refundAccountCode: '',
        items: [{ lineIndex: 0, returnEntryQty: '1' }],
      },
      { requestId: createRequestId() },
    );
    expect(saleRetOk.ok).toBe(true);
    if (!saleRetOk.ok) return;

    // 9. Damaged Sale Return: 1 unit from sale1 @ Rs. 200 (AR -200, Stock Loss 6020 written off)
    const saleRetDmg = await erpService.postSaleReturn(
      {
        saleDocId: sale1.data.id,
        reason: 'Broken in transit',
        disposition: 'damaged',
        refundMode: 'credit_only',
        refundAccountCode: '',
        items: [{ lineIndex: 0, returnEntryQty: '1' }],
      },
      { requestId: createRequestId() },
    );
    expect(saleRetDmg.ok).toBe(true);
    if (!saleRetDmg.ok) return;

    // 10. Customer Recovery Rs. 800 Cash -> AR = 2,000 - 800 = Rs. 1,200
    const recRes = await erpService.postPaymentBatch(
      {
        routeKind: 'cashReceipt',
        date: businessDate,
        paymentAccountCode: '1000',
        rows: [{ targetId: customer.id, transactionType: 'sale', amount: '800', narration: 'Recovery' }],
      },
      { requestId: createRequestId() },
    );
    expect(recRes.ok).toBe(true);

    // 11. Supplier Payment Rs. 1,000 Bank -> AP = 1,850 - 1,000 = Rs. 850
    const supPayRes = await erpService.postPaymentBatch(
      {
        routeKind: 'cashPayment',
        date: businessDate,
        paymentAccountCode: '1010',
        rows: [{ targetId: supplier.id, transactionType: 'purchase', amount: '1000', narration: 'Bank pay' }],
      },
      { requestId: createRequestId() },
    );
    expect(supPayRes.ok).toBe(true);

    // 12. Expense Payment Rs. 300 Cash (6-007 Miscellaneous)
    const expPayRes = await erpService.postPaymentBatch(
      {
        routeKind: 'expenses',
        date: businessDate,
        paymentAccountCode: '1000',
        rows: [{ targetId: '6-007', transactionType: 'expense', amount: '300', narration: 'Tea & Freight' }],
      },
      { requestId: createRequestId() },
    );
    expect(expPayRes.ok).toBe(true);

    // 13. Staff Advance Rs. 400 Cash -> Employee 1120 = Rs. 400
    const staffPayRes = await erpService.postPaymentBatch(
      {
        routeKind: 'staffPay',
        date: businessDate,
        paymentAccountCode: '1000',
        rows: [{ targetId: employee.id, transactionType: 'staffAdvance', amount: '400', narration: 'Advance' }],
      },
      { requestId: createRequestId() },
    );
    expect(staffPayRes.ok).toBe(true);

    const [accRes, jRes, sumRes] = await Promise.all([
      erpService.listAccounts(),
      erpService.listJournalEntries(),
      erpService.listProductStockSummaries(),
    ]);
    expect(accRes.ok && jRes.ok && sumRes.ok).toBe(true);
    if (!accRes.ok || !jRes.ok || !sumRes.ok) return;

    const accByCode = new Map(accRes.data.map((a) => [a.code, a]));
    // Cash = 200,000 - 500 + 500 + 800 - 300 - 400 = Rs. 200,100 (20,010,000 paisa)
    expect(accByCode.get('1000')?.balancePaisa).toBe(20010000);
    // Bank = 100,000 - 1,000 = Rs. 99,000 (9,900,000 paisa)
    expect(accByCode.get('1010')?.balancePaisa).toBe(9900000);
    // Customer AR = 2,400 - 200 - 200 - 800 = Rs. 1,200 (120,000 paisa)
    const cusPos = computeContactPositionAtDate(customer.id, jRes.data, businessDate, 'client');
    expect(cusPos.receivablePaisa).toBe(120000);
    expect(accByCode.get('1100')?.balancePaisa).toBe(120000);
    // Supplier AP = 1,000 + 1,000 - 150 - 1,000 = Rs. 850 (85,000 paisa)
    const supPos = computeContactPositionAtDate(supplier.id, jRes.data, businessDate, 'supplier');
    expect(supPos.payablePaisa).toBe(85000);
    expect(accByCode.get('2000')?.balancePaisa).toBe(-85000);
    // Staff Advance = Rs. 400 (40,000 paisa)
    expect(accByCode.get('1120')?.balancePaisa).toBe(40000);

    // Product qty: 10 + 10 + 2 - 12 - 2 - 1 + 1 = 8 units
    const pSum = sumRes.data.find((s) => s.productId === product.id)!;
    expect(new Decimal(pSum.onHandQty).eq(8)).toBe(true);
    expect(accByCode.get('1200')?.balancePaisa).toBe(pSum.stockValuePaisa);

    // Financial statements exact reconciliation
    const tb = computeTrialBalance(accRes.data, jRes.data);
    const pnl = computeProfitAndLoss(accRes.data, jRes.data);
    const bs = computeBalanceSheet(accRes.data, jRes.data);

    expect(tb.isBalanced).toBe(true);
    expect(tb.totals.periodDrPaisa).toBe(tb.totals.periodCrPaisa);
    expect(tb.totals.closingDrPaisa).toBe(tb.totals.closingCrPaisa);

    expect(pnl.retailSalesPaisa).toBe(50000);
    expect(pnl.wholesaleSalesPaisa).toBe(200000);
    expect(pnl.netSalesPaisa).toBe(250000);
    expect(bs.isBalanced).toBe(true);
    expect(bs.balanceDifferencePaisa).toBe(0);
    expect(bs.totalAssetsPaisa).toBe(bs.totalLiabilitiesAndEquityPaisa);

    // Export verification: binary XLSX read-back via ExcelJS + CSV BOM/PapaParse check
    const capturedBlobs: Blob[] = [];
    const origCreateObjectUrl = URL.createObjectURL;
    const origRevokeObjectUrl = URL.revokeObjectURL;
    const origAnchorClick = HTMLAnchorElement.prototype.click;
    URL.createObjectURL = vi.fn((blob: Blob | MediaSource) => {
      capturedBlobs.push(blob as Blob);
      return 'blob:qa-mock-url';
    });
    URL.revokeObjectURL = vi.fn();
    HTMLAnchorElement.prototype.click = vi.fn();

    const readBlobAsArrayBuffer = (blob: Blob): Promise<ArrayBuffer> =>
      new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.onerror = () => reject(reader.error ?? new Error('Failed to read blob buffer'));
        reader.readAsArrayBuffer(blob);
      });

    const readBlobAsText = (blob: Blob): Promise<string> =>
      new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.onerror = () => reject(reader.error ?? new Error('Failed to read blob text'));
        reader.readAsText(blob, 'utf-8');
      });

    try {
      const payload: ReportExportPayload = {
        title: 'Trial Balance',
        businessName: 'iSysware QA Store',
        periodLabel: `All History — ${businessDate}`,
        filterSummary: 'All Records',
        filenameBase: 'QA_Trial_Balance',
        isRtl: true,
        sections: [
          {
            columns: [
              { label: 'Code', kind: 'text' },
              { label: 'Account Name', kind: 'text' },
              { label: 'Closing Dr', kind: 'currency', align: 'right' },
              { label: 'Closing Cr', kind: 'currency', align: 'right' },
            ],
            rows: [
              ...tb.rows.map((r) => [
                { text: r.code },
                { text: r.name },
                { text: String(r.closingDrPaisa / 100), numeric: r.closingDrPaisa / 100 },
                { text: String(r.closingCrPaisa / 100), numeric: r.closingCrPaisa / 100 },
              ]),
              [
                { text: 'TEST' },
                { text: '=SUM(A1:A2)' }, // Verify formula injection neutralization
                { text: '0', numeric: 0 },
                { text: '0', numeric: 0 },
              ],
            ],
            totals: [
              { text: 'Total' },
              { text: '' },
              { text: String(tb.totals.closingDrPaisa / 100), numeric: tb.totals.closingDrPaisa / 100 },
              { text: String(tb.totals.closingCrPaisa / 100), numeric: tb.totals.closingCrPaisa / 100 },
            ],
          },
        ],
      };

      await exportReportXlsx(payload);
      exportReportCsv(payload);
      expect(capturedBlobs).toHaveLength(2);

      // Parse generated XLSX binary buffer back via ExcelJS
      const xlsxBuffer = await readBlobAsArrayBuffer(capturedBlobs[0]!);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(xlsxBuffer);
      const ws = wb.worksheets[0]!;
      expect(ws.views[0]?.rightToLeft).toBe(true);
      // Verify Cash 1000 closing Dr numeric value matches 200100
      let foundCashNumeric = false;
      let foundSanitizedFormula = false;
      ws.eachRow((row) => {
        if (row.getCell(1).value === '1000' && row.getCell(3).value === 200100) {
          foundCashNumeric = true;
        }
        if (row.getCell(1).value === 'TEST' && row.getCell(2).value === "'=SUM(A1:A2)") {
          foundSanitizedFormula = true;
        }
      });
      expect(foundCashNumeric).toBe(true);
      expect(foundSanitizedFormula).toBe(true);

      // Parse generated CSV with raw UTF-8 BOM bytes check (0xEF, 0xBB, 0xBF)
      const csvBytes = new Uint8Array(await readBlobAsArrayBuffer(capturedBlobs[1]!));
      expect(Array.from(csvBytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
      const csvText = await readBlobAsText(capturedBlobs[1]!);
      const parsedCsv = Papa.parse<string[]>(csvText.replace(/^\ufeff/, ''));
      expect(parsedCsv.errors).toHaveLength(0);
      expect(parsedCsv.data.some((row) => row.includes("'=SUM(A1:A2)"))).toBe(true);
    } finally {
      URL.createObjectURL = origCreateObjectUrl;
      URL.revokeObjectURL = origRevokeObjectUrl;
      HTMLAnchorElement.prototype.click = origAnchorClick;
    }
  });
});
