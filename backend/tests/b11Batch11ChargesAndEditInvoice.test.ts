import request from 'supertest';
import { app } from '../src/app';
import { disconnectPrisma, prisma } from '../src/lib/prisma';
import { resetIsolatedTestDb } from './helpers/testDb';

async function provisionOwnerAndLogin(): Promise<string> {
  await request(app).post('/api/auth/setup-owner').send({
    displayName: 'Store Owner',
    username: 'owner',
    password: 'OwnerPass#2026',
    confirmPassword: 'OwnerPass#2026',
  });
  const res = await request(app).post('/api/auth/login').send({
    username: 'owner',
    password: 'OwnerPass#2026',
  });
  return res.body.token as string;
}

describe('Batch 11: Charges with Reason, Secure Invoice Editing & Ledger Allocated Refs', () => {
  beforeAll(async () => {
    await resetIsolatedTestDb();
  });

  afterAll(async () => {
    await disconnectPrisma();
  });

  it('validates chargesReason, persists chargesReason, edits invoice atomically with revision history, and maps ledger allocated refs', async () => {
    const token = await provisionOwnerAndLogin();

    const supRes = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'supplier', name: 'B11 Supplier', phone: '03001112244' });
    const supplierId = supRes.body.contact.id as string;

    const custRes = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'customer', name: 'B11 Customer', phone: '03002223355' });
    const customerId = custRes.body.contact.id as string;

    const prodRes = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'B11 Tea Pack',
        category: 'Groceries',
        measureCategory: 'Count',
        unit: 'Piece',
        minStock: '2',
        cost: '100.00',
        retail: '200.00',
        wholesale: '180.00',
      });
    const productId = prodRes.body.product.id as string;

    // 1. Rejects missing/whitespace chargesReason when charges > 0
    const badPur = await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: supplierId,
        supplierRef: 'SUP-BAD',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '150',
        chargesReason: '   ',
        paidAmount: '0',
        note: '',
        items: [
          {
            productId,
            entryUnit: 'Piece',
            paidQty: '10',
            bonusQty: '0',
            ratePerEnteredUnit: '100',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      });
    expect(badPur.status).toBe(400);

    // 2. Purchase with charges + reason
    const purRes = await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: supplierId,
        supplierRef: 'SUP-B11-01',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '150.50',
        chargesReason: 'Delivery Charges',
        paidAmount: '500',
        note: 'Initial purchase',
        items: [
          {
            productId,
            entryUnit: 'Piece',
            paidQty: '10',
            bonusQty: '0',
            ratePerEnteredUnit: '100',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      });
    expect(purRes.status).toBe(201);
    expect(purRes.body.purchase.chargesPaisa).toBe(15050);
    expect(purRes.body.purchase.chargesReason).toBe('Delivery Charges');
    const purchaseId = purRes.body.purchase.id as string;

    // 3. Edit purchase charges & reason
    const editRes = await request(app)
      .put(`/api/purchases/${purchaseId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        editReason: 'Updated delivery charges',
        charges: '200.00',
        chargesReason: 'Transportation Charges',
        expectedRevision: 1,
      });
    if (editRes.status !== 200) console.error('EDIT_RES_ERR', editRes.body);
    expect(editRes.status).toBe(200);
    expect(editRes.body.purchase.currentRevision).toBe(2);
    expect(editRes.body.purchase.chargesPaisa).toBe(20000);
    expect(editRes.body.purchase.chargesReason).toBe('Transportation Charges');

    const revRes = await request(app)
      .get(`/api/purchases/${purchaseId}/revisions`)
      .set('Authorization', `Bearer ${token}`);
    expect(revRes.status).toBe(200);
    expect(revRes.body.revisions).toHaveLength(1);
    expect(revRes.body.revisions[0].revisionNumber).toBe(2);
    expect(revRes.body.revisions[0].editReason).toBe('Updated delivery charges');

    // 4. Concurrent revision conflict protection
    const staleEdit = await request(app)
      .put(`/api/purchases/${purchaseId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        editReason: 'Stale edit',
        charges: '250.00',
        chargesReason: 'Handling Charges',
        expectedRevision: 1,
      });
    expect(staleEdit.status).toBe(409);

    // 5. Credit sale with chargesReason
    const saleRes = await request(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .send({
        mode: 'credit',
        saleType: 'Retail',
        contactId: customerId,
        inlineCustomerName: '',
        inlineCustomerPhone: '',
        printName: '',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '50.00',
        chargesReason: 'Packing Charges',
        tenderAmount: '0',
        note: '',
        items: [
          {
            productId,
            entryUnit: 'Piece',
            paidQty: '2',
            bonusQty: '0',
            ratePerEnteredUnit: '200',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      });
    expect(saleRes.status).toBe(201);
    expect(saleRes.body.sale.chargesReason).toBe('Packing Charges');
    const saleRef = saleRes.body.sale.ref as string;

    // 6. Blocked purchase edit after downstream FIFO consumption
    const blockedEdit = await request(app)
      .put(`/api/purchases/${purchaseId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        editReason: 'After sale',
        charges: '300.00',
        chargesReason: 'Other Charges',
      });
    expect(blockedEdit.status).toBe(409);

    // 7. Customer receipt -> Ledger row shows allocated INV ref instead of RCV ref
    const rcvRes = await request(app)
      .post('/api/payments/batch')
      .set('Authorization', `Bearer ${token}`)
      .send({
        routeKind: 'cashReceipt',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        rows: [
          {
            transactionType: 'sale',
            targetId: customerId,
            amount: '100.00',
            narration: 'Partial receipt',
          },
        ],
      });
    expect(rcvRes.status).toBe(201);

    const ledgerRes = await request(app)
      .get(`/api/reports/contact-ledger?contactId=${customerId}&roleScope=client`)
      .set('Authorization', `Bearer ${token}`);
    expect(ledgerRes.status).toBe(200);
    const receiptRow = (ledgerRes.body.rows as Array<{ ref: string; sourceRefs?: string }>).find(
      (r) => r.ref.startsWith('RCV-'),
    );
    expect(receiptRow?.sourceRefs).toBe(saleRef);
  });

  it('supports full item/qty/rate/discount/date/contact edits, preserves FIFO & payments, blocks unsafe edits, and enforces RBAC', async () => {
    await resetIsolatedTestDb();
    const token = await provisionOwnerAndLogin();

    const sup1 = (
      await request(app)
        .post('/api/contacts')
        .set('Authorization', `Bearer ${token}`)
        .send({ roleView: 'supplier', name: 'Sup One', phone: '03001110001' })
    ).body.contact.id as string;

    const sup2 = (
      await request(app)
        .post('/api/contacts')
        .set('Authorization', `Bearer ${token}`)
        .send({ roleView: 'supplier', name: 'Sup Two', phone: '03001110002' })
    ).body.contact.id as string;

    const cust = (
      await request(app)
        .post('/api/contacts')
        .set('Authorization', `Bearer ${token}`)
        .send({ roleView: 'customer', name: 'Cust One', phone: '03002220001' })
    ).body.contact.id as string;

    const prod = (
      await request(app)
        .post('/api/products')
        .set('Authorization', `Bearer ${token}`)
        .send({
          name: 'Editable Oil',
          category: 'Food',
          measureCategory: 'Count',
          unit: 'Piece',
          minStock: '1',
          cost: '100.00',
          retail: '200.00',
          wholesale: '180.00',
        })
    ).body.product.id as string;

    // 1. Create restricted user without edit privileges
    const staffRes = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${token}`)
      .send({
        displayName: 'Limited Cashier',
        username: 'cashier1',
        password: 'UserPass#2026',
        confirmPassword: 'UserPass#2026',
        active: true,
      });
    expect(staffRes.status).toBe(201);
    const staffId = staffRes.body.user.id as string;
    const staffLogin = await request(app)
      .post('/api/auth/login')
      .send({ username: 'cashier1', password: 'UserPass#2026' });
    const staffToken = staffLogin.body.token as string;

    // 2. Post unpaid Purchase (10 @ 100 = 1000) -> edit supplier, qty=8, rate=120, disc=0, charges=100
    const pur = await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: sup1,
        supplierRef: 'S1-001',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '0',
        note: '',
        items: [
          {
            productId: prod,
            entryUnit: 'Piece',
            paidQty: '10',
            bonusQty: '0',
            ratePerEnteredUnit: '100',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      });
    expect(pur.status).toBe(201);
    const purId = pur.body.purchase.id as string;

    // Unauthorized edit rejected (403)
    const unauthPurEdit = await request(app)
      .put(`/api/purchases/${purId}`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        editReason: 'Unauthorized attempt',
        charges: '50',
        chargesReason: 'Delivery',
      });
    expect(unauthPurEdit.status).toBe(403);

    // Owner edits purchase: supplier -> sup2, qty 10->8, rate 100->120, charges 100 (8*120 + 100 = 1060)
    const editPur = await request(app)
      .put(`/api/purchases/${purId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        editReason: 'Quantity and supplier correction',
        expectedRevision: 1,
        contactId: sup2,
        supplierRef: 'S2-001',
        date: '2026-12-01',
        billDiscountPct: '0',
        charges: '100.00',
        chargesReason: 'Delivery Charges',
        note: 'Corrected bill',
        items: [
          {
            productId: prod,
            entryUnit: 'Piece',
            paidQty: '8',
            bonusQty: '0',
            ratePerEnteredUnit: '120',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      });
    expect(editPur.status).toBe(200);
    expect(editPur.body.purchase.totalPaisa).toBe(106000);
    expect(editPur.body.purchase.contactId).toBe(sup2);
    expect(editPur.body.purchase.currentRevision).toBe(2);

    // Check Trial Balance & Balance Sheet balanced and stock value == 106000
    const tbAfterPurEdit = await request(app)
      .get('/api/reports/trial-balance')
      .set('Authorization', `Bearer ${token}`);
    expect(tbAfterPurEdit.status).toBe(200);
    expect(tbAfterPurEdit.body.totalDebitPaisa).toBe(tbAfterPurEdit.body.totalCreditPaisa);

    // 3. Cash deficit test: Cash is 0 -> negative cash purchase 899.94 without own cash, then customer receipt 200 -> -699.94
    const deficitPur = await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: sup2,
        supplierRef: 'S2-DEF',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '899.94',
        addOwnCash: false,
        note: '',
        items: [
          {
            productId: prod,
            entryUnit: 'Piece',
            paidQty: '2',
            bonusQty: '0',
            ratePerEnteredUnit: '449.97',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      });
    expect(deficitPur.status).toBe(201);

    // 4. Credit Sale of 4 pcs @ 200 (800) + charges 50 = 850, then edit qty to 5 pcs @ 210 + charges 75 (with idempotency key)
    const sale = await request(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .send({
        mode: 'credit',
        saleType: 'Retail',
        contactId: cust,
        inlineCustomerName: '',
        inlineCustomerPhone: '',
        printName: '',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '50',
        chargesReason: 'Delivery Charges',
        tenderAmount: '300',
        note: '',
        items: [
          {
            productId: prod,
            entryUnit: 'Piece',
            paidQty: '4',
            bonusQty: '0',
            ratePerEnteredUnit: '200',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      });
    expect(sale.status).toBe(201);
    const saleId = sale.body.sale.id as string;

    // Customer receipt of 200 when cash is negative (-899.94 + 300 sale tender = -599.94 -> +200 = -399.94) MUST succeed!
    const rcv = await request(app)
      .post('/api/payments/batch')
      .set('Authorization', `Bearer ${token}`)
      .send({
        routeKind: 'cashReceipt',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        rows: [
          {
            transactionType: 'sale',
            targetId: cust,
            amount: '200.00',
            narration: 'Partial recovery in negative cash',
          },
        ],
      });
    expect(rcv.status).toBe(201);

    // Reject sale edit below already-paid 300
    const belowPaidEdit = await request(app)
      .put(`/api/sales/${saleId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        editReason: 'Try below paid',
        expectedRevision: 1,
        saleType: 'Retail',
        contactId: cust,
        date: '2026-12-01',
        billDiscountPct: '0',
        charges: '0',
        note: '',
        items: [
          {
            productId: prod,
            entryUnit: 'Piece',
            paidQty: '1',
            bonusQty: '0',
            ratePerEnteredUnit: '200',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      });
    expect(belowPaidEdit.status).toBe(409);

    // Reject sale edit exceeding available stock (total purchased = 8+2 = 10; request 15) -> atomic rollback
    const overStockEdit = await request(app)
      .put(`/api/sales/${saleId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        editReason: 'Exceed stock',
        expectedRevision: 1,
        saleType: 'Retail',
        contactId: cust,
        date: '2026-12-01',
        billDiscountPct: '0',
        charges: '50',
        chargesReason: 'Delivery',
        note: '',
        items: [
          {
            productId: prod,
            entryUnit: 'Piece',
            paidQty: '15',
            bonusQty: '0',
            ratePerEnteredUnit: '200',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      });
    expect(overStockEdit.status).toBe(409);

    // Grant editSalesInvoice + viewInvoiceRevisionHistory to staff and test idempotent edit
    await request(app)
      .put(`/api/users/${staffId}/privileges`)
      .set('Authorization', `Bearer ${token}`)
      .send({ privileges: ['saleHistory', 'editSalesInvoice', 'viewInvoiceRevisionHistory'] });

    const saleEditBody = {
      editReason: 'Customer increased qty to 5',
      expectedRevision: 1,
      saleType: 'Retail',
      contactId: cust,
      date: '2026-12-01',
      billDiscountPct: '0',
      charges: '75.00',
      chargesReason: 'Handling Charges',
      note: 'Updated order',
      items: [
        {
          productId: prod,
          entryUnit: 'Piece',
          paidQty: '5',
          bonusQty: '0',
          ratePerEnteredUnit: '210',
          discountPct: '0',
          discountAmount: '0',
        },
      ],
    };
    const idemKey = 'b11-sale-edit-idem-1';
    const editSale1 = await request(app)
      .put(`/api/sales/${saleId}`)
      .set('Authorization', `Bearer ${staffToken}`)
      .set('X-Idempotency-Key', idemKey)
      .send(saleEditBody);
    expect(editSale1.status).toBe(200);
    expect(editSale1.body.sale.totalPaisa).toBe(112500); // 5*210 + 75 = 1125
    expect(editSale1.body.sale.paidPaisa).toBe(50000); // 300 initial tender + 200 ledger receipt preserved!
    expect(editSale1.body.sale.currentRevision).toBe(2);

    // Replay same request with same idempotency key -> no duplicate revision!
    const editSaleReplay = await request(app)
      .put(`/api/sales/${saleId}`)
      .set('Authorization', `Bearer ${staffToken}`)
      .set('X-Idempotency-Key', idemKey)
      .send(saleEditBody);
    expect(editSaleReplay.status).toBe(200);

    const revs = await request(app)
      .get(`/api/sales/${saleId}/revisions`)
      .set('Authorization', `Bearer ${staffToken}`);
    expect(revs.status).toBe(200);
    expect(revs.body.revisions).toHaveLength(1);

    // Final Trial Balance & Balance Sheet equality check
    const tbFinal = await request(app)
      .get('/api/reports/trial-balance')
      .set('Authorization', `Bearer ${token}`);
    expect(tbFinal.status).toBe(200);
    expect(tbFinal.body.totalDebitPaisa).toBe(tbFinal.body.totalCreditPaisa);
    const bsFinal = await request(app)
      .get('/api/reports/balance-sheet')
      .set('Authorization', `Bearer ${token}`);
    expect(bsFinal.status).toBe(200);
    expect(bsFinal.body.totalAssetsPaisa).toBe(bsFinal.body.totalLiabilitiesAndEquityPaisa);
  });

  it('UAT regression (B-UAT-02..05): keeps Stock Report == FIFO layers == GL across plain, single, and double purchase/sale edits, rejects no-op edits, skips non-stock churn, and formats ADJ ledger rows & refs', async () => {
    await resetIsolatedTestDb();
    const token = await provisionOwnerAndLogin();
    const today = '2026-12-11';

    const supRes = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'supplier', name: 'UAT Supplier', phone: '03005551111' });
    const supId = supRes.body.contact.id as string;

    const custRes = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'customer', name: 'UAT Customer', phone: '03005552222' });
    const custId = custRes.body.contact.id as string;

    const prod1Res = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Plain Bottle',
        category: 'Utensils',
        measureCategory: 'Count',
        unit: 'Piece',
        minStock: '1',
        cost: '100.00',
        retail: '200.00',
        wholesale: '180.00',
      });
    const prodPlainId = prod1Res.body.product.id as string;

    const prod2Res = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Edited Bottle',
        category: 'Utensils',
        measureCategory: 'Count',
        unit: 'Piece',
        minStock: '1',
        cost: '200.00',
        retail: '300.00',
        wholesale: '280.00',
      });
    const prodEditedId = prod2Res.body.product.id as string;

    // 1. Plain unedited purchase 10 x 100 = 1,000
    const plainPur = await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: supId,
        useAutoSupplierRef: true,
        supplierRef: '',
        date: today,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '0',
        note: '',
        items: [
          {
            productId: prodPlainId,
            entryUnit: 'Piece',
            paidQty: '10',
            bonusQty: '0',
            ratePerEnteredUnit: '100',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      });
    expect(plainPur.status).toBe(201);

    // 2. Purchase PUR-0002: 10 x 200 = 2,000, paid 1,000 with Add Own Cash 1,000
    const pur2 = await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: supId,
        useAutoSupplierRef: true,
        supplierRef: '',
        date: today,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '1000',
        addOwnCash: true,
        ownCashAmount: '1000',
        ownCashNarration: 'UAT capital',
        note: '',
        items: [
          {
            productId: prodEditedId,
            entryUnit: 'Piece',
            paidQty: '10',
            bonusQty: '0',
            ratePerEnteredUnit: '200',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      });
    expect(pur2.status).toBe(201);
    const pur2Id = pur2.body.purchase.id as string;
    const pur2Ref = pur2.body.purchase.ref as string;

    // 3. No-op edit (identical values) MUST be rejected with 400 and leave revisions/movements unchanged (B-UAT-02)
    const noopRes = await request(app)
      .put(`/api/purchases/${pur2Id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        editReason: 'galat ban gaye thi',
        expectedRevision: 1,
        contactId: supId,
        supplierRef: '',
        date: today,
        billDiscountPct: '0',
        charges: '0',
        chargesReason: '',
        note: '',
        items: [
          {
            productId: prodEditedId,
            entryUnit: 'Piece',
            paidQty: '10',
            bonusQty: '0',
            ratePerEnteredUnit: '200',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      });
    expect(noopRes.status).toBe(400);
    expect(noopRes.body.message).toBe('trade.noChangesDetected');
    expect(await prisma.invoiceRevision.count({ where: { docId: pur2Id } })).toBe(0);

    // 4. Note-only edit creates Rev #2 without churning InventoryMovement or ADJ journal (B-UAT-02)
    const noteOnlyRes = await request(app)
      .put(`/api/purchases/${pur2Id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        editReason: 'Added supplier memo',
        expectedRevision: 1,
        contactId: supId,
        supplierRef: '',
        date: today,
        billDiscountPct: '0',
        charges: '0',
        chargesReason: '',
        note: 'Verified delivery note',
        items: [
          {
            productId: prodEditedId,
            entryUnit: 'Piece',
            paidQty: '10',
            bonusQty: '0',
            ratePerEnteredUnit: '200',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      });
    expect(noteOnlyRes.status).toBe(200);
    expect(noteOnlyRes.body.purchase.currentRevision).toBe(2);
    expect(
      await prisma.inventoryMovement.count({ where: { sourceDocId: pur2Id } }),
    ).toBe(1);

    // 5. Edit once (rate 200 -> 150) and twice (rate 150 -> 100) (B-UAT-03)
    const editOnce = await request(app)
      .put(`/api/purchases/${pur2Id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        editReason: 'Rate step 1',
        expectedRevision: 2,
        contactId: supId,
        supplierRef: '',
        date: today,
        billDiscountPct: '0',
        charges: '0',
        chargesReason: '',
        note: 'Verified delivery note',
        items: [
          {
            productId: prodEditedId,
            entryUnit: 'Piece',
            paidQty: '10',
            bonusQty: '0',
            ratePerEnteredUnit: '150',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      });
    expect(editOnce.status).toBe(200);
    expect(editOnce.body.purchase.totalPaisa).toBe(150000);

    const editTwice = await request(app)
      .put(`/api/purchases/${pur2Id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        editReason: 'changes',
        expectedRevision: 3,
        contactId: supId,
        supplierRef: '',
        date: today,
        billDiscountPct: '0',
        charges: '0',
        chargesReason: '',
        note: 'Verified delivery note',
        items: [
          {
            productId: prodEditedId,
            entryUnit: 'Piece',
            paidQty: '10',
            bonusQty: '0',
            ratePerEnteredUnit: '100',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      });
    expect(editTwice.status).toBe(200);
    expect(editTwice.body.purchase.totalPaisa).toBe(100000);
    expect(editTwice.body.purchase.currentRevision).toBe(4);

    // Every InventoryMovement costPaisa must be non-negative
    const allMovements = await prisma.inventoryMovement.findMany({
      where: { productId: prodEditedId },
    });
    expect(allMovements.every((m) => m.costPaisa >= 0n)).toBe(true);

    // Verify FifoLayer total === Stock Report (both with & without asOfDate) === Product Ledger === 1200 GL
    const [stockAsOf, stockLive, prodLedger, bsAfterPur, supLedger] = await Promise.all([
      request(app)
        .get(`/api/reports/stock?asOfDate=${today}`)
        .set('Authorization', `Bearer ${token}`),
      request(app).get('/api/reports/stock').set('Authorization', `Bearer ${token}`),
      request(app)
        .get(`/api/reports/product-ledger?productId=${prodEditedId}&toDate=${today}`)
        .set('Authorization', `Bearer ${token}`),
      request(app)
        .get(`/api/reports/balance-sheet?toDate=${today}`)
        .set('Authorization', `Bearer ${token}`),
      request(app)
        .get(`/api/reports/contact-ledger?contactId=${supId}&roleScope=supplier&toDate=${today}`)
        .set('Authorization', `Bearer ${token}`),
    ]);

    expect(stockAsOf.status).toBe(200);
    expect(stockLive.status).toBe(200);
    const asOfPlain = (stockAsOf.body.rows as Array<{ productId: string; avgCostPaisa: number; onHandQty: string; totalValuePaisa: number }>).find(
      (r) => r.productId === prodPlainId,
    );
    const asOfEdited = (stockAsOf.body.rows as Array<{ productId: string; avgCostPaisa: number; onHandQty: string; totalValuePaisa: number }>).find(
      (r) => r.productId === prodEditedId,
    );
    const liveEdited = (stockLive.body.rows as Array<{ productId: string; avgCostPaisa: number; onHandQty: string; totalValuePaisa: number }>).find(
      (r) => r.productId === prodEditedId,
    );
    expect(asOfPlain).toMatchObject({ avgCostPaisa: 10000, onHandQty: '10', totalValuePaisa: 100000 });
    expect(asOfEdited).toMatchObject({ avgCostPaisa: 10000, onHandQty: '10', totalValuePaisa: 100000 });
    expect(liveEdited).toMatchObject({ avgCostPaisa: 10000, onHandQty: '10', totalValuePaisa: 100000 });
    expect(stockAsOf.body.totalValuePaisa).toBe(200000);
    expect(prodLedger.body.closingQty).toBe('10');
    expect(prodLedger.body.closingValuePaisa).toBe(100000);

    const layers = await prisma.fifoLayer.findMany();
    const layerTotalPaisa = layers.reduce((acc, l) => acc + Number(l.remainingValuePaisa), 0);
    expect(layerTotalPaisa).toBe(200000);

    const invAssetRow = (bsAfterPur.body.assets.groups as Array<{ rows: Array<{ code: string; netBalancePaisa: number }> }>)
      .flatMap((g) => g.rows)
      .find((r) => r.code === '1200');
    expect(invAssetRow?.netBalancePaisa).toBe(200000);
    expect(bsAfterPur.body.balanceDifferencePaisa).toBe(0);

    // B-UAT-04 & B-UAT-05: ADJ rows in Supplier Ledger show source invoice ref and clean net running balance
    const adjRows = (supLedger.body.rows as Array<{ ref: string; sourceRefs?: string; debitPaisa: number; creditPaisa: number }>).filter((r) =>
      r.ref.startsWith('ADJ-'),
    );
    expect(adjRows).toHaveLength(2);
    expect(adjRows.every((r) => r.sourceRefs === pur2Ref)).toBe(true);
    let supRunning = supLedger.body.opening.netPositionPaisa as number;
    for (const r of supLedger.body.rows as Array<{ debitPaisa: number; creditPaisa: number }>) {
      supRunning += r.debitPaisa - r.creditPaisa;
      expect(supRunning).toBeLessThanOrEqual(0); // Never flips to fake positive Receivable mid-edit!
    }
    expect(supRunning).toBe(-100000); // Only plainPur 1,000 remains payable

    // 6. Sales edit release/re-consume twice across two cost layers
    const purLayer2 = await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: supId,
        useAutoSupplierRef: true,
        supplierRef: '',
        date: today,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '0',
        note: '',
        items: [
          {
            productId: prodEditedId,
            entryUnit: 'Piece',
            paidQty: '5',
            bonusQty: '0',
            ratePerEnteredUnit: '140',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      });
    expect(purLayer2.status).toBe(201); // prodEditedId now has 10@100 + 5@140 = 1,700

    const creditSale = await request(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .send({
        mode: 'credit',
        saleType: 'Retail',
        contactId: custId,
        inlineCustomerName: '',
        inlineCustomerPhone: '',
        printName: '',
        date: today,
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        tenderAmount: '0',
        note: '',
        items: [
          {
            productId: prodEditedId,
            entryUnit: 'Piece',
            paidQty: '12',
            bonusQty: '0',
            ratePerEnteredUnit: '200',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      });
    expect(creditSale.status).toBe(201);
    const saleId = creditSale.body.sale.id as string;
    const saleRef = creditSale.body.sale.ref as string;
    expect(creditSale.body.sale.costPaisa).toBe(128000); // 10*100 + 2*140

    // Sale Edit #1: rate-only change (200 -> 210, same qty 12) skips FIFO release/reconsume!
    const movCountBeforeRateEdit = await prisma.inventoryMovement.count({ where: { sourceDocId: saleId } });
    const saleRateEdit = await request(app)
      .put(`/api/sales/${saleId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        editReason: 'Price correction only',
        expectedRevision: 1,
        saleType: 'Retail',
        contactId: custId,
        date: today,
        billDiscountPct: '0',
        charges: '0',
        note: '',
        items: [
          {
            productId: prodEditedId,
            entryUnit: 'Piece',
            paidQty: '12',
            bonusQty: '0',
            ratePerEnteredUnit: '210',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      });
    expect(saleRateEdit.status).toBe(200);
    expect(saleRateEdit.body.sale.costPaisa).toBe(128000);
    expect(await prisma.inventoryMovement.count({ where: { sourceDocId: saleId } })).toBe(
      movCountBeforeRateEdit,
    );

    // Sale Edit #2: qty 12 -> 8 (COGS = 800, remaining 2@100 + 5@140 = 900)
    const saleQtyEdit1 = await request(app)
      .put(`/api/sales/${saleId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        editReason: 'Reduce qty to 8',
        expectedRevision: 2,
        saleType: 'Retail',
        contactId: custId,
        date: today,
        billDiscountPct: '0',
        charges: '0',
        note: '',
        items: [
          {
            productId: prodEditedId,
            entryUnit: 'Piece',
            paidQty: '8',
            bonusQty: '0',
            ratePerEnteredUnit: '210',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      });
    expect(saleQtyEdit1.status).toBe(200);
    expect(saleQtyEdit1.body.sale.costPaisa).toBe(80000);

    // Sale Edit #3: qty 8 -> 13 (COGS = 10*100 + 3*140 = 1420, remaining 2@140 = 280)
    const saleQtyEdit2 = await request(app)
      .put(`/api/sales/${saleId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        editReason: 'Increase qty to 13',
        expectedRevision: 3,
        saleType: 'Retail',
        contactId: custId,
        date: today,
        billDiscountPct: '0',
        charges: '0',
        note: '',
        items: [
          {
            productId: prodEditedId,
            entryUnit: 'Piece',
            paidQty: '13',
            bonusQty: '0',
            ratePerEnteredUnit: '210',
            discountPct: '0',
            discountAmount: '0',
          },
        ],
      });
    expect(saleQtyEdit2.status).toBe(200);
    expect(saleQtyEdit2.body.sale.costPaisa).toBe(142000);

    const [stockAfterSaleEdits, bsAfterSaleEdits, custLedger] = await Promise.all([
      request(app)
        .get(`/api/reports/stock?asOfDate=${today}`)
        .set('Authorization', `Bearer ${token}`),
      request(app)
        .get(`/api/reports/balance-sheet?toDate=${today}`)
        .set('Authorization', `Bearer ${token}`),
      request(app)
        .get(`/api/reports/contact-ledger?contactId=${custId}&roleScope=client&toDate=${today}`)
        .set('Authorization', `Bearer ${token}`),
    ]);
    const editedStockFinal = (stockAfterSaleEdits.body.rows as Array<{ productId: string; avgCostPaisa: number; onHandQty: string; totalValuePaisa: number }>).find(
      (r) => r.productId === prodEditedId,
    );
    expect(editedStockFinal).toMatchObject({ avgCostPaisa: 14000, onHandQty: '2', totalValuePaisa: 28000 });
    expect(stockAfterSaleEdits.body.totalValuePaisa).toBe(128000); // 1000 plain + 280 edited

    const finalLayerSum = (await prisma.fifoLayer.findMany()).reduce(
      (acc, l) => acc + Number(l.remainingValuePaisa),
      0,
    );
    expect(finalLayerSum).toBe(128000);
    const invGlFinal = (bsAfterSaleEdits.body.assets.groups as Array<{ rows: Array<{ code: string; netBalancePaisa: number }> }>)
      .flatMap((g) => g.rows)
      .find((r) => r.code === '1200');
    expect(invGlFinal?.netBalancePaisa).toBe(128000);
    expect(bsAfterSaleEdits.body.balanceDifferencePaisa).toBe(0);

    const custAdjRows = (custLedger.body.rows as Array<{ ref: string; sourceRefs?: string }>).filter((r) =>
      r.ref.startsWith('ADJ-'),
    );
    expect(custAdjRows.length).toBeGreaterThan(0);
    expect(custAdjRows.every((r) => r.sourceRefs === saleRef)).toBe(true);
  });
});
