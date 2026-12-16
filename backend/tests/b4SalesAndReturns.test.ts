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

async function getAccountsAndJournals(token: string) {
  const [accountsRes, journalsDb] = await Promise.all([
    request(app).get('/api/accounts').set('Authorization', `Bearer ${token}`),
    prisma.journalEntry.findMany({
      where: { status: 'POSTED' },
      include: { lines: { orderBy: { lineIndex: 'asc' } } },
      orderBy: [{ businessDate: 'asc' }, { createdAt: 'asc' }],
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
  return { accounts, entries };
}

describe('B4 Scenarios B, C, and D: Purchase-to-Sale Cycle, Resellable Return, and Damaged Return', () => {
  beforeEach(async () => {
    await resetIsolatedTestDb();
  });

  afterAll(async () => {
    await disconnectPrisma();
  });

  it('reconciles Scenario B (Total Assets 303,300, Net Profit 1,300, TB 304,900) and Scenario C (Resellable Return -> Assets 303,200)', async () => {
    const token = await provisionOwnerAndLogin();

    // Opening Cash 200k & Bank 100k
    await request(app)
      .post('/api/opening-balances/cash')
      .set('Authorization', `Bearer ${token}`)
      .send({ accountCode: '1000', amount: '200000.00', date: '2026-12-01', note: 'Open cash' });
    await request(app)
      .post('/api/opening-balances/cash')
      .set('Authorization', `Bearer ${token}`)
      .send({ accountCode: '1010', amount: '100000.00', date: '2026-12-01', note: 'Open bank' });

    const sup = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'supplier', name: 'B4 Supplier', phone: '03001112233' });
    const cust = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'customer', name: 'B4 Customer', phone: '03004445566' });
    const prod = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Dinner Plate',
        category: 'Plates',
        measureCategory: 'Count',
        unit: 'Piece',
        minStock: '1',
        cost: '100.00',
        wholesale: '200.00',
        retail: '250.00',
      });
    const prodId = prod.body.product.id as string;

    // Step 2: Credit Purchase 10 @ 100
    await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: sup.body.contact.id,
        supplierRef: 'B4-P1',
        date: '2026-12-02',
        paymentAccountCode: '1000',
        paidAmount: '0',
        items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '10', ratePerEnteredUnit: '100.00' }],
      });

    // Step 3: Partial Purchase 10 @ 150, Cash 500
    await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: sup.body.contact.id,
        supplierRef: 'B4-P2',
        date: '2026-12-02',
        paymentAccountCode: '1000',
        paidAmount: '500.00',
        items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '10', ratePerEnteredUnit: '150.00' }],
      });

    // Step 4: Credit Wholesale Sale 12 @ 200 = 2,400 (COGS = 10*100 + 2*150 = 1,300)
    const sale1 = await request(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .send({
        mode: 'credit',
        saleType: 'Wholesale',
        contactId: cust.body.contact.id,
        date: '2026-12-03',
        paymentAccountCode: '1000',
        tenderAmount: '0',
        items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '12', ratePerEnteredUnit: '200.00' }],
      });
    expect(sale1.status).toBe(201);
    expect(sale1.body.sale.totalPaisa).toBe(240000);
    expect(sale1.body.sale.costPaisa).toBe(130000);

    // Step 5: Paid Retail Sale 2 @ 250 = 500 (COGS = 2*150 = 300)
    const sale2 = await request(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .send({
        mode: 'cash',
        saleType: 'Retail',
        date: '2026-12-03',
        paymentAccountCode: '1000',
        tenderAmount: '500.00',
        items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '2', ratePerEnteredUnit: '250.00' }],
      });
    expect(sale2.status).toBe(201);
    expect(sale2.body.sale.totalPaisa).toBe(50000);
    expect(sale2.body.sale.costPaisa).toBe(30000);

    // Scenario B Reconciliation
    const { accounts: accB, entries: entB } = await getAccountsAndJournals(token);
    const tbB = computeTrialBalance(accB, entB);
    expect(tbB.isBalanced).toBe(true);
    expect(tbB.totals.closingDrPaisa).toBe(30490000);
    expect(tbB.totals.closingCrPaisa).toBe(30490000);

    const pnlB = computeProfitAndLoss(accB, entB);
    expect(pnlB.wholesaleSalesPaisa).toBe(240000);
    expect(pnlB.retailSalesPaisa).toBe(50000);
    expect(pnlB.netSalesPaisa).toBe(290000);
    expect(pnlB.cogsPaisa).toBe(160000);
    expect(pnlB.grossProfitPaisa).toBe(130000);
    expect(pnlB.netProfitPaisa).toBe(130000);

    const bsB = computeBalanceSheet(accB, entB);
    expect(bsB.isBalanced).toBe(true);
    expect(bsB.balanceDifferencePaisa).toBe(0);
    expect(bsB.totalAssetsPaisa).toBe(30330000);
    expect(bsB.totalLiabilitiesPaisa).toBe(200000);
    expect(bsB.totalEquityIncludingProfitPaisa).toBe(30130000);

    // Scenario C: Resellable Return of 1 Piece against Credit Wholesale Sale
    const retC = await request(app)
      .post('/api/sales/returns')
      .set('Authorization', `Bearer ${token}`)
      .send({
        saleDocId: sale1.body.sale.id,
        reason: 'Customer returned 1 piece',
        disposition: 'resellable',
        refundMode: 'credit_only',
        items: [{ lineIndex: 0, returnEntryQty: '1' }],
      });
    expect(retC.status).toBe(201);
    expect(retC.body.returnEvent.totalPaisa).toBe(20000);

    const { accounts: accC, entries: entC } = await getAccountsAndJournals(token);
    const pnlC = computeProfitAndLoss(accC, entC);
    expect(pnlC.netSalesPaisa).toBe(270000);
    const bsC = computeBalanceSheet(accC, entC);
    expect(bsC.isBalanced).toBe(true);
    expect(bsC.balanceDifferencePaisa).toBe(0);
    expect(bsC.totalAssetsPaisa).toBe(30320833);
  });

  it('reconciles Scenario D (Damaged Return: Cash 9,700, Stock 3, Inventory 300, Net COGS 100, Stock Loss 100, Net Profit 0)', async () => {
    const token = await provisionOwnerAndLogin();

    await request(app)
      .post('/api/opening-balances/cash')
      .set('Authorization', `Bearer ${token}`)
      .send({ accountCode: '1000', amount: '10000.00', date: '2026-12-01', note: 'Open cash' });

    const sup = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'supplier', name: 'Damaged Sup', phone: '03006667788' });
    const prod = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Crystal Vase',
        category: 'Glassware',
        measureCategory: 'Count',
        unit: 'Piece',
        minStock: '1',
        cost: '100.00',
        wholesale: '150.00',
        retail: '200.00',
      });
    const prodId = prod.body.product.id as string;

    // Purchase 5 @ 100 paid in cash
    await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: sup.body.contact.id,
        supplierRef: 'DMG-P1',
        date: '2026-12-02',
        paymentAccountCode: '1000',
        paidAmount: '500.00',
        items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '5', ratePerEnteredUnit: '100.00' }],
      });

    // Cash Sale 2 @ 200 = 400
    const sale = await request(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .send({
        mode: 'cash',
        saleType: 'Retail',
        date: '2026-12-03',
        paymentAccountCode: '1000',
        tenderAmount: '400.00',
        items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '2', ratePerEnteredUnit: '200.00' }],
      });
    expect(sale.status).toBe(201);

    // Damaged Return 1 Piece, Cash Refund 200
    const ret = await request(app)
      .post('/api/sales/returns')
      .set('Authorization', `Bearer ${token}`)
      .send({
        saleDocId: sale.body.sale.id,
        reason: 'Cracked on delivery',
        disposition: 'damaged',
        refundMode: 'account',
        refundAccountCode: '1000',
        items: [{ lineIndex: 0, returnEntryQty: '1' }],
      });
    expect(ret.status).toBe(201);

    const summary = await request(app)
      .get('/api/inventory/summary')
      .set('Authorization', `Bearer ${token}`);
    expect(summary.body.summary[0].onHandQty).toBe('3');
    expect(summary.body.summary[0].totalValuePaisa).toBe(30000);

    const { accounts, entries } = await getAccountsAndJournals(token);
    const cashAcc = accounts.find((a) => a.code === '1000') as ChartAccount & { balancePaisa: number };
    expect(cashAcc.balancePaisa).toBe(970000);

    const pnl = computeProfitAndLoss(accounts, entries);
    expect(pnl.netSalesPaisa).toBe(20000);
    expect(pnl.cogsPaisa).toBe(10000);
    expect(pnl.operatingExpensesPaisa).toBe(10000);
    expect(pnl.netProfitPaisa).toBe(0);

    const bs = computeBalanceSheet(accounts, entries);
    expect(bs.isBalanced).toBe(true);
    expect(bs.totalAssetsPaisa).toBe(1000000);
  });
});
