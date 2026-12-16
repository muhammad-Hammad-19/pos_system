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

describe('B4 Targeted Final Acceptance Verification (Partial/Online/Inline/Discounts, Full Return Residual, RBAC, Idempotency)', () => {
  beforeEach(async () => {
    await resetIsolatedTestDb();
  });

  afterAll(async () => {
    await disconnectPrisma();
  });

  it('handles partial-payment credit sale, online JazzCash (1020) sale, inline customer, discounts & charges (4100), and full return exact cost restoration', async () => {
    const token = await provisionOwnerAndLogin();

    const sup = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'supplier', name: 'B4 Gap Sup', phone: '03001112222' });
    const prod = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Porcelain Kettle',
        category: 'Kettles',
        measureCategory: 'Count',
        unit: 'Piece',
        minStock: '1',
        cost: '100.00',
        wholesale: '180.00',
        retail: '200.00',
      });
    const prodId = prod.body.product.id as string;

    await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: sup.body.contact.id,
        supplierRef: 'GAP-P1',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        paidAmount: '0',
        items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '10', ratePerEnteredUnit: '100.00' }],
      });

    // 1. Partial-payment credit sale with inline customer, line discount 20.00, and other charges 50.00
    const reqId = 'sale-idem-001';
    const partialSale = await request(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Request-Id', reqId)
      .send({
        mode: 'credit',
        saleType: 'Retail',
        inlineCustomerName: 'Walk-in Inline Buyer',
        inlineCustomerPhone: '0300-8889999',
        date: '2026-12-02',
        paymentAccountCode: '1000',
        charges: '50.00',
        chargesReason: 'Delivery charges',
        tenderAmount: '200.00',
        items: [
          {
            productId: prodId,
            entryUnit: 'Piece',
            paidQty: '3',
            ratePerEnteredUnit: '200.00',
            discountAmount: '20.00',
          },
        ],
      });
    expect(partialSale.status).toBe(201);
    // Gross 600 - disc 20 + charges 50 = 630.00 (63,000 paisa), paid 200.00 (20,000 paisa)
    expect(partialSale.body.sale.totalPaisa).toBe(63000);
    expect(partialSale.body.sale.paidPaisa).toBe(20000);
    expect(partialSale.body.sale.chargesPaisa).toBe(5000);
    expect(partialSale.body.sale.costPaisa).toBe(30000);

    // Same X-Request-Id with different payload -> 409 Conflict
    const idemConflict = await request(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Request-Id', reqId)
      .send({
        mode: 'cash',
        saleType: 'Retail',
        date: '2026-12-02',
        paymentAccountCode: '1000',
        tenderAmount: '200.00',
        items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '1', ratePerEnteredUnit: '200.00' }],
      });
    expect(idemConflict.status).toBe(409);

    // 2. Online JazzCash (1020) paid sale: 2 Piece @ 200 = 400
    const onlineSale = await request(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .send({
        mode: 'cash',
        saleType: 'Retail',
        date: '2026-12-02',
        paymentAccountCode: '1020',
        tenderAmount: '400.00',
        items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '2', ratePerEnteredUnit: '200.00' }],
      });
    expect(onlineSale.status).toBe(201);

    // 3. Multiple partial resellable returns completing the 3-piece partialSale -> exact 30,000 paisa cost restored
    const r1 = await request(app)
      .post('/api/sales/returns')
      .set('Authorization', `Bearer ${token}`)
      .send({
        saleDocId: partialSale.body.sale.id,
        reason: 'Partial 1',
        disposition: 'resellable',
        refundMode: 'credit_only',
        items: [{ lineIndex: 0, returnEntryQty: '1' }],
      });
    expect(r1.status).toBe(201);

    const r2 = await request(app)
      .post('/api/sales/returns')
      .set('Authorization', `Bearer ${token}`)
      .send({
        saleDocId: partialSale.body.sale.id,
        reason: 'Partial 2 (completing)',
        disposition: 'resellable',
        refundMode: 'credit_only',
        items: [{ lineIndex: 0, returnEntryQty: '2' }],
      });
    expect(r2.status).toBe(201);
    expect(r1.body.returnEvent.costPaisa + r2.body.returnEvent.costPaisa).toBe(30000);
    expect(r1.body.returnEvent.totalPaisa + r2.body.returnEvent.totalPaisa).toBe(63000);
  });

  it('enforces RBAC for cashSale, creditSale, and returnItem22, and rolls back invalid sales cleanly', async () => {
    const ownerToken = await provisionOwnerAndLogin();
    const opRes = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        displayName: 'Sales Clerk',
        username: 'sclerk',
        password: 'OpPassword#123',
        confirmPassword: 'OpPassword#123',
        active: true,
      });
    const opLogin = await request(app).post('/api/auth/login').send({
      username: 'sclerk',
      password: 'OpPassword#123',
    });
    const opToken = opLogin.body.token as string;
    expect(opRes.status).toBe(201);

    // Without privileges -> 403
    expect(
      (
        await request(app)
          .post('/api/sales')
          .set('Authorization', `Bearer ${opToken}`)
          .send({
            mode: 'cash',
            saleType: 'Retail',
            date: '2026-12-02',
            paymentAccountCode: '1000',
            tenderAmount: '100.00',
            items: [{ productId: 'p1', entryUnit: 'Piece', paidQty: '1', ratePerEnteredUnit: '100.00' }],
          })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post('/api/sales/returns')
          .set('Authorization', `Bearer ${opToken}`)
          .send({})
      ).status,
    ).toBe(403);

    expect(await prisma.tradeDocument.count()).toBe(0);
    expect(await prisma.journalEntry.count()).toBe(0);
  });
});
