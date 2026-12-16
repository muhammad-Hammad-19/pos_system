import { describe, expect, it, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  computeBalanceSheet,
  computeContactPositionAtDate,
  computeProfitAndLoss,
  computeTrialBalance,
  toMinorUnits,
} from '@shared/index';
import { erpService } from '@/services/erpService';
import {
  clearMemoryDemoFallback,
  migrateWorkspaceRecord,
} from '@/mocks/demoDb';
import { createSampleTestWorkspaceRecord, seedTestSampleWorkspace } from './testFixtures';
import { createRequestId } from '@/lib/utils';
import { MemoryRouter } from 'react-router-dom';
import { ContactLedgersReportPage } from '@/features/reports/ContactLedgersReportPage';
import { BalancesReportPage } from '@/features/reports/BalancesReportPage';

async function loginAsOwnerCleanSlate() {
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
  return resetRes.data.settings.businessDate;
}

describe('Independent Accounting Reconciliation & Dual-Role Party Acceptance Audit', () => {
  beforeEach(() => {
    clearMemoryDemoFallback();
  });

  it('reconciles Opening Cash, Credit Purchase, Credit Sale, Recovery, Returns & Financial Statements to zero diff', async () => {
    const businessDate = await loginAsOwnerCleanSlate();

    const [supRes, cusRes, prodRes] = await Promise.all([
      erpService.listContacts('supplier'),
      erpService.listContacts('customer'),
      erpService.listProducts(),
    ]);
    expect(supRes.ok && cusRes.ok && prodRes.ok).toBe(true);
    if (!supRes.ok || !cusRes.ok || !prodRes.ok) return;

    const supplier = supRes.data.find((c) => !c.isCustomer)!;
    const customer = cusRes.data.find((c) => !c.isSupplier)!;
    const product = prodRes.data.find((p) => p.sku === 'BT-107') ?? prodRes.data[0]!;

    // 1. Opening cash = Rs. 10,000
    const openCashRes = await erpService.postOpeningCash(
      { accountCode: '1000', amount: '10000', date: businessDate, note: 'Opening Cash Capital' },
      { requestId: createRequestId() },
    );
    expect(openCashRes.ok).toBe(true);

    // 2. Credit purchase of 10 units @ Rs. 100 = Rs. 1,000 (0 paid)
    const purRes = await erpService.postPurchase(
      {
        contactId: supplier.id,
        supplierRef: 'BILL-REC-1',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '0',
        note: 'Credit stock purchase',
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
    expect(purRes.ok).toBe(true);
    if (!purRes.ok) return;

    // 3. Credit sale of 4 units @ Rs. 150 = Rs. 600 with Rs. 200 paid (Rs. 400 due)
    const saleRes = await erpService.postSale(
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
        tenderAmount: '200',
        note: 'Partial credit sale',
        items: [
          {
            productId: product.id,
            entryUnit: product.unit,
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

    // 4. Customer recovery Rs. 100
    const recRes = await erpService.postPaymentBatch(
      {
        routeKind: 'cashReceipt',
        date: businessDate,
        paymentAccountCode: '1000',
        rows: [
          {
            targetId: customer.id,
            transactionType: 'sale',
            narration: 'Recovery on account',
            amount: '100',
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(recRes.ok).toBe(true);

    // 5. Sale return of 1 unit @ Rs. 150 adjusted against remaining AR (Rs. 300 -> Rs. 150)
    const sRetRes = await erpService.postSaleReturn(
      {
        saleDocId: saleRes.data.id,
        reason: 'Customer returned 1 unit',
        disposition: 'resellable',
        refundMode: 'credit_only',
        refundAccountCode: '',
        items: [{ lineIndex: 0, returnEntryQty: '1' }],
      },
      { requestId: createRequestId() },
    );
    expect(sRetRes.ok).toBe(true);

    // 6. Supplier payment of Rs. 400 from Cash
    const supPayRes = await erpService.postPaymentBatch(
      {
        routeKind: 'cashPayment',
        date: businessDate,
        paymentAccountCode: '1000',
        rows: [
          {
            targetId: supplier.id,
            transactionType: 'purchase',
            narration: 'Partial supplier payment',
            amount: '400',
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(supPayRes.ok).toBe(true);

    // 7. Purchase return of 2 units @ Rs. 100 = Rs. 200 adjusted against AP (Rs. 600 -> Rs. 400)
    const pRetRes = await erpService.postPurchaseReturn(
      {
        purchaseDocId: purRes.data.id,
        reason: 'Returned 2 excess units',
        refundMode: 'credit_only',
        refundAccountCode: '',
        items: [{ lineIndex: 0, returnEntryQty: '2' }],
      },
      { requestId: createRequestId() },
    );
    expect(pRetRes.ok).toBe(true);

    // Inspect resulting ledger, FIFO stock, Trial Balance, P&L, and Balance Sheet
    const [accRes, jrnRes, stockRes, sideBalRes] = await Promise.all([
      erpService.listAccounts(),
      erpService.listJournalEntries(),
      erpService.listProductStockSummaries(),
      erpService.getContactSideBalances(),
    ]);
    expect(accRes.ok && jrnRes.ok && stockRes.ok && sideBalRes.ok).toBe(true);
    if (!accRes.ok || !jrnRes.ok || !stockRes.ok || !sideBalRes.ok) return;

    const prodStock = stockRes.data.find((s) => s.productId === product.id)!;
    expect(Number(prodStock.onHandQty)).toBe(5);
    expect(prodStock.stockValuePaisa).toBe(toMinorUnits(500));

    const cashBal = accRes.data.find((a) => a.code === '1000')!.balancePaisa;
    const arBal = accRes.data.find((a) => a.code === '1100')!.balancePaisa;
    const invBal = accRes.data.find((a) => a.code === '1200')!.balancePaisa;
    const apBal = accRes.data.find((a) => a.code === '2000')!.balancePaisa;
    expect(cashBal).toBe(toMinorUnits(9900));
    expect(arBal).toBe(toMinorUnits(150));
    expect(invBal).toBe(toMinorUnits(500));
    expect(apBal).toBe(-toMinorUnits(400));

    const cusBal = sideBalRes.data.find((b) => b.contactId === customer.id)!;
    const supBal = sideBalRes.data.find((b) => b.contactId === supplier.id)!;
    expect(cusBal.receivableArPaisa).toBe(toMinorUnits(150));
    expect(cusBal.payableApPaisa).toBe(0);
    expect(supBal.payableApPaisa).toBe(toMinorUnits(400));
    expect(supBal.receivableArPaisa).toBe(0);

    const tb = computeTrialBalance(accRes.data, jrnRes.data, businessDate, businessDate);
    expect(tb.isBalanced).toBe(true);
    expect(tb.totals.closingDrPaisa).toBe(tb.totals.closingCrPaisa);

    const pnl = computeProfitAndLoss(accRes.data, jrnRes.data, businessDate, businessDate);
    expect(pnl.netSalesPaisa).toBe(toMinorUnits(450));
    expect(pnl.cogsPaisa).toBe(toMinorUnits(300));
    expect(pnl.grossProfitPaisa).toBe(toMinorUnits(150));
    expect(pnl.netProfitPaisa).toBe(toMinorUnits(150));

    const bs = computeBalanceSheet(accRes.data, jrnRes.data, businessDate, businessDate);
    expect(bs.totalAssetsPaisa).toBe(toMinorUnits(10550));
    expect(bs.totalLiabilitiesPaisa).toBe(toMinorUnits(400));
    expect(bs.totalEquityIncludingProfitPaisa).toBe(toMinorUnits(10150));
    expect(bs.balanceDifferencePaisa).toBe(0);
    expect(bs.isBalanced).toBe(true);

    // 8. Bank Paid Sale (requires full settlement) + Bank Expense Payment + Day End + Historical filter
    const bankPartialFail = await erpService.postSale(
      {
        mode: 'cash',
        saleType: 'Retail',
        contactId: '',
        inlineCustomerName: '',
        inlineCustomerPhone: '',
        printName: 'Walk-in Bank',
        date: businessDate,
        paymentAccountCode: '1010',
        billDiscountPct: '0',
        charges: '0',
        tenderAmount: '100',
        note: 'Should fail partial paid sale',
        items: [
          {
            productId: product.id,
            entryUnit: product.unit,
            paidQty: '1',
            bonusQty: '0',
            ratePerEnteredUnit: '150',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(bankPartialFail.ok).toBe(false);

    const bankPaidSale = await erpService.postSale(
      {
        mode: 'cash',
        saleType: 'Retail',
        contactId: '',
        inlineCustomerName: '',
        inlineCustomerPhone: '',
        printName: 'Walk-in Bank',
        date: businessDate,
        paymentAccountCode: '1010',
        billDiscountPct: '0',
        charges: '0',
        tenderAmount: '150',
        note: 'Paid sale via bank',
        items: [
          {
            productId: product.id,
            entryUnit: product.unit,
            paidQty: '1',
            bonusQty: '0',
            ratePerEnteredUnit: '150',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(bankPaidSale.ok).toBe(true);

    const bankExpense = await erpService.postPaymentBatch(
      {
        routeKind: 'expenses',
        date: businessDate,
        paymentAccountCode: '1010',
        rows: [
          {
            targetId: '6-002',
            transactionType: 'expense',
            narration: 'Internet & electricity bank transfer',
            amount: '50',
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(bankExpense.ok).toBe(true);

    // Day End closes businessDate without posting synthetic duplicate P&L journals
    const dayEndRes = await erpService.closeBusinessDay(
      { businessDate, hasActiveDraft: false, createAutoBackup: false },
      { requestId: createRequestId() },
    );
    expect(dayEndRes.ok).toBe(true);
    if (!dayEndRes.ok) return;

    const nextDate = dayEndRes.data.nextBusinessDate;
    // Closed date rejects new entries
    const lockedRes = await erpService.postPaymentBatch(
      {
        routeKind: 'expenses',
        date: businessDate,
        paymentAccountCode: '1000',
        rows: [{ targetId: '6-001', transactionType: 'expense', narration: 'Late', amount: '10' }],
      },
      { requestId: createRequestId() },
    );
    expect(lockedRes.ok).toBe(false);

    // Post expense on next business date and confirm historical BS as-of businessDate stays unchanged
    const nextDayExpense = await erpService.postPaymentBatch(
      {
        routeKind: 'expenses',
        date: nextDate,
        paymentAccountCode: '1000',
        rows: [{ targetId: '6-001', transactionType: 'expense', narration: 'Next day rent', amount: '200' }],
      },
      { requestId: createRequestId() },
    );
    expect(nextDayExpense.ok).toBe(true);

    const [accAfter, jrnAfter] = await Promise.all([
      erpService.listAccounts(),
      erpService.listJournalEntries(),
    ]);
    expect(accAfter.ok && jrnAfter.ok).toBe(true);
    if (!accAfter.ok || !jrnAfter.ok) return;

    const bsHistorical = computeBalanceSheet(accAfter.data, jrnAfter.data, businessDate, businessDate);
    expect(bsHistorical.netProfitPaisa).toBe(toMinorUnits(150));
    expect(bsHistorical.balanceDifferencePaisa).toBe(0);

    const bsCurrent = computeBalanceSheet(accAfter.data, jrnAfter.data, nextDate, nextDate);
    expect(bsCurrent.priorProfitPaisa).toBe(toMinorUnits(150));
    expect(bsCurrent.periodProfitPaisa).toBe(toMinorUnits(-200));
    expect(bsCurrent.netProfitPaisa).toBe(toMinorUnits(-50));
    expect(bsCurrent.balanceDifferencePaisa).toBe(0);
    expect(bsCurrent.isBalanced).toBe(true);
  });

  it('enforces dual-role Party Receipt vs Party Payment separation, explicit set-off, duplicate phone guard, and safe RBAC migration', async () => {
    const businessDate = await loginAsOwnerCleanSlate();

    // Verify duplicate phone detection prevents creating duplicate contact IDs:
    // (a) phone already holding customer capability is rejected as duplicate
    const dupSameRole = await erpService.upsertContact(
      {
        roleView: 'customer',
        name: 'Ahmed Duplicate Check',
        nameUr: '',
        phone: '+923001234567', // normalizes to existing Party 03001234567
        address: 'Karachi',
        email: '',
        confirmDualRole: false,
      },
      { requestId: createRequestId() },
    );
    expect(dupSameRole.ok).toBe(false);

    // (b) phone belonging to supplier-only contact prompts explicit dual-role Party upgrade confirmation
    const dupRes = await erpService.upsertContact(
      {
        roleView: 'customer',
        name: 'Khan Metal Customer Check',
        nameUr: '',
        phone: '+923211234567', // normalizes to existing supplier 03211234567
        address: 'Lahore',
        email: '',
        confirmDualRole: false,
      },
      { requestId: createRequestId() },
    );
    expect(dupRes.ok).toBe(true);
    if (dupRes.ok) {
      expect(dupRes.data.status).toBe('needs_dual_role_confirmation');
    }

    const accOpenRes = await erpService.postOpeningCash(
      { accountCode: '1000', amount: '50000', date: businessDate, note: 'Party Test Cash' },
      { requestId: createRequestId() },
    );
    const bankOpenRes = await erpService.postOpeningCash(
      { accountCode: '1010', amount: '20000', date: businessDate, note: 'Party Test Bank' },
      { requestId: createRequestId() },
    );
    const [prodRes, partyListRes, cusListRes] = await Promise.all([
      erpService.listProducts(),
      erpService.listContacts('party'),
      erpService.listContacts('customer'),
    ]);
    expect(accOpenRes.ok && bankOpenRes.ok && prodRes.ok && partyListRes.ok && cusListRes.ok).toBe(true);
    if (!prodRes.ok || !partyListRes.ok || !cusListRes.ok) return;

    const product = prodRes.data[0]!;
    const party = partyListRes.data[0]!;
    const customerOnly = cusListRes.data.find((c) => !c.isSupplier)!;

    // Post Purchase Rs. 500 + Purchase Rs. 250 from dual-role Party -> AP = Rs. 750
    await erpService.postPurchase(
      {
        contactId: party.id,
        supplierRef: 'P-1',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '0',
        note: 'Pur 1',
        items: [{ productId: product.id, entryUnit: product.unit, paidQty: '5', bonusQty: '0', ratePerEnteredUnit: '100', discountPct: '0', discountAmount: '0' }],
      },
      { requestId: createRequestId() },
    );
    await erpService.postPurchase(
      {
        contactId: party.id,
        supplierRef: 'P-2',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '0',
        note: 'Pur 2',
        items: [{ productId: product.id, entryUnit: product.unit, paidQty: '5', bonusQty: '0', ratePerEnteredUnit: '50', discountPct: '0', discountAmount: '0' }],
      },
      { requestId: createRequestId() },
    );

    // Post Credit Sales Rs. 400 + Rs. 300 to same dual-role Party -> AR = Rs. 700 (no auto-netting)
    await erpService.postSale(
      {
        mode: 'credit',
        saleType: 'Retail',
        contactId: party.id,
        inlineCustomerName: '',
        inlineCustomerPhone: '',
        printName: '',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        tenderAmount: '0',
        note: 'Sale 1',
        items: [{ productId: product.id, entryUnit: product.unit, paidQty: '2', bonusQty: '0', ratePerEnteredUnit: '200', discountPct: '0', discountAmount: '0' }],
      },
      { requestId: createRequestId() },
    );
    await erpService.postSale(
      {
        mode: 'credit',
        saleType: 'Retail',
        contactId: party.id,
        inlineCustomerName: '',
        inlineCustomerPhone: '',
        printName: '',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        tenderAmount: '0',
        note: 'Sale 2',
        items: [{ productId: product.id, entryUnit: product.unit, paidQty: '2', bonusQty: '0', ratePerEnteredUnit: '150', discountPct: '0', discountAmount: '0' }],
      },
      { requestId: createRequestId() },
    );

    // Verify no silent netting occurred: both AR=700 and AP=750 remain gross
    const balBefore = await erpService.getContactSideBalances(party.id);
    expect(balBefore.ok).toBe(true);
    if (balBefore.ok) {
      expect(balBefore.data[0]!.receivableArPaisa).toBe(toMinorUnits(700));
      expect(balBefore.data[0]!.payableApPaisa).toBe(toMinorUnits(750));
    }

    // Route separation validation: partyReceipt rejects non-party and supplier-side 'purchase'
    const wrongTarget = await erpService.postPaymentBatch(
      {
        routeKind: 'partyReceipt',
        date: businessDate,
        paymentAccountCode: '1000',
        rows: [{ targetId: customerOnly.id, transactionType: 'sale', narration: 'Bad', amount: '10' }],
      },
      { requestId: createRequestId() },
    );
    expect(wrongTarget.ok).toBe(false);

    const wrongTypeReceipt = await erpService.postPaymentBatch(
      {
        routeKind: 'partyReceipt',
        date: businessDate,
        paymentAccountCode: '1000',
        rows: [{ targetId: party.id, transactionType: 'purchase', narration: 'Wrong side', amount: '50' }],
      },
      { requestId: createRequestId() },
    );
    expect(wrongTypeReceipt.ok).toBe(false);

    // Receipt From Party: oldest-first AR recovery Rs. 450 + Client Advance Rs. 100
    const idemId = createRequestId();
    const partyRcptRes = await erpService.postPaymentBatch(
      {
        routeKind: 'partyReceipt',
        date: businessDate,
        paymentAccountCode: '1000',
        rows: [
          { targetId: party.id, transactionType: 'sale', narration: 'Oldest-first AR recovery', amount: '450' },
          { targetId: party.id, transactionType: 'clientAdvance', narration: 'Customer side advance', amount: '100' },
        ],
      },
      { requestId: idemId },
    );
    expect(partyRcptRes.ok).toBe(true);

    // Duplicate idempotent replay returns cached without double-posting
    const replayRes = await erpService.postPaymentBatch(
      {
        routeKind: 'partyReceipt',
        date: businessDate,
        paymentAccountCode: '1000',
        rows: [
          { targetId: party.id, transactionType: 'sale', narration: 'Oldest-first AR recovery', amount: '450' },
          { targetId: party.id, transactionType: 'clientAdvance', narration: 'Customer side advance', amount: '100' },
        ],
      },
      { requestId: idemId },
    );
    expect(replayRes.ok).toBe(true);

    // Payment To Party: oldest-first AP payment Rs. 300 + Supplier Advance Rs. 80 + Client Advance Refund Rs. 40
    const partyPayRes = await erpService.postPaymentBatch(
      {
        routeKind: 'partyPayment',
        date: businessDate,
        paymentAccountCode: '1010',
        rows: [
          { targetId: party.id, transactionType: 'purchase', narration: 'AP oldest-first pay', amount: '300' },
          { targetId: party.id, transactionType: 'supplierAdvance', narration: 'Supplier advance', amount: '80' },
          { targetId: party.id, transactionType: 'clientRefund', narration: 'Refund client adv', amount: '40' },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(partyPayRes.ok).toBe(true);

    // Explicit Party Set-off Rs. 200 (against AR 250 vs AP 450 -> AR 50, AP 250)
    const setoffRes = await erpService.postPartySetoff(
      { contactId: party.id, date: businessDate, amount: '200', note: 'Agreed mutual set-off' },
      { requestId: createRequestId() },
    );
    expect(setoffRes.ok).toBe(true);

    // History segregation: partyReceipt lists receipt entries + OFF-, partyPayment lists payment entries + OFF-
    const [rcptHist, payHist, balAfter, accRes, jrnRes] = await Promise.all([
      erpService.listPaymentJournals('partyReceipt'),
      erpService.listPaymentJournals('partyPayment'),
      erpService.getContactSideBalances(party.id),
      erpService.listAccounts(),
      erpService.listJournalEntries(),
    ]);
    expect(rcptHist.ok && payHist.ok && balAfter.ok && accRes.ok && jrnRes.ok).toBe(true);
    if (!rcptHist.ok || !payHist.ok || !balAfter.ok || !accRes.ok || !jrnRes.ok) return;

    expect(rcptHist.data.some((j) => j.desc.includes('Oldest-first AR recovery'))).toBe(true);
    expect(rcptHist.data.some((j) => j.desc.includes('AP oldest-first pay'))).toBe(false);
    expect(payHist.data.some((j) => j.desc.includes('AP oldest-first pay'))).toBe(true);
    expect(payHist.data.some((j) => j.desc.includes('Oldest-first AR recovery'))).toBe(false);
    expect(rcptHist.data.some((j) => j.ref.startsWith('OFF-'))).toBe(true);

    expect(balAfter.data[0]!.receivableArPaisa).toBe(toMinorUnits(50));
    expect(balAfter.data[0]!.payableApPaisa).toBe(toMinorUnits(250));
    expect(balAfter.data[0]!.customerAdvancePaisa).toBe(toMinorUnits(60));
    expect(balAfter.data[0]!.supplierAdvancePaisa).toBe(toMinorUnits(80));

    const tb = computeTrialBalance(accRes.data, jrnRes.data, businessDate, businessDate);
    const bs = computeBalanceSheet(accRes.data, jrnRes.data, businessDate, businessDate);
    expect(tb.isBalanced).toBe(true);
    expect(bs.isBalanced).toBe(true);
    expect(bs.balanceDifferencePaisa).toBe(0);

    // Backup export + restore preserves balances & v6 schema
    const snap = await erpService.createBackupSnapshot('Manual', { requestId: createRequestId() });
    expect(snap.ok).toBe(true);
    if (snap.ok) {
      expect(snap.data.meta).not.toBeNull();
      const rest = await erpService.restoreBackup(
        { kind: 'history', backupId: snap.data.meta!.id },
        { requestId: createRequestId() },
      );
      expect(rest.ok).toBe(true);
      if (rest.ok) {
        expect(rest.data.restoredSchemaVersion).toBe(6);
      }
    }

    // Legacy privilege migration: only users holding 'partyPay' migrate to ['partyReceipt', 'partyPayment']
    const legacyWorkspace = createSampleTestWorkspaceRecord();
    legacyWorkspace.schemaVersion = 5;
    legacyWorkspace.users.push(
      {
        id: 'usr_party_legacy',
        username: 'partystaff',
        displayName: 'Party Clerk',
        isProtectedOwner: false,
        active: true,
        privileges: ['cashSale', 'partyPay' as unknown as never],
        passwordSalt: 's1',
        passwordHash: 'h1',
      },
      {
        id: 'usr_limited_legacy',
        username: 'limited',
        displayName: 'Limited Clerk',
        isProtectedOwner: false,
        active: true,
        privileges: ['cashSale'],
        passwordSalt: 's2',
        passwordHash: 'h2',
      },
    );
    const migrated = migrateWorkspaceRecord(legacyWorkspace)!;
    expect(migrated).not.toBeNull();
    expect(migrated.schemaVersion).toBe(6);
    const partyClerk = migrated.users.find((u) => u.id === 'usr_party_legacy')!;
    const limitedClerk = migrated.users.find((u) => u.id === 'usr_limited_legacy')!;
    expect(partyClerk.privileges).toEqual(['cashSale', 'partyReceipt', 'partyPayment']);
    expect(limitedClerk.privileges).toEqual(['cashSale']);
  });

  it('reconciles Customer Opening Payable (2010) and Opening Receivable (1100) across Customer Ledger, Customer Balances, TB, P&L, and BS', async () => {
    const businessDate = await loginAsOwnerCleanSlate();

    // Create two fresh customers: Ahmed Customer (Opening Payable 3,000) & Bilal Customer (Opening Receivable 2,500)
    const ahmedRes = await erpService.upsertContact(
      {
        name: 'Ahmed Customer',
        nameUr: '',
        phone: '0300-4440004',
        address: 'Lahore',
        email: '',
        roleView: 'customer',
      },
      { requestId: createRequestId() },
    );
    const bilalRes = await erpService.upsertContact(
      {
        name: 'Bilal Customer',
        nameUr: '',
        phone: '0300-4440005',
        address: 'Karachi',
        email: '',
        roleView: 'customer',
      },
      { requestId: createRequestId() },
    );
    expect(ahmedRes.ok && bilalRes.ok).toBe(true);
    if (!ahmedRes.ok || !bilalRes.ok) return;
    expect(ahmedRes.data.status).toBe('saved');
    expect(bilalRes.data.status).toBe('saved');
    if (ahmedRes.data.status !== 'saved' || bilalRes.data.status !== 'saved') return;
    const ahmedId = ahmedRes.data.contact.id;
    const bilalId = bilalRes.data.contact.id;

    // Post Customer Opening Payable = PKR 3,000 for Ahmed Customer
    const openPayRes = await erpService.postOpeningContact(
      {
        contactId: ahmedId,
        receivable: '0',
        payable: '3000',
        date: businessDate,
        note: 'Advance credit from prior system',
      },
      'customer',
      { requestId: createRequestId() },
    );
    expect(openPayRes.ok).toBe(true);
    if (!openPayRes.ok) return;
    expect(openPayRes.data).toHaveLength(1);
    const openPayJournal = openPayRes.data[0]!;
    expect(openPayJournal.ref).toMatch(/^OB-\d{4}-CR$/);
    expect(openPayJournal.lines).toEqual([
      { accountCode: '3000', debitPaisa: toMinorUnits(3000), creditPaisa: 0 },
      { accountCode: '2010', debitPaisa: 0, creditPaisa: toMinorUnits(3000) },
    ]);

    // Duplicate opening must be blocked
    const dupPayRes = await erpService.postOpeningContact(
      {
        contactId: ahmedId,
        receivable: '0',
        payable: '100',
        date: businessDate,
        note: 'Dup',
      },
      'customer',
      { requestId: createRequestId() },
    );
    expect(dupPayRes.ok).toBe(false);

    // Post Customer Opening Receivable = PKR 2,500 for Bilal Customer
    const openRecRes = await erpService.postOpeningContact(
      {
        contactId: bilalId,
        receivable: '2500',
        payable: '0',
        date: businessDate,
        note: 'Prior unpaid invoice',
      },
      'customer',
      { requestId: createRequestId() },
    );
    expect(openRecRes.ok).toBe(true);
    if (!openRecRes.ok) return;
    expect(openRecRes.data).toHaveLength(1);
    expect(openRecRes.data[0]!.lines).toEqual([
      { accountCode: '1100', debitPaisa: toMinorUnits(2500), creditPaisa: 0 },
      { accountCode: '3000', debitPaisa: 0, creditPaisa: toMinorUnits(2500) },
    ]);

    // Verify customer was NOT promoted to supplier
    const contactsRes = await erpService.listContacts();
    expect(contactsRes.ok).toBe(true);
    if (contactsRes.ok) {
      const ahmed = contactsRes.data.find((c) => c.id === ahmedId)!;
      expect(ahmed.isCustomer).toBe(true);
      expect(ahmed.isSupplier).toBe(false);
    }

    // Verify accounting & position calculations
    const [accRes, jrnRes] = await Promise.all([
      erpService.listAccounts(),
      erpService.listJournalEntries(),
    ]);
    expect(accRes.ok && jrnRes.ok).toBe(true);
    if (!accRes.ok || !jrnRes.ok) return;

    const ahmedPos = computeContactPositionAtDate(ahmedId, jrnRes.data, businessDate, 'client');
    expect(ahmedPos.receivablePaisa).toBe(0);
    expect(ahmedPos.payablePaisa).toBe(toMinorUnits(3000));
    expect(ahmedPos.netPositionPaisa).toBe(-toMinorUnits(3000));

    const bilalPos = computeContactPositionAtDate(bilalId, jrnRes.data, businessDate, 'client');
    expect(bilalPos.receivablePaisa).toBe(toMinorUnits(2500));
    expect(bilalPos.payablePaisa).toBe(0);
    expect(bilalPos.netPositionPaisa).toBe(toMinorUnits(2500));

    // P&L, Cash, Trial Balance & Balance Sheet reconciliation
    const pnl = computeProfitAndLoss(accRes.data, jrnRes.data, businessDate, businessDate);
    expect(pnl.netSalesPaisa).toBe(0);
    expect(pnl.netProfitPaisa).toBe(0);

    const tb = computeTrialBalance(accRes.data, jrnRes.data, businessDate, businessDate);
    expect(tb.isBalanced).toBe(true);
    expect(tb.totals.closingDrPaisa).toBe(tb.totals.closingCrPaisa);

    const bs = computeBalanceSheet(accRes.data, jrnRes.data, businessDate, businessDate);
    expect(bs.balanceDifferencePaisa).toBe(0);
    expect(bs.isBalanced).toBe(true);

    // Render Customer Ledger (/reports/customer-ledger) and verify Ahmed Customer entry & PKR 3,000 Payable
    const user = userEvent.setup();
    const { unmount } = render(
      <MemoryRouter>
        <ContactLedgersReportPage role="client" />
      </MemoryRouter>,
    );
    const ahmedCell = await screen.findByText('Ahmed Customer');
    const ahmedRowBtn = ahmedCell.closest('tr')!.querySelector('button')!;
    await user.click(ahmedRowBtn);
    await waitFor(() => {
      expect(screen.getByText(openPayJournal.ref)).toBeInTheDocument();
    });
    expect(screen.getAllByText(/3,000\.00/).length).toBeGreaterThan(0);
    unmount();

    // Render Customer Balances (/reports/customer-balances)
    render(<BalancesReportPage kind="customer" />);
    await screen.findByText('Ahmed Customer');
    expect(screen.getAllByText(/3,000\.00/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/2,500\.00/).length).toBeGreaterThan(0);
  });
});
