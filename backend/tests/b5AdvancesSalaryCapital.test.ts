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

describe('B5 Scenarios D (Customer/Supplier Advances + Setoff), E (Salary & Staff Advance), & F (Owner Capital & Drawings)', () => {
  beforeEach(async () => {
    await resetIsolatedTestDb();
  });

  afterAll(async () => {
    await disconnectPrisma();
  });

  it('reconciles Scenario D: Customer/Supplier advances & allocations (Cash 19k, Assets 24k, TB 26k, Profit 2k) and Party Setoff', async () => {
    const token = await provisionOwnerAndLogin();
    await request(app)
      .post('/api/opening-balances/cash')
      .set('Authorization', `Bearer ${token}`)
      .send({ accountCode: '1000', amount: '20000.00', date: '2026-12-01', note: 'Open cash' });

    const party = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'party', name: 'Dual Advance Party', phone: '03001118888' });
    const partyId = party.body.contact.id as string;

    const prod = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Advance Mug',
        category: 'Mugs',
        measureCategory: 'Count',
        unit: 'Piece',
        minStock: '1',
        cost: '500.00',
        wholesale: '1000.00',
        retail: '1000.00',
      });
    const prodId = prod.body.product.id as string;

    // Customer advance Rs. 2,000 + Supplier advance Rs. 3,000
    await request(app)
      .post('/api/payments/batch')
      .set('Authorization', `Bearer ${token}`)
      .send({
        routeKind: 'partyReceipt',
        date: '2026-12-02',
        paymentAccountCode: '1000',
        rows: [{ targetId: partyId, transactionType: 'clientAdvance', amount: '2000.00' }],
      });
    await request(app)
      .post('/api/payments/batch')
      .set('Authorization', `Bearer ${token}`)
      .send({
        routeKind: 'partyPayment',
        date: '2026-12-02',
        paymentAccountCode: '1000',
        rows: [{ targetId: partyId, transactionType: 'supplierAdvance', amount: '3000.00' }],
      });

    // Credit Purchase 10 @ 500 = 5,000
    await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: partyId,
        supplierRef: 'ADV-P1',
        date: '2026-12-02',
        paymentAccountCode: '1000',
        paidAmount: '0',
        items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '10', ratePerEnteredUnit: '500.00' }],
      });

    // Apply Rs. 3,000 supplier advance against purchase payable
    const supOff = await request(app)
      .post('/api/payments/advance-offset')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: partyId,
        side: 'purchase',
        date: '2026-12-02',
        amount: '3000.00',
        note: 'Apply supplier advance',
      });
    expect(supOff.status).toBe(201);

    // Over-allocation must fail
    const overOff = await request(app)
      .post('/api/payments/advance-offset')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: partyId,
        side: 'purchase',
        date: '2026-12-02',
        amount: '100.00',
        note: 'Exceeds',
      });
    expect(overOff.status).toBe(400);

    // Credit Sale 4 @ 1,000 = 4,000 (COGS 2,000)
    await request(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .send({
        mode: 'credit',
        saleType: 'Wholesale',
        contactId: partyId,
        date: '2026-12-03',
        paymentAccountCode: '1000',
        tenderAmount: '0',
        items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '4', ratePerEnteredUnit: '1000.00' }],
      });

    // Apply Rs. 2,000 customer advance against sale receivable
    const custOff = await request(app)
      .post('/api/payments/advance-offset')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: partyId,
        side: 'sale',
        date: '2026-12-03',
        amount: '2000.00',
        note: 'Apply customer advance',
      });
    expect(custOff.status).toBe(201);

    const { accounts, entries } = await getAccountsAndJournals(token);
    expect(accounts.find((a) => a.code === '1000')?.balancePaisa).toBe(1900000);
    expect(accounts.find((a) => a.code === '1100')?.balancePaisa).toBe(200000);
    expect(accounts.find((a) => a.code === '1110')?.balancePaisa).toBe(0);
    expect(accounts.find((a) => a.code === '2010')?.balancePaisa).toBe(0);
    expect(accounts.find((a) => a.code === '2000')?.balancePaisa).toBe(-200000);

    const tb = computeTrialBalance(accounts, entries);
    expect(tb.isBalanced).toBe(true);
    expect(tb.totals.closingDrPaisa).toBe(2600000);
    expect(tb.totals.closingCrPaisa).toBe(2600000);

    const pnl = computeProfitAndLoss(accounts, entries);
    expect(pnl.netSalesPaisa).toBe(400000);
    expect(pnl.cogsPaisa).toBe(200000);
    expect(pnl.netProfitPaisa).toBe(200000);

    const bs = computeBalanceSheet(accounts, entries);
    expect(bs.isBalanced).toBe(true);
    expect(bs.totalAssetsPaisa).toBe(2400000);
    expect(bs.totalLiabilitiesAndEquityPaisa).toBe(2400000);

    // Agreed party set-off on remaining Rs. 2,000 AR & Rs. 2,000 AP -> Rs. 500
    const setoff = await request(app)
      .post('/api/payments/party-setoff')
      .set('Authorization', `Bearer ${token}`)
      .send({ contactId: partyId, date: '2026-12-03', amount: '500.00', note: 'Agreed offset' });
    expect(setoff.status).toBe(201);

    const balAfterSetoff = await request(app)
      .get(`/api/payments/contact-balances?contactId=${partyId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(balAfterSetoff.body.balances[0].receivableArPaisa).toBe(150000);
    expect(balAfterSetoff.body.balances[0].payableApPaisa).toBe(150000);
  });

  it('reconciles Scenario E: Staff Salary Accrual, Advance Deduction & Partial Salary Payment (Cash 43k, AP 3k, Net Profit -10k, TB 53k)', async () => {
    const token = await provisionOwnerAndLogin();
    await request(app)
      .post('/api/opening-balances/cash')
      .set('Authorization', `Bearer ${token}`)
      .send({ accountCode: '1000', amount: '50000.00', date: '2026-12-01', note: 'Open cash' });

    const emp = await request(app)
      .post('/api/employees')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Kamran Staff', designation: 'Cashier', phone: '03003334444', salary: '10000.00' });
    const empId = emp.body.employee.id as string;

    // Staff advance Rs. 2,000
    await request(app)
      .post('/api/payments/batch')
      .set('Authorization', `Bearer ${token}`)
      .send({
        routeKind: 'staffPay',
        date: '2026-12-02',
        paymentAccountCode: '1000',
        rows: [{ targetId: empId, transactionType: 'staffAdvance', amount: '2000.00' }],
      });

    // Salary accrued Rs. 10,000
    const acc = await request(app)
      .post('/api/payments/salary-accruals')
      .set('Authorization', `Bearer ${token}`)
      .send({ employeeId: empId, date: '2026-12-03', amount: '10000.00', note: 'Dec salary' });
    expect(acc.status).toBe(201);

    // Advance deduction Rs. 2,000 + Partial payment Rs. 5,000
    const paySal = await request(app)
      .post('/api/payments/batch')
      .set('Authorization', `Bearer ${token}`)
      .send({
        routeKind: 'staffPay',
        date: '2026-12-03',
        paymentAccountCode: '1000',
        rows: [
          { targetId: empId, transactionType: 'staffAdvanceOffset', amount: '2000.00' },
          { targetId: empId, transactionType: 'salary', amount: '5000.00' },
        ],
      });
    expect(paySal.status).toBe(201);

    const { accounts, entries } = await getAccountsAndJournals(token);
    expect(accounts.find((a) => a.code === '1000')?.balancePaisa).toBe(4300000);
    expect(accounts.find((a) => a.code === '1120')?.balancePaisa).toBe(0);
    expect(accounts.find((a) => a.code === '2040')?.balancePaisa).toBe(-300000);

    const staffBal = await request(app)
      .get('/api/payments/staff-balances')
      .set('Authorization', `Bearer ${token}`);
    expect(staffBal.body.balances[0].salaryPayablePaisa).toBe(300000);
    expect(staffBal.body.balances[0].staffAdvancePaisa).toBe(0);

    const tb = computeTrialBalance(accounts, entries);
    expect(tb.isBalanced).toBe(true);
    expect(tb.totals.closingDrPaisa).toBe(5300000);

    const pnl = computeProfitAndLoss(accounts, entries);
    expect(pnl.operatingExpensesPaisa).toBe(1000000);
    expect(pnl.netProfitPaisa).toBe(-1000000);

    const bs = computeBalanceSheet(accounts, entries);
    expect(bs.isBalanced).toBe(true);
    expect(bs.totalAssetsPaisa).toBe(4300000);
  });

  it('reconciles Scenario F: Owner Capital Contribution 20k & Owner Drawings 5k (Cash 65k, Net Equity 65k, Profit 0, TB 70k)', async () => {
    const token = await provisionOwnerAndLogin();
    await request(app)
      .post('/api/opening-balances/cash')
      .set('Authorization', `Bearer ${token}`)
      .send({ accountCode: '1000', amount: '50000.00', date: '2026-12-01', note: 'Open cash' });

    const cap = await request(app)
      .post('/api/vouchers/capital-contribution')
      .set('Authorization', `Bearer ${token}`)
      .send({ date: '2026-12-02', accountCode: '1000', amount: '20000.00', note: 'Added equity' });
    expect(cap.status).toBe(201);

    const drw = await request(app)
      .post('/api/vouchers')
      .set('Authorization', `Bearer ${token}`)
      .send({
        voucherType: 'CPV',
        date: '2026-12-03',
        cashBankAccountCode: '1000',
        narration: 'Owner personal withdrawal',
        rows: [{ accountCode: '3010', debit: '5000.00', credit: '0', note: 'Personal' }],
      });
    expect(drw.status).toBe(201);

    const { accounts, entries } = await getAccountsAndJournals(token);
    expect(accounts.find((a) => a.code === '1000')?.balancePaisa).toBe(6500000);
    expect(accounts.find((a) => a.code === '3000')?.balancePaisa).toBe(-7000000);
    expect(accounts.find((a) => a.code === '3010')?.balancePaisa).toBe(500000);

    const pnl = computeProfitAndLoss(accounts, entries);
    expect(pnl.netProfitPaisa).toBe(0);

    const tb = computeTrialBalance(accounts, entries);
    expect(tb.isBalanced).toBe(true);
    expect(tb.totals.closingDrPaisa).toBe(7000000);

    const bs = computeBalanceSheet(accounts, entries);
    expect(bs.isBalanced).toBe(true);
    expect(bs.totalAssetsPaisa).toBe(6500000);
    expect(bs.totalEquityIncludingProfitPaisa).toBe(6500000);
  });
});
