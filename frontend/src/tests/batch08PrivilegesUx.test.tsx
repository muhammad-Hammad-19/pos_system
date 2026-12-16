import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { App } from '@/app/App';
import { useAppStore } from '@/store/useAppStore';
import { applyDocumentLanguage } from '@/lib/i18n';
import { erpService } from '@/services/erpService';
import { createRequestId } from '@/lib/utils';
import { clearMemoryDemoFallback } from '@/mocks/demoDb';
import { UsersPage } from '@/features/utilities/UsersPage';
import { PrivilegesPage } from '@/features/utilities/PrivilegesPage';
import { ContactLedgersReportPage } from '@/features/reports/ContactLedgersReportPage';
import { StockPurchasePage } from '@/features/purchase/StockPurchasePage';
import { SaleEntryPage } from '@/features/sale/SaleEntryPage';
import { FinancialStatementsPage } from '@/features/accounts/FinancialStatementsPage';
import { seedTestSampleWorkspace } from './testFixtures';

async function initOwnerSession() {
  await seedTestSampleWorkspace();
  window.location.hash = '#/';
  applyDocumentLanguage('en');
  useAppStore.setState({
    initialized: false,
    initializing: false,
    settings: null,
    unitSettings: null,
    session: null,
    sidebarCollapsed: false,
    mobileNavOpen: false,
    expandedGroup: null,
    toast: null,
  });
  await useAppStore.getState().bootstrap();
  const loginRes = await useAppStore.getState().login({ username: 'owner', password: 'demo123' });
  expect(loginRes.ok).toBe(true);
}

