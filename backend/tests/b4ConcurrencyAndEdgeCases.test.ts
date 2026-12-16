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

describe('B4 Concurrency (10 stock vs two 7-piece sales), Cash Tender/Change, FOC Sales & RBAC', () => {
  beforeEach(async () => {
    await resetIsolatedTestDb();
  });

  afterAll(async () => {
    await disconnectPrisma();
  });

  it('prevents negative stock under concurrent sales (10 in stock, two 7-piece sales -> at most one succeeds)', async () => {
    const token = await provisionOwnerAndLogin();

    const sup = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'supplier', name: 'Concur Sup', phone: '03001119999' });
    const prod = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Concur Bowl',
        category: 'Bowls',
        measureCategory: 'Count',
        unit: 'Piece',
        minStock: '1',
        cost: '100.00',
        wholesale: '150.00',
        retail: '200.00',
      });
    const prodId = prod.body.product.id as string;

    await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: sup.body.contact.id,
        supplierRef: 'CON-1',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        paidAmount: '0',
        items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '10', ratePerEnteredUnit: '100.00' }],
      });

    const [r1, r2] = await Promise.all([
      request(app)
        .post('/api/sales')
        .set('Authorization', `Bearer ${token}`)
        .send({
          mode: 'cash',
          saleType: 'Retail',
          date: '2026-12-02',
          paymentAccountCode: '1000',
          tenderAmount: '1400.00',
          items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '7', ratePerEnteredUnit: '200.00' }],
        }),
      request(app)
        .post('/api/sales')
        .set('Authorization', `Bearer ${token}`)
        .send({
          mode: 'cash',
          saleType: 'Retail',
          date: '2026-12-02',
          paymentAccountCode: '1000',
          tenderAmount: '1400.00',
          items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '7', ratePerEnteredUnit: '200.00' }],
        }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 409]);

    const summary = await request(app)
      .get('/api/inventory/summary')
      .set('Authorization', `Bearer ${token}`);
    expect(summary.body.summary[0].onHandQty).toBe('3');
  });

  it('handles cash tendered & change (1,500 tendered on 1,250 -> 250 change, 1,250 net cash) and zero-cost FOC sale', async () => {
    const token = await provisionOwnerAndLogin();

    const prod = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'FOC Promo Mug',
        category: 'Mugs',
        measureCategory: 'Count',
        unit: 'Piece',
        minStock: '1',
        cost: '0.00',
        wholesale: '200.00',
        retail: '250.00',
      });
    const prodId = prod.body.product.id as string;

    await request(app)
      .post('/api/inventory/events')
      .set('Authorization', `Bearer ${token}`)
      .send({
        productId: prodId,
        eventType: 'foc_in',
        qty: '10',
        date: '2026-12-01',
        note: 'Free promo stock',
      });

    // Sell 5 Piece @ 250 = 1,250, tender 1,500 -> change 250, COGS 0
    const sale = await request(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .send({
        mode: 'cash',
        saleType: 'Retail',
        date: '2026-12-02',
        paymentAccountCode: '1000',
        tenderAmount: '1500.00',
        items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '5', ratePerEnteredUnit: '250.00' }],
      });
    expect(sale.status).toBe(201);
    expect(sale.body.sale.totalPaisa).toBe(125000);
    expect(sale.body.sale.paidPaisa).toBe(125000);
    expect(sale.body.sale.tenderPaisa).toBe(150000);
    expect(sale.body.sale.changePaisa).toBe(25000);
    expect(sale.body.sale.costPaisa).toBe(0);

    // No zero-value COGS journal created
    const cogsJournals = await prisma.journalEntry.count({
      where: { ref: { endsWith: '-COGS' } },
    });
    expect(cogsJournals).toBe(0);
  });
});
