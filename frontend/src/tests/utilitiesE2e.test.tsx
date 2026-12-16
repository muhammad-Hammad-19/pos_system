import { beforeEach, describe, expect, it } from 'vitest';
import {
  computeBalanceSheet,
  computeProfitAndLoss,
  computeTrialBalance,
  getNextCalendarDate,
} from '@shared/index';
import { MockErpService } from '@/mocks/mockErpService';
import { seedTestSampleWorkspace } from './testFixtures';

describe('Batch F7 — Utilities, RBAC, Day End, Backup/Restore & Full E2E Flow', () => {
  let service: MockErpService;

  beforeEach(async () => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    await seedTestSampleWorkspace();
    service = new MockErpService();
    await service.getBootstrapState();
    const loginRes = await service.login({ username: 'owner', password: 'demo123' });
    expect(loginRes.ok).toBe(true);
  });

  it('enforces owner protection, user management, deactivation lock, and service-level RBAC', async () => {
    // 1. Owner cannot be modified, demoted, or have privileges reassigned
    const editOwner = await service.upsertUser(
      {
        id: 'owner',
        displayName: 'Tampered Owner',
        username: 'owner2',
        password: '',
        confirmPassword: '',
        active: false,
        linkedEmployeeId: '',
      },
      { requestId: 'u-owner-edit' },
    );
    expect(editOwner.ok).toBe(false);

    const privOwner = await service.saveUserPrivileges(
      { userId: 'owner', privileges: ['cashSale'] },
      { requestId: 'u-owner-priv' },
    );
    expect(privOwner.ok).toBe(false);

    // 2. Owner creates operator op1 linked to staff and sets limited privileges
    const empRes = await service.listEmployees();
    expect(empRes.ok).toBe(true);
    const empId = empRes.ok && empRes.data[0] ? empRes.data[0].id : '';

    const createOp = await service.upsertUser(
      {
        displayName: 'Counter Operator',
        username: 'op1',
        password: 'op1password',
        confirmPassword: 'op1password',
        active: true,
        linkedEmployeeId: empId,
      },
      { requestId: 'u-op1-create' },
    );
    expect(createOp.ok).toBe(true);
    if (!createOp.ok) return;
    expect(createOp.data.isProtectedOwner).toBe(false);

    // Attempt to assign protected admin route ('users') is silently excluded/stripped
    const setPriv = await service.saveUserPrivileges(
      { userId: createOp.data.id, privileges: ['cashSale', 'saleHistory', 'clientLedger', 'users'] },
      { requestId: 'u-op1-priv' },
    );
    expect(setPriv.ok).toBe(true);
    if (setPriv.ok) {
      expect(setPriv.data.privileges).toEqual(['cashSale', 'saleHistory', 'clientLedger']);
      expect(setPriv.data.privileges).not.toContain('users');
    }

    // Deactivate operator -> login blocked
    const deactivate = await service.upsertUser(
      {
        id: createOp.data.id,
        displayName: 'Counter Operator',
        username: 'op1',
        password: '',
        confirmPassword: '',
        active: false,
        linkedEmployeeId: empId,
      },
      { requestId: 'u-op1-deact' },
    );
    expect(deactivate.ok).toBe(true);
    await service.logout();

    const blockedLogin = await service.login({ username: 'op1', password: 'op1password' });
    expect(blockedLogin.ok).toBe(false);

    // Re-activate by owner with new password, then login as op1
    await service.login({ username: 'owner', password: 'demo123' });
    const reactivate = await service.upsertUser(
      {
        id: createOp.data.id,
        displayName: 'Counter Operator 1',
        username: 'op1',
        password: 'newop1pass',
        confirmPassword: 'newop1pass',
        active: true,
        linkedEmployeeId: empId,
      },
      { requestId: 'u-op1-react' },
    );
    expect(reactivate.ok).toBe(true);
    await service.logout();

    const opLogin = await service.login({ username: 'op1', password: 'newop1pass' });
    expect(opLogin.ok).toBe(true);

    // Service-level RBAC blocks unauthorized routes even when invoked directly
    const deniedUsers = await service.listUsers();
    expect(deniedUsers.ok).toBe(false);
    if (!deniedUsers.ok) expect(deniedUsers.error.code).toBe('FORBIDDEN');

    const deniedBackup = await service.createBackupSnapshot('Manual');
    expect(deniedBackup.ok).toBe(false);
    if (!deniedBackup.ok) expect(deniedBackup.error.code).toBe('FORBIDDEN');

    const deniedReset = await service.resetDemoWorkspace(
      { mode: 'transactions', confirmation: 'CLEAR' },
      { requestId: 'op-reset-deny' },
    );
    expect(deniedReset.ok).toBe(false);
    if (!deniedReset.ok) expect(deniedReset.error.code).toBe('FORBIDDEN');

    const deniedDayEnd = await service.closeBusinessDay(
      { businessDate: '2026-11-28', hasActiveDraft: false, createAutoBackup: false },
      { requestId: 'op-dayend-deny' },
    );
    expect(deniedDayEnd.ok).toBe(false);
    if (!deniedDayEnd.ok) expect(deniedDayEnd.error.code).toBe('FORBIDDEN');

    const prodRes = await service.listProducts();
    const supRes = await service.listContacts('supplier');
    const opSettingsRes = await service.getSettings();
    const openDate = opSettingsRes.ok ? opSettingsRes.data.businessDate : '2026-11-30';
    const prod = prodRes.ok ? prodRes.data[0]! : null;
    const sup = supRes.ok ? supRes.data[0]! : null;
    expect(prod && sup).toBeTruthy();

    // Operator without 'stockPurchase' privilege cannot post a purchase
    const deniedPurchase = await service.postPurchase(
      {
        contactId: sup!.id,
        supplierRef: 'DENY-PUR',
        date: openDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '0',
        note: '',
        items: [
          {
            productId: prod!.id,
            entryUnit: prod!.unit,
            paidQty: '1',
            bonusQty: '0',
            ratePerEnteredUnit: '500',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      },
      { requestId: 'op-pur-deny' },
    );
    expect(deniedPurchase.ok).toBe(false);
    if (!deniedPurchase.ok) expect(deniedPurchase.error.code).toBe('FORBIDDEN');
  });

  it('completes full Opening -> Purchase -> Sale -> Recovery -> Return -> Voucher -> Reconciliation -> Day End workflow', async () => {
    const [settingsRes, prodRes, cusRes, supRes] = await Promise.all([
      service.getSettings(),
      service.listProducts(),
      service.listContacts('customer'),
      service.listContacts('supplier'),
    ]);
    const businessDate = settingsRes.ok ? settingsRes.data.businessDate : '2026-11-28';
    const prod = prodRes.ok ? prodRes.data.find((p) => p.sku === 'BT-107')! : null;
    const cus = cusRes.ok ? cusRes.data.find((c) => !c.isSupplier)! : null;
    const sup = supRes.ok ? supRes.data.find((c) => !c.isCustomer)! : null;
    expect(prod && cus && sup).toBeTruthy();

    // 1. Opening Cash (on unused 1020 mobile wallet) & Opening Stock (on unstocked BT-107)
    const obCash = await service.postOpeningCash(
      { accountCode: '1020', amount: '25000', date: businessDate, note: 'OB JazzCash' },
      { requestId: 'e2e-ob-cash' },
    );
    const obStock = await service.postOpeningStock(
      { productId: prod!.id, qty: '10', cost: '500', date: businessDate, note: 'OB Stock' },
      { requestId: 'e2e-ob-stock' },
    );
    expect(obCash.ok && obStock.ok).toBe(true);

    // 2. Stock Purchase (10 @ 600, partial paid 2,000 via cash 1000)
    const purRes = await service.postPurchase(
      {
        contactId: sup!.id,
        supplierRef: 'E2E-SUP-01',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '2000',
        note: 'E2E purchase',
        items: [
          {
            productId: prod!.id,
            entryUnit: prod!.unit,
            paidQty: '10',
            bonusQty: '0',
            ratePerEnteredUnit: '600',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      },
      { requestId: 'e2e-pur-1' },
    );
    expect(purRes.ok).toBe(true);

    // 3. Credit Sale (6 @ 900 = 5,400, paid 2,400 via Cash -> 3,000 AR due)
    const saleRes = await service.postSale(
      {
        mode: 'credit',
        saleType: 'Retail',
        contactId: cus!.id,
        inlineCustomerName: '',
        inlineCustomerPhone: '',
        printName: '',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        tenderAmount: '2400',
        note: 'E2E credit sale',
        items: [
          {
            productId: prod!.id,
            entryUnit: prod!.unit,
            paidQty: '6',
            bonusQty: '0',
            ratePerEnteredUnit: '900',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      },
      { requestId: 'e2e-sale-1' },
    );
    expect(saleRes.ok).toBe(true);
    if (!saleRes.ok) return;

    // 4. Cash Recovery from Customer (1,500 on account, leaving 1,500 AR)
    const recRes = await service.postPaymentBatch(
      {
        routeKind: 'cashReceipt',
        date: businessDate,
        paymentAccountCode: '1000',
        rows: [
          {
            targetId: cus!.id,
            transactionType: 'sale',
            narration: 'E2E recovery',
            amount: '1500',
          },
        ],
      },
      { requestId: 'e2e-rec-1' },
    );
    expect(recRes.ok).toBe(true);

    // 5. Return 2 units (= 1,800): requires explicit refund account (blank 'account' rejected)
    const missingAcctRet = await service.postSaleReturn(
      {
        saleDocId: saleRes.data.id,
        reason: 'Damaged seal',
        disposition: 'resellable',
        refundMode: 'account',
        refundAccountCode: '',
        items: [{ lineIndex: 0, returnEntryQty: '2' }],
      },
      { requestId: 'e2e-ret-bad' },
    );
    expect(missingAcctRet.ok).toBe(false);

    // Explicit bank refund (clears 1,500 AR, refunds 300 from Bank 1010)
    const goodRet = await service.postSaleReturn(
      {
        saleDocId: saleRes.data.id,
        reason: 'Damaged seal',
        disposition: 'resellable',
        refundMode: 'account',
        refundAccountCode: '1010',
        items: [{ lineIndex: 0, returnEntryQty: '2' }],
      },
      { requestId: 'e2e-ret-ok' },
    );
    expect(goodRet.ok).toBe(true);

    // 6. CPV Voucher for shop expense (500)
    const cpvRes = await service.postVoucher(
      {
        voucherType: 'CPV',
        date: businessDate,
        cashBankAccountCode: '1000',
        narration: 'Packing tape & tea',
        rows: [{ accountCode: '6-004', note: 'Shop supplies', debit: '500', credit: '0' }],
      },
      { requestId: 'e2e-cpv-1' },
    );
    expect(cpvRes.ok).toBe(true);

    // 7. Full Accounting & Stock Reconciliation
    const [accRes, jrnRes, stkRes] = await Promise.all([
      service.listAccounts(),
      service.listJournalEntries(),
      service.listProductStockSummaries(),
    ]);
    expect(accRes.ok && jrnRes.ok && stkRes.ok).toBe(true);
    if (!accRes.ok || !jrnRes.ok || !stkRes.ok) return;

    const tb = computeTrialBalance(accRes.data, jrnRes.data, '2000-01-01', businessDate);
    const bs = computeBalanceSheet(accRes.data, jrnRes.data, '2000-01-01', businessDate);
    const pnl = computeProfitAndLoss(accRes.data, jrnRes.data, '2000-01-01', businessDate);
    expect(tb.isBalanced).toBe(true);
    expect(bs.isBalanced).toBe(true);
    expect(bs.balanceDifferencePaisa).toBe(0);
    expect(pnl.netSalesPaisa).toBe(360000);

    const invAcct = accRes.data.find((a) => a.code === '1200')!;
    const fifoTotal = stkRes.data.reduce((s, r) => s + r.stockValuePaisa, 0);
    expect(fifoTotal).toBe(invAcct.balancePaisa);

    // 8. Day End Guards & Close
    const stateBeforeClose = await service.getDayEndState();
    expect(stateBeforeClose.ok).toBe(true);
    if (stateBeforeClose.ok) {
      expect(stateBeforeClose.data.openDay.salesCount).toBeGreaterThanOrEqual(1);
      expect(stateBeforeClose.data.openDay.purchasesCount).toBeGreaterThanOrEqual(1);
    }

    // Cannot close while active draft exists on screen
    const draftBlockedClose = await service.closeBusinessDay(
      { businessDate, hasActiveDraft: true, createAutoBackup: true },
      { requestId: 'dayend-draft-block' },
    );
    expect(draftBlockedClose.ok).toBe(false);

    // Valid Day End close advances businessDate by 1 calendar day and saves auto Day End backup
    const closeOk = await service.closeBusinessDay(
      { businessDate, hasActiveDraft: false, createAutoBackup: true },
      { requestId: 'dayend-close-1' },
    );
    const expectedNextDate = getNextCalendarDate(businessDate);
    expect(closeOk.ok).toBe(true);
    if (!closeOk.ok) return;
    expect(closeOk.data.nextBusinessDate).toBe(expectedNextDate);
    expect(closeOk.data.backupCreated?.type).toBe('Day End');

    // Duplicate closing same closed date fails
    const dupClose = await service.closeBusinessDay(
      { businessDate, hasActiveDraft: false, createAutoBackup: false },
      { requestId: 'dayend-dup' },
    );
    expect(dupClose.ok).toBe(false);

    // Posting backdated voucher into closed date fails
    const closedDatePost = await service.postVoucher(
      {
        voucherType: 'CPV',
        date: businessDate,
        cashBankAccountCode: '1000',
        narration: 'Late entry into closed day',
        rows: [{ accountCode: '6-004', note: 'Late', debit: '100', credit: '0' }],
      },
      { requestId: 'closed-day-post' },
    );
    expect(closedDatePost.ok).toBe(false);

    // Posting into new open date succeeds
    const nextDatePost = await service.postVoucher(
      {
        voucherType: 'CPV',
        date: expectedNextDate,
        cashBankAccountCode: '1000',
        narration: 'Next open day expense',
        rows: [{ accountCode: '6-004', note: 'Day 2', debit: '150', credit: '0' }],
      },
      { requestId: 'next-day-post' },
    );
    expect(nextDatePost.ok).toBe(true);
  });

  it('validates backup integrity, creates safety copy on restore, rejects invalid/tax backups, and resets demo data cleanly', async () => {
    const settingsRes = await service.getSettings();
    const businessDate = settingsRes.ok ? settingsRes.data.businessDate : '2026-11-30';

    // 1. Create a manual backup snapshot at baseline + 1 custom JV
    const jvBase = await service.postVoucher(
      {
        voucherType: 'JV',
        date: businessDate,
        narration: 'Pre-backup capital injection',
        rows: [
          { accountCode: '1010', note: 'Bank', debit: '50000', credit: '0' },
          { accountCode: '3010', note: 'Capital adjustment', debit: '0', credit: '50000' },
        ],
      },
      { requestId: 'bak-jv-1' },
    );
    expect(jvBase.ok).toBe(true);

    const snap = await service.createBackupSnapshot('Manual', { requestId: 'bak-create-1' });
    expect(snap.ok).toBe(true);
    if (!snap.ok || !jvBase.ok) return;

    // 2. Post an extra JV after the backup
    const jvLater = await service.postVoucher(
      {
        voucherType: 'JV',
        date: businessDate,
        narration: 'Post-backup temporary voucher',
        rows: [
          { accountCode: '1010', note: 'Bank', debit: '1000', credit: '0' },
          { accountCode: '3010', note: 'Drawings adjustment', debit: '0', credit: '1000' },
        ],
      },
      { requestId: 'bak-jv-later' },
    );
    expect(jvLater.ok).toBe(true);
    if (!jvLater.ok) return;

    // 3. Tampered checksum backup must be rejected without damaging current workspace
    const parsed = JSON.parse(snap.data.jsonText);
    const tampered = JSON.stringify({ ...parsed, checksum: 'deadbeef'.repeat(8) });
    const badChecksum = await service.restoreBackupSnapshot(tampered, { requestId: 'bak-bad-sum' });
    expect(badChecksum.ok).toBe(false);

    // Malformed JSON must be rejected
    const badJson = await service.restoreBackupSnapshot('{not-valid-json', { requestId: 'bak-bad-json' });
    expect(badJson.ok).toBe(false);

    // Backup containing disallowed tax accounts must be rejected
    const taxObj = JSON.parse(snap.data.jsonText);
    taxObj.workspace.accounts.push({
      code: '1130',
      name: 'Input Tax',
      type: 'Asset',
      subGroup: 'Current Assets',
      isControl: false,
      isSystem: false,
      isCashBank: false,
      active: true,
      balancePaisa: 0,
    });
    const taxRejected = await service.restoreBackupSnapshot(JSON.stringify(taxObj), {
      requestId: 'bak-tax-reject',
    });
    expect(taxRejected.ok).toBe(false);

    // Confirm post-backup temporary voucher is still intact after rejected restores
    const jrnStillThere = await service.listJournalEntries();
    expect(jrnStillThere.ok).toBe(true);
    if (jrnStillThere.ok) {
      expect(jrnStillThere.data.some((j) => j.ref === jvLater.data.ref)).toBe(true);
    }

    // 4. Valid restore creates 'Before Restore' safety copy and reverts post-backup entry
    const restoreOk = await service.restoreBackupSnapshot(snap.data.jsonText, {
      requestId: 'bak-restore-ok',
    });
    expect(restoreOk.ok).toBe(true);
    if (restoreOk.ok) {
      expect(restoreOk.data.safetyBackup.type).toBe('Before Restore');
    }

    const jrnAfterRestore = await service.listJournalEntries();
    expect(jrnAfterRestore.ok).toBe(true);
    if (jrnAfterRestore.ok) {
      expect(jrnAfterRestore.data.some((j) => j.ref === jvBase.data.ref)).toBe(true);
      expect(jrnAfterRestore.data.some((j) => j.ref === jvLater.data.ref)).toBe(false);
    }

    const hist = await service.listBackupHistory();
    expect(hist.ok).toBe(true);
    if (hist.ok) {
      expect(hist.data.some((b) => b.type === 'Before Restore')).toBe(true);
    }

    // 5. Reset transactions keeping masters
    const resetTx = await service.resetDemoWorkspace(
      { mode: 'transactions', confirmation: 'CLEAR' },
      { requestId: 'reset-tx-1' },
    );
    expect(resetTx.ok).toBe(true);

    const [afterResetJrn, afterResetProds] = await Promise.all([
      service.listJournalEntries(),
      service.listProducts(),
    ]);
    expect(afterResetJrn.ok && afterResetProds.ok).toBe(true);
    if (afterResetJrn.ok && afterResetProds.ok) {
      expect(afterResetJrn.data).toHaveLength(0);
      expect(afterResetProds.data.length).toBeGreaterThan(0);
    }

    // Full sample data reset restores seeded sample baseline
    const resetAll = await service.resetDemoWorkspace(
      { mode: 'all', confirmation: 'CLEAR' },
      { requestId: 'reset-all-1' },
    );
    expect(resetAll.ok).toBe(true);
  });

  it('enforces Day End counted cash, shortage/excess variance reason, duplicate close & closed-date lock', async () => {
    const dayState = await service.getDayEndState();
    expect(dayState.ok).toBe(true);
    if (!dayState.ok) return;

    const day1 = dayState.data.openDay.businessDate;
    const expectedCash =
      dayState.data.openDay.accounts.find((a) => a.accountCode === '1000')?.closingPaisa ?? 0;

    // 1. Shortage without reason must fail
    const shortageNoReason = await service.closeBusinessDay(
      {
        businessDate: day1,
        hasActiveDraft: false,
        createAutoBackup: false,
        actualCashPaisa: Math.max(0, expectedCash - 500_00),
      },
      { requestId: 'dayend-shortage-noreason' },
    );
    expect(shortageNoReason.ok).toBe(false);
    if (!shortageNoReason.ok) {
      expect(shortageNoReason.error.message).toBe('utilities.cashVarianceReasonRequired');
    }

    // 2. Shortage with reason succeeds and creates no adjustment journal
    const jrnBefore = await service.listJournalEntries();
    const jrnCountBefore = jrnBefore.ok ? jrnBefore.data.length : 0;

    const shortageOk = await service.closeBusinessDay(
      {
        businessDate: day1,
        hasActiveDraft: false,
        createAutoBackup: false,
        actualCashPaisa: Math.max(0, expectedCash - 500_00),
        varianceReason: 'Counter shortage verified',
      },
      { requestId: 'dayend-shortage-ok' },
    );
    expect(shortageOk.ok).toBe(true);
    if (!shortageOk.ok) return;
    expect(shortageOk.data.closedRecord.expectedCashPaisa).toBe(expectedCash);
    expect(shortageOk.data.closedRecord.variancePaisa).toBe(
      Math.max(0, expectedCash - 500_00) - expectedCash,
    );
    expect(shortageOk.data.closedRecord.varianceReason).toBe('Counter shortage verified');

    const jrnAfter = await service.listJournalEntries();
    expect(jrnAfter.ok && jrnAfter.data.length === jrnCountBefore).toBe(true);

    // 3. Duplicate close of day1 fails
    const dupClose = await service.closeBusinessDay(
      {
        businessDate: day1,
        hasActiveDraft: false,
        createAutoBackup: false,
        actualCashPaisa: expectedCash,
      },
      { requestId: 'dayend-dup-1' },
    );
    expect(dupClose.ok).toBe(false);

    // 4. Posting on closed day1 fails
    const closedPost = await service.postVoucher(
      {
        voucherType: 'CPV',
        date: day1,
        cashBankAccountCode: '1000',
        narration: 'Closed date post',
        rows: [{ accountCode: '6-001', note: 'Rent', debit: '100', credit: '0' }],
      },
      { requestId: 'dayend-closed-post' },
    );
    expect(closedPost.ok).toBe(false);

    // 5. Day 2: Excess with reason succeeds, then Day 3: Zero variance succeeds
    const day2State = await service.getDayEndState();
    expect(day2State.ok).toBe(true);
    if (!day2State.ok) return;
    const day2 = day2State.data.openDay.businessDate;
    const day2Expected =
      day2State.data.openDay.accounts.find((a) => a.accountCode === '1000')?.closingPaisa ?? 0;

    const excessOk = await service.closeBusinessDay(
      {
        businessDate: day2,
        hasActiveDraft: false,
        createAutoBackup: false,
        actualCashPaisa: day2Expected + 250_00,
        varianceReason: 'Extra float found',
      },
      { requestId: 'dayend-excess-ok' },
    );
    expect(excessOk.ok).toBe(true);
    if (excessOk.ok) {
      expect(excessOk.data.closedRecord.variancePaisa).toBe(250_00);
    }

    const day3State = await service.getDayEndState();
    expect(day3State.ok).toBe(true);
    if (!day3State.ok) return;
    const day3 = day3State.data.openDay.businessDate;
    const day3Expected =
      day3State.data.openDay.accounts.find((a) => a.accountCode === '1000')?.closingPaisa ?? 0;

    const zeroOk = await service.closeBusinessDay(
      {
        businessDate: day3,
        hasActiveDraft: false,
        createAutoBackup: false,
        actualCashPaisa: day3Expected,
      },
      { requestId: 'dayend-zero-ok' },
    );
    expect(zeroOk.ok).toBe(true);
    if (zeroOk.ok) {
      expect(zeroOk.data.closedRecord.variancePaisa).toBe(0);
    }
  });
});
