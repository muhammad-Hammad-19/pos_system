import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import {
  computeBalanceSheet,
  computeProfitAndLoss,
  computeTrialBalance,
  DEFAULT_COA,
} from '@shared/index';
import i18n from '@/lib/i18n';
import {
  clearMemoryDemoFallback,
  createInitialDemoWorkspace,
  migrateWorkspaceRecord,
  readDemoWorkspace,
  writeDemoSession,
  writeDemoWorkspace,
} from '@/mocks/demoDb';
import { createSampleTestWorkspaceRecord } from './testFixtures';
import { MockErpService } from '@/mocks/mockErpService';
import { erpService } from '@/services/erpService';
import { createRequestId } from '@/lib/utils';
import { useAppStore } from '@/store/useAppStore';
import { HomePage } from '@/features/home/HomePage';
import { ContactsPage } from '@/features/master/ContactsPage';
import { EmployeesPage } from '@/features/master/EmployeesPage';
import { ProductsPage } from '@/features/master/ProductsPage';
import { StockPurchasePage } from '@/features/purchase/StockPurchasePage';
import { SaleEntryPage } from '@/features/sale/SaleEntryPage';
import { InventoryReportsPage } from '@/features/reports/InventoryReportsPage';
import { ContactLedgersReportPage } from '@/features/reports/ContactLedgersReportPage';
import { GeneralLedgerPage } from '@/features/accounts/GeneralLedgerPage';
import { FinancialStatementsPage } from '@/features/accounts/FinancialStatementsPage';
import { TradingReportsPage } from '@/features/reports/TradingReportsPage';

const FORBIDDEN_SAMPLE_TEXTS = [
  'Sample Bartan House',
  'نمونہ برتن ہاؤس',
  'Ahmed Traders',
  'Ali Bartan Store',
  'Khan Metal Traders',
  'Iron Karahi',
  'Steel Degchi',
  'KMT-8821',
  'OPEN-001',
  'PUR-0001',
];

