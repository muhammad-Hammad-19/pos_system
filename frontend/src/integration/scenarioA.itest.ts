import { beforeAll, describe, expect, it } from 'vitest';
import {
  computeBalanceSheet,
  computeProfitAndLoss,
  computeTrialBalance,
  type CommandMeta,
} from '@shared/index';
import { HttpErpService } from '@/services/httpErpService';
import { getSessionToken, setSessionToken } from '@/services/apiClient';

/**
 * Mandatory Scenario A posted through the production service adapter into the real backend
 * (fresh temporary SQLite database), then reconciled with the same shared calculations the
 * report screens use. Amounts below are paisa (rupees x 100).
 */

const API = 'http://127.0.0.1:4031';
const OWNER_PASSWORD = `It-${Math.random().toString(36).slice(2)}-${Date.now()}`;
let seq = 0;
const meta = (): CommandMeta => ({ requestId: `itest-${Date.now()}-${++seq}` });
const rupees = (value: number) => Math.round(value * 100);

function must<T>(result: { ok: true; data: T } | { ok: false; error: { code: string; message: string } }): T {
  if (!result.ok) {
    throw new Error(`Service call failed: ${result.error.code} ${result.error.message}`);
  }
  return result.data;
}

describe('I1 integration: Scenario A through HttpErpService against the real backend', () => {
  const svc = new HttpErpService();
  let businessDate = '';
  let supplierId = '';
  let customerId = '';
  let employeeId = '';
  let productId = '';

  beforeAll(() => {
    // Minimal stand-in for the renderer window: API address override + session storage.
    const store = new Map<string, string>();
    (globalThis as unknown as { window: unknown }).window = {
      __ERP_API_BASE_URL__: API,
      sessionStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => void store.set(key, value),
        removeItem: (key: string) => void store.delete(key),
      },
    };
    setSessionToken(null);
  });

  it('starts empty, requires owner setup, and signs in with owner-chosen credentials', async () => {
    const boot = must(await svc.getBootstrapState());
    expect(boot.storageBackend).toBe('sqlite');
    expect(boot.requiresOwnerSetup).toBe(true);
    expect(boot.session).toBeNull();
    businessDate = boot.settings.businessDate;

    // Demo-era credentials do not exist.
    const legacy = await svc.login({ username: 'owner', password: 'demo123' });
    expect(legacy.ok).toBe(false);

    must(
      await svc.setupOwner(
        {
          displayName: 'Integration Owner',
          username: 'owner',
          password: OWNER_PASSWORD,
          confirmPassword: OWNER_PASSWORD,
        },
        meta(),
      ),
    );
    const again = await svc.setupOwner(
      {
        displayName: 'Second Owner',
        username: 'owner2',
        password: OWNER_PASSWORD,
        confirmPassword: OWNER_PASSWORD,
      },
      meta(),
    );
    expect(again.ok).toBe(false);

    const wrong = await svc.login({ username: 'owner', password: 'not-the-password' });
    expect(wrong.ok).toBe(false);

    const session = must(await svc.login({ username: 'owner', password: OWNER_PASSWORD }));
    expect(session.isProtectedOwner).toBe(true);
    expect(getSessionToken()).toBeTruthy();

    const after = must(await svc.getBootstrapState());
    expect(after.requiresOwnerSetup).toBe(false);
    expect(after.session?.username).toBe('owner');

    // A fresh database carries no business records at all.
    expect(must(await svc.listContacts())).toEqual([]);
    expect(must(await svc.listProducts())).toEqual([]);
    expect(must(await svc.listEmployees())).toEqual([]);
    expect(must(await svc.listJournalEntries())).toEqual([]);
    expect(must(await svc.listTradeDocuments('sale', { includeOpening: true }))).toEqual([]);
    expect(must(await svc.listTradeDocuments('purchase', { includeOpening: true }))).toEqual([]);
  });

  it('creates the masters used by the scenario', async () => {
    const supplier = must(
      await svc.upsertContact(
        { roleView: 'supplier', name: 'Scenario Supplier', nameUr: '', phone: '03001112233', address: '', email: '' } as never,
        meta(),
      ),
    );
    if (supplier.status !== 'saved') throw new Error(`Unexpected contact outcome: ${supplier.status}`);
    supplierId = supplier.contact.id;
    const customer = must(
      await svc.upsertContact(
        { roleView: 'customer', name: 'Scenario Customer', nameUr: '', phone: '03004445566', address: '', email: '' } as never,
        meta(),
      ),
    );
    if (customer.status !== 'saved') throw new Error(`Unexpected contact outcome: ${customer.status}`);
    customerId = customer.contact.id;

    const employee = must(
      await svc.upsertEmployee(
        { name: 'Scenario Staff', designation: 'Helper', phone: '', email: '', address: '', salary: '0', pictureDataUrl: '' } as never,
        meta(),
      ),
    );
    employeeId = employee.id;

    const product = must(
      await svc.upsertProduct(
        {
          name: 'Dinner Plate',
          nameUr: '',
          category: 'Plates',
          measureCategory: 'Count',
          unit: 'Piece',
          packing: '',
          barcode: '',
          pictureDataUrl: '',
          minStock: '1',
          cost: '100.00',
          wholesale: '200.00',
          retail: '250.00',
          packRatios: {},
        } as never,
        meta(),
      ),
    );
    productId = product.id;

    expect(must(await svc.listContacts('supplier')).map((c) => c.id)).toContain(supplierId);
    expect(must(await svc.listContacts('customer')).map((c) => c.id)).toContain(customerId);
    expect(must(await svc.listProducts()).map((p) => p.id)).toEqual([productId]);
  });

  it('posts Scenario A and replays a repeated command instead of posting twice', async () => {
    const cash = must(
      await svc.postOpeningCash(
        { accountCode: '1000', amount: '200000.00', date: businessDate, note: 'Opening cash' } as never,
        meta(),
      ),
    );
    expect(cash.lines.reduce((s, l) => s + l.debitPaisa, 0)).toBe(rupees(200000));
    must(
      await svc.postOpeningCash(
        { accountCode: '1010', amount: '100000.00', date: businessDate, note: 'Opening bank' } as never,
        meta(),
      ),
    );

    const line = (qty: string, rate: string) => ({
      productId,
      entryUnit: 'Piece',
      paidQty: qty,
      bonusQty: '0',
      ratePerEnteredUnit: rate,
      discountPct: '0',
      discountAmount: '0',
    });

    const p1 = must(
      await svc.postPurchase(
        {
          contactId: supplierId,
          supplierRef: 'A-P1',
          date: businessDate,
          paymentAccountCode: '1000',
          billDiscountPct: '0',
          charges: '0',
          paidAmount: '0',
          note: '',
          items: [line('10', '100.00')],
        },
        meta(),
      ),
    );
    expect(p1.totalPaisa).toBe(rupees(1000));
    must(
      await svc.postPurchase(
        {
          contactId: supplierId,
          supplierRef: 'A-P2',
          date: businessDate,
          paymentAccountCode: '1000',
          billDiscountPct: '0',
          charges: '0',
          paidAmount: '500.00',
          note: '',
          items: [line('10', '150.00')],
        },
        meta(),
      ),
    );

    const saleInput = {
      mode: 'credit' as const,
      saleType: 'Wholesale' as const,
      contactId: customerId,
      inlineCustomerName: '',
      inlineCustomerPhone: '',
      printName: '',
      date: businessDate,
      paymentAccountCode: '1000',
      billDiscountPct: '0',
      charges: '0',
      tenderAmount: '0',
      note: '',
      items: [line('12', '200.00')],
    };
    const saleMeta = meta();
    const sale1 = must(await svc.postSale(saleInput as never, saleMeta));
    expect(sale1.totalPaisa).toBe(rupees(2400));
    expect(sale1.costPaisa).toBe(rupees(1300));

    // Same request id (e.g. a double click or a resubmit after an uncertain response): replayed.
    const replay = must(await svc.postSale(saleInput as never, saleMeta));
    expect(replay.id).toBe(sale1.id);

    // Same request id with a different payload is a conflict, never a second posting.
    const conflict = await svc.postSale(
      { ...saleInput, items: [line('1', '200.00')] } as never,
      saleMeta,
    );
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) expect(conflict.error.code).toBe('CONFLICT');

    // Overselling is rejected by the backend, whatever the renderer believed.
    const oversell = await svc.postSale(
      { ...saleInput, items: [line('500', '200.00')] } as never,
      meta(),
    );
    expect(oversell.ok).toBe(false);

    const sale2 = must(
      await svc.postSale(
        {
          ...saleInput,
          mode: 'cash',
          saleType: 'Retail',
          contactId: '',
          tenderAmount: '500.00',
          items: [line('2', '250.00')],
        } as never,
        meta(),
      ),
    );
    expect(sale2.totalPaisa).toBe(rupees(500));
    expect(sale2.costPaisa).toBe(rupees(300));

    const batch = (
      routeKind: string,
      account: string,
      targetId: string,
      transactionType: string,
      amount: string,
    ) =>
      svc.postPaymentBatch(
        {
          routeKind,
          date: businessDate,
          paymentAccountCode: account,
          rows: [{ targetId, transactionType, narration: '', amount }],
        } as never,
        meta(),
      );

    must(await batch('cashReceipt', '1000', customerId, 'sale', '800.00'));
    must(await batch('cashPayment', '1010', supplierId, 'purchase', '1000.00'));
    const expenseAccount = must(await svc.listAccounts()).find(
      (a) => a.type === 'Expense' && a.active && !/cost of goods|cogs|salary/i.test(a.name),
    );
    expect(expenseAccount).toBeTruthy();
    must(await batch('expenses', '1000', expenseAccount!.code, 'expense', '300.00'));
    must(await batch('staffPay', '1000', employeeId, 'staffAdvance', '400.00'));
    must(
      await svc.postAccountTransfer(
        { date: businessDate, fromAccountCode: '1000', toAccountCode: '1010', amount: '10000.00', note: '' } as never,
        meta(),
      ),
    );

    expect(must(await svc.listTradeDocuments('sale'))).toHaveLength(2);
    expect(must(await svc.listTradeDocuments('purchase'))).toHaveLength(2);
  });

  it('reconciles every Scenario A figure from backend data with zero difference', async () => {
    const accounts = must(await svc.listAccounts());
    const journals = must(await svc.listJournalEntries());
    const balance = (code: string) => {
      let signed = 0;
      for (const entry of journals) {
        for (const l of entry.lines) {
          if (l.accountCode === code) signed += l.debitPaisa - l.creditPaisa;
        }
      }
      return signed;
    };

    // Every journal is balanced.
    for (const entry of journals) {
      const dr = entry.lines.reduce((s, l) => s + l.debitPaisa, 0);
      const cr = entry.lines.reduce((s, l) => s + l.creditPaisa, 0);
      expect({ ref: entry.ref, diff: dr - cr }).toEqual({ ref: entry.ref, diff: 0 });
    }

    expect(balance('1000')).toBe(rupees(190100));
    expect(balance('1010')).toBe(rupees(109000));

    const tb = computeTrialBalance(accounts, journals);
    expect(tb.isBalanced).toBe(true);
    expect(tb.totals.closingDrPaisa).toBe(rupees(303900));
    expect(tb.totals.closingCrPaisa).toBe(rupees(303900));

    const pnl = computeProfitAndLoss(accounts, journals);
    expect(pnl.retailSalesPaisa).toBe(rupees(500));
    expect(pnl.wholesaleSalesPaisa).toBe(rupees(2400));
    expect(pnl.netSalesPaisa).toBe(rupees(2900));
    expect(pnl.cogsPaisa).toBe(rupees(1600));
    expect(pnl.grossProfitPaisa).toBe(rupees(1300));
    expect(pnl.operatingExpensesPaisa).toBe(rupees(300));
    expect(pnl.netProfitPaisa).toBe(rupees(1000));

    const bs = computeBalanceSheet(accounts, journals);
    expect(bs.isBalanced).toBe(true);
    expect(bs.balanceDifferencePaisa).toBe(0);
    expect(bs.totalAssetsPaisa).toBe(rupees(302000));
    expect(bs.totalLiabilitiesAndEquityPaisa).toBe(rupees(302000));
    expect(bs.totalLiabilitiesPaisa).toBe(rupees(1000));
    expect(bs.netProfitPaisa).toBe(rupees(1000));

    // The account balances reported by the backend agree with the journals it returned.
    for (const account of accounts) {
      const reported = (account as { balancePaisa?: number }).balancePaisa;
      if (typeof reported === 'number') {
        expect({ code: account.code, abs: Math.abs(reported) }).toEqual({
          code: account.code,
          abs: Math.abs(balance(account.code)),
        });
      }
    }

    // Stock: 20 bought, 14 sold, 6 left at the newest layer cost (6 x 150 = 900).
    const stock = must(await svc.listProductStockSummaries()).find((s) => s.productId === productId);
    expect(Number(stock?.onHandQty)).toBe(6);
    expect(stock?.stockValuePaisa).toBe(rupees(900));
    expect(Number(stock?.lastPurchaseRate)).toBe(150);
    expect(Number(must(await svc.getLastSoldRates())[productId]?.rate)).toBe(250);

    // Sub-ledgers agree with the control accounts.
    const customerSide = must(await svc.getContactSideBalances(customerId))[0];
    expect(customerSide?.receivableArPaisa).toBe(rupees(1600));
    const supplierSide = must(await svc.getContactSideBalances(supplierId))[0];
    expect(supplierSide?.payableApPaisa).toBe(rupees(1000));
    const staff = must(await svc.listStaffBalances()).find((s) => s.employeeId === employeeId);
    expect(staff?.staffAdvancePaisa).toBe(rupees(400));
    expect(must(await svc.listExpenseRecords())).toHaveLength(1);
    expect(must(await svc.listEligibleOpenItems(customerId, 'sale')).length).toBeGreaterThan(0);
    expect(must(await svc.listSettlementRecords()).length).toBeGreaterThan(0);
    expect(must(await svc.listInventoryMovements()).length).toBeGreaterThan(0);
    expect(must(await svc.listOpeningRegister()).length).toBe(2);

    // Canonical /api/reports/* endpoints through HttpErpService match every Scenario A figure.
    const [
      dashRep,
      tbRep,
      pnlRep,
      bsRep,
      glRep,
      cbRep,
      dailyRep,
      custBalRep,
      supBalRep,
      custLedgRep,
      empLedgRep,
      stkRep,
      prodLedgRep,
      salesRep,
      purRep,
      recovRep,
      expRep,
    ] = await Promise.all([
      svc.getDashboardReport(),
      svc.getTrialBalanceReport(),
      svc.getProfitAndLossReport(),
      svc.getBalanceSheetReport(),
      svc.getGeneralLedgerReport({ accountCode: '1200' }),
      svc.getCashBookReport({ accountCode: '1000' }),
      svc.getDailyTransactionsReport({ page: 1, pageSize: 2 }),
      svc.getContactBalancesReport({ roleScope: 'client' }),
      svc.getContactBalancesReport({ roleScope: 'supplier' }),
      svc.getContactLedgerReport({ contactId: customerId, roleScope: 'client' }),
      svc.getEmployeeLedgerReport({ employeeId }),
      svc.getStockReport(),
      svc.getProductLedgerReport({ productId }),
      svc.getSalesSummaryReport({ page: 1, pageSize: 1 }),
      svc.getPurchaseSummaryReport({ page: 1, pageSize: 1 }),
      svc.getRecoveryReport(),
      svc.getExpensesDetailReport(),
    ]);

    expect(must(dashRep).netSalesPaisa).toBe(rupees(2900));
    expect(must(dashRep).netProfitPaisa).toBe(rupees(1000));
    expect(must(tbRep).isBalanced).toBe(true);
    expect(must(tbRep).totals.closingDrPaisa).toBe(rupees(303900));
    expect(must(pnlRep).netProfitPaisa).toBe(rupees(1000));
    expect(must(bsRep).isBalanced).toBe(true);
    expect(must(bsRep).totalAssetsPaisa).toBe(rupees(302000));
    expect(must(glRep).closingSignedPaisa).toBe(rupees(900));
    expect(must(cbRep).closingSignedPaisa).toBe(rupees(190100));
    // Daily transactions totals cover the complete filtered dataset even when paginated (pageSize=2).
    expect(must(dailyRep).rows).toHaveLength(2);
    expect(must(dailyRep).totalCount).toBeGreaterThan(2);
    expect(must(dailyRep).totalDebitPaisa).toBe(must(dailyRep).totalCreditPaisa);
    expect(must(custBalRep).totals.receivableArPaisa).toBe(rupees(1600));
    expect(must(supBalRep).totals.payableApPaisa).toBe(rupees(1000));
    expect(must(custLedgRep).closing.receivablePaisa).toBe(rupees(1600));
    expect(must(empLedgRep).totals.staffAdvancePaisa).toBe(rupees(400));
    expect(must(stkRep).totalValuePaisa).toBe(rupees(900));
    expect(must(prodLedgRep).closingQty).toBe('6');
    expect(must(salesRep).rows).toHaveLength(1);
    expect(must(salesRep).totals.netSalesPaisa).toBe(rupees(2900));
    expect(must(purRep).rows).toHaveLength(1);
    expect(must(purRep).totals.netPurchasesPaisa).toBe(rupees(2500));
    expect(must(recovRep).totalRecoveredPaisa).toBe(rupees(1300));
    expect(must(expRep).operatingExpensesPaisa).toBe(rupees(300));
  });

  it('serves settings, users, privileges, day-end state and real database backups', async () => {
    const settings = must(await svc.getSettings());
    expect(settings.businessDate).toBe(businessDate);
    expect(must(await svc.getUnitSettings()).enabledUnits.length).toBeGreaterThan(0);

    const user = must(
      await svc.upsertUser(
        {
          displayName: 'Counter Clerk',
          username: 'clerk1',
          password: 'ClerkPass#2026',
          confirmPassword: 'ClerkPass#2026',
          active: true,
        } as never,
        meta(),
      ),
    );
    const saved = must(
      await svc.saveUserPrivileges({ userId: user.id, privileges: ['cashSale'] } as never, meta()),
    );
    expect(saved.privileges).toEqual(['cashSale']);
    expect(must(await svc.listUsers()).map((u) => u.username).sort()).toEqual(['clerk1', 'owner']);
    expect(JSON.stringify(must(await svc.listUsers()))).not.toMatch(/passwordHash|salt/i);

    expect(must(await svc.checkRouteAccess('backup')).allowed).toBe(true);
    const dayEnd = must(await svc.getDayEndState());
    expect(dayEnd.openDay).toBeTruthy();

    const created = must(await svc.createBackupSnapshot('Manual', meta()));
    expect(created.meta?.type).toBe('Manual');
    const file = must(await svc.downloadBackupFile(created.meta!.id));
    expect(file.blob.size).toBe(created.meta!.byteSize);
    const header = new TextDecoder().decode(new Uint8Array(await file.blob.arrayBuffer()).slice(0, 15));
    expect(header).toBe('SQLite format 3');
    expect(must(await svc.listBackupHistory()).map((b) => b.id)).toContain(created.meta!.id);
    const prefs = must(await svc.getBackupPreferences());
    expect(prefs.databasePath).toMatch(/erp-itest\.db$/);
    expect(prefs.backupDirectory).toBeTruthy();

    const auto1 = must(await svc.createBackupSnapshot('Automatic', meta()));
    const auto2 = must(await svc.createBackupSnapshot('Automatic', meta()));
    expect(auto2.meta?.id).toBe(auto1.meta?.id);
  });

  it('enforces privileges on the backend for a restricted user and ends sessions on sign-out', async () => {
    const ownerToken = getSessionToken();
    must(await svc.logout(meta()));
    expect(getSessionToken()).toBeNull();

    // The revoked token is rejected by the backend.
    const revoked = await fetch(`${API}/api/products`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    expect(revoked.status).toBe(401);

    must(await svc.login({ username: 'clerk1', password: 'ClerkPass#2026' }));
    expect(must(await svc.checkRouteAccess('cashSale')).allowed).toBe(true);
    expect(must(await svc.checkRouteAccess('backup')).allowed).toBe(false);
    expect(must(await svc.listProducts())).toHaveLength(1);

    for (const denied of [
      await svc.listUsers(),
      await svc.listBackupHistory(),
      await svc.listJournalEntries(),
      await svc.listTradeDocuments('purchase'),
      await svc.createBackupSnapshot('Manual', meta()),
      await svc.postAccountTransfer(
        { date: businessDate, fromAccountCode: '1000', toAccountCode: '1010', amount: '1.00', note: '' } as never,
        meta(),
      ),
    ]) {
      expect(denied.ok).toBe(false);
      if (!denied.ok) expect(denied.error.code).toBe('FORBIDDEN');
    }
    must(await svc.logout(meta()));
  });

  it('restores a backup from history, forces a fresh sign-in, and returns exactly the backed-up data', async () => {
    must(await svc.login({ username: 'owner', password: OWNER_PASSWORD }));
    const backup = must(await svc.createBackupSnapshot('Manual', meta())).meta!;
    const journalsAtBackup = must(await svc.listJournalEntries()).length;

    // An entry made after the backup must disappear once that backup is restored.
    must(
      await svc.postAccountTransfer(
        { date: businessDate, fromAccountCode: '1000', toAccountCode: '1010', amount: '5.00', note: 'after backup' } as never,
        meta(),
      ),
    );
    expect(must(await svc.listJournalEntries()).length).toBe(journalsAtBackup + 1);

    const restored = must(await svc.restoreBackup({ kind: 'history', backupId: backup.id }, meta()));
    expect(restored.requiresReauth).toBe(true);
    expect(restored.safetyBackup.type).toBe('Before Restore');
    expect(getSessionToken()).toBeNull();

    // The old session no longer works; the owner signs in again with the same credentials.
    const stale = await svc.listProducts();
    expect(stale.ok).toBe(false);
    must(await svc.login({ username: 'owner', password: OWNER_PASSWORD }));

    const accounts = must(await svc.listAccounts());
    const journals = must(await svc.listJournalEntries());
    expect(journals.length).toBe(journalsAtBackup);
    const tb = computeTrialBalance(accounts, journals);
    expect(tb.isBalanced).toBe(true);
    expect(tb.totals.closingDrPaisa).toBe(rupees(303900));
    expect(computeBalanceSheet(accounts, journals).totalAssetsPaisa).toBe(rupees(302000));
    const stock = must(await svc.listProductStockSummaries()).find((r) => r.productId === productId);
    expect(Number(stock?.onHandQty)).toBe(6);
    // The safety backup taken before the restore is kept in history.
    expect(must(await svc.listBackupHistory()).some((b) => b.type === 'Before Restore')).toBe(true);
    must(await svc.logout(meta()));
  });
});
