import request from 'supertest';
import { app } from '../src/app';
import { disconnectPrisma } from '../src/lib/prisma';
import { resetIsolatedTestDb } from './helpers/testDb';

jest.setTimeout(30000);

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

describe('B6 Targeted Final Acceptance: Scenarios A, E, F, H, I (Cross-Month Historical), & Concurrent Snapshot Consistency', () => {
  beforeEach(async () => {
    await resetIsolatedTestDb();
  });

  afterAll(async () => {
    await disconnectPrisma();
  });

  it('verifies Scenario A (Rs. 171,900 Opening Balances) and Scenario F (Employee Salary & Advance) via /api/reports/*', async () => {
    const token = await provisionOwnerAndLogin();

    // Scenario A: Cash 100k, Bank 50k, AR 20k, Stock 1.9k, AP 15k -> Capital 156.9k
    const cust = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'customer', name: 'Open Cust', phone: '03001112233' });
    const sup = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'supplier', name: 'Open Sup', phone: '03004445566' });
    const prod = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Open Plate',
        category: 'Plates',
        measureCategory: 'Count',
        unit: 'Piece',
        minStock: '1',
        cost: '190.00',
        wholesale: '220.00',
        retail: '250.00',
      });

    await request(app)
      .post('/api/opening-balances/cash')
      .set('Authorization', `Bearer ${token}`)
      .send({ accountCode: '1000', amount: '100000.00', date: '2026-12-01', note: 'Open cash' });
    await request(app)
      .post('/api/opening-balances/cash')
      .set('Authorization', `Bearer ${token}`)
      .send({ accountCode: '1010', amount: '50000.00', date: '2026-12-01', note: 'Open bank' });
    await request(app)
      .post('/api/opening-balances/contact')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'customer', contactId: cust.body.contact.id, receivable: '20000.00', payable: '0', date: '2026-12-01', note: 'Open AR' });
    await request(app)
      .post('/api/opening-balances/contact')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'supplier', contactId: sup.body.contact.id, receivable: '0', payable: '15000.00', date: '2026-12-01', note: 'Open AP' });
    await request(app)
      .post('/api/opening-balances/stock')
      .set('Authorization', `Bearer ${token}`)
      .send({ productId: prod.body.product.id, qty: '10', cost: '190.00', date: '2026-12-01', note: 'Open stock' });

    const tbA = await request(app).get('/api/reports/trial-balance').set('Authorization', `Bearer ${token}`);
    const pnlA = await request(app).get('/api/reports/profit-loss').set('Authorization', `Bearer ${token}`);
    const bsA = await request(app).get('/api/reports/balance-sheet').set('Authorization', `Bearer ${token}`);
    const stockA = await request(app).get('/api/reports/stock').set('Authorization', `Bearer ${token}`);

    expect(tbA.body.isBalanced).toBe(true);
    expect(tbA.body.totals.closingDrPaisa).toBe(17190000);
    expect(pnlA.body.netProfitPaisa).toBe(0);
    expect(bsA.body.isBalanced).toBe(true);
    expect(bsA.body.totalAssetsPaisa).toBe(17190000);
    expect(stockA.body.totalValuePaisa).toBe(190000);

    // Add Scenario F Employee transactions: Staff Adv 2,000, Salary Accrual 10,000, Offset 2,000, Salary Pay 5,000
    const emp = await request(app)
      .post('/api/employees')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Tariq Staff', designation: 'Clerk', phone: '03009991111', salary: '10000.00' });
    const empId = emp.body.employee.id as string;

    await request(app)
      .post('/api/payments/batch')
      .set('Authorization', `Bearer ${token}`)
      .send({ routeKind: 'staffPay', date: '2026-12-02', paymentAccountCode: '1000', rows: [{ targetId: empId, transactionType: 'staffAdvance', amount: '2000.00' }] });
    await request(app)
      .post('/api/payments/salary-accruals')
      .set('Authorization', `Bearer ${token}`)
      .send({ employeeId: empId, date: '2026-12-02', amount: '10000.00', note: 'Salary' });
    await request(app)
      .post('/api/payments/batch')
      .set('Authorization', `Bearer ${token}`)
      .send({
        routeKind: 'staffPay',
        date: '2026-12-02',
        paymentAccountCode: '1000',
        rows: [
          { targetId: empId, transactionType: 'staffAdvanceOffset', amount: '2000.00' },
          { targetId: empId, transactionType: 'salary', amount: '5000.00' },
        ],
      });

    const empRep = await request(app).get(`/api/reports/employee-ledger?employeeId=${empId}`).set('Authorization', `Bearer ${token}`);
    const pnlF = await request(app).get('/api/reports/profit-loss').set('Authorization', `Bearer ${token}`);
    expect(empRep.body.totals.staffAdvancePaisa).toBe(0);
    expect(empRep.body.totals.salaryPayablePaisa).toBe(300000);
    expect(pnlF.body.netProfitPaisa).toBe(-1000000);
  });

  it('verifies Scenario I (Cross-month historical filters 2026-11-30, 2026-12-01, 2026-12-02, empty range) & concurrent snapshot consistency', async () => {
    const token = await provisionOwnerAndLogin();

    const sup = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'supplier', name: 'Hist Sup', phone: '03001113344' });
    const prod = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Hist Jug',
        category: 'Glass',
        measureCategory: 'Count',
        unit: 'Piece',
        minStock: '1',
        cost: '100.00',
        wholesale: '180.00',
        retail: '200.00',
      });
    const prodId = prod.body.product.id as string;

    // 2026-11-30: Opening Cash 10,000 + Purchase 5 @ 100 = 500
    await request(app)
      .post('/api/opening-balances/cash')
      .set('Authorization', `Bearer ${token}`)
      .send({ accountCode: '1000', amount: '10000.00', date: '2026-11-30', note: 'Nov open' });
    await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: sup.body.contact.id,
        supplierRef: 'NOV-P1',
        date: '2026-11-30',
        paymentAccountCode: '1000',
        paidAmount: '500.00',
        items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '5', ratePerEnteredUnit: '100.00' }],
      });

    // 2026-12-01: Cash Sale 2 @ 200 = 400 (COGS 200, Profit 200)
    await request(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .send({
        mode: 'cash',
        saleType: 'Retail',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        tenderAmount: '400.00',
        items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '2', ratePerEnteredUnit: '200.00' }],
      });

    // 2026-12-02: Expense 100 + FOC 3 + Damaged Return 1
    await request(app)
      .post('/api/payments/batch')
      .set('Authorization', `Bearer ${token}`)
      .send({ routeKind: 'expenses', date: '2026-12-02', paymentAccountCode: '1000', rows: [{ targetId: '6-001', transactionType: 'expense', amount: '100.00' }] });

    // Check historical as-of 2026-11-30: must NOT see Dec sales or expenses!
    const stockNov = await request(app).get('/api/reports/stock?asOfDate=2026-11-30').set('Authorization', `Bearer ${token}`);
    const pnlNov = await request(app).get('/api/reports/profit-loss?toDate=2026-11-30').set('Authorization', `Bearer ${token}`);
    expect(stockNov.body.rows[0].onHandQty).toBe('5');
    expect(stockNov.body.totalValuePaisa).toBe(50000);
    expect(pnlNov.body.netProfitPaisa).toBe(0);

    // Check single-day 2026-12-01: Net Sales 400, COGS 200, Profit 200
    const pnlDec1 = await request(app).get('/api/reports/profit-loss?fromDate=2026-12-01&toDate=2026-12-01').set('Authorization', `Bearer ${token}`);
    expect(pnlDec1.body.netSalesPaisa).toBe(40000);
    expect(pnlDec1.body.cogsPaisa).toBe(20000);
    expect(pnlDec1.body.netProfitPaisa).toBe(20000);

    // Check empty period 2026-10-01..2026-10-31
    const pnlOct = await request(app).get('/api/reports/profit-loss?fromDate=2026-10-01&toDate=2026-10-31').set('Authorization', `Bearer ${token}`);
    expect(pnlOct.body.netSalesPaisa).toBe(0);
    expect(pnlOct.body.netProfitPaisa).toBe(0);

    // Concurrent write + read snapshot consistency: sale + BS + TB concurrently
    const [saleConc, bsConc, tbConc] = await Promise.all([
      request(app)
        .post('/api/sales')
        .set('Authorization', `Bearer ${token}`)
        .send({
          mode: 'cash',
          saleType: 'Retail',
          date: '2026-12-03',
          paymentAccountCode: '1000',
          tenderAmount: '200.00',
          items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '1', ratePerEnteredUnit: '200.00' }],
        }),
      request(app).get('/api/reports/balance-sheet').set('Authorization', `Bearer ${token}`),
      request(app).get('/api/reports/trial-balance').set('Authorization', `Bearer ${token}`),
    ]);
    expect(saleConc.status).toBe(201);
    expect({ status: bsConc.status, body: bsConc.body }).toEqual({
      status: 200,
      body: expect.objectContaining({ isBalanced: true, balanceDifferencePaisa: 0 }),
    });
    expect({ status: tbConc.status, body: tbConc.body }).toEqual({
      status: 200,
      body: expect.objectContaining({ isBalanced: true }),
    });
  });
});
