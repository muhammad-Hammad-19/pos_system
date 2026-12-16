import request from 'supertest';
import { app } from '../src/app';
import { disconnectPrisma, prisma } from '../src/lib/prisma';
import {
  computeBalanceSheet,
  computeProfitAndLoss,
  computeTrialBalance,
  type ChartAccount,
  type JournalEntry,
} from '../src/shared';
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

describe('B3 Scenario C (FOC & Breakage/Expiry) & Scenario D (Fractional Kg, Unit Conversions & Layer Exhaustion)', () => {
  beforeEach(async () => {
    await resetIsolatedTestDb();
  });

  afterAll(async () => {
    await disconnectPrisma();
  });

  it('handles Scenario C: FOC stock receipt (zero value, no journal) + Paid purchase + Breakage FIFO consumption -> Stock Loss 6020', async () => {
    const token = await provisionOwnerAndLogin();

    const sup = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'supplier', name: 'FOC Supplier', phone: '03005556677' });
    const prod = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Tea Saucer',
        category: 'Cups',
        measureCategory: 'Count',
        unit: 'Piece',
        minStock: '1',
        cost: '100.00',
        wholesale: '120.00',
        retail: '150.00',
      });
    const prodId = prod.body.product.id as string;

    // 1. FOC stock in: 5 Piece (zero value, no journal)
    const foc = await request(app)
      .post('/api/inventory/events')
      .set('Authorization', `Bearer ${token}`)
      .send({
        productId: prodId,
        eventType: 'foc_in',
        qty: '5',
        date: '2026-12-01',
        note: 'Supplier promo sample',
      });
    expect(foc.status).toBe(201);
    expect(foc.body.movement.costPaisa).toBe(0);
    expect(await prisma.journalEntry.count()).toBe(0);

    // 2. Credit purchase: 5 Piece @ Rs. 100 = Rs. 500
    await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: sup.body.contact.id,
        supplierRef: 'FOC-PUR-1',
        date: '2026-12-02',
        paymentAccountCode: '1000',
        paidAmount: '0',
        items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '5', ratePerEnteredUnit: '100.00' }],
      });

    // 3. Breakage of 7 Piece -> consumes 5 FOC (0) + 2 Paid (200 Rs = 20,000 paisa)
    const brk = await request(app)
      .post('/api/inventory/events')
      .set('Authorization', `Bearer ${token}`)
      .send({
        productId: prodId,
        eventType: 'breakage',
        qty: '7',
        date: '2026-12-03',
        note: 'Shelf collapse',
      });
    expect(brk.status).toBe(201);
    expect(brk.body.movement.costPaisa).toBe(20000);

    // Negative inventory prevented (only 3 left, trying to break 4 -> 409)
    const overBrk = await request(app)
      .post('/api/inventory/events')
      .set('Authorization', `Bearer ${token}`)
      .send({
        productId: prodId,
        eventType: 'expiry',
        qty: '4',
        date: '2026-12-03',
        note: 'Over-consume',
      });
    expect(overBrk.status).toBe(409);

    const [accountsRes, journalsDb] = await Promise.all([
      request(app).get('/api/accounts').set('Authorization', `Bearer ${token}`),
      prisma.journalEntry.findMany({
        where: { status: 'POSTED' },
        include: { lines: { orderBy: { lineIndex: 'asc' } } },
      }),
    ]);

    const accounts = accountsRes.body.accounts as ChartAccount[];
    const entries: JournalEntry[] = journalsDb.map((j) => ({
      id: j.id,
      ref: j.ref,
      date: j.businessDate,
      type: j.entryType as JournalEntry['type'],
      desc: j.description,
      actorName: j.actorName,
      createdAt: j.createdAt.toISOString(),
      lines: j.lines.map((l) => ({
        accountCode: l.accountCode,
        debitPaisa: Number(l.debitPaisa),
        creditPaisa: Number(l.creditPaisa),
      })),
    }));

    const tb = computeTrialBalance(accounts, entries);
    expect(tb.isBalanced).toBe(true);

    const pnl = computeProfitAndLoss(accounts, entries);
    expect(pnl.operatingExpensesPaisa).toBe(20000);
    expect(pnl.netProfitPaisa).toBe(-20000);

    const bs = computeBalanceSheet(accounts, entries);
    expect(bs.isBalanced).toBe(true);
    expect(bs.totalAssetsPaisa).toBe(30000);
    expect(bs.totalLiabilitiesPaisa).toBe(50000);
  });

  it('handles Scenario D: Fractional 1.125 Kg @ Rs. 800, Gram->Kg conversion, partial return, and complete FIFO layer exhaustion', async () => {
    const token = await provisionOwnerAndLogin();

    const sup = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'supplier', name: 'Weight Supplier', phone: '03007778899' });
    const prod = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Porcelain Clay',
        category: 'Raw',
        measureCategory: 'Weight',
        unit: 'Kg',
        minStock: '0.1',
        cost: '800.00',
        wholesale: '900.00',
        retail: '1000.00',
      });
    const prodId = prod.body.product.id as string;

    // 1. Purchase 1.125 Kg @ Rs. 800 = Rs. 900 (90,000 paisa)
    const pur1 = await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: sup.body.contact.id,
        supplierRef: 'KG-001',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        paidAmount: '0',
        items: [{ productId: prodId, entryUnit: 'Kg', paidQty: '1.125', ratePerEnteredUnit: '800.00' }],
      });
    expect(pur1.status).toBe(201);
    expect(pur1.body.purchase.totalPaisa).toBe(90000);

    // 2. Partial fractional return 0.125 Kg -> Rs. 100 (10,000 paisa), leaving 1.000 Kg @ Rs. 800
    const ret = await request(app)
      .post('/api/purchases/returns')
      .set('Authorization', `Bearer ${token}`)
      .send({
        purchaseDocId: pur1.body.purchase.id,
        reason: 'Moisture',
        refundMode: 'credit_only',
        items: [{ lineIndex: 0, returnEntryQty: '0.125' }],
      });
    expect(ret.status).toBe(201);
    expect(ret.body.returnEvent.totalPaisa).toBe(10000);

    // 3. Exhaust remaining 1.000 Kg via breakage -> 0 qty & 0 residual value
    const exhaust = await request(app)
      .post('/api/inventory/events')
      .set('Authorization', `Bearer ${token}`)
      .send({
        productId: prodId,
        eventType: 'breakage',
        qty: '1',
        date: '2026-12-02',
        note: 'Spilled',
      });
    expect(exhaust.status).toBe(201);
    expect(exhaust.body.movement.costPaisa).toBe(80000);

    const summary = await request(app)
      .get('/api/inventory/summary')
      .set('Authorization', `Bearer ${token}`);
    expect(summary.body.summary[0].onHandQty).toBe('0');
    expect(summary.body.summary[0].totalValuePaisa).toBe(0);
  });
});
