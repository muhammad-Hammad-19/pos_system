import { describe, expect, it, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Decimal from 'decimal.js';
import { App } from '@/app/App';
import { useAppStore } from '@/store/useAppStore';
import { applyDocumentLanguage } from '@/lib/i18n';
import { erpService } from '@/services/erpService';
import { createRequestId } from '@/lib/utils';
import { prepareInvoicePrintData, toMinorUnits } from '@shared/index';
import { buildCashMemoHtml, getCashMemoLabels } from '@/lib/cashMemo';
import i18n from '@/lib/i18n';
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

describe('Batch F2 — Opening Balances & Purchase Management', () => {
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

  it('posts balanced opening entries for Party, Stock, and Cash/Bank and prevents duplicates', async () => {
    const user = userEvent.setup();
    render(<App />);
    await loginAsOwner(user);

    const settingsRes = await erpService.getSettings();
    const businessDate = settingsRes.ok ? settingsRes.data.businessDate : '2026-11-28';

    const partyRes = await erpService.listContacts('party');
    expect(partyRes.ok).toBe(true);
    const party = partyRes.ok ? partyRes.data[0]! : null;
    expect(party).toBeTruthy();

    // Post dual-role Party opening balance (both Dr Receivable and Cr Payable on single canonical contact)
    const partyOpen = await erpService.postOpeningContact(
      {
        contactId: party!.id,
        receivable: '15000',
        payable: '8000',
        date: businessDate,
        note: 'Migrated dual party balances',
      },
      'party',
      { requestId: createRequestId() },
    );
    expect(partyOpen.ok).toBe(true);
    if (partyOpen.ok) {
      expect(partyOpen.data).toHaveLength(2);
      for (const j of partyOpen.data) {
        const dr = j.lines.reduce((s, l) => s + l.debitPaisa, 0);
        const cr = j.lines.reduce((s, l) => s + l.creditPaisa, 0);
        expect(dr).toBe(cr);
      }
    }

    // Duplicate same-side customer opening rejected
    const dupRes = await erpService.postOpeningContact(
      {
        contactId: party!.id,
        receivable: '500',
        payable: '0',
        date: businessDate,
        note: 'Duplicate attempt',
      },
      'customer',
      { requestId: createRequestId() },
    );
    expect(dupRes.ok).toBe(false);

    // Find a clean product with no stock history (BT-107 or BT-108)
    const prodRes = await erpService.listProducts();
    const sumRes = await erpService.listProductStockSummaries();
    expect(prodRes.ok && sumRes.ok).toBe(true);
    const cleanProd = prodRes.ok
      ? prodRes.data.find((p) => p.sku === 'BT-107')
      : undefined;
    expect(cleanProd).toBeDefined();

    const stockOpen = await erpService.postOpeningStock(
      {
        productId: cleanProd!.id,
        qty: '10',
        cost: '450',
        date: businessDate,
        note: 'Opening count BT-107',
      },
      { requestId: createRequestId() },
    );
    expect(stockOpen.ok).toBe(true);

    // Second opening stock on same product rejected
    const dupStock = await erpService.postOpeningStock(
      {
        productId: cleanProd!.id,
        qty: '5',
        cost: '450',
        date: businessDate,
        note: 'Dup stock',
      },
      { requestId: createRequestId() },
    );
    expect(dupStock.ok).toBe(false);

    // Navigate to Cash / Bank Opening Balance page via UI and post for 1020 JazzCash
    await user.click(screen.getByRole('button', { name: /Opening Balance/i }));
    await user.click(screen.getByRole('link', { name: /Cash \/ Bank Opening Balance/i }));
    expect(await screen.findByText('Opening Balance Register')).toBeInTheDocument();

    const cashOpen = await erpService.postOpeningCash(
      {
        accountCode: '1020',
        amount: '25000',
        date: businessDate,
        note: 'JazzCash opening wallet',
      },
      { requestId: createRequestId() },
    );
    expect(cashOpen.ok).toBe(true);

    const accRes = await erpService.listAccounts();
    expect(accRes.ok).toBe(true);
    if (accRes.ok) {
      const jazz = accRes.data.find((a) => a.code === '1020');
      expect(jazz?.balancePaisa).toBe(toMinorUnits(25000));
    }
  });

  it('posts purchase with unit conversion, bonus, discount, charges, partial payment, then handles return and refund', async () => {
    const user = userEvent.setup();
    render(<App />);
    await loginAsOwner(user);

    const [settingsRes, supRes, prodRes, accRes] = await Promise.all([
      erpService.getSettings(),
      erpService.listContacts('supplier'),
      erpService.listProducts(),
      erpService.listAccounts(),
    ]);
    const businessDate = settingsRes.ok ? settingsRes.data.businessDate : '2026-11-28';
    expect(supRes.ok && prodRes.ok && accRes.ok).toBe(true);
    const supplier = supRes.ok ? supRes.data[0]! : null;
    // BT-108 or any Piece product with Box packRatio if present, plus BT-107
    const cleanProd = prodRes.ok ? prodRes.data.find((p) => p.sku === 'BT-107') : null;
    expect(supplier && cleanProd).toBeTruthy();

    const cashBefore = accRes.ok ? accRes.data.find((a) => a.code === '1000')!.balancePaisa : 0;

    // 10 paid @ 500 = 5000 - 10% bill disc (-500) + 200 charges = 4700 PKR; paid 4000 (700 due); bonus 2 -> 12 FIFO qty
    const purRes = await erpService.postPurchase(
      {
        contactId: supplier!.id,
        supplierRef: 'KMT-99',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '10',
        charges: '200',
        chargesReason: 'Freight charges',
        paidAmount: '4000',
        note: 'Test purchase with bonus & charges',
        items: [
          {
            productId: cleanProd!.id,
            entryUnit: cleanProd!.unit,
            paidQty: '10',
            bonusQty: '2',
            ratePerEnteredUnit: '500',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(purRes.ok).toBe(true);
    if (!purRes.ok) return;

    expect(purRes.data.totalPaisa).toBe(470000);
    expect(purRes.data.paidPaisa).toBe(400000);

    const sumRes = await erpService.listProductStockSummaries();
    expect(sumRes.ok).toBe(true);
    if (sumRes.ok) {
      const s = sumRes.data.find((x) => x.productId === cleanProd!.id)!;
      expect(new Decimal(s.onHandQty).toNumber()).toBe(12);
      expect(s.stockValuePaisa).toBe(470000);
    }

    // Visit Purchase History page and verify the newly created bill appears
    await user.click(screen.getByRole('button', { name: /^Purchase$/i }));
    await user.click(screen.getByRole('link', { name: /Purchase History/i }));
    expect(await screen.findByText(purRes.data.ref)).toBeInTheDocument();

    // Return 6 of 12 qty (50% of 4700 = 2350 PKR): 700 clears payable, 1650 refunded into Cash (1000)
    const retRes = await erpService.postPurchaseReturn(
      {
        purchaseDocId: purRes.data.id,
        reason: 'Damaged batch',
        refundMode: 'account',
        refundAccountCode: '1000',
        items: [{ lineIndex: 0, returnEntryQty: '6' }],
      },
      { requestId: createRequestId() },
    );
    expect(retRes.ok).toBe(true);
    if (retRes.ok) {
      expect(retRes.data.totalPaisa).toBe(235000);
      expect(retRes.data.refundPaisa).toBe(165000);
    }

    // Verify cash net change: -4000 payment + 1650 refund = -2350 PKR
    const accAfter = await erpService.listAccounts();
    expect(accAfter.ok).toBe(true);
    if (accAfter.ok) {
      const cashAfter = accAfter.data.find((a) => a.code === '1000')!.balancePaisa;
      expect(cashAfter).toBe(cashBefore - 235000);
    }

    // Verify open register check on Stock Return UI loads clean
    await user.click(screen.getByRole('link', { name: /Stock Return/i }));
    await waitFor(() => {
      expect(screen.getByText('Damaged batch')).toBeInTheDocument();
    });
  });

  it('posts FOC at zero cost, Breakage with FIFO write-off, and blocks negative stock', async () => {
    const user = userEvent.setup();
    render(<App />);
    await loginAsOwner(user);

    const [settingsRes, prodRes] = await Promise.all([
      erpService.getSettings(),
      erpService.listProducts(),
    ]);
    const businessDate = settingsRes.ok ? settingsRes.data.businessDate : '2026-11-28';
    expect(prodRes.ok).toBe(true);
    const prod = prodRes.ok ? prodRes.data.find((p) => p.sku === 'BT-107') : null;
    expect(prod).toBeDefined();

    // Give BT-107 opening 5 @ 200 (value = 1000)
    const openRes = await erpService.postOpeningStock(
      {
        productId: prod!.id,
        qty: '5',
        cost: '200',
        date: businessDate,
        note: 'Initial lot',
      },
      { requestId: createRequestId() },
    );
    expect(openRes.ok).toBe(true);

    // FOC In 3 units -> qty = 8, value stays 1000
    const focRes = await erpService.postStockEvent(
      {
        productId: prod!.id,
        eventType: 'foc_in',
        qty: '3',
        date: businessDate,
        note: 'Promo free sample',
      },
      { requestId: createRequestId() },
    );
    expect(focRes.ok).toBe(true);
    if (focRes.ok) expect(focRes.data.costPaisa).toBe(0);

    // Breakage 2 units -> consumes oldest layer (2 @ 200 = 400 cost), qty = 6, value = 600
    const brkRes = await erpService.postStockEvent(
      {
        productId: prod!.id,
        eventType: 'breakage',
        qty: '2',
        date: businessDate,
        note: 'Dropped box',
      },
      { requestId: createRequestId() },
    );
    expect(brkRes.ok).toBe(true);
    if (brkRes.ok) expect(brkRes.data.costPaisa).toBe(40000);

    // Expiry exceeding remaining 6 rejected (prevent negative stock)
    const negRes = await erpService.postStockEvent(
      {
        productId: prod!.id,
        eventType: 'expiry',
        qty: '10',
        date: businessDate,
        note: 'Over-deduction test',
      },
      { requestId: createRequestId() },
    );
    expect(negRes.ok).toBe(false);

    // Visit FOC / Expiry / Breakage page and verify events appear
    await user.click(screen.getByRole('button', { name: /^Purchase$/i }));
    await user.click(screen.getByRole('link', { name: /FOC \/ Expiry \/ Breakage/i }));
    expect(await screen.findByText(/Promo free sample/)).toBeInTheDocument();
    expect(screen.getByText(/Dropped box/)).toBeInTheDocument();
  });

  it('QA-002-002: enforces purchase rate > 0 for regular purchases, highlights invalid UI rate, preserves FOC/bonus/credit/partial, and rejects atomically', async () => {
    const user = userEvent.setup();
    render(<App />);
    await loginAsOwner(user);

    const [settingsRes, prodRes, supRes] = await Promise.all([
      erpService.getSettings(),
      erpService.listProducts(),
      erpService.listContacts('supplier'),
    ]);
    const businessDate = settingsRes.ok ? settingsRes.data.businessDate : '2026-11-28';
    expect(prodRes.ok && supRes.ok).toBe(true);
    if (!prodRes.ok || !supRes.ok) return;

    const prod1 = prodRes.data.find((p) => p.sku === 'BT-109') ?? prodRes.data[0]!;
    const prod2 = prodRes.data.find((p) => p.id !== prod1.id)!;
    const supplier = supRes.data[0]!;

    // Snapshot baseline counts before rejected attempts
    const [docsBefore, movBefore, jrnBefore, stlBefore, balBefore] = await Promise.all([
      erpService.listTradeDocuments('purchase', { includeOpening: true }),
      erpService.listInventoryMovements(),
      erpService.listJournalEntries(),
      erpService.listSettlementRecords(),
      erpService.getContactSideBalances(supplier.id),
    ]);
    expect(
      docsBefore.ok && movBefore.ok && jrnBefore.ok && stlBefore.ok && balBefore.ok,
    ).toBe(true);
    if (!docsBefore.ok || !movBefore.ok || !jrnBefore.ok || !stlBefore.ok || !balBefore.ok) return;

    const baseDocCount = docsBefore.data.length;
    const baseMovCount = movBefore.data.length;
    const baseJrnCount = jrnBefore.data.length;
    const baseStlCount = stlBefore.data.length;
    const baseAp = balBefore.data[0]?.payableApPaisa ?? 0;

    // 1. Normal purchase with zero rate -> blocked
    const zeroRateRes = await erpService.postPurchase(
      {
        contactId: supplier.id,
        supplierRef: 'QA-ZERO',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '0',
        note: 'Zero rate attempt',
        items: [
          {
            productId: prod1.id,
            entryUnit: prod1.unit,
            paidQty: '1',
            bonusQty: '0',
            ratePerEnteredUnit: '0',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(zeroRateRes.ok).toBe(false);
    if (!zeroRateRes.ok) {
      expect(zeroRateRes.error.message).toBe('purchase.ratePositiveRequired');
    }

    // 2. Negative purchase rate -> blocked
    const negRateRes = await erpService.postPurchase(
      {
        contactId: supplier.id,
        supplierRef: 'QA-NEG-RATE',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '0',
        note: 'Negative rate attempt',
        items: [
          {
            productId: prod1.id,
            entryUnit: prod1.unit,
            paidQty: '1',
            bonusQty: '0',
            ratePerEnteredUnit: '-50',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(negRateRes.ok).toBe(false);

    // Negative quantity & zero qty+bonus -> blocked
    const negQtyRes = await erpService.postPurchase(
      {
        contactId: supplier.id,
        supplierRef: 'QA-NEG-QTY',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '0',
        note: 'Negative qty attempt',
        items: [
          {
            productId: prod1.id,
            entryUnit: prod1.unit,
            paidQty: '-2',
            bonusQty: '0',
            ratePerEnteredUnit: '100',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(negQtyRes.ok).toBe(false);

    const zeroBothRes = await erpService.postPurchase(
      {
        contactId: supplier.id,
        supplierRef: 'QA-ZERO-QTY',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '0',
        note: 'Zero qty attempt',
        items: [
          {
            productId: prod1.id,
            entryUnit: prod1.unit,
            paidQty: '0',
            bonusQty: '0',
            ratePerEnteredUnit: '100',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(zeroBothRes.ok).toBe(false);

    // 7. Multi-item purchase containing one valid line and one zero-rate line -> rejected atomically
    const multiBadRes = await erpService.postPurchase(
      {
        contactId: supplier.id,
        supplierRef: 'QA-MULTI-BAD',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '0',
        note: 'Multi line with invalid rate',
        items: [
          {
            productId: prod1.id,
            entryUnit: prod1.unit,
            paidQty: '2',
            bonusQty: '0',
            ratePerEnteredUnit: '200',
            discountPct: '0',
            discountAmount: '0',
          },
          {
            productId: prod2.id,
            entryUnit: prod2.unit,
            paidQty: '1',
            bonusQty: '0',
            ratePerEnteredUnit: '0',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(multiBadRes.ok).toBe(false);

    // 8. Confirm rejected purchases created NO invoice, stock movement, payable, payment, or journal entry
    const [docsAfterReject, movAfterReject, jrnAfterReject, stlAfterReject, balAfterReject] =
      await Promise.all([
        erpService.listTradeDocuments('purchase', { includeOpening: true }),
        erpService.listInventoryMovements(),
        erpService.listJournalEntries(),
        erpService.listSettlementRecords(),
        erpService.getContactSideBalances(supplier.id),
      ]);
    expect(
      docsAfterReject.ok &&
        movAfterReject.ok &&
        jrnAfterReject.ok &&
        stlAfterReject.ok &&
        balAfterReject.ok,
    ).toBe(true);
    if (
      docsAfterReject.ok &&
      movAfterReject.ok &&
      jrnAfterReject.ok &&
      stlAfterReject.ok &&
      balAfterReject.ok
    ) {
      expect(docsAfterReject.data.length).toBe(baseDocCount);
      expect(movAfterReject.data.length).toBe(baseMovCount);
      expect(jrnAfterReject.data.length).toBe(baseJrnCount);
      expect(stlAfterReject.data.length).toBe(baseStlCount);
      expect(balAfterReject.data[0]?.payableApPaisa ?? 0).toBe(baseAp);
    }

    // 3. Valid cash purchase -> allowed
    const cashPur = await erpService.postPurchase(
      {
        contactId: supplier.id,
        supplierRef: 'QA-CASH',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '500',
        note: 'Valid cash purchase',
        items: [
          {
            productId: prod1.id,
            entryUnit: prod1.unit,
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
    expect(cashPur.ok).toBe(true);

    // 4. Valid credit purchase (paidAmount = 0, rate > 0) -> allowed
    const creditPur = await erpService.postPurchase(
      {
        contactId: supplier.id,
        supplierRef: 'QA-CREDIT',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '0',
        note: 'Valid credit purchase',
        items: [
          {
            productId: prod1.id,
            entryUnit: prod1.unit,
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
    expect(creditPur.ok).toBe(true);

    // 5. Valid partial payment purchase -> allowed
    const partialPur = await erpService.postPurchase(
      {
        contactId: supplier.id,
        supplierRef: 'QA-PARTIAL',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '150',
        note: 'Valid partial purchase',
        items: [
          {
            productId: prod1.id,
            entryUnit: prod1.unit,
            paidQty: '4',
            bonusQty: '0',
            ratePerEnteredUnit: '100',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(partialPur.ok).toBe(true);

    // 6. Valid bonus purchase + explicitly authorized FOC stock -> allowed
    const bonusPur = await erpService.postPurchase(
      {
        contactId: supplier.id,
        supplierRef: 'QA-BONUS',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '200',
        note: 'Valid bonus purchase',
        items: [
          {
            productId: prod1.id,
            entryUnit: prod1.unit,
            paidQty: '2',
            bonusQty: '1',
            ratePerEnteredUnit: '100',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(bonusPur.ok).toBe(true);

    const focIn = await erpService.postStockEvent(
      {
        productId: prod1.id,
        eventType: 'foc_in',
        qty: '2',
        date: businessDate,
        note: 'Authorized FOC free goods',
      },
      { requestId: createRequestId() },
    );
    expect(focIn.ok).toBe(true);

    // UI Verification on /purchase/new: zero rate shows exact message and highlights invalid rate field
    await user.click(screen.getByRole('button', { name: /^Purchase$/i }));
    await user.click(screen.getByRole('link', { name: /Stock Purchase/i }));
    await screen.findByRole('combobox', { name: /^Supplier \/ Party/i });

    await user.click(screen.getByRole('combobox', { name: /^Supplier \/ Party/i }));
    await user.click(await screen.findByRole('option', { name: new RegExp(supplier.name, 'i') }));

    await user.click(screen.getByRole('combobox', { name: /Add Item/i }));
    await user.click(await screen.findByRole('option', { name: new RegExp(prod1.name, 'i') }));

    // UI Verification on /purchase/new: zero rate shows live message + inline error without clicking Save, and clears when rate > 0
    const rateInput = await screen.findByLabelText(/Rate 1/i);
    await user.clear(rateInput);
    await user.type(rateInput, '0');

    expect(
      await screen.findByText(
        'Purchase rate must be greater than zero for regular purchased items. Use the FOC option for free stock.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Must be > 0 (use FOC)')).toBeInTheDocument();
    expect(rateInput).toHaveAttribute('aria-invalid', 'true');

    // Entering a valid positive rate clears the error automatically
    await user.clear(rateInput);
    await user.type(rateInput, '120');
    await waitFor(() => {
      expect(
        screen.queryByText(
          'Purchase rate must be greater than zero for regular purchased items. Use the FOC option for free stock.',
        ),
      ).not.toBeInTheDocument();
    });
    expect(rateInput).toHaveAttribute('aria-invalid', 'false');

    // Setting back to 0 and clicking Save blocks submission
    await user.clear(rateInput);
    await user.type(rateInput, '0');
    await user.click(screen.getByRole('button', { name: /Save Purchase/i }));
    expect(
      await screen.findByText(
        'Purchase rate must be greater than zero for regular purchased items. Use the FOC option for free stock.',
      ),
    ).toBeInTheDocument();
  });

  it('Task 2 — Supplier Invoice searchable dropdown loads supplier-scoped refs, supports manual entry, clears on supplier switch, and blocks duplicates', async () => {
    const user = userEvent.setup();
    render(<App />);
    await loginAsOwner(user);

    const [supRes, prodRes, settingsRes] = await Promise.all([
      erpService.listContacts('supplier'),
      erpService.listProducts(),
      erpService.getSettings(),
    ]);
    expect(supRes.ok && prodRes.ok && settingsRes.ok).toBe(true);
    if (!supRes.ok || !prodRes.ok || !settingsRes.ok) return;

    const khanSupplier = supRes.data.find((c) => c.name.includes('Khan Metal')) ?? supRes.data[0]!;
    const otherSupplier = supRes.data.find((c) => c.id !== khanSupplier.id)!;
    const product = prodRes.data.find((p) => p.active)!;
    const businessDate = settingsRes.data.businessDate;
    expect(otherSupplier).toBeTruthy();

    // Seed check: Khan Metal Traders already has PUR-0001 with supplierRef 'KMT-8821'
    const dupServiceRes = await erpService.postPurchase(
      {
        contactId: khanSupplier.id,
        supplierRef: 'kmt-8821',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '0',
        note: 'Duplicate supplier ref check',
        items: [
          {
            productId: product.id,
            entryUnit: product.unit,
            paidQty: '1',
            bonusQty: '0',
            ratePerEnteredUnit: '500',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(dupServiceRes.ok).toBe(false);
    if (!dupServiceRes.ok) {
      expect(dupServiceRes.error.code).toBe('CONFLICT');
      expect(dupServiceRes.error.message).toBe('purchase.duplicateSupplierRef');
    }

    // Same ref allowed for a different supplier, and idempotent retry allowed on same requestId
    const otherSupReqId = createRequestId();
    const otherSupPur = await erpService.postPurchase(
      {
        contactId: otherSupplier.id,
        supplierRef: 'KMT-8821',
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '0',
        note: 'Different supplier unique ref space',
        items: [
          {
            productId: product.id,
            entryUnit: product.unit,
            paidQty: '1',
            bonusQty: '0',
            ratePerEnteredUnit: '500',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      },
      { requestId: otherSupReqId },
    );
    expect(otherSupPur.ok).toBe(true);

    // Create a supplier with ZERO purchases for empty state verification
    const freshSupRes = await erpService.upsertContact(
      {
        name: 'Al-Noor Wholesalers',
        nameUr: '',
        phone: '03007778899',
        address: 'Multan',
        email: '',
        roleView: 'supplier',
      },
      { requestId: createRequestId() },
    );
    expect(freshSupRes.ok && freshSupRes.data.status === 'saved').toBe(true);
    if (!freshSupRes.ok || freshSupRes.data.status !== 'saved') return;
    const freshSupplier = freshSupRes.data.contact;

    // Auto-ref preview does NOT consume sequence, and validation failures keep sequence intact
    const khanPeek1 = await erpService.getSupplierPurchaseReferences(khanSupplier.id);
    expect(khanPeek1.ok && khanPeek1.data.suggestedRef).toBe(`${khanSupplier.code}-0001`);

    const failedRateAutoRes = await erpService.postPurchase(
      {
        contactId: khanSupplier.id,
        supplierRef: '',
        useAutoSupplierRef: true,
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '0',
        note: 'Validation failure should not consume sequence',
        items: [
          {
            productId: product.id,
            entryUnit: product.unit,
            paidQty: '1',
            bonusQty: '0',
            ratePerEnteredUnit: '0',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(failedRateAutoRes.ok).toBe(false);

    const khanPeekAfterFail = await erpService.getSupplierPurchaseReferences(khanSupplier.id);
    expect(khanPeekAfterFail.ok && khanPeekAfterFail.data.suggestedRef).toBe(`${khanSupplier.code}-0001`);

    // UI Verification on /purchase/new
    await user.click(screen.getByRole('button', { name: /^Purchase$/i }));
    await user.click(screen.getByRole('link', { name: /Stock Purchase/i }));
    await screen.findByRole('combobox', { name: /^Supplier \/ Party/i });

    const supplierRefInput = screen.getByRole('combobox', { name: /Supplier invoice no\./i });

    // Before picking a supplier -> shows prompt empty state
    await user.click(supplierRefInput);
    expect(
      await screen.findByText('Select a supplier first to load suggested and previous references.'),
    ).toBeInTheDocument();

    // Select Khan Metal Traders -> auto-suggests C-003-0001, and dropdown shows suggested at TOP + used KMT-8821 below
    await user.click(screen.getByRole('combobox', { name: /^Supplier \/ Party/i }));
    await user.click(await screen.findByRole('option', { name: new RegExp(khanSupplier.name, 'i') }));

    const expectedKhanAuto = `${khanSupplier.code}-0001`;
    await waitFor(() => {
      expect((supplierRefInput as HTMLInputElement).value).toBe(expectedKhanAuto);
    });

    await user.click(supplierRefInput);
    const listbox = await screen.findByRole('listbox');
    const dropdownOptions = within(listbox).getAllByRole('option');
    expect(dropdownOptions[0]).toHaveTextContent(expectedKhanAuto);
    expect(dropdownOptions[0]).toHaveTextContent(/Suggested/i);
    expect(dropdownOptions[1]).toHaveTextContent('KMT-8821');
    expect(dropdownOptions[1]).toHaveTextContent(/External · Already used/i);

    // Selecting a previously used reference displays duplicate warning, does NOT repost, and blocks save
    await user.click(dropdownOptions[1]!);
    expect((supplierRefInput as HTMLInputElement).value).toBe('KMT-8821');
    expect(supplierRefInput).toHaveAttribute('aria-invalid', 'true');
    expect(await screen.findByText(/Already used \(PUR-0001\)/i)).toBeInTheDocument();

    // Post auto-ref purchase for Khan Metal Traders without typing a manual ref -> reserves C-003-0001 (NOT as external supplierRef!)
    await user.click(supplierRefInput);
    const reopenedListbox = await screen.findByRole('listbox');
    await user.click(within(reopenedListbox).getAllByRole('option')[0]!);
    await waitFor(() => {
      expect((supplierRefInput as HTMLInputElement).value).toBe(expectedKhanAuto);
      expect(supplierRefInput).toHaveAttribute('aria-invalid', 'false');
    });

    await user.click(screen.getByRole('combobox', { name: /Add item to purchase bill/i }));
    await user.click(await screen.findByRole('option', { name: new RegExp(product.name, 'i') }));

    await user.click(screen.getByRole('button', { name: /Save Purchase/i }));
    let khanAutoDocRef = '';
    await waitFor(async () => {
      const docsAfterAuto = await erpService.listTradeDocuments('purchase', { includeOpening: false });
      expect(docsAfterAuto.ok).toBe(true);
      if (docsAfterAuto.ok) {
        const autoPosted = docsAfterAuto.data.find((d) => d.supplierPurchaseRef === expectedKhanAuto);
        expect(autoPosted).toBeTruthy();
        if (autoPosted) {
          khanAutoDocRef = autoPosted.ref;
          expect(autoPosted.ref).toMatch(/^PUR-\d{4}$/);
          expect(autoPosted.supplierRef).toBe('');
          expect(autoPosted.supplierPurchaseRef).toBe(expectedKhanAuto);

          // Reprinting auto-ref bill distinguishes System Ref from External Inv
          const printDto = prepareInvoicePrintData(autoPosted, settingsRes.data, khanSupplier, 'A4', 'en');
          expect(printDto.supplierRef).toBe('');
          expect(printDto.supplierPurchaseRef).toBe(expectedKhanAuto);
          const html = buildCashMemoHtml(printDto, getCashMemoLabels(i18n.t.bind(i18n)));
          expect(html).toContain('Supplier Ref #');
          expect(html).toContain(expectedKhanAuto);
          expect(html).not.toContain('Supplier Inv #');
        }
      }
    });

    // Close the post-save Purchase Invoice modal before interacting with the form again
    const savedDialog = await screen.findByRole('dialog');
    await user.click(within(savedDialog).getAllByRole('button', { name: /Close/i })[0]!);
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    // Historical bill PUR-0001 reprint still preserves external KMT-8821 cleanly
    const docsListRes = await erpService.listTradeDocuments('purchase', { includeOpening: false });
    expect(docsListRes.ok).toBe(true);
    if (docsListRes.ok) {
      const seedPur = docsListRes.data.find((d) => d.ref === 'PUR-0001')!;
      const seedPrint = prepareInvoicePrintData(seedPur, settingsRes.data, khanSupplier, 'A5', 'en');
      expect(seedPrint.supplierRef).toBe('KMT-8821');
      const seedHtml = buildCashMemoHtml(seedPrint, getCashMemoLabels(i18n.t.bind(i18n)));
      expect(seedHtml).toContain('Supplier Inv #');
      expect(seedHtml).toContain('KMT-8821');
    }

    // Re-selecting Khan Metal suggests 0002 & marks 0001 as System Ref · Already used; prevents duplicate service posting
    const dupSysServiceRes = await erpService.postPurchase(
      {
        contactId: khanSupplier.id,
        supplierRef: expectedKhanAuto,
        date: businessDate,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '0',
        note: 'Cannot reuse auto system ref as external',
        items: [
          {
            productId: product.id,
            entryUnit: product.unit,
            paidQty: '1',
            bonusQty: '0',
            ratePerEnteredUnit: '500',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      },
      { requestId: createRequestId() },
    );
    expect(dupSysServiceRes.ok).toBe(false);
    if (!dupSysServiceRes.ok) {
      expect(dupSysServiceRes.error.code).toBe('CONFLICT');
    }

    // Switch supplier -> refreshes dynamically to freshSupplier's independent sequence (C-004-0001), cancels without consuming, then saves manual external ref
    const expectedFreshAuto = `${freshSupplier.code}-0001`;
    await user.click(screen.getByRole('combobox', { name: /^Supplier \/ Party/i }));
    await user.click(await screen.findByRole('option', { name: /Al-Noor Wholesalers/i }));

    await waitFor(() => {
      expect((supplierRefInput as HTMLInputElement).value).toBe(expectedFreshAuto);
      expect(supplierRefInput).toHaveAttribute('aria-invalid', 'false');
    });

    // Click Cancel -> does not consume C-004-0001
    await user.click(screen.getByRole('button', { name: /^Cancel$/i }));
    const freshPeekAfterCancel = await erpService.getSupplierPurchaseReferences(freshSupplier.id);
    expect(freshPeekAfterCancel.ok && freshPeekAfterCancel.data.suggestedRef).toBe(expectedFreshAuto);

    // Re-select fresh supplier and manually enter an external supplier invoice number ANW-EXT-01
    await user.click(screen.getByRole('combobox', { name: /^Supplier \/ Party/i }));
    await user.click(await screen.findByRole('option', { name: /Al-Noor Wholesalers/i }));
    await waitFor(() => {
      expect((supplierRefInput as HTMLInputElement).value).toBe(expectedFreshAuto);
    });
    expect(screen.queryByRole('option', { name: /KMT-8821/i })).not.toBeInTheDocument();

    await user.clear(supplierRefInput);
    await user.type(supplierRefInput, 'ANW-EXT-01');
    expect(
      await screen.findByRole('button', { name: /Use "ANW-EXT-01" as external supplier invoice no\./i }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('combobox', { name: /Add item to purchase bill/i }));
    await user.click(await screen.findByRole('option', { name: new RegExp(product.name, 'i') }));

    const docsBeforeManual = await erpService.listTradeDocuments('purchase', { includeOpening: false });
    const countBeforeManual = docsBeforeManual.ok ? docsBeforeManual.data.length : 0;

    await user.click(screen.getByRole('button', { name: /Save Purchase/i }));
    await waitFor(async () => {
      const docsAfterManual = await erpService.listTradeDocuments('purchase', { includeOpening: false });
      expect(docsAfterManual.ok && docsAfterManual.data.length).toBe(countBeforeManual + 1);
      if (docsAfterManual.ok) {
        const newest = docsAfterManual.data[0]!;
        expect(newest.supplierRef).toBe('ANW-EXT-01');
        expect(newest.supplierPurchaseRef).toBeUndefined();
        expect(newest.ref).toMatch(/^PUR-\d{4}$/);
        expect(newest.ref).not.toBe(khanAutoDocRef);
      }
    });

    // External ref did NOT consume Al-Noor's internal C-004-0001 sequence
    const freshPeekAfterManual = await erpService.getSupplierPurchaseReferences(freshSupplier.id);
    expect(freshPeekAfterManual.ok && freshPeekAfterManual.data.suggestedRef).toBe(expectedFreshAuto);
  });
});
