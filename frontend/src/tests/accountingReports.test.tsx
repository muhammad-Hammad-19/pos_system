import { beforeEach, describe, expect, it } from 'vitest';
import {
  computeBalanceSheet,
  computeProfitAndLoss,
  computeTrialBalance,
  DEFAULT_TIMEZONE,
} from '@shared/index';
import { getLocalIsoDate } from '@/lib/date';
import { MockErpService } from '@/mocks/mockErpService';
import { seedTestSampleWorkspace } from './testFixtures';

describe('Accounting Vouchers, COA & Reports Integration (F5/F6)', () => {
  let service: MockErpService;
  let businessDate: string;

  beforeEach(async () => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    await seedTestSampleWorkspace();
    service = new MockErpService();
    await service.getBootstrapState();
    const loginRes = await service.login({ username: 'owner', password: 'demo123' });
    expect(loginRes.ok).toBe(true);
    const settingsRes = await service.getSettings();
    businessDate = settingsRes.ok ? settingsRes.data.businessDate : getLocalIsoDate(DEFAULT_TIMEZONE);
  });

  it('enforces JV balance rules (J1), CPV expense (J2), protected control blocking (J3), Bank vouchers & transfers', async () => {
    // Seed opening capital / fixed asset / bank balances via JV J1
    const unbalanced = await service.postVoucher(
      {
        voucherType: 'JV',
        date: businessDate,
        narration: 'Unbalanced attempt',
        rows: [
          { accountCode: '1300', note: 'Machinery', debit: '1000', credit: '0' },
          { accountCode: '3010', note: 'Drawings offset', debit: '0', credit: '900' },
        ],
      },
      { requestId: 'jv-unbal-1' },
    );
    expect(unbalanced.ok).toBe(false);

    // Vector J3: reject manual voucher targeting protected Inventory (1200) or AR (1100)
    const j3Attempt = await service.postVoucher(
      {
        voucherType: 'JV',
        date: businessDate,
        narration: 'Bypass attempt',
        rows: [
          { accountCode: '1200', note: 'Direct stock tamper', debit: '500', credit: '0' },
          { accountCode: '1000', note: 'Cash', debit: '0', credit: '500' },
        ],
      },
      { requestId: 'jv-j3-block' },
    );
    expect(j3Attempt.ok).toBe(false);

    // Bank overdraft in JV must reject when outflow exceeds Bank 1010 balance
    const bankOverdraft = await service.postVoucher(
      {
        voucherType: 'JV',
        date: businessDate,
        narration: 'Overdraft attempt',
        rows: [
          { accountCode: '1300', note: 'Showroom racks', debit: '350000', credit: '0' },
          { accountCode: '1010', note: 'Bank payment', debit: '0', credit: '350000' },
        ],
      },
      { requestId: 'jv-overdraft-reject' },
    );
    expect(bankOverdraft.ok).toBe(false);

    // Create 2-001 Equipment Finance Liability so Vector J1 (350,000) posts cleanly
    const loanAcc = await service.upsertAccount(
      {
        name: 'Equipment Loan Payable',
        type: 'Liability',
        subGroup: 'Non-current Liabilities',
        isCashBank: false,
        active: true,
      },
      { requestId: 'coa-loan-1' },
    );
    expect(loanAcc.ok).toBe(true);
    const loanCode = loanAcc.ok ? loanAcc.data.code : '2-001';

    // Vector J1: balanced JV 350,000
    const j1Res = await service.postVoucher(
      {
        voucherType: 'JV',
        date: businessDate,
        narration: 'Fixture & equipment capitalization',
        rows: [
          { accountCode: '1300', note: 'Showroom racks', debit: '350000', credit: '0' },
          { accountCode: loanCode, note: 'Long-term financing', debit: '0', credit: '350000' },
        ],
      },
      { requestId: 'jv-j1-pass' },
    );
    expect(j1Res.ok).toBe(true);

    // Vector J2: CPV 5,000 expense -> Dr 6-002 / Cr 1000
    const j2Res = await service.postVoucher(
      {
        voucherType: 'CPV',
        date: businessDate,
        cashBankAccountCode: '1000',
        narration: 'Electricity bill',
        rows: [{ accountCode: '6-002', note: 'November power', debit: '5000', credit: '0' }],
      },
      { requestId: 'cpv-j2-pass' },
    );
    expect(j2Res.ok).toBe(true);
    if (j2Res.ok) {
      expect(j2Res.data.ref.startsWith('CPV-')).toBe(true);
      expect(j2Res.data.lines.find((l) => l.accountCode === '6-002')?.debitPaisa).toBe(5000_00);
      expect(j2Res.data.lines.find((l) => l.accountCode === '1000')?.creditPaisa).toBe(5000_00);
    }

    // Bank voucher must reject Cash 1000
    const bpvCashReject = await service.postVoucher(
      {
        voucherType: 'BPV',
        date: businessDate,
        cashBankAccountCode: '1000',
        narration: 'Wrong account on BPV',
        rows: [{ accountCode: '6-001', note: 'Rent', debit: '1000', credit: '0' }],
      },
      { requestId: 'bpv-reject-1000' },
    );
    expect(bpvCashReject.ok).toBe(false);

    // Valid BPV & Account Transfer & Other Income
    const brvRes = await service.postVoucher(
      {
        voucherType: 'BRV',
        date: businessDate,
        cashBankAccountCode: '1010',
        narration: 'Commission receipt via bank',
        rows: [{ accountCode: '4100', note: 'Dealer rebate', debit: '0', credit: '12000' }],
      },
      { requestId: 'brv-ok-1' },
    );
    expect(brvRes.ok).toBe(true);

    const trfRes = await service.postAccountTransfer(
      {
        date: businessDate,
        fromAccountCode: '1000',
        toAccountCode: '1020',
        amount: '3000',
        note: 'Top up JazzCash',
      },
      { requestId: 'trf-ok-1' },
    );
    expect(trfRes.ok).toBe(true);

    const incRes = await service.postOtherIncome(
      {
        date: businessDate,
        incomeAccountCode: '4200',
        receiptMode: 'cash_bank',
        cashBankAccountCode: '1000',
        amount: '2500',
        note: 'Scrap carton sale',
      },
      { requestId: 'inc-ok-1' },
    );
    expect(incRes.ok).toBe(true);

    // Check Trial Balance & Balance Sheet equality across all postings
    const [accRes, jrnRes] = await Promise.all([
      service.listAccounts(),
      service.listJournalEntries(),
    ]);
    expect(accRes.ok && jrnRes.ok).toBe(true);
    if (accRes.ok && jrnRes.ok) {
      const tb = computeTrialBalance(accRes.data, jrnRes.data, businessDate, businessDate);
      const bs = computeBalanceSheet(accRes.data, jrnRes.data, businessDate, businessDate);
      expect(tb.isBalanced).toBe(true);
      expect(bs.isBalanced).toBe(true);
      expect(bs.balanceDifferencePaisa).toBe(0);
    }
  });

  it('protects COA control/used accounts and reconciles FIFO stock + P&L', async () => {
    // Create custom leaf expense account -> generates 6-008
    const createAcc = await service.upsertAccount(
      {
        name: 'Courier & Packaging',
        type: 'Expense',
        subGroup: 'Operating Expenses',
        isCashBank: false,
        active: true,
      },
      { requestId: 'coa-create-1' },
    );
    expect(createAcc.ok).toBe(true);
    if (!createAcc.ok) return;
    expect(createAcc.data.code).toBe('6-008');

    // Control account edit must fail
    const editControl = await service.upsertAccount(
      {
        code: '1100',
        name: 'Tampered AR',
        type: 'Asset',
        subGroup: 'Current Assets',
        isCashBank: false,
        active: true,
      },
      { requestId: 'coa-ctrl-edit' },
    );
    expect(editControl.ok).toBe(false);

    // Use 6-008 in CPV, verify delete fails afterwards while label rename succeeds
    const cpv = await service.postVoucher(
      {
        voucherType: 'CPV',
        date: businessDate,
        cashBankAccountCode: '1000',
        narration: 'Courier parcel',
        rows: [{ accountCode: '6-008', note: 'Parcel', debit: '500', credit: '0' }],
      },
      { requestId: 'cpv-use-6008' },
    );
    expect(cpv.ok).toBe(true);

    // Structural edits on existing accounts must fail while label rename succeeds
    const structuralEdit = await service.upsertAccount(
      {
        code: '6-008',
        name: 'Courier Tampered Type',
        type: 'Asset',
        subGroup: 'Current Assets',
        isCashBank: true,
        active: true,
      },
      { requestId: 'coa-struct-edit' },
    );
    expect(structuralEdit.ok).toBe(false);

    const renameUsed = await service.upsertAccount(
      {
        code: '6-008',
        name: 'Courier & Dispatch',
        type: 'Expense',
        subGroup: 'Operating Expenses',
        isCashBank: false,
        active: true,
      },
      { requestId: 'coa-rename-used' },
    );
    expect(renameUsed.ok).toBe(true);

    // Reconcile Stock Summary value == GL 1200 balance & P&L consistency
    const [accRes, jrnRes, stkRes] = await Promise.all([
      service.listAccounts(),
      service.listJournalEntries(),
      service.listProductStockSummaries(),
    ]);
    expect(accRes.ok && jrnRes.ok && stkRes.ok).toBe(true);
    if (accRes.ok && jrnRes.ok && stkRes.ok) {
      const invAccount = accRes.data.find((a) => a.code === '1200')!;
      const stockTotal = stkRes.data.reduce((s, r) => s + r.stockValuePaisa, 0);
      expect(stockTotal).toBe(invAccount.balancePaisa);

      const pnl = computeProfitAndLoss(accRes.data, jrnRes.data);
      expect(pnl.operatingExpenseLines.some((e) => e.code === '6-008' && e.amountPaisa === 500_00)).toBe(true);
    }
  });

  it('blocks restricted user from accounting voucher endpoints', async () => {
    await service.logout();
    const cashierLogin = await service.login({ username: 'cashier', password: 'demo123' });
    expect(cashierLogin.ok).toBe(true);

    const jvAttempt = await service.postVoucher(
      {
        voucherType: 'JV',
        date: businessDate,
        narration: 'Cashier forbidden JV',
        rows: [
          { accountCode: '6-001', note: 'Rent', debit: '100', credit: '0' },
          { accountCode: '1000', note: 'Cash', debit: '0', credit: '100' },
        ],
      },
      { requestId: 'cashier-jv-block' },
    );
    expect(jvAttempt.ok).toBe(false);
    if (!jvAttempt.ok) {
      expect(jvAttempt.error.code).toBe('FORBIDDEN');
    }
  });
});