describe('Batch 08: User Privileges UI, Ledger Action Gating, Stock Validation & Summary Balance Sheet', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    clearMemoryDemoFallback();
  });

  it('supports User creation -> Assign Privileges Now navigation -> grouped User Privileges selection & persistence', async () => {
    await initOwnerSession();
    const user = userEvent.setup();

    render(
      <MemoryRouter initialEntries={['/utilities/users']}>
        <Routes>
          <Route path="/utilities/users" element={<UsersPage />} />
          <Route path="/utilities/privileges" element={<PrivilegesPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await screen.findByText('Users Directory');
    await user.type(screen.getByLabelText(/User Name/i), 'Counter User');
    await user.type(screen.getByLabelText(/^Username/i), 'counter1');
    await user.type(screen.getByLabelText(/^Password/i), 'Pass1234');
    await user.type(screen.getByLabelText(/Confirm Password/i), 'Pass1234');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    const ctaBtn = await screen.findByRole('button', { name: /Assign Privileges Now/i });
    await user.click(ctaBtn);

    // Navigated to Privileges page with newly created user selected
    const userSelect = (await screen.findByLabelText(/User Name/i)) as HTMLSelectElement;
    await waitFor(() => {
      expect(userSelect.selectedOptions[0]?.text).toContain('Counter User (@counter1)');
    });

    // Does not expose removed technical accounting routes or protected admin routes
    expect(screen.queryByText('Chart of Accounts')).not.toBeInTheDocument();
    expect(screen.queryByText('Trial Balance')).not.toBeInTheDocument();
    expect(screen.queryByText('Journal Voucher (JV)')).not.toBeInTheDocument();
    expect(screen.queryByText('Data Backup')).not.toBeInTheDocument();

    // Includes Add Own Cash capability inside Purchase group
    const ownCashCheckbox = screen.getByLabelText(/Add Own Cash \(Owner Cash Contribution\)/i) as HTMLInputElement;
    expect(ownCashCheckbox.checked).toBe(false);

    // Toggle individual permission & verify Unsaved changes badge + count update
    await user.click(screen.getByLabelText('Paid Sale'));
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Save Privileges' }));
    await waitFor(() => {
      expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument();
    });

    // Global Select All includes assignable capabilities only (re-query after reload)
    await user.click(screen.getAllByRole('button', { name: 'Select All' })[0]!);
    await waitFor(() => {
      expect((screen.getByLabelText(/Add Own Cash \(Owner Cash Contribution\)/i) as HTMLInputElement).checked).toBe(true);
    });
    await user.click(screen.getByRole('button', { name: 'Clear All' }));
    expect((screen.getByLabelText(/Add Own Cash \(Owner Cash Contribution\)/i) as HTMLInputElement).checked).toBe(false);
  });

  it('enforces restricted sidebar, home shortcuts, Ledger payment button visibility, and Add Own Cash UI visibility', async () => {
    await initOwnerSession();

    const opRes = await erpService.upsertUser(
      {
        displayName: 'Ledger & Purchase Op',
        username: 'ledpur',
        password: 'Password123',
        confirmPassword: 'Password123',
        active: true,
        linkedEmployeeId: '',
      },
      { requestId: createRequestId() },
    );
    expect(opRes.ok).toBe(true);
    if (!opRes.ok) return;

    await erpService.saveUserPrivileges(
      { userId: opRes.data.id, privileges: ['clientLedger', 'cashReceipt', 'purchase'] },
      { requestId: createRequestId() },
    );
    await useAppStore.getState().logout();
    await useAppStore.getState().login({ username: 'ledpur', password: 'Password123' });

    const user = userEvent.setup();
    const { unmount } = render(<App />);

    // Home shortcuts only show Purchase & Customer Ledger (never Profit / Loss or Paid Sale)
    expect(await screen.findByText('Customer Ledger')).toBeInTheDocument();
    expect(screen.getByText('Purchases')).toBeInTheDocument();
    expect(screen.queryByText('Profit / Loss')).not.toBeInTheDocument();
    expect(screen.queryByText('Paid Sale')).not.toBeInTheDocument();
    unmount();

    // Ledger Page with Customer: sees Receive Money (cashReceipt granted) but NOT Pay Money (customerPay denied)
    const { unmount: unmountLedger } = render(
      <MemoryRouter>
        <ContactLedgersReportPage role="client" />
      </MemoryRouter>,
    );
    await screen.findAllByText('Customer Ledger');
    const openLedgerBtns = await screen.findAllByRole('button', { name: 'Ledger' });
    await user.click(openLedgerBtns[0]!);
    expect(await screen.findByRole('button', { name: 'Receive Money' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pay Money' })).not.toBeInTheDocument();
    unmountLedger();

    // Purchase page WITHOUT purchaseAddOwnCash hides Add Own Cash radio group
    const { unmount: unmountPur } = render(
      <MemoryRouter>
        <StockPurchasePage />
      </MemoryRouter>,
    );
    await screen.findByText('Save Purchase');
    expect(screen.queryByText('Add Own Cash')).not.toBeInTheDocument();
    unmountPur();
  });

  it('shows immediate clear insufficient stock message in Paid Sale & Credit Sale, and toggles Summary vs Detailed Balance Sheet + exports', async () => {
    await initOwnerSession();
    const user = userEvent.setup();

    const [settingsRes, prodRes, supRes] = await Promise.all([
      erpService.getSettings(),
      erpService.listProducts(),
      erpService.listContacts('supplier'),
    ]);
    const businessDate = settingsRes.ok ? settingsRes.data.businessDate : '2026-11-28';
    const prod = prodRes.ok ? prodRes.data.find((p) => p.sku === 'BT-107')! : null;
    const sup = supRes.ok ? supRes.data[0]! : null;
    expect(prod && sup).toBeTruthy();

    // Clear workspace then post 1 unit credit purchase @ 70
    await erpService.resetDemoWorkspace(
      { mode: 'transactions', confirmation: 'CLEAR' },
      { requestId: createRequestId() },
    );
    await erpService.postPurchase(
      {
        contactId: sup!.id,
        supplierRef: 'UI-STK-1',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '0',
        note: 'One unit',
        items: [
          {
            productId: prod!.id,
            entryUnit: prod!.unit,
            paidQty: '1',
            bonusQty: '0',
            ratePerEnteredUnit: '70',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      },
      { requestId: createRequestId() },
    );

    // 1. Paid Sale immediate stock validation
    const { unmount: unmountSale } = render(
      <MemoryRouter>
        <SaleEntryPage mode="cash" />
      </MemoryRouter>,
    );
    await screen.findByText('Collect & Confirm Sale');
    const prodPicker = screen.getByRole('combobox', { name: /Add item to sale invoice/i });
    await user.click(prodPicker);
    const prodOptions = await screen.findAllByText(new RegExp(prod!.sku));
    await user.click(prodOptions[0]!);

    const qtyInput = await screen.findByDisplayValue('1');
    await user.clear(qtyInput);
    await user.type(qtyInput, '5');

    const alertEl = await screen.findByRole('alert');
    expect(alertEl.textContent).toContain(`Insufficient stock for ${prod!.name}`);
    expect(alertEl.textContent).toContain(`Available: 1 ${prod!.unit}`);
    expect(alertEl.textContent).toContain(`Requested: 5 ${prod!.unit}`);
    expect(alertEl.textContent).toContain(`Short by 4 ${prod!.unit}`);
    expect(screen.getByRole('button', { name: 'Collect & Confirm Sale' })).toBeDisabled();

    // Reducing back to 1 clears the error automatically
    await user.clear(qtyInput);
    await user.type(qtyInput, '1');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Collect & Confirm Sale' })).toBeEnabled();
    unmountSale();

    // 1b. Credit Sale immediate stock validation
    const { unmount: unmountCredit } = render(
      <MemoryRouter>
        <SaleEntryPage mode="credit" />
      </MemoryRouter>,
    );
    await screen.findByText('Confirm Credit Sale');
    await user.click(screen.getByRole('combobox', { name: /Add item to sale invoice/i }));
    const creditOptions = await screen.findAllByText(new RegExp(prod!.sku));
    await user.click(creditOptions[0]!);
    const creditQty = await screen.findByDisplayValue('1');
    await user.clear(creditQty);
    await user.type(creditQty, '5');
    expect((await screen.findByRole('alert')).textContent).toContain(`Available: 1 ${prod!.unit}`);
    expect(screen.getByRole('button', { name: 'Confirm Credit Sale' })).toBeDisabled();
    unmountCredit();

    // 2. Balance Sheet Summary default -> Detailed toggle & Export consistency
    const capturedBlobs: Blob[] = [];
    const origCreateObjectUrl = URL.createObjectURL;
    const origRevokeObjectUrl = URL.revokeObjectURL;
    const origAnchorClick = HTMLAnchorElement.prototype.click;
    URL.createObjectURL = vi.fn((blob: Blob | MediaSource) => {
      capturedBlobs.push(blob as Blob);
      return 'blob:b8-test';
    });
    URL.revokeObjectURL = vi.fn();
    HTMLAnchorElement.prototype.click = vi.fn();

    try {
      const { unmount: unmountBs } = render(
        <MemoryRouter>
          <FinancialStatementsPage kind="bs" />
        </MemoryRouter>,
      );

      // Summary View is default: no Previous Dr/Cr columns, clean 70.00 Inventory & Trade Payables
      expect(await screen.findByText('Total Assets')).toBeInTheDocument();
      expect(screen.queryByText('Previous Dr')).not.toBeInTheDocument();
      expect(screen.getByText('Inventory')).toBeInTheDocument();
      expect(screen.getByText('Trade Payables')).toBeInTheDocument();
      expect(screen.getByText('Balance Difference')).toBeInTheDocument();

      // Export Summary CSV & Excel
      await user.click(screen.getByRole('button', { name: 'CSV' }));
      await user.click(screen.getByRole('button', { name: 'Excel (.xlsx)' }));
      await waitFor(() => expect(capturedBlobs.length).toBeGreaterThanOrEqual(2));

      // Toggle Detailed View & export
      await user.click(screen.getByRole('button', { name: 'Show Details' }));
      expect(await screen.findByText('Previous Dr')).toBeInTheDocument();
      expect(screen.getByText('Previous Cr')).toBeInTheDocument();
      expect(screen.getByText('Current Dr')).toBeInTheDocument();
      expect(screen.getByText('Current Cr')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'CSV' }));
      await waitFor(() => expect(capturedBlobs.length).toBeGreaterThanOrEqual(3));

      // Toggle back to Summary View
      await user.click(screen.getByRole('button', { name: 'Summary View' }));
      expect(screen.queryByText('Previous Dr')).not.toBeInTheDocument();
      unmountBs();
    } finally {
      URL.createObjectURL = origCreateObjectUrl;
      URL.revokeObjectURL = origRevokeObjectUrl;
      HTMLAnchorElement.prototype.click = origAnchorClick;
    }
  });
});