describe('B0.2 Mock Business Data Removal & Clean Initialization Verification', () => {
  beforeEach(async () => {
    window.localStorage?.clear?.();
    window.sessionStorage?.clear?.();
    clearMemoryDemoFallback();
    writeDemoSession(null);
    await i18n.changeLanguage('en');
  });

  it('initializes fresh workspace with zero business data, preserves DEFAULT_COA, and reconciles to exact zero', async () => {
    const svc = new MockErpService();
    const boot = await svc.getBootstrapState();
    expect(boot.ok).toBe(true);
    if (!boot.ok) return;

    // Company branding uses clean project identity without invented shop details
    expect(boot.data.settings.businessName).toBe('iSysware Trading ERP');
    expect(boot.data.settings.businessNameUr).toBe('');
    expect(boot.data.settings.address).toBe('');
    expect(boot.data.settings.phone).toBe('');

    // Sample cashier user removed; only minimal temporary dev owner remains
    const cashierAttempt = await svc.login({ username: 'cashier', password: 'demo123' });
    expect(cashierAttempt.ok).toBe(false);

    const ownerLogin = await svc.login({ username: 'owner', password: 'demo123' });
    expect(ownerLogin.ok).toBe(true);

    const [
      usersRes,
      accRes,
      cusRes,
      supRes,
      partyRes,
      empRes,
      prodRes,
      purRes,
      saleRes,
      stlRes,
      expRes,
      jrnRes,
      stkRes,
      movRes,
    ] = await Promise.all([
      svc.listUsers(),
      svc.listAccounts(),
      svc.listContacts('customer'),
      svc.listContacts('supplier'),
      svc.listContacts('party'),
      svc.listEmployees(),
      svc.listProducts(),
      svc.listTradeDocuments('purchase', { includeOpening: true }),
      svc.listTradeDocuments('sale', { includeOpening: true }),
      svc.listSettlementRecords(),
      svc.listExpenseRecords(),
      svc.listJournalEntries(),
      svc.listProductStockSummaries(),
      svc.listInventoryMovements(),
    ]);

    expect(usersRes.ok && usersRes.data.map((u) => u.username)).toEqual(['owner']);
    expect(accRes.ok && accRes.data.length).toBe(DEFAULT_COA.length);
    expect(cusRes.ok && cusRes.data).toHaveLength(0);
    expect(supRes.ok && supRes.data).toHaveLength(0);
    expect(partyRes.ok && partyRes.data).toHaveLength(0);
    expect(empRes.ok && empRes.data).toHaveLength(0);
    expect(prodRes.ok && prodRes.data).toHaveLength(0);
    expect(purRes.ok && purRes.data).toHaveLength(0);
    expect(saleRes.ok && saleRes.data).toHaveLength(0);
    expect(stlRes.ok && stlRes.data).toHaveLength(0);
    expect(expRes.ok && expRes.data).toHaveLength(0);
    expect(jrnRes.ok && jrnRes.data).toHaveLength(0);
    expect(stkRes.ok && stkRes.data).toHaveLength(0);
    expect(movRes.ok && movRes.data).toHaveLength(0);

    // Every COA balance and financial statement total equals exact zero
    if (accRes.ok && jrnRes.ok) {
      for (const acc of accRes.data) {
        expect(acc.balancePaisa).toBe(0);
      }

      const tb = computeTrialBalance(accRes.data, jrnRes.data);
      const pnl = computeProfitAndLoss(accRes.data, jrnRes.data);
      const bs = computeBalanceSheet(accRes.data, jrnRes.data);

      expect(tb.isBalanced).toBe(true);
      expect(tb.totals.openingDrPaisa).toBe(0);
      expect(tb.totals.openingCrPaisa).toBe(0);
      expect(tb.totals.periodDrPaisa).toBe(0);
      expect(tb.totals.periodCrPaisa).toBe(0);
      expect(tb.totals.closingDrPaisa).toBe(0);
      expect(tb.totals.closingCrPaisa).toBe(0);

      expect(pnl.retailSalesPaisa).toBe(0);
      expect(pnl.wholesaleSalesPaisa).toBe(0);
      expect(pnl.netSalesPaisa).toBe(0);
      expect(pnl.cogsPaisa).toBe(0);
      expect(pnl.grossProfitPaisa).toBe(0);
      expect(pnl.operatingExpensesPaisa).toBe(0);
      expect(pnl.netProfitPaisa).toBe(0);

      expect(bs.isBalanced).toBe(true);
      expect(bs.totalAssetsPaisa).toBe(0);
      expect(bs.totalLiabilitiesPaisa).toBe(0);
      expect(bs.totalEquityIncludingProfitPaisa).toBe(0);
      expect(bs.balanceDifferencePaisa).toBe(0);
    }

    // Raw initial seed has zero FIFO layers
    const raw = createInitialDemoWorkspace();
    expect(raw.fifoLayers).toHaveLength(0);
    expect(raw.salaryAccruals).toHaveLength(0);
    expect(raw.dayClosings).toHaveLength(0);
  });

  it('persists new user records across restart/migration and never restores mock records on reset', async () => {
    const svc1 = new MockErpService();
    await svc1.getBootstrapState();
    await svc1.login({ username: 'owner', password: 'demo123' });

    const createdCus = await svc1.upsertContact(
      {
        roleView: 'customer',
        name: 'Real Buyer Store',
        nameUr: '',
        phone: '03451112233',
        address: 'Multan',
        email: '',
      },
      { requestId: createRequestId() },
    );
    expect(createdCus.ok).toBe(true);

    const createdProd = await svc1.upsertProduct(
      {
        name: 'Clean Ceramic Bowl',
        nameUr: '',
        category: 'Crockery',
        measureCategory: 'Count',
        unit: 'Piece',
        packing: '',
        barcode: 'CCB-101',
        pictureDataUrl: '',
        minStock: '2',
        cost: '250',
        wholesale: '320',
        retail: '400',
        packRatios: {},
      },
      { requestId: createRequestId() },
    );
    expect(createdProd.ok).toBe(true);

    // Simulate application restart / reload without clearMemoryDemoFallback
    const svc2 = new MockErpService();
    const reboot = await svc2.getBootstrapState();
    expect(reboot.ok).toBe(true);

    const [cusAfterReload, prodAfterReload] = await Promise.all([
      svc2.listContacts('customer'),
      svc2.listProducts(),
    ]);
    expect(cusAfterReload.ok && cusAfterReload.data.map((c) => c.name)).toEqual(['Real Buyer Store']);
    expect(prodAfterReload.ok && prodAfterReload.data.map((p) => p.name)).toEqual(['Clean Ceramic Bowl']);

    // Partial legacy record migration defaults missing arrays to [] rather than dummy fixtures
    const migratedEmpty = migrateWorkspaceRecord({
      schemaVersion: 2,
      settings: reboot.ok ? reboot.data.settings : createInitialDemoWorkspace().settings,
      users: createInitialDemoWorkspace().users,
    });
    expect(migratedEmpty).not.toBeNull();
    expect(migratedEmpty!.contacts).toHaveLength(0);
    expect(migratedEmpty!.products).toHaveLength(0);
    expect(migratedEmpty!.journal).toHaveLength(0);

    // Full reset ('all') clears to empty state and never restores dummy sample data
    const resetRes = await svc2.resetDemoWorkspace(
      { mode: 'all', confirmation: 'CLEAR' },
      { requestId: createRequestId() },
    );
    expect(resetRes.ok).toBe(true);

    const { record: afterReset } = await readDemoWorkspace();
    expect(afterReset.contacts).toHaveLength(0);
    expect(afterReset.employees).toHaveLength(0);
    expect(afterReset.products).toHaveLength(0);
    expect(afterReset.docs).toHaveLength(0);
    expect(afterReset.journal).toHaveLength(0);
    expect(afterReset.fifoLayers).toHaveLength(0);
    expect(afterReset.users.map((u) => u.username)).toEqual(['owner']);
  });

  it('renders clean empty states across core operational and reporting screens in EN and UR without sample text', async () => {
    const boot = await erpService.getBootstrapState();
    expect(boot.ok).toBe(true);
    const login = await erpService.login(
      { username: 'owner', password: 'demo123' },
      { requestId: createRequestId() },
    );
    expect(login.ok).toBe(true);
    if (!boot.ok || !login.ok) return;

    useAppStore.setState({
      initialized: true,
      initializing: false,
      settings: boot.data.settings,
      unitSettings: boot.data.unitSettings,
      session: login.data,
    });

    const pages = [
      <HomePage key="home" />,
      <ContactsPage key="cus" roleView="customer" />,
      <ContactsPage key="sup" roleView="supplier" />,
      <EmployeesPage key="emp" />,
      <ProductsPage key="prd" />,
      <StockPurchasePage key="pur" />,
      <SaleEntryPage key="sale" mode="cash" />,
      <InventoryReportsPage key="stk" kind="stockReport" />,
      <ContactLedgersReportPage key="cl" role="client" />,
      <GeneralLedgerPage key="cb" mode="cashbook" />,
      <FinancialStatementsPage key="tb" kind="tb" />,
      <FinancialStatementsPage key="bs" kind="bs" />,
      <TradingReportsPage key="pl" kind="profit" />,
    ];

    for (const lang of ['en', 'ur'] as const) {
      await i18n.changeLanguage(lang);
      for (const pageEl of pages) {
        const rendered = render(<MemoryRouter>{pageEl}</MemoryRouter>);
        await waitFor(() => {
          expect(screen.queryByText(/Loading workspace/i)).not.toBeInTheDocument();
        });
        const txt = rendered.container.textContent ?? '';
        for (const forbidden of FORBIDDEN_SAMPLE_TEXTS) {
          expect(txt).not.toContain(forbidden);
        }
        rendered.unmount();
      }
    }
  });

  it('clears legacy sample company branding, inactive records, sample cashier, and resets SKU preview/sequence to BT-101 on full reset', async () => {
    // Seed a legacy pre-cleanup workspace matching what an existing browser IndexedDB contained
    const legacy = createSampleTestWorkspaceRecord();
    legacy.settings.businessName = 'Sample Bartan House';
    legacy.settings.businessNameUr = 'نمونہ برتن ہاؤس';
    legacy.settings.address = 'Karachi, Pakistan';
    legacy.settings.phone = '0300 0000000';
    legacy.settings.language = 'en';
    legacy.counters.skuSeq = 109;
    // Also mark one contact and product inactive to ensure inactive records are cleared too
    legacy.contacts[0] = { ...legacy.contacts[0]!, active: false };
    legacy.products[0] = { ...legacy.products[0]!, active: false };
    await writeDemoWorkspace(legacy);

    const svc = new MockErpService();
    const bootBefore = await svc.getBootstrapState();
    expect(bootBefore.ok && bootBefore.data.settings.businessName).toBe('Sample Bartan House');

    const ownerLogin = await svc.login({ username: 'owner', password: 'demo123' });
    expect(ownerLogin.ok).toBe(true);

    // Owner runs Full Workspace Reset ('all')
    const resetRes = await svc.resetDemoWorkspace(
      { mode: 'all', confirmation: 'CLEAR' },
      { requestId: createRequestId() },
    );
    expect(resetRes.ok).toBe(true);
    if (!resetRes.ok) return;

    // Sample company branding is cleared to iSysware Trading ERP and does not return on refresh
    expect(resetRes.data.settings.businessName).toBe('iSysware Trading ERP');
    expect(resetRes.data.settings.businessNameUr).toBe('');
    expect(resetRes.data.settings.address).toBe('');
    expect(resetRes.data.settings.phone).toBe('');

    const svcAfterRefresh = new MockErpService();
    const bootAfter = await svcAfterRefresh.getBootstrapState();
    expect(bootAfter.ok && bootAfter.data.settings.businessName).toBe('iSysware Trading ERP');

    // Legacy cashier account removed and rejected
    const { record: rawAfter } = await readDemoWorkspace();
    expect(rawAfter.users.map((u) => u.username)).toEqual(['owner']);
    expect(rawAfter.contacts).toHaveLength(0);
    expect(rawAfter.employees).toHaveLength(0);
    expect(rawAfter.products).toHaveLength(0);
    expect(rawAfter.docs).toHaveLength(0);
    expect(rawAfter.journal).toHaveLength(0);
    expect(rawAfter.fifoLayers).toHaveLength(0);
    expect(rawAfter.accounts).toHaveLength(DEFAULT_COA.length);
    const accAfter = await svcAfterRefresh.listAccounts();
    expect(accAfter.ok).toBe(true);
    if (accAfter.ok) {
      expect(accAfter.data).toHaveLength(DEFAULT_COA.length);
      for (const acc of accAfter.data) {
        expect(acc.balancePaisa).toBe(0);
      }
    }
    expect(rawAfter.counters.skuSeq).toBe(100);
    expect(rawAfter.counters.contactSeq).toBe(0);
    expect(rawAfter.counters.employeeSeq).toBe(0);
    expect(rawAfter.counters.docSeq).toBe(0);

    // ProductsPage UI previews BT-101 (NOT BT-109) when product list is empty
    useAppStore.setState({
      initialized: true,
      initializing: false,
      settings: bootAfter.ok ? bootAfter.data.settings : resetRes.data.settings,
      unitSettings: bootAfter.ok ? bootAfter.data.unitSettings : resetRes.data.unitSettings,
      session: resetRes.data.session,
    });

    const renderedProducts = render(
      <MemoryRouter>
        <ProductsPage />
      </MemoryRouter>,
    );
    await waitFor(() => {
      const skuInput = document.getElementById('prod-sku') as HTMLInputElement | null;
      expect(skuInput?.value).toBe('BT-101');
    });
    const barcodeInput = document.getElementById('prod-barcode') as HTMLInputElement | null;
    expect(barcodeInput?.value).toBe('BT-101');
    expect(barcodeInput?.value).not.toBe('BT-109');
    renderedProducts.unmount();

    // First saved product receives BT-101 from backend counter
    const firstProd = await svcAfterRefresh.upsertProduct(
      {
        name: 'First Clean Bowl',
        nameUr: '',
        category: 'Crockery',
        measureCategory: 'Count',
        unit: 'Piece',
        packing: '',
        barcode: 'BT-101',
        pictureDataUrl: '',
        minStock: '1',
        cost: '100',
        wholesale: '140',
        retail: '180',
        packRatios: {},
      },
      { requestId: createRequestId() },
    );
    expect(firstProd.ok && firstProd.data.sku).toBe('BT-101');
  });
});
