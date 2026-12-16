import { describe, expect, it, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Decimal from 'decimal.js';
import { App } from '@/app/App';
import { useAppStore } from '@/store/useAppStore';
import { applyDocumentLanguage } from '@/lib/i18n';
import { erpService } from '@/services/erpService';
import { createRequestId } from '@/lib/utils';
import { toMinorUnits } from '@shared/index';
import { seedTestSampleWorkspace } from './testFixtures';

async function loginAsOwner(user: ReturnType<typeof userEvent.setup>) {
  const usernameInput = await screen.findByLabelText(/^Username/i);
  const passwordInput = screen.getByLabelText(/^Password/i);
  await user.clear(usernameInput);
  await user.type(usernameInput, 'owner');
  await user.type(passwordInput, 'demo123');
  await user.click(screen.getByRole('button', { name: /Log In/i }));
  await screen.findByText('Paid Sale');
}

describe('Combined Batch F3 + F4 — Sales, Returns & Payments', () => {
  beforeEach(async () => {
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
  });

  it('verifies Cash Sale (S1/S2/S3), FIFO layer deduction (F1), and supplier-to-Party promotion', async () => {
    const user = userEvent.setup();
    render(<App />);
    await loginAsOwner(user);

    const [settingsRes, prodRes, supRes, accBeforeRes] = await Promise.all([
      erpService.getSettings(),
      erpService.listProducts(),
      erpService.listContacts('supplier'),
      erpService.listAccounts(),
    ]);
    const businessDate = settingsRes.ok ? settingsRes.data.businessDate : '2026-11-28';
    const prod = prodRes.ok ? prodRes.data.find((p) => p.sku === 'BT-107')! : null;
    const sup = supRes.ok ? supRes.data.find((c) => !c.isCustomer)! : null;
    expect(prod && sup).toBeTruthy();

    // Setup F1: opening 5 @ 500, purchase 10 @ 600
    await erpService.postOpeningStock(
      { productId: prod!.id, qty: '5', cost: '500', date: businessDate, note: 'Lot 1' },
      { requestId: createRequestId() },
    );
    await erpService.postPurchase(
      {
        contactId: sup!.id,
        supplierRef: 'F1-LOT2',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '0',
        note: 'Lot 2',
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
      { requestId: createRequestId() },
    );

    const cashBefore = accBeforeRes.ok ? accBeforeRes.data.find((a) => a.code === '1000')!.balancePaisa : 0;

    // S2: Anonymous partial cash sale rejected
    const badWalkin = await erpService.postSale(
      {
        mode: 'cash',
        saleType: 'Retail',
        contactId: '',
        inlineCustomerName: '',
        inlineCustomerPhone: '',
        printName: 'Counter',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        tenderAmount: '1000',
        note: '',
        items: [
          {
            productId: prod!.id,
            entryUnit: prod!.unit,
            paidQty: '2',
            bonusQty: '0',
            ratePerEnteredUnit: '880',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(badWalkin.ok).toBe(false);

    // Non-cash tender > total blocked (no fictitious cash change from bank)
    const badBankTender = await erpService.postSale(
      {
        mode: 'cash',
        saleType: 'Retail',
        contactId: '',
        inlineCustomerName: '',
        inlineCustomerPhone: '',
        printName: 'Counter',
        date: businessDate,
        paymentAccountCode: '1010',
        billDiscountPct: '0',
        charges: '0',
        tenderAmount: '2000',
        note: '',
        items: [
          {
            productId: prod!.id,
            entryUnit: prod!.unit,
            paidQty: '2',
            bonusQty: '0',
            ratePerEnteredUnit: '880',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(badBankTender.ok).toBe(false);

    // S1 + S3 + F1: Anonymous cash sale 7 units (251.43? exact 7 @ 251.4285 -> use exact 7 @ 500 = 3500, or test 2 @ 880 = 1760 tendered 2000 -> change 240, then sell 5 -> total 7 = COGS 3700)
    const s3Res = await erpService.postSale(
      {
        mode: 'cash',
        saleType: 'Retail',
        contactId: '',
        inlineCustomerName: '',
        inlineCustomerPhone: '',
        printName: 'Counter Guest',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        tenderAmount: '2000',
        note: '',
        items: [
          {
            productId: prod!.id,
            entryUnit: prod!.unit,
            paidQty: '2',
            bonusQty: '0',
            ratePerEnteredUnit: '880',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(s3Res.ok).toBe(true);
    if (s3Res.ok) {
      expect(s3Res.data.totalPaisa).toBe(176000);
      expect(s3Res.data.paidPaisa).toBe(176000);
      expect(s3Res.data.changePaisa).toBe(24000);
      expect(s3Res.data.contactId).toBe('');
      expect(s3Res.data.costPaisa).toBe(100000); // 2 @ 500
    }

    // Next 5 units wholesale sold to supplier `sup` -> promotes `sup` to Party, consumes remaining 3@500 + 2@600 = 2700 (cumulative F1 COGS 3700)
    const f1Rest = await erpService.postSale(
      {
        mode: 'cash',
        saleType: 'Wholesale',
        contactId: sup!.id,
        inlineCustomerName: '',
        inlineCustomerPhone: '',
        printName: '',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        tenderAmount: '4000',
        note: 'Wholesale lot',
        items: [
          {
            productId: prod!.id,
            entryUnit: prod!.unit,
            paidQty: '5',
            bonusQty: '0',
            ratePerEnteredUnit: '800',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(f1Rest.ok).toBe(true);
    if (f1Rest.ok) {
      expect(f1Rest.data.costPaisa).toBe(270000);
    }

    // Verify F1 remaining stock: 8 qty @ 600 = 4,800 PKR (480,000 paisa)
    const sumAfter = await erpService.listProductStockSummaries();
    expect(sumAfter.ok).toBe(true);
    if (sumAfter.ok) {
      const s = sumAfter.data.find((x) => x.productId === prod!.id)!;
      expect(new Decimal(s.onHandQty).toNumber()).toBe(8);
      expect(s.stockValuePaisa).toBe(480000);
    }

    // Verify supplier promoted to Party without duplicate contact
    const partiesRes = await erpService.listContacts('party');
    expect(partiesRes.ok).toBe(true);
    if (partiesRes.ok) {
      expect(partiesRes.data.some((p) => p.id === sup!.id && p.isCustomer && p.isSupplier)).toBe(true);
    }

    // Verify Cash drawer net collected = 1760 + 4000 = 5760 (change 240 excluded)
    const accAfterRes = await erpService.listAccounts();
    expect(accAfterRes.ok).toBe(true);
    if (accAfterRes.ok) {
      const cashAfter = accAfterRes.data.find((a) => a.code === '1000')!.balancePaisa;
      expect(cashAfter).toBe(cashBefore + 576000);
    }

    // Open Paid Sale, then navigate to Sales & Invoices via page header button
    await user.click(screen.getByRole('button', { name: /^Sale$/i }));
    await user.click(screen.getByRole('link', { name: /Paid Sale/i }));
    await user.click(await screen.findByRole('button', { name: /Sales & Invoices/i }));
    expect(await screen.findByText('Counter Guest')).toBeInTheDocument();
  });

  it('verifies R1/R2 sale returns after partial payment, bank refund, damaged write-off & idempotency', async () => {
    const user = userEvent.setup();
    render(<App />);
    await loginAsOwner(user);

    const [settingsRes, prodRes, cusRes, accRes] = await Promise.all([
      erpService.getSettings(),
      erpService.listProducts(),
      erpService.listContacts('customer'),
      erpService.listAccounts(),
    ]);
    const businessDate = settingsRes.ok ? settingsRes.data.businessDate : '2026-11-28';
    const prod = prodRes.ok ? prodRes.data.find((p) => p.sku === 'BT-101')! : null;
    const customer = cusRes.ok ? cusRes.data.find((c) => !c.isSupplier)! : null;
    const bankBefore = accRes.ok ? accRes.data.find((a) => a.code === '1010')!.balancePaisa : 0;
    expect(prod && customer).toBeTruthy();

    // Credit sale: 10 kg @ 1,000 = 10,000; paid 6,000 -> due 4,000 (R1 setup)
    const creditSale = await erpService.postSale(
      {
        mode: 'credit',
        saleType: 'Retail',
        contactId: customer!.id,
        inlineCustomerName: '',
        inlineCustomerPhone: '',
        printName: '',
        date: businessDate,
        paymentAccountCode: '1010',
        billDiscountPct: '0',
        charges: '0',
        tenderAmount: '6000',
        note: 'R1 credit test',
        items: [
          {
            productId: prod!.id,
            entryUnit: prod!.unit,
            paidQty: '10',
            bonusQty: '0',
            ratePerEnteredUnit: '1000',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(creditSale.ok).toBe(true);
    if (!creditSale.ok) return;

    // Return 5 kg (value = 5,000): clears 4,000 AR, refunds 1,000 via Bank 1010 (resellable)
    const reqId = createRequestId();
    const retRes = await erpService.postSaleReturn(
      {
        saleDocId: creditSale.data.id,
        reason: 'Wrong size',
        disposition: 'resellable',
        refundMode: 'account',
        refundAccountCode: '1010',
        items: [{ lineIndex: 0, returnEntryQty: '5' }],
      },
      { requestId: reqId },
    );
    expect(retRes.ok).toBe(true);
    if (retRes.ok) {
      expect(retRes.data.totalPaisa).toBe(500000);
      expect(retRes.data.refundPaisa).toBe(100000);
    }

    // R2: idempotent duplicate retry returns same ReturnEvent without posting a second return
    const dupRetry = await erpService.postSaleReturn(
      {
        saleDocId: creditSale.data.id,
        reason: 'Wrong size',
        disposition: 'resellable',
        refundMode: 'account',
        refundAccountCode: '1010',
        items: [{ lineIndex: 0, returnEntryQty: '5' }],
      },
      { requestId: reqId },
    );
    expect(dupRetry.ok).toBe(true);
    if (retRes.ok && dupRetry.ok) {
      expect(dupRetry.data.returnRef).toBe(retRes.data.returnRef);
    }

    // R2: return exceeding remaining 5 kg rejected
    const excessRet = await erpService.postSaleReturn(
      {
        saleDocId: creditSale.data.id,
        reason: 'Too many',
        disposition: 'resellable',
        refundMode: 'account',
        refundAccountCode: '1010',
        items: [{ lineIndex: 0, returnEntryQty: '6' }],
      },
      { requestId: createRequestId() },
    );
    expect(excessRet.ok).toBe(false);

    // Check bank balance net = +6,000 receipt - 1,000 refund = +5,000
    const accAfter = await erpService.listAccounts();
    expect(accAfter.ok).toBe(true);
    if (accAfter.ok) {
      expect(accAfter.data.find((a) => a.code === '1010')!.balancePaisa).toBe(bankBefore + 500000);
    }

    // Check customer AR = 0 and advance = 0
    const balAfter = await erpService.getContactSideBalances(customer!.id);
    expect(balAfter.ok).toBe(true);
    if (balAfter.ok) {
      expect(balAfter.data[0]?.receivableArPaisa).toBe(0);
      expect(balAfter.data[0]?.customerAdvancePaisa).toBe(0);
    }

    // Damaged return of 1 kg writes off cost to 6020 without inflating saleable stock
    const sumBeforeDamaged = await erpService.listProductStockSummaries();
    const beforeQty = sumBeforeDamaged.ok
      ? new Decimal(sumBeforeDamaged.data.find((x) => x.productId === prod!.id)!.onHandQty).toNumber()
      : 0;
    const dmgRes = await erpService.postSaleReturn(
      {
        saleDocId: creditSale.data.id,
        reason: 'Cracked rim',
        disposition: 'damaged',
        refundMode: 'credit_only',
        refundAccountCode: '',
        items: [{ lineIndex: 0, returnEntryQty: '1' }],
      },
      { requestId: createRequestId() },
    );
    expect(dmgRes.ok).toBe(true);
    const sumAfterDamaged = await erpService.listProductStockSummaries();
    if (sumAfterDamaged.ok) {
      const afterQty = new Decimal(
        sumAfterDamaged.data.find((x) => x.productId === prod!.id)!.onHandQty,
      ).toNumber();
      expect(afterQty).toBe(beforeQty); // Damaged goods not returned to saleable inventory
    }
    const balWithCredit = await erpService.getContactSideBalances(customer!.id);
    if (balWithCredit.ok) {
      expect(balWithCredit.data[0]?.customerAdvancePaisa).toBe(100000); // Retained credit
    }
  });

  it('verifies Batch F4 oldest-first receipts (A1), Party Set-off (A2), Staff accruals & Cash Expenses', async () => {
    const user = userEvent.setup();
    render(<App />);
    await loginAsOwner(user);

    const [settingsRes, prodRes, partyRes, cusRes, empRes] = await Promise.all([
      erpService.getSettings(),
      erpService.listProducts(),
      erpService.listContacts('party'),
      erpService.listContacts('customer'),
      erpService.listEmployees(),
    ]);
    const businessDate = settingsRes.ok ? settingsRes.data.businessDate : '2026-11-28';
    const prod = prodRes.ok ? prodRes.data.find((p) => p.sku === 'BT-101')! : null;
    const party = partyRes.ok ? partyRes.data[0]! : null;
    const customer = cusRes.ok ? cusRes.data.find((c) => !c.isSupplier)! : null;
    const emp = empRes.ok ? empRes.data[0]! : null;
    expect(prod && party && customer && emp).toBeTruthy();

    // Setup A1 on customer: 3 credit sales of 3000, 4000, 3000
    for (const qty of ['3', '4', '3']) {
      const s = await erpService.postSale(
        {
          mode: 'credit',
          saleType: 'Retail',
          contactId: customer!.id,
          inlineCustomerName: '',
          inlineCustomerPhone: '',
          printName: '',
          date: businessDate,
          paymentAccountCode: '1000',
          billDiscountPct: '0',
          charges: '0',
          tenderAmount: '0',
          note: `Order ${qty}`,
          items: [
            {
              productId: prod!.id,
              entryUnit: prod!.unit,
              paidQty: qty,
              bonusQty: '0',
              ratePerEnteredUnit: '1000',
              discountPct: '0',
              discountAmount: '0',
            },
          ],
        },
        { requestId: createRequestId() },
      );
      expect(s.ok).toBe(true);
    }

    // A1 receipt: 5000 against 3000 + 4000 + 3000 -> oldest 3000 + next 2000; open 5000
    const rcvRes = await erpService.postPaymentBatch(
      {
        routeKind: 'cashReceipt',
        date: businessDate,
        paymentAccountCode: '1000',
        rows: [
          {
            targetId: customer!.id,
            transactionType: 'sale',
            narration: 'Partial recovery A1',
            amount: '5000',
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(rcvRes.ok).toBe(true);

    const openItemsAfter = await erpService.listEligibleOpenItems(customer!.id, 'sale');
    expect(openItemsAfter.ok).toBe(true);
    if (openItemsAfter.ok) {
      expect(openItemsAfter.data).toHaveLength(2);
      expect(openItemsAfter.data[0]?.openPaisa).toBe(200000);
      expect(openItemsAfter.data[1]?.openPaisa).toBe(300000);
    }

    // Overpayment without Advance type blocked
    const overpayRes = await erpService.postPaymentBatch(
      {
        routeKind: 'cashReceipt',
        date: businessDate,
        paymentAccountCode: '1000',
        rows: [
          { targetId: customer!.id, transactionType: 'sale', narration: '', amount: '6000' },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(overpayRes.ok).toBe(false);

    // A2 Party Set-off: Party AR 4850, AP 6000 -> set-off 4000 -> AR 850, AP 2000
    await erpService.postOpeningContact(
      {
        contactId: party!.id,
        receivable: '4850',
        payable: '6000',
        date: businessDate,
        note: 'A2 opening',
      },
      'party',
      { requestId: createRequestId() },
    );
    const setoffRes = await erpService.postPartySetoff(
      { contactId: party!.id, date: businessDate, amount: '4000', note: 'Agreed mutual offset' },
      { requestId: createRequestId() },
    );
    expect(setoffRes.ok).toBe(true);

    const partyBal = await erpService.getContactSideBalances(party!.id);
    expect(partyBal.ok).toBe(true);
    if (partyBal.ok) {
      expect(partyBal.data[0]?.receivableArPaisa).toBe(85000);
      expect(partyBal.data[0]?.payableApPaisa).toBe(200000);
    }

    // Staff Salary Accrual (10,000) -> Advance (2,000) -> Salary Pay (5,000) -> Advance Offset (2,000)
    const accr = await erpService.postSalaryAccrual(
      { employeeId: emp!.id, date: businessDate, amount: '10000', note: 'November salary' },
      { requestId: createRequestId() },
    );
    expect(accr.ok).toBe(true);

    const staffPayRes = await erpService.postPaymentBatch(
      {
        routeKind: 'staffPay',
        date: businessDate,
        paymentAccountCode: '1000',
        rows: [
          { targetId: emp!.id, transactionType: 'staffAdvance', narration: 'Mid-month advance', amount: '2000' },
          { targetId: emp!.id, transactionType: 'salary', narration: 'Cash salary', amount: '5000' },
          { targetId: emp!.id, transactionType: 'staffAdvanceOffset', narration: 'Settle advance', amount: '2000' },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(staffPayRes.ok).toBe(true);

    const staffBalAfter = await erpService.listStaffBalances();
    expect(staffBalAfter.ok).toBe(true);
    if (staffBalAfter.ok) {
      const b = staffBalAfter.data.find((x) => x.employeeId === emp!.id)!;
      expect(b.salaryPayablePaisa).toBe(300000); // 10000 - 5000 - 2000
      expect(b.staffAdvancePaisa).toBe(0); // 2000 advance - 2000 offset
    }

    // Verify 6010 Staff Salaries only recognized ONCE (10,000 PKR, not duplicated by payments)
    const coaAfter = await erpService.listAccounts();
    expect(coaAfter.ok).toBe(true);
    if (coaAfter.ok) {
      const salExp = coaAfter.data.find((a) => a.code === '6010')!;
      expect(salExp.balancePaisa).toBe(toMinorUnits(10000));
    }

    // Post Expense Payment via Expenses UI route
    await user.click(screen.getByRole('button', { name: /Payments \/ Receipts/i }));
    await user.click(screen.getByRole('link', { name: /Expense Payment/i }));
    expect(await screen.findByText('Transaction History')).toBeInTheDocument();

    const expRes = await erpService.postPaymentBatch(
      {
        routeKind: 'expenses',
        date: businessDate,
        paymentAccountCode: '1000',
        rows: [
          { targetId: '6-001', transactionType: 'expense', narration: 'Shop monthly rent', amount: '12000' },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(expRes.ok).toBe(true);
    await waitFor(async () => {
      const exps = await erpService.listExpenseRecords();
      expect(exps.ok && exps.data.some((e) => e.accountCode === '6-001')).toBe(true);
    });
  });
});
