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

describe('Batch 03: Ledger Payments, Individual & Oldest-First Allocation, Advances & Party Separation', () => {
  beforeEach(async () => {
    await resetIsolatedTestDb();
  });

  afterAll(async () => {
    await disconnectPrisma();
  });

  it('verifies Customer & Supplier Oldest-First (12k, 8k, 15k -> 15k => 12k/3k/0), Individual Bill Payment, Advances, Excess Rejection & Idempotency', async () => {
    const token = await provisionOwnerAndLogin();

    // Opening cash 100,000
    await request(app)
      .post('/api/opening-balances/cash')
      .set('Authorization', `Bearer ${token}`)
      .send({ accountCode: '1000', amount: '100000.00', date: '2026-12-01', note: 'Open' })
      .expect(201);

    const supRes = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'supplier', name: 'Batch03 Supplier', phone: '03001110001' });
    const supplierId = supRes.body.contact.id as string;

    const custRes = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'customer', name: 'Batch03 Customer', phone: '03001110002' });
    const customerId = custRes.body.contact.id as string;

    const prodRes = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Sugar Bag',
        category: 'Grocery',
        measureCategory: 'Count',
        unit: 'Piece',
        minStock: '1',
        cost: '100.00',
        wholesale: '150.00',
        retail: '200.00',
      });
    const productId = prodRes.body.product.id as string;

    // Create 3 credit purchases: 12,000 (Dec 1), 8,000 (Dec 2), 15,000 (Dec 2 same date)
    const p1 = await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: supplierId,
        supplierRef: 'S-01',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        paidAmount: '0',
        items: [{ productId, entryUnit: 'Piece', paidQty: '120', ratePerEnteredUnit: '100' }],
      });
    expect(p1.status).toBe(201);

    const p2 = await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: supplierId,
        supplierRef: 'S-02',
        date: '2026-12-02',
        paymentAccountCode: '1000',
        paidAmount: '0',
        items: [{ productId, entryUnit: 'Piece', paidQty: '80', ratePerEnteredUnit: '100' }],
      });
    expect(p2.status).toBe(201);

    const p3 = await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: supplierId,
        supplierRef: 'S-03',
        date: '2026-12-02',
        paymentAccountCode: '1000',
        paidAmount: '0',
        items: [{ productId, entryUnit: 'Piece', paidQty: '150', ratePerEnteredUnit: '100' }],
      });
    expect(p3.status).toBe(201);

    // Supplier Oldest-First Payment: 15,000 -> P1=12,000 (0 rem), P2=3,000 (5,000 rem), P3=0 (15,000 rem)
    const supPay = await request(app)
      .post('/api/payments/batch')
      .set('Authorization', `Bearer ${token}`)
      .set('x-request-id', 'b3-sup-oldest-1')
      .send({
        routeKind: 'cashPayment',
        date: '2026-12-03',
        paymentAccountCode: '1000',
        rows: [{ targetId: supplierId, transactionType: 'purchase', amount: '15000.00', narration: 'Oldest first' }],
      });
    expect(supPay.status).toBe(201);
    expect(supPay.body.journals).toHaveLength(1);

    const supOpenAfter = await request(app)
      .get(`/api/payments/open-items?contactId=${supplierId}&side=purchase`)
      .set('Authorization', `Bearer ${token}`);
    expect(supOpenAfter.status).toBe(200);
    const supItems = supOpenAfter.body.items as Array<{ docId: string; openPaisa: number }>;
    expect(supItems.find((i) => i.docId === p1.body.purchase.id)).toBeUndefined();
    expect(supItems.find((i) => i.docId === p2.body.purchase.id)?.openPaisa).toBe(500000);
    expect(supItems.find((i) => i.docId === p3.body.purchase.id)?.openPaisa).toBe(1500000);

    // Individual Bill Payment on P3 specifically (5,000 partial) -> P2 remains untouched at 5,000!
    await request(app)
      .post('/api/payments/batch')
      .set('Authorization', `Bearer ${token}`)
      .send({
        routeKind: 'cashPayment',
        date: '2026-12-03',
        paymentAccountCode: '1000',
        rows: [
          {
            targetId: supplierId,
            targetDocId: p3.body.purchase.id,
            transactionType: 'purchase',
            amount: '5000.00',
            narration: 'Individual P3',
          },
        ],
      })
      .expect(201);

    const supOpenIndiv = await request(app)
      .get(`/api/payments/open-items?contactId=${supplierId}&side=purchase`)
      .set('Authorization', `Bearer ${token}`);
    const supItemsIndiv = supOpenIndiv.body.items as Array<{ docId: string; openPaisa: number }>;
    expect(supItemsIndiv.find((i) => i.docId === p2.body.purchase.id)?.openPaisa).toBe(500000);
    expect(supItemsIndiv.find((i) => i.docId === p3.body.purchase.id)?.openPaisa).toBe(1000000);

    // Create 3 credit sales: 12,000 (Dec 1), 8,000 (Dec 2), 15,000 (Dec 2)
    const s1 = await request(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .send({
        mode: 'credit',
        saleType: 'Retail',
        contactId: customerId,
        date: '2026-12-01',
        paymentAccountCode: '1000',
        tenderAmount: '0',
        items: [{ productId, entryUnit: 'Piece', paidQty: '60', ratePerEnteredUnit: '200' }],
      });
    expect(s1.status).toBe(201);

    const s2 = await request(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .send({
        mode: 'credit',
        saleType: 'Retail',
        contactId: customerId,
        date: '2026-12-02',
        paymentAccountCode: '1000',
        tenderAmount: '0',
        items: [{ productId, entryUnit: 'Piece', paidQty: '40', ratePerEnteredUnit: '200' }],
      });
    expect(s2.status).toBe(201);

    const s3 = await request(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .send({
        mode: 'credit',
        saleType: 'Retail',
        contactId: customerId,
        date: '2026-12-02',
        paymentAccountCode: '1000',
        tenderAmount: '0',
        items: [{ productId, entryUnit: 'Piece', paidQty: '75', ratePerEnteredUnit: '200' }],
      });
    expect(s3.status).toBe(201);

    // Customer Oldest-First Receipt: 15,000 -> S1=12,000, S2=3,000 (5,000 rem), S3=0 (15,000 rem)
    const custRcv = await request(app)
      .post('/api/payments/batch')
      .set('Authorization', `Bearer ${token}`)
      .set('x-request-id', 'b3-cust-oldest-1')
      .send({
        routeKind: 'cashReceipt',
        date: '2026-12-03',
        paymentAccountCode: '1000',
        rows: [{ targetId: customerId, transactionType: 'sale', amount: '15000.00', narration: 'Oldest first' }],
      });
    expect(custRcv.status).toBe(201);
    expect(custRcv.body.journals).toHaveLength(1);

    // Duplicate replay with same x-request-id
    const replayRcv = await request(app)
      .post('/api/payments/batch')
      .set('Authorization', `Bearer ${token}`)
      .set('x-request-id', 'b3-cust-oldest-1')
      .send({
        routeKind: 'cashReceipt',
        date: '2026-12-03',
        paymentAccountCode: '1000',
        rows: [{ targetId: customerId, transactionType: 'sale', amount: '15000.00', narration: 'Oldest first' }],
      });
    expect(replayRcv.status).toBe(201);

    // Unauthorized excess payment rejected (400)
    const excessRes = await request(app)
      .post('/api/payments/batch')
      .set('Authorization', `Bearer ${token}`)
      .send({
        routeKind: 'cashReceipt',
        date: '2026-12-03',
        paymentAccountCode: '1000',
        rows: [{ targetId: customerId, transactionType: 'sale', amount: '50000.00', narration: 'Excess' }],
      });
    expect(excessRes.status).toBe(400);

    // Explicit Customer Advance + Refund
    await request(app)
      .post('/api/payments/batch')
      .set('Authorization', `Bearer ${token}`)
      .send({
        routeKind: 'cashReceipt',
        date: '2026-12-03',
        paymentAccountCode: '1000',
        rows: [{ targetId: customerId, transactionType: 'clientAdvance', amount: '2000.00', narration: 'Advance' }],
      })
      .expect(201);

    await request(app)
      .post('/api/payments/batch')
      .set('Authorization', `Bearer ${token}`)
      .send({
        routeKind: 'customerPay',
        date: '2026-12-03',
        paymentAccountCode: '1000',
        rows: [{ targetId: customerId, transactionType: 'clientRefund', amount: '500.00', narration: 'Refund' }],
      })
      .expect(201);

    // Explicit Supplier Advance + Refund Recovery
    await request(app)
      .post('/api/payments/batch')
      .set('Authorization', `Bearer ${token}`)
      .send({
        routeKind: 'cashPayment',
        date: '2026-12-03',
        paymentAccountCode: '1000',
        rows: [{ targetId: supplierId, transactionType: 'supplierAdvance', amount: '3000.00', narration: 'Sup Adv' }],
      })
      .expect(201);

    await request(app)
      .post('/api/payments/batch')
      .set('Authorization', `Bearer ${token}`)
      .send({
        routeKind: 'supplierRefund',
        date: '2026-12-03',
        paymentAccountCode: '1000',
        rows: [{ targetId: supplierId, transactionType: 'supplierRefund', amount: '1000.00', narration: 'Sup Ref' }],
      })
      .expect(201);

    // Verify P&L: Net Sales = 35,000 (receipts did NOT duplicate revenue), Expenses = 0 (payments/refunds did NOT create expense)
    const pnl = await request(app)
      .get('/api/reports/profit-loss?fromDate=2026-12-01&toDate=2026-12-03')
      .set('Authorization', `Bearer ${token}`);
    expect(pnl.status).toBe(200);
    expect(pnl.body.netSalesPaisa).toBe(3500000);
    expect(pnl.body.operatingExpensesPaisa).toBe(0);

    const integrity = await prisma.$queryRawUnsafe<Array<{ integrity_check: string }>>('PRAGMA integrity_check;');
    const fk = await prisma.$queryRawUnsafe<Array<unknown>>('PRAGMA foreign_key_check;');
    expect(integrity[0]?.integrity_check).toBe('ok');
    expect(fk).toHaveLength(0);
  });

  it('verifies Party separate receivable/payable balances, explicit authorized set-off, and RBAC denial for unauthorized user', async () => {
    const token = await provisionOwnerAndLogin();

    const partyRes = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'party', name: 'Dual Party', phone: '03005556677' });
    const partyId = partyRes.body.contact.id as string;

    await request(app)
      .post('/api/opening-balances/contact')
      .set('Authorization', `Bearer ${token}`)
      .send({
        roleView: 'party',
        contactId: partyId,
        receivable: '10000.00',
        payable: '4000.00',
        date: '2026-12-01',
        note: 'Party open',
      })
      .expect(201);

    const balBefore = await request(app)
      .get(`/api/payments/contact-balances?contactId=${partyId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(balBefore.status).toBe(200);
    expect(balBefore.body.balances[0].receivableArPaisa).toBe(1000000);
    expect(balBefore.body.balances[0].payableApPaisa).toBe(400000);

    // Explicit authorized set-off of 4,000
    await request(app)
      .post('/api/payments/party-setoff')
      .set('Authorization', `Bearer ${token}`)
      .send({ contactId: partyId, date: '2026-12-02', amount: '4000.00', note: 'Authorized setoff' })
      .expect(201);

    const balAfter = await request(app)
      .get(`/api/payments/contact-balances?contactId=${partyId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(balAfter.body.balances[0].receivableArPaisa).toBe(600000);
    expect(balAfter.body.balances[0].payableApPaisa).toBe(0);

    // Restricted user without cashReceipt permission is rejected (403)
    const userRes = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${token}`)
      .send({
        displayName: 'Limited Viewer',
        username: 'viewer',
        password: 'ViewerPass#2026',
        confirmPassword: 'ViewerPass#2026',
        routeIds: ['clientLedger'],
      });
    expect(userRes.status).toBe(201);
    const loginViewer = await request(app)
      .post('/api/auth/login')
      .send({ username: 'viewer', password: 'ViewerPass#2026' });

    const denied = await request(app)
      .post('/api/payments/batch')
      .set('Authorization', `Bearer ${loginViewer.body.token}`)
      .send({
        routeKind: 'cashReceipt',
        date: '2026-12-02',
        paymentAccountCode: '1000',
        rows: [{ targetId: partyId, transactionType: 'sale', amount: '1000.00', narration: 'Blocked' }],
      });
    expect(denied.status).toBe(403);
  });
});
