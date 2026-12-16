import request from 'supertest';
import { app } from '../src/app';
import { disconnectPrisma, prisma } from '../src/lib/prisma';
import { resetIsolatedTestDb } from './helpers/testDb';

jest.setTimeout(60000);

const DAY = '2026-12-03';

describe('QA: cash and bank voucher types on an isolated SQLite database', () => {
  beforeEach(async () => {
    await resetIsolatedTestDb();
  });

  afterAll(async () => {
    await disconnectPrisma();
  });

  it('posts CPV, CRV, BPV and BRV as balanced journals with the expected cash and bank effect', async () => {
    await request(app).post('/api/auth/setup-owner').send({
      displayName: 'Store Owner',
      username: 'owner',
      password: 'OwnerPass#2026',
      confirmPassword: 'OwnerPass#2026',
    });
    const token = (await request(app).post('/api/auth/login').send({ username: 'owner', password: 'OwnerPass#2026' })).body
      .token as string;
    const send = (path: string, body: object) =>
      request(app).post(path).set('Authorization', `Bearer ${token}`).send(body);

    for (const accountCode of ['1000', '1010']) {
      const opened = await send('/api/opening-balances/cash', { accountCode, amount: '10000.00', date: DAY, note: 'Opening' });
      expect(opened.status).toBe(201);
    }

    // Cash/bank vouchers name the cash or bank account once; rows carry only the other side.
    const vouchers: Array<{
      voucherType: string;
      cashBankAccountCode: string;
      rows: Array<{ accountCode: string; debit: string; credit: string }>;
    }> = [
      { voucherType: 'CPV', cashBankAccountCode: '1000', rows: [{ accountCode: '6-003', debit: '300.00', credit: '0' }] },
      { voucherType: 'CRV', cashBankAccountCode: '1000', rows: [{ accountCode: '4200', debit: '0', credit: '450.00' }] },
      { voucherType: 'BPV', cashBankAccountCode: '1010', rows: [{ accountCode: '6-002', debit: '700.00', credit: '0' }] },
      { voucherType: 'BRV', cashBankAccountCode: '1010', rows: [{ accountCode: '4200', debit: '0', credit: '125.50' }] },
    ];
    const refs: string[] = [];
    for (const v of vouchers) {
      const res = await send('/api/vouchers', { ...v, date: DAY, narration: `QA ${v.voucherType}` });
      expect({ type: v.voucherType, status: res.status, body: res.status === 201 ? 'ok' : res.body }).toEqual({
        type: v.voucherType,
        status: 201,
        body: 'ok',
      });
      refs.push(res.body.journal.ref as string);
    }
    expect(new Set(refs).size).toBe(4);

    // An unbalanced voucher of any type is refused and posts nothing.
    const journalsBefore = await prisma.journalEntry.count();
    const unbalanced = await send('/api/vouchers', {
      voucherType: 'JV',
      date: DAY,
      narration: 'QA unbalanced',
      rows: [
        { accountCode: '6-002', debit: '100.00', credit: '0' },
        { accountCode: '1010', debit: '0', credit: '99.99' },
      ],
    });
    expect(unbalanced.status).toBe(400);
    // A cash voucher may not move money between two cash/bank accounts (that is an Account Transfer).
    const disguisedTransfer = await send('/api/vouchers', {
      voucherType: 'CPV',
      cashBankAccountCode: '1000',
      date: DAY,
      narration: 'QA disguised transfer',
      rows: [{ accountCode: '1010', debit: '50.00', credit: '0' }],
    });
    expect(disguisedTransfer.status).toBe(400);
    expect(await prisma.journalEntry.count()).toBe(journalsBefore);

    const balance = async (accountCode: string) => {
      const lines = await prisma.journalLine.findMany({ where: { accountCode, entry: { status: 'POSTED' } } });
      return lines.reduce((acc, l) => acc + Number(l.debitPaisa) - Number(l.creditPaisa), 0);
    };
    expect(await balance('1000')).toBe(1000000 - 30000 + 45000);
    expect(await balance('1010')).toBe(1000000 - 70000 + 12550);
    expect(await balance('4200')).toBe(-(45000 + 12550));
    expect((await balance('6-003')) + (await balance('6-002'))).toBe(100000);

    const tb = await request(app).get('/api/reports/trial-balance').set('Authorization', `Bearer ${token}`);
    expect(tb.status).toBe(200);
    expect(tb.body.totals.closingDrPaisa).toBe(tb.body.totals.closingCrPaisa);
  });
});
