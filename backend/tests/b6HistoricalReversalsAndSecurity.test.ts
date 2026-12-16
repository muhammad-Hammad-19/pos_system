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

describe('B6 Scenario G (Controlled Reversal & Historical Dates), Scenario J (Empty DB), & Report RBAC', () => {
  beforeEach(async () => {
    await resetIsolatedTestDb();
  });

  afterAll(async () => {
    await disconnectPrisma();
  });

  it('returns clean zeroed reports on empty DB and preserves Day 1 historical balances after Day 2 reversal (Scenario G)', async () => {
    const token = await provisionOwnerAndLogin();

    // Empty DB check (Scenario J)
    const [emptyTb, emptyPnl, emptyBs] = await Promise.all([
      request(app).get('/api/reports/trial-balance').set('Authorization', `Bearer ${token}`),
      request(app).get('/api/reports/profit-loss').set('Authorization', `Bearer ${token}`),
      request(app).get('/api/reports/balance-sheet').set('Authorization', `Bearer ${token}`),
    ]);
    expect(emptyTb.body.isBalanced).toBe(true);
    expect(emptyTb.body.totals.closingDrPaisa).toBe(0);
    expect(emptyPnl.body.netProfitPaisa).toBe(0);
    expect(emptyBs.body.isBalanced).toBe(true);
    expect(emptyBs.body.totalAssetsPaisa).toBe(0);

    // Day 1: Opening Cash & Capital 10,000 + Paid Expense 500
    await request(app)
      .post('/api/opening-balances/cash')
      .set('Authorization', `Bearer ${token}`)
      .send({ accountCode: '1000', amount: '10000.00', date: '2026-12-01', note: 'Open' });

    const exp = await request(app)
      .post('/api/payments/batch')
      .set('Authorization', `Bearer ${token}`)
      .send({
        routeKind: 'expenses',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        rows: [{ targetId: '6-001', transactionType: 'expense', amount: '500.00', narration: 'Day 1 expense' }],
      });
    const expJournalId = exp.body.journals[0].id as string;

    // Day 2: Full controlled reversal of Day 1 expense
    const rev = await request(app)
      .post(`/api/vouchers/${expJournalId}/reverse`)
      .set('Authorization', `Bearer ${token}`)
      .send({ date: '2026-12-02', reason: 'Entered by mistake' });
    expect(rev.status).toBe(201);

    // Day 1 historical report (toDate=2026-12-01) must still show Cash 9,500, Expense 500, Net Profit -500!
    const [cbDay1, pnlDay1, bsDay1] = await Promise.all([
      request(app).get('/api/reports/cash-book?accountCode=1000&toDate=2026-12-01').set('Authorization', `Bearer ${token}`),
      request(app).get('/api/reports/profit-loss?toDate=2026-12-01').set('Authorization', `Bearer ${token}`),
      request(app).get('/api/reports/balance-sheet?toDate=2026-12-01').set('Authorization', `Bearer ${token}`),
    ]);
    expect(cbDay1.body.closingSignedPaisa).toBe(950000);
    expect(pnlDay1.body.operatingExpensesPaisa).toBe(50000);
    expect(pnlDay1.body.netProfitPaisa).toBe(-50000);
    expect(bsDay1.body.isBalanced).toBe(true);
    expect(bsDay1.body.totalAssetsPaisa).toBe(950000);

    // Combined through Day 2 (toDate=2026-12-02): Cash 10,000, Net Expense 0, Net Profit 0!
    const [cbDay2, pnlDay2, bsDay2] = await Promise.all([
      request(app).get('/api/reports/cash-book?accountCode=1000&toDate=2026-12-02').set('Authorization', `Bearer ${token}`),
      request(app).get('/api/reports/profit-loss?toDate=2026-12-02').set('Authorization', `Bearer ${token}`),
      request(app).get('/api/reports/balance-sheet?toDate=2026-12-02').set('Authorization', `Bearer ${token}`),
    ]);
    expect(cbDay2.body.closingSignedPaisa).toBe(1000000);
    expect(pnlDay2.body.operatingExpensesPaisa).toBe(0);
    expect(pnlDay2.body.netProfitPaisa).toBe(0);
    expect(bsDay2.body.isBalanced).toBe(true);
    expect(bsDay2.body.totalAssetsPaisa).toBe(1000000);
  });

  it('enforces report permissions and hides profit/COGS on dashboard for restricted operators', async () => {
    const ownerToken = await provisionOwnerAndLogin();
    const op = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        displayName: 'Cashier',
        username: 'cashier1',
        password: 'OpPassword#123',
        confirmPassword: 'OpPassword#123',
        active: true,
      });
    await request(app)
      .put(`/api/users/${op.body.user.id}/privileges`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ privileges: ['cashSale'] });

    const opLogin = await request(app).post('/api/auth/login').send({
      username: 'cashier1',
      password: 'OpPassword#123',
    });
    const opToken = opLogin.body.token as string;

    expect((await request(app).get('/api/reports/trial-balance').set('Authorization', `Bearer ${opToken}`)).status).toBe(403);
    expect((await request(app).get('/api/reports/profit-loss').set('Authorization', `Bearer ${opToken}`)).status).toBe(403);
    expect((await request(app).get('/api/reports/balance-sheet').set('Authorization', `Bearer ${opToken}`)).status).toBe(403);
    expect((await request(app).get('/api/reports/stock').set('Authorization', `Bearer ${opToken}`)).status).toBe(403);

    // QA hardening: a sales-only cashier holds no reporting page and gets no business overview at all.
    const cashierDash = await request(app).get('/api/reports/dashboard').set('Authorization', `Bearer ${opToken}`);
    expect(cashierDash.status).toBe(403);

    // A user with a reporting page but without Profit & Loss sees the overview with profit/COGS removed.
    const reporter = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        displayName: 'Reporter',
        username: 'reporter1',
        password: 'OpPassword#123',
        confirmPassword: 'OpPassword#123',
        active: true,
      });
    await request(app)
      .put(`/api/users/${reporter.body.user.id}/privileges`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ privileges: ['stockReport'] });
    const reporterLogin = await request(app).post('/api/auth/login').send({
      username: 'reporter1',
      password: 'OpPassword#123',
    });
    const dash = await request(app)
      .get('/api/reports/dashboard')
      .set('Authorization', `Bearer ${reporterLogin.body.token as string}`);
    expect(dash.status).toBe(200);
    expect(dash.body.cogsPaisa).toBeUndefined();
    expect(dash.body.grossProfitPaisa).toBeUndefined();
    expect(dash.body.netProfitPaisa).toBeUndefined();
  });
});
