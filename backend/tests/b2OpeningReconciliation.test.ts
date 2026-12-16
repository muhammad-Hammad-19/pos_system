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

describe('B2 Opening Balances, Journal Immutability Trigger, and Financial Reconciliation', () => {
  beforeEach(async () => {
    await resetIsolatedTestDb();
  });

  afterAll(async () => {
    await disconnectPrisma();
  });

  it('enforces JournalEntry_prevent_posted_mutation and JournalLine_prevent_mutate_posted SQLite triggers', async () => {
    const token = await provisionOwnerAndLogin();

    const cashOpen = await request(app)
      .post('/api/opening-balances/cash')
      .set('Authorization', `Bearer ${token}`)
      .send({
        accountCode: '1000',
        amount: '50000.00',
        date: '2026-12-01',
        note: 'Initial cash in drawer',
      });
    expect(cashOpen.status).toBe(201);
    const journalId = cashOpen.body.journalId as string;

    // Attempt to revert POSTED -> DRAFT must be blocked by SQLite trigger
    await expect(
      prisma.journalEntry.update({
        where: { id: journalId },
        data: { status: 'DRAFT' },
      }),
    ).rejects.toThrow();

    // Attempt to mutate businessDate or description on POSTED entry must be blocked
    await expect(
      prisma.journalEntry.update({
        where: { id: journalId },
        data: { businessDate: '2026-12-02' },
      }),
    ).rejects.toThrow();

    // Attempt to append a JournalLine onto POSTED entry must be blocked
    await expect(
      prisma.journalLine.create({
        data: {
          entryId: journalId,
          lineIndex: 2,
          accountCode: '1000',
          debitPaisa: 100n,
          creditPaisa: 0n,
          note: 'Tamper',
        },
      }),
    ).rejects.toThrow();

    // Verify original entry remained intact
    const intact = await prisma.journalEntry.findUnique({ where: { id: journalId } });
    expect(intact?.status).toBe('POSTED');
    expect(intact?.businessDate).toBe('2026-12-01');

    // QA hardening: a bare POSTED -> REVERSED flip with no posted compensating entry is rejected;
    // the controlled reversal path is covered in qaGapClosure.test.ts.
    await expect(
      prisma.journalEntry.update({
        where: { id: journalId },
        data: { status: 'REVERSED' },
      }),
    ).rejects.toThrow();
    const stillPosted = await prisma.journalEntry.findUnique({ where: { id: journalId } });
    expect(stillPosted?.status).toBe('POSTED');
  });

  it('reconciles combined Opening Balances (Customer, Supplier, Dual Party, Stock 1.125kg, Cash) with Trial Balance, P&L = 0, and Balance Sheet', async () => {
    const token = await provisionOwnerAndLogin();

    // Create 3 contacts: Customer, Supplier, Dual-role Party
    const c1 = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'customer', name: 'Zainab Traders', phone: '03001112233' });
    const s1 = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'supplier', name: 'Pak Ceramics', phone: '03002223344' });
    const p1 = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'party', name: 'Al-Noor Distributors', phone: '03003334455' });

    const custId = c1.body.contact.id as string;
    const supId = s1.body.contact.id as string;
    const partyId = p1.body.contact.id as string;

    // Create Weight product (Kg) for fractional 1.125 kg opening stock
    const prodRes = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Ceramic Glaze Powder',
        category: 'Raw Material',
        measureCategory: 'Weight',
        unit: 'Kg',
        minStock: '0.5',
        cost: '800.00',
        wholesale: '900.00',
        retail: '1000.00',
      });
    expect(prodRes.status).toBe(201);
    const prodId = prodRes.body.product.id as string;

    // Scenario A: Customer Opening Receivable Rs. 25,000.00 (2,500,000 paisa)
    const openCust = await request(app)
      .post('/api/opening-balances/contact')
      .set('Authorization', `Bearer ${token}`)
      .send({
        roleView: 'customer',
        contactId: custId,
        receivable: '25000.00',
        payable: '0',
        date: '2026-12-01',
        note: 'Opening receivable',
      });
    expect(openCust.status).toBe(201);

    // Scenario B: Supplier Opening Payable Rs. 40,000.00 (4,000,000 paisa)
    const openSup = await request(app)
      .post('/api/opening-balances/contact')
      .set('Authorization', `Bearer ${token}`)
      .send({
        roleView: 'supplier',
        contactId: supId,
        receivable: '0',
        payable: '40000.00',
        date: '2026-12-01',
        note: 'Opening payable',
      });
    expect(openSup.status).toBe(201);

    // Scenario C: Dual-role Party Opening: BOTH Receivable Rs. 12,000 + Payable Rs. 5,000 (NO silent netting!)
    const openParty = await request(app)
      .post('/api/opening-balances/contact')
      .set('Authorization', `Bearer ${token}`)
      .send({
        roleView: 'party',
        contactId: partyId,
        receivable: '12000.00',
        payable: '5000.00',
        date: '2026-12-01',
        note: 'Opening dual party balances',
      });
    expect(openParty.status).toBe(201);
    expect(openParty.body.refs).toHaveLength(2);
    expect(openParty.body.documentIds).toHaveLength(2);

    // Duplicate opening for same contact must be rejected -> 409
    const dupParty = await request(app)
      .post('/api/opening-balances/contact')
      .set('Authorization', `Bearer ${token}`)
      .send({
        roleView: 'party',
        contactId: partyId,
        receivable: '1000.00',
        payable: '0',
        date: '2026-12-01',
        note: 'Duplicate test',
      });
    expect(dupParty.status).toBe(409);

    // Scenario E: Opening Stock 1.125 kg @ Rs. 800.00 = Rs. 900.00 (90,000 paisa)
    const openStock = await request(app)
      .post('/api/opening-balances/stock')
      .set('Authorization', `Bearer ${token}`)
      .send({
        productId: prodId,
        qty: '1.125',
        cost: '800.00',
        date: '2026-12-01',
        note: 'Opening glaze powder',
      });
    expect(openStock.status).toBe(201);
    expect(openStock.body.totalValuePaisa).toBe(90000);

    // Duplicate opening stock for same product -> 409
    const dupStock = await request(app)
      .post('/api/opening-balances/stock')
      .set('Authorization', `Bearer ${token}`)
      .send({
        productId: prodId,
        qty: '2',
        cost: '800.00',
        date: '2026-12-01',
        note: 'Duplicate stock',
      });
    expect(dupStock.status).toBe(409);

    // Scenario F: Opening Cash in Hand Rs. 150,000.00 (15,000,000 paisa)
    const openCash = await request(app)
      .post('/api/opening-balances/cash')
      .set('Authorization', `Bearer ${token}`)
      .send({
        accountCode: '1000',
        amount: '150000.00',
        date: '2026-12-01',
        note: 'Opening cash',
      });
    expect(openCash.status).toBe(201);

    // Duplicate opening cash for 1000 -> 409
    const dupCash = await request(app)
      .post('/api/opening-balances/cash')
      .set('Authorization', `Bearer ${token}`)
      .send({
        accountCode: '1000',
        amount: '5000.00',
        date: '2026-12-01',
        note: 'Duplicate cash',
      });
    expect(dupCash.status).toBe(409);

    // Non-cash/bank account rejected -> 400
    const nonCash = await request(app)
      .post('/api/opening-balances/cash')
      .set('Authorization', `Bearer ${token}`)
      .send({
        accountCode: '1200',
        amount: '5000.00',
        date: '2026-12-01',
        note: 'Invalid non-cash',
      });
    expect(nonCash.status).toBe(400);

    // Fetch accounts & opening register and verify shared accounting engine reconciliation
    const [accountsRes, regRes] = await Promise.all([
      request(app).get('/api/accounts').set('Authorization', `Bearer ${token}`),
      request(app).get('/api/opening-balances').set('Authorization', `Bearer ${token}`),
    ]);
    expect(accountsRes.status).toBe(200);
    expect(regRes.status).toBe(200);

    const accounts = accountsRes.body.accounts as ChartAccount[];
    const entries = regRes.body.entries as JournalEntry[];

    const tb = computeTrialBalance(accounts, entries);
    expect(tb.isBalanced).toBe(true);
    expect(tb.totals.closingDrPaisa).toBe(tb.totals.closingCrPaisa);

    const pnl = computeProfitAndLoss(accounts, entries);
    expect(pnl.netSalesPaisa).toBe(0);
    expect(pnl.cogsPaisa).toBe(0);
    expect(pnl.operatingExpensesPaisa).toBe(0);
    expect(pnl.netProfitPaisa).toBe(0);

    const bs = computeBalanceSheet(accounts, entries);
    expect(bs.isBalanced).toBe(true);
    // Total Assets = Cash 150,000 + AR (25,000 + 12,000) + Stock 900 = 187,900.00 Rs = 18,790,000 paisa
    expect(bs.totalAssetsPaisa).toBe(18790000);
    // Liabilities = AP (40,000 + 5,000) = 45,000.00 Rs; Net Equity = 187,900 - 45,000 = 142,900.00 Rs
    expect(bs.totalLiabilitiesPaisa).toBe(4500000);
    expect(bs.totalEquityIncludingProfitPaisa).toBe(14290000);
    expect(bs.totalAssetsPaisa).toBe(bs.totalLiabilitiesAndEquityPaisa);
  });

  it('handles BigInt >32-bit paisa values (Rs. 30,000,000.00) and rejects closed business dates', async () => {
    const token = await provisionOwnerAndLogin();

    // Rs. 30,000,000.00 = 3,000,000,000 paisa (> 2,147,483,647 32-bit int max)
    const bigCash = await request(app)
      .post('/api/opening-balances/cash')
      .set('Authorization', `Bearer ${token}`)
      .send({
        accountCode: '1010',
        amount: '30000000.00',
        date: '2026-12-01',
        note: 'Large bank capital',
      });
    expect(bigCash.status).toBe(201);
    expect(bigCash.body.amountPaisa).toBe(3000000000);

    const accountsRes = await request(app)
      .get('/api/accounts')
      .set('Authorization', `Bearer ${token}`);
    const bankAcc = (accountsRes.body.accounts as Array<{ code: string; balancePaisa: number }>).find(
      (a) => a.code === '1010',
    );
    expect(bankAcc?.balancePaisa).toBe(3000000000);

    // Closed business date rejection
    const owner = await prisma.user.findUnique({ where: { username: 'owner' } });
    await prisma.dayClosing.create({
      data: {
        closedDate: '2026-11-30',
        nextBusinessDate: '2026-12-01',
        closedByUserId: owner!.id,
        closedByName: owner!.displayName,
      },
    });

    const closedDatePost = await request(app)
      .post('/api/opening-balances/cash')
      .set('Authorization', `Bearer ${token}`)
      .send({
        accountCode: '1000',
        amount: '1000.00',
        date: '2026-11-30',
        note: 'Attempt on closed day',
      });
    expect(closedDatePost.status).toBe(409);
  });

  it('reconciles the exact Rs. 171,900 illustrative opening balance scenario (Cash 100k, Bank 50k, AR 20k, Stock 1.9k, AP 15k -> Capital 156.9k)', async () => {
    const token = await provisionOwnerAndLogin();

    const cust = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'customer', name: 'Illustrative Customer', phone: '03009998877' });
    const sup = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'supplier', name: 'Illustrative Supplier', phone: '03009998866' });
    const prod = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Dinner Plate Set',
        category: 'Dinnerware',
        measureCategory: 'Count',
        unit: 'Piece',
        minStock: '1',
        cost: '190.00',
        wholesale: '220.00',
        retail: '250.00',
      });

    expect(
      (
        await request(app)
          .post('/api/opening-balances/cash')
          .set('Authorization', `Bearer ${token}`)
          .send({ accountCode: '1000', amount: '100000.00', date: '2026-12-01', note: 'Opening cash' })
      ).status,
    ).toBe(201);

    expect(
      (
        await request(app)
          .post('/api/opening-balances/cash')
          .set('Authorization', `Bearer ${token}`)
          .send({ accountCode: '1010', amount: '50000.00', date: '2026-12-01', note: 'Opening bank' })
      ).status,
    ).toBe(201);

    expect(
      (
        await request(app)
          .post('/api/opening-balances/contact')
          .set('Authorization', `Bearer ${token}`)
          .send({
            roleView: 'customer',
            contactId: cust.body.contact.id,
            receivable: '20000.00',
            payable: '0',
            date: '2026-12-01',
            note: 'Opening AR',
          })
      ).status,
    ).toBe(201);

    expect(
      (
        await request(app)
          .post('/api/opening-balances/stock')
          .set('Authorization', `Bearer ${token}`)
          .send({
            productId: prod.body.product.id,
            qty: '10',
            cost: '190.00',
            date: '2026-12-01',
            note: 'Opening inventory',
          })
      ).status,
    ).toBe(201);

    expect(
      (
        await request(app)
          .post('/api/opening-balances/contact')
          .set('Authorization', `Bearer ${token}`)
          .send({
            roleView: 'supplier',
            contactId: sup.body.contact.id,
            receivable: '0',
            payable: '15000.00',
            date: '2026-12-01',
            note: 'Opening AP',
          })
      ).status,
    ).toBe(201);

    const [accountsRes, regRes] = await Promise.all([
      request(app).get('/api/accounts').set('Authorization', `Bearer ${token}`),
      request(app).get('/api/opening-balances').set('Authorization', `Bearer ${token}`),
    ]);
    const accounts = accountsRes.body.accounts as ChartAccount[];
    const entries = regRes.body.entries as JournalEntry[];

    const tb = computeTrialBalance(accounts, entries);
    expect(tb.isBalanced).toBe(true);
    expect(tb.totals.closingDrPaisa).toBe(17190000);
    expect(tb.totals.closingCrPaisa).toBe(17190000);

    const pnl = computeProfitAndLoss(accounts, entries);
    expect(pnl.netProfitPaisa).toBe(0);

    const bs = computeBalanceSheet(accounts, entries);
    expect(bs.isBalanced).toBe(true);
    expect(bs.balanceDifferencePaisa).toBe(0);
    expect(bs.totalAssetsPaisa).toBe(17190000);
    expect(bs.totalLiabilitiesPaisa).toBe(1500000);
    expect(bs.totalEquityIncludingProfitPaisa).toBe(15690000);
    expect(bs.totalLiabilitiesAndEquityPaisa).toBe(17190000);
  });
});
