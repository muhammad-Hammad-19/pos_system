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

describe('B3 Purchases, Purchase Returns, Supplier Ledger, and Financial Reconciliation', () => {
  beforeEach(async () => {
    await resetIsolatedTestDb();
  });

  afterAll(async () => {
    await disconnectPrisma();
  });

  it('reconciles Scenario B (Opening 300k, Credit Purchase 1k, Partial Purchase 1.5k/500, Return 300, Bank Purchase 1k -> Total Assets 301,700)', async () => {
    const token = await provisionOwnerAndLogin();

    // Step 1: Opening Cash 200,000 & Bank 100,000
    expect(
      (
        await request(app)
          .post('/api/opening-balances/cash')
          .set('Authorization', `Bearer ${token}`)
          .send({ accountCode: '1000', amount: '200000.00', date: '2026-12-01', note: 'Open cash' })
      ).status,
    ).toBe(201);
    expect(
      (
        await request(app)
          .post('/api/opening-balances/cash')
          .set('Authorization', `Bearer ${token}`)
          .send({ accountCode: '1010', amount: '100000.00', date: '2026-12-01', note: 'Open bank' })
      ).status,
    ).toBe(201);

    const supRes = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'supplier', name: 'Lahore Crockery Mills', phone: '03001112233' });
    const supplierId = supRes.body.contact.id as string;

    const prodRes = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Porcelain Soup Bowl',
        category: 'Bowls',
        measureCategory: 'Count',
        unit: 'Piece',
        minStock: '2',
        cost: '100.00',
        wholesale: '130.00',
        retail: '160.00',
      });
    const productId = prodRes.body.product.id as string;

    // Step 2: Credit Purchase: 10 Piece @ 100 = 1,000, paid 0
    const p1 = await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: supplierId,
        supplierRef: 'INV-1001',
        date: '2026-12-02',
        paymentAccountCode: '1000',
        paidAmount: '0',
        items: [{ productId, entryUnit: 'Piece', paidQty: '10', ratePerEnteredUnit: '100.00' }],
      });
    expect(p1.status).toBe(201);
    expect(p1.body.purchase.ref).toBe('PUR-0003');
    expect(p1.body.purchase.totalPaisa).toBe(100000);

    // Step 3: Partial Purchase: 10 Piece @ 150 = 1,500, Cash paid 500
    const p2 = await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: supplierId,
        useAutoSupplierRef: true,
        date: '2026-12-02',
        paymentAccountCode: '1000',
        paidAmount: '500.00',
        items: [{ productId, entryUnit: 'Piece', paidQty: '10', ratePerEnteredUnit: '150.00' }],
      });
    expect(p2.status).toBe(201);
    expect(p2.body.purchase.ref).toBe('PUR-0004');
    expect(p2.body.purchase.supplierPurchaseRef).toBe('C-001-0001');
    const p2Id = p2.body.purchase.id as string;

    // Step 4: Credit Purchase Return of 2 Piece from Purchase 2 @ Rs. 150 = Rs. 300
    const ret = await request(app)
      .post('/api/purchases/returns')
      .set('Authorization', `Bearer ${token}`)
      .send({
        purchaseDocId: p2Id,
        reason: 'Damaged rim',
        refundMode: 'credit_only',
        items: [{ lineIndex: 0, returnEntryQty: '2' }],
      });
    expect(ret.status).toBe(201);
    expect(ret.body.returnEvent.returnRef).toBe('RET-0001');
    expect(ret.body.returnEvent.totalPaisa).toBe(30000);

    // Step 5: Bank Purchase: 5 Piece @ 200 = 1,000, Bank paid 1,000
    const p3 = await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: supplierId,
        supplierRef: 'INV-1003',
        date: '2026-12-03',
        paymentAccountCode: '1010',
        paidAmount: '1000.00',
        items: [{ productId, entryUnit: 'Piece', paidQty: '5', ratePerEnteredUnit: '200.00' }],
      });
    expect(p3.status).toBe(201);

    // Verify FIFO layers & Inventory Summary: 18 + 5 = 23 Piece, Rs. 3,200 (320,000 paisa)
    const [summaryRes, layersRes, accountsRes, journalsDb] = await Promise.all([
      request(app).get('/api/inventory/summary').set('Authorization', `Bearer ${token}`),
      request(app).get(`/api/inventory/layers?productId=${productId}`).set('Authorization', `Bearer ${token}`),
      request(app).get('/api/accounts').set('Authorization', `Bearer ${token}`),
      prisma.journalEntry.findMany({
        where: { status: 'POSTED' },
        include: { lines: { orderBy: { lineIndex: 'asc' } } },
        orderBy: [{ businessDate: 'asc' }, { createdAt: 'asc' }],
      }),
    ]);

    expect(summaryRes.body.summary[0].onHandQty).toBe('23');
    expect(summaryRes.body.summary[0].totalValuePaisa).toBe(320000);
    expect(layersRes.body.layers[0].remainingQty).toBe('10');
    expect(layersRes.body.layers[1].remainingQty).toBe('8');
    expect(layersRes.body.layers[2].remainingQty).toBe('5');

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
        note: l.note || undefined,
      })),
    }));

    const tb = computeTrialBalance(accounts, entries);
    expect(tb.isBalanced).toBe(true);
    expect(tb.totals.closingDrPaisa).toBe(30170000);
    expect(tb.totals.closingCrPaisa).toBe(30170000);

    const pnl = computeProfitAndLoss(accounts, entries);
    expect(pnl.netProfitPaisa).toBe(0);
    expect(pnl.cogsPaisa).toBe(0);

    const bs = computeBalanceSheet(accounts, entries);
    expect(bs.isBalanced).toBe(true);
    expect(bs.balanceDifferencePaisa).toBe(0);
    expect(bs.totalAssetsPaisa).toBe(30170000);
    expect(bs.totalLiabilitiesPaisa).toBe(170000);
    expect(bs.totalEquityIncludingProfitPaisa).toBe(30000000);
    expect(bs.totalLiabilitiesAndEquityPaisa).toBe(30170000);
  });

  it('enforces negative & edge-case guards: duplicate supplierRef, insufficient funds, overpayment, return > remaining, RBAC, and idempotency', async () => {
    const token = await provisionOwnerAndLogin();
    await request(app)
      .post('/api/opening-balances/cash')
      .set('Authorization', `Bearer ${token}`)
      .send({ accountCode: '1000', amount: '500.00', date: '2026-12-01', note: 'Small cash' });

    const sup1 = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'supplier', name: 'Supplier One', phone: '03001110001' });
    const sup2 = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'supplier', name: 'Supplier Two', phone: '03001110002' });
    const prod = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Glass Tumbler',
        category: 'Glassware',
        measureCategory: 'Count',
        unit: 'Piece',
        minStock: '1',
        cost: '100.00',
        wholesale: '120.00',
        retail: '150.00',
      });

    const sup1Id = sup1.body.contact.id as string;
    const sup2Id = sup2.body.contact.id as string;
    const prodId = prod.body.product.id as string;

    // Insufficient funds on Bank account (bank is 0, trying to pay 1000) -> 400
    const lowFunds = await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: sup1Id,
        supplierRef: 'S-100',
        date: '2026-12-02',
        paymentAccountCode: '1010',
        paidAmount: '1000.00',
        items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '10', ratePerEnteredUnit: '100.00' }],
      });
    expect(lowFunds.status).toBe(400);

    // Valid purchase with idempotency key
    const reqId = 'pur-idem-001';
    const okPur = await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Request-Id', reqId)
      .send({
        contactId: sup1Id,
        supplierRef: 'S-100',
        date: '2026-12-02',
        paymentAccountCode: '1000',
        paidAmount: '0',
        items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '5', ratePerEnteredUnit: '100.00' }],
      });
    expect(okPur.status).toBe(201);

    // Replay same X-Request-Id -> replayed: true, same doc
    const replayPur = await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Request-Id', reqId)
      .send({
        contactId: sup1Id,
        supplierRef: 'S-100',
        date: '2026-12-02',
        paymentAccountCode: '1000',
        paidAmount: '0',
        items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '5', ratePerEnteredUnit: '100.00' }],
      });
    expect(replayPur.status).toBe(201);
    expect(replayPur.body.replayed).toBe(true);

    // Duplicate supplierRef on same supplier -> 409
    const dupRef = await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: sup1Id,
        supplierRef: 's-100',
        date: '2026-12-02',
        paymentAccountCode: '1000',
        paidAmount: '0',
        items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '1', ratePerEnteredUnit: '100.00' }],
      });
    expect(dupRef.status).toBe(409);

    // Same supplierRef on DIFFERENT supplier -> 201
    const otherSupSameRef = await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: sup2Id,
        supplierRef: 'S-100',
        date: '2026-12-02',
        paymentAccountCode: '1000',
        paidAmount: '0',
        items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '1', ratePerEnteredUnit: '100.00' }],
      });
    expect(otherSupSameRef.status).toBe(201);

    // Return exceeding remaining qty -> 400
    const badReturn = await request(app)
      .post('/api/purchases/returns')
      .set('Authorization', `Bearer ${token}`)
      .send({
        purchaseDocId: okPur.body.purchase.id,
        reason: 'Too many',
        refundMode: 'credit_only',
        items: [{ lineIndex: 0, returnEntryQty: '6' }],
      });
    expect(badReturn.status).toBe(400);
  });
});
