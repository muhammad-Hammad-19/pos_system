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

describe('B5 Concurrent Recoveries/Payments, Vouchers, Other Income, Reversals, RBAC & Idempotency', () => {
  beforeEach(async () => {
    await resetIsolatedTestDb();
  });

  afterAll(async () => {
    await disconnectPrisma();
  });

  it('prevents over-recovery under concurrent Rs. 700 requests against Rs. 1,000 receivable, and concurrent Rs. 700 payments against Rs. 1,000 Cash', async () => {
    const token = await provisionOwnerAndLogin();
    await request(app)
      .post('/api/opening-balances/cash')
      .set('Authorization', `Bearer ${token}`)
      .send({ accountCode: '1000', amount: '1000.00', date: '2026-12-01', note: 'Open cash 1k' });

    const cust = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'customer', name: 'Concur Cust', phone: '03001110099' });
    await request(app)
      .post('/api/opening-balances/contact')
      .set('Authorization', `Bearer ${token}`)
      .send({
        roleView: 'customer',
        contactId: cust.body.contact.id,
        receivable: '1000.00',
        payable: '0',
        date: '2026-12-01',
        note: 'Open AR 1k',
      });

    // Two concurrent Rs. 700 recoveries against Rs. 1,000 AR -> at most one succeeds
    const [rec1, rec2] = await Promise.all([
      request(app)
        .post('/api/payments/batch')
        .set('Authorization', `Bearer ${token}`)
        .send({
          routeKind: 'cashReceipt',
          date: '2026-12-02',
          paymentAccountCode: '1000',
          rows: [{ targetId: cust.body.contact.id, transactionType: 'sale', amount: '700.00' }],
        }),
      request(app)
        .post('/api/payments/batch')
        .set('Authorization', `Bearer ${token}`)
        .send({
          routeKind: 'cashReceipt',
          date: '2026-12-02',
          paymentAccountCode: '1000',
          rows: [{ targetId: cust.body.contact.id, transactionType: 'sale', amount: '700.00' }],
        }),
    ]);
    expect([rec1.status, rec2.status].sort()).toEqual([201, 400]);

    const sideBal = await request(app)
      .get(`/api/payments/contact-balances?contactId=${cust.body.contact.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(sideBal.body.balances[0].receivableArPaisa).toBe(30000);

    // Cash is now Rs. 1,700; make two concurrent Rs. 1,000 expense payments -> at most one succeeds
    const [pay1, pay2] = await Promise.all([
      request(app)
        .post('/api/payments/batch')
        .set('Authorization', `Bearer ${token}`)
        .send({
          routeKind: 'expenses',
          date: '2026-12-02',
          paymentAccountCode: '1000',
          rows: [{ targetId: '6-002', transactionType: 'expense', amount: '1000.00', narration: 'Bill 1' }],
        }),
      request(app)
        .post('/api/payments/batch')
        .set('Authorization', `Bearer ${token}`)
        .send({
          routeKind: 'expenses',
          date: '2026-12-02',
          paymentAccountCode: '1000',
          rows: [{ targetId: '6-002', transactionType: 'expense', amount: '1000.00', narration: 'Bill 2' }],
        }),
    ]);
    expect([pay1.status, pay2.status].sort()).toEqual([201, 400]);

    const accRes = await request(app).get('/api/accounts').set('Authorization', `Bearer ${token}`);
    const cash = (accRes.body.accounts as Array<{ code: string; balancePaisa: number }>).find(
      (a) => a.code === '1000',
    );
    expect(cash?.balancePaisa).toBe(70000);
  });

  it('handles Other Income, JV/BPV vouchers (blocking protected accounts), Controlled Journal Reversal & RBAC', async () => {
    const ownerToken = await provisionOwnerAndLogin();
    await request(app)
      .post('/api/opening-balances/cash')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ accountCode: '1000', amount: '5000.00', date: '2026-12-01', note: 'Open' });

    // Other Income 4100 into Cash 1000
    const inc = await request(app)
      .post('/api/vouchers/other-income')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        date: '2026-12-02',
        incomeAccountCode: '4100',
        receiptMode: 'cash_bank',
        cashBankAccountCode: '1000',
        amount: '500.00',
        note: 'Scrap cartons sold',
      });
    expect(inc.status).toBe(201);

    // Protected control account 1100 or header 6000 blocked in JV -> 403
    const badJv = await request(app)
      .post('/api/vouchers')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        voucherType: 'JV',
        date: '2026-12-02',
        narration: 'Invalid control direct post',
        rows: [
          { accountCode: '6-001', debit: '100.00', credit: '0' },
          { accountCode: '1100', debit: '0', credit: '100.00' },
        ],
      });
    expect(badJv.status).toBe(403);

    // Valid JV: Dr 6-003 Rs. 250 / Cr 1000 Rs. 250
    const jv = await request(app)
      .post('/api/vouchers')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        voucherType: 'JV',
        date: '2026-12-02',
        narration: 'Courier adjustment',
        rows: [
          { accountCode: '6-003', debit: '250.00', credit: '0' },
          { accountCode: '1000', debit: '0', credit: '250.00' },
        ],
      });
    expect(jv.status).toBe(201);

    // Controlled Reversal creates compensating REV-0001 and marks original REVERSED
    const rev = await request(app)
      .post(`/api/vouchers/${jv.body.journal.id}/reverse`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ date: '2026-12-02', reason: 'Posted to wrong date' });
    expect(rev.status).toBe(201);
    expect(rev.body.journal.ref).toBe('REV-0003');

    const origInDb = await prisma.journalEntry.findUnique({ where: { id: jv.body.journal.id } });
    expect(origInDb?.status).toBe('REVERSED');

    // Duplicate reversal rejected -> 409
    const revDup = await request(app)
      .post(`/api/vouchers/${jv.body.journal.id}/reverse`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ date: '2026-12-02', reason: 'Retry reversal' });
    expect(revDup.status).toBe(409);

    // Operator without B5 permissions denied -> 403
    await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        displayName: 'Readonly Clerk',
        username: 'rclerk',
        password: 'OpPassword#123',
        confirmPassword: 'OpPassword#123',
        active: true,
      });
    const opLogin = await request(app).post('/api/auth/login').send({
      username: 'rclerk',
      password: 'OpPassword#123',
    });
    expect(
      (
        await request(app)
          .post('/api/payments/batch')
          .set('Authorization', `Bearer ${opLogin.body.token}`)
          .send({ routeKind: 'expenses', date: '2026-12-02', paymentAccountCode: '1000', rows: [{ targetId: '6-001', transactionType: 'expense', amount: '10.00' }] })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post('/api/vouchers/transfer')
          .set('Authorization', `Bearer ${opLogin.body.token}`)
          .send({ date: '2026-12-02', fromAccountCode: '1000', toAccountCode: '1010', amount: '10.00' })
      ).status,
    ).toBe(403);
  });
});
