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
  const accounts = accountsRes.body.accounts as Array<ChartAccount & { balancePaisa: number }>;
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

describe('B5 Scenario B (Customer Recovery & Supplier Payment) & Scenario C (Expenses, Staff Advance & Transfer)', () => {
  beforeEach(async () => {
    await resetIsolatedTestDb();
  });

  afterAll(async () => {
    await disconnectPrisma();
  });

  it('reconciles Scenario B (Assets 302,300, TB 303,900) and Scenario C (Assets 302,000, Profit 1,000, TB 303,900)', async () => {
    const token = await provisionOwnerAndLogin();

    // Seed B4 ending state: Cash 200k, Bank 100k, Credit Purchase 1k, Partial Purchase 1.5k/500 cash,
    // Credit Wholesale Sale 12@200=2400 (COGS 1300), Paid Retail Sale 2@250=500 (COGS 300)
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
      .send({ roleView: 'supplier', name: 'B5 Sup', phone: '03001112233' });
    const cust = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'customer', name: 'B5 Cust', phone: '03004445566' });
    const emp = await request(app)
      .post('/api/employees')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Usman Staff',
        designation: 'Helper',
        phone: '03007778899',
        salary: '15000.00',
      });
    const prod = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Plate',
        category: 'Crockery',
        measureCategory: 'Count',
        unit: 'Piece',
        minStock: '1',
        cost: '100.00',
        wholesale: '200.00',
        retail: '250.00',
      });
    const prodId = prod.body.product.id as string;

    await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: sup.body.contact.id,
        supplierRef: 'S-P1',
        date: '2026-12-02',
        paymentAccountCode: '1000',
        paidAmount: '0',
        items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '10', ratePerEnteredUnit: '100.00' }],
      });
    await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: sup.body.contact.id,
        supplierRef: 'S-P2',
        date: '2026-12-02',
        paymentAccountCode: '1000',
        paidAmount: '500.00',
        items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '10', ratePerEnteredUnit: '150.00' }],
      });
    await request(app)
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
    await request(app)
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

    // Scenario B Step 1: Customer recovery Rs. 800 in Cash
    const rcv = await request(app)
      .post('/api/payments/batch')
      .set('Authorization', `Bearer ${token}`)
      .send({
        routeKind: 'cashReceipt',
        date: '2026-12-03',
        paymentAccountCode: '1000',
        rows: [
          {
            targetId: cust.body.contact.id,
            transactionType: 'sale',
            amount: '800.00',
            narration: 'Partial recovery',
          },
        ],
      });
    expect(rcv.status).toBe(201);

    // Scenario B Step 2: Supplier payment Rs. 1,000 from Bank (1010)
    const pay = await request(app)
      .post('/api/payments/batch')
      .set('Authorization', `Bearer ${token}`)
      .send({
        routeKind: 'cashPayment',
        date: '2026-12-03',
        paymentAccountCode: '1010',
        rows: [
          {
            targetId: sup.body.contact.id,
            transactionType: 'purchase',
            amount: '1000.00',
            narration: 'Partial supplier payment',
          },
        ],
      });
    expect(pay.status).toBe(201);

    // Verify Scenario B reconciliation
    const { accounts: accB, entries: entB } = await getAccountsAndJournals(token);
    expect(accB.find((a) => a.code === '1000')?.balancePaisa).toBe(20080000);
    expect(accB.find((a) => a.code === '1010')?.balancePaisa).toBe(9900000);
    expect(accB.find((a) => a.code === '1100')?.balancePaisa).toBe(160000);
    expect(accB.find((a) => a.code === '2000')?.balancePaisa).toBe(-100000);

    const tbB = computeTrialBalance(accB, entB);
    expect(tbB.isBalanced).toBe(true);
    expect(tbB.totals.closingDrPaisa).toBe(30390000);
    expect(tbB.totals.closingCrPaisa).toBe(30390000);

    const pnlB = computeProfitAndLoss(accB, entB);
    expect(pnlB.netProfitPaisa).toBe(130000);

    const bsB = computeBalanceSheet(accB, entB);
    expect(bsB.isBalanced).toBe(true);
    expect(bsB.totalAssetsPaisa).toBe(30230000);
    expect(bsB.totalLiabilitiesPaisa).toBe(100000);
    expect(bsB.totalEquityIncludingProfitPaisa).toBe(30130000);

    // Subledger reconciliation
    const sideBal = await request(app)
      .get('/api/payments/contact-balances')
      .set('Authorization', `Bearer ${token}`);
    const custSide = (sideBal.body.balances as Array<{ contactId: string; receivableArPaisa: number }>).find(
      (b) => b.contactId === cust.body.contact.id,
    );
    const supSide = (sideBal.body.balances as Array<{ contactId: string; payableApPaisa: number }>).find(
      (b) => b.contactId === sup.body.contact.id,
    );
    expect(custSide?.receivableArPaisa).toBe(160000);
    expect(supSide?.payableApPaisa).toBe(100000);

    // Scenario C Step 1: Expense Rs. 300 in Cash (6-001 Shop Rent)
    const exp = await request(app)
      .post('/api/payments/batch')
      .set('Authorization', `Bearer ${token}`)
      .send({
        routeKind: 'expenses',
        date: '2026-12-03',
        paymentAccountCode: '1000',
        rows: [
          {
            targetId: '6-001',
            transactionType: 'expense',
            amount: '300.00',
            narration: 'Cleaning supplies',
          },
        ],
      });
    expect(exp.status).toBe(201);

    // Scenario C Step 2: Staff Advance Rs. 400 in Cash
    const stAdv = await request(app)
      .post('/api/payments/batch')
      .set('Authorization', `Bearer ${token}`)
      .send({
        routeKind: 'staffPay',
        date: '2026-12-03',
        paymentAccountCode: '1000',
        rows: [
          {
            targetId: emp.body.employee.id,
            transactionType: 'staffAdvance',
            amount: '400.00',
            narration: 'Mid-month advance',
          },
        ],
      });
    expect(stAdv.status).toBe(201);

    // Scenario C Step 3: Account Transfer Rs. 10,000 Cash -> Bank
    const trf = await request(app)
      .post('/api/vouchers/transfer')
      .set('Authorization', `Bearer ${token}`)
      .send({
        date: '2026-12-03',
        fromAccountCode: '1000',
        toAccountCode: '1010',
        amount: '10000.00',
        note: 'Bank deposit',
      });
    expect(trf.status).toBe(201);

    // Verify Final Scenario C Reconciliation
    const { accounts: accC, entries: entC } = await getAccountsAndJournals(token);
    expect(accC.find((a) => a.code === '1000')?.balancePaisa).toBe(19010000);
    expect(accC.find((a) => a.code === '1010')?.balancePaisa).toBe(10900000);
    expect(accC.find((a) => a.code === '1120')?.balancePaisa).toBe(40000);

    const tbC = computeTrialBalance(accC, entC);
    expect(tbC.isBalanced).toBe(true);
    expect(tbC.totals.closingDrPaisa).toBe(30390000);
    expect(tbC.totals.closingCrPaisa).toBe(30390000);

    const pnlC = computeProfitAndLoss(accC, entC);
    expect(pnlC.operatingExpensesPaisa).toBe(30000);
    expect(pnlC.netProfitPaisa).toBe(100000);

    const bsC = computeBalanceSheet(accC, entC);
    expect(bsC.isBalanced).toBe(true);
    expect(bsC.totalAssetsPaisa).toBe(30200000);
    expect(bsC.totalLiabilitiesPaisa).toBe(100000);
    expect(bsC.totalEquityIncludingProfitPaisa).toBe(30100000);
  });
});
