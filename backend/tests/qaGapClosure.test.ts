import request from 'supertest';
import { app } from '../src/app';
import { runConsistentRead } from '../src/common/transactions/transactionManager';
import { disconnectPrisma, prisma } from '../src/lib/prisma';
import * as auditService from '../src/modules/audit/audit.service';
import { resetIsolatedTestDb } from './helpers/testDb';

jest.setTimeout(60000);

const OWNER_PASSWORD = 'OwnerPass#2026';
const OP_PASSWORD = 'OpPassword#123';
const DAY = '2026-12-03';

type Token = string;

async function provisionOwnerAndLogin(): Promise<Token> {
  await request(app).post('/api/auth/setup-owner').send({
    displayName: 'Store Owner',
    username: 'owner',
    password: OWNER_PASSWORD,
    confirmPassword: OWNER_PASSWORD,
  });
  const res = await request(app).post('/api/auth/login').send({ username: 'owner', password: OWNER_PASSWORD });
  return res.body.token as string;
}

async function createOperator(ownerToken: Token, username: string, privileges: string[]): Promise<Token> {
  const created = await request(app)
    .post('/api/users')
    .set('Authorization', `Bearer ${ownerToken}`)
    .send({
      displayName: `Operator ${username}`,
      username,
      password: OP_PASSWORD,
      confirmPassword: OP_PASSWORD,
      active: true,
    });
  expect(created.status).toBe(201);
  const granted = await request(app)
    .put(`/api/users/${created.body.user.id as string}/privileges`)
    .set('Authorization', `Bearer ${ownerToken}`)
    .send({ privileges });
  expect(granted.status).toBe(200);
  const login = await request(app).post('/api/auth/login').send({ username, password: OP_PASSWORD });
  expect(login.status).toBe(200);
  return login.body.token as string;
}

const get = (path: string, token: Token) => request(app).get(path).set('Authorization', `Bearer ${token}`);
const post = (path: string, token: Token, body: object, key?: string) => {
  const req = request(app).post(path).set('Authorization', `Bearer ${token}`);
  return (key ? req.set('X-Idempotency-Key', key) : req).send(body);
};

async function openCash(token: Token, accountCode: string, amount: string) {
  const res = await post('/api/opening-balances/cash', token, { accountCode, amount, date: DAY, note: 'Opening' });
  expect(res.status).toBe(201);
}

async function createContact(token: Token, roleView: 'customer' | 'supplier', name: string, phone: string) {
  const res = await post('/api/contacts', token, { roleView, name, phone });
  expect(res.status).toBe(201);
  return res.body.contact.id as string;
}

async function createProduct(token: Token, name: string) {
  const res = await post('/api/products', token, {
    name,
    category: 'QA',
    measureCategory: 'Count',
    unit: 'Piece',
    minStock: '1',
    cost: '10.00',
    wholesale: '30.00',
    retail: '40.00',
  });
  expect(res.status).toBe(201);
  return res.body.product.id as string;
}

async function purchase(token: Token, supplierId: string, productId: string, qty: string, rate: string, ref: string) {
  const res = await post('/api/purchases', token, {
    contactId: supplierId,
    supplierRef: ref,
    date: DAY,
    paymentAccountCode: '1000',
    paidAmount: '0',
    items: [{ productId, entryUnit: 'Piece', paidQty: qty, ratePerEnteredUnit: rate }],
  });
  expect(res.status).toBe(201);
  return res;
}

/** Net debit balance (debits minus credits) of POSTED and REVERSED journals for one account. */
async function glBalance(accountCode: string): Promise<number> {
  const lines = await prisma.journalLine.findMany({
    where: { accountCode, entry: { status: { in: ['POSTED', 'REVERSED'] } } },
  });
  return lines.reduce((acc, l) => acc + Number(l.debitPaisa) - Number(l.creditPaisa), 0);
}

async function ledgerTotals(): Promise<{ debit: number; credit: number }> {
  const lines = await prisma.journalLine.findMany({
    where: { entry: { status: { in: ['POSTED', 'REVERSED'] } } },
  });
  return lines.reduce(
    (acc, l) => ({ debit: acc.debit + Number(l.debitPaisa), credit: acc.credit + Number(l.creditPaisa) }),
    { debit: 0, credit: 0 },
  );
}

async function fifoValue(): Promise<number> {
  const layers = await prisma.fifoLayer.findMany();
  return layers.reduce((acc, l) => acc + Number(l.remainingValuePaisa), 0);
}

async function tableCounts() {
  const [docs, docLines, returns, layers, allocations, movements, journals, journalLines, settlements, expenses, sequences] =
    await Promise.all([
      prisma.tradeDocument.count(),
      prisma.tradeDocumentLine.count(),
      prisma.returnEvent.count(),
      prisma.fifoLayer.findMany({ orderBy: { id: 'asc' }, select: { id: true, remainingQty: true, remainingValuePaisa: true } }),
      prisma.fifoAllocation.count(),
      prisma.inventoryMovement.count(),
      prisma.journalEntry.count(),
      prisma.journalLine.count(),
      prisma.settlementRecord.count(),
      prisma.expenseRecord.count(),
      prisma.sequenceCounter.findMany({ orderBy: { key: 'asc' } }),
    ]);
  return JSON.parse(
    JSON.stringify(
      { docs, docLines, returns, layers, allocations, movements, journals, journalLines, settlements, expenses, sequences },
      (_k, v) => (typeof v === 'bigint' ? v.toString() : v),
    ),
  );
}

function collectKeys(value: unknown, into = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((v) => collectKeys(v, into));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      into.add(k);
      collectKeys(v, into);
    }
  }
  return into;
}

describe('QA gap closure on an isolated SQLite database', () => {
  beforeEach(async () => {
    await resetIsolatedTestDb();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await disconnectPrisma();
  });

  it('allows a journal to become REVERSED only through a controlled reversal, exactly once', async () => {
    const token = await provisionOwnerAndLogin();
    await openCash(token, '1000', '5000.00');
    const jv = await post('/api/vouchers', token, {
      voucherType: 'JV',
      date: DAY,
      narration: 'QA reversal target',
      rows: [
        { accountCode: '6-003', debit: '500.00', credit: '0' },
        { accountCode: '1000', debit: '0', credit: '500.00' },
      ],
    });
    expect(jv.status).toBe(201);
    const id = jv.body.journal.id as string;

    // A bare status flip (no compensating entry) would silently remove the entry from the books.
    await expect(
      prisma.$executeRawUnsafe(`UPDATE "JournalEntry" SET "status" = 'REVERSED' WHERE "id" = '${id}'`),
    ).rejects.toThrow();
    expect((await prisma.journalEntry.findUniqueOrThrow({ where: { id } })).status).toBe('POSTED');

    const reversal = await post(`/api/vouchers/${id}/reverse`, token, { date: DAY, reason: 'QA controlled reversal' });
    expect(reversal.status).toBe(201);
    const original = await prisma.journalEntry.findUniqueOrThrow({ where: { id } });
    expect(original.status).toBe('REVERSED');
    expect(original.description).toBe('QA reversal target');
    const compensating = await prisma.journalEntry.findMany({ where: { reversalOfEntryId: id } });
    expect(compensating).toHaveLength(1);
    expect(compensating[0]?.status).toBe('POSTED');

    // Net effect of entry + reversal is zero and cash is back to the opening amount.
    expect(await glBalance('6-003')).toBe(0);
    expect(await glBalance('1000')).toBe(500000);

    // Duplicate reversal: refused by the service and, independently, by the database.
    const again = await post(`/api/vouchers/${id}/reverse`, token, { date: DAY, reason: 'QA duplicate reversal' });
    expect(again.status).toBe(409);
    const owner = await prisma.user.findFirstOrThrow({ where: { isProtectedOwner: true } });
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO "JournalEntry" ("id","ref","businessDate","entryType","status","description","reversalOfEntryId","actorUserId","actorName")
         VALUES ('je_dup_rev','REV-9999','${DAY}','Adjustment','DRAFT','Second reversal','${id}','${owner.id}','Owner')`,
      ),
    ).rejects.toThrow();
    expect(await prisma.journalEntry.count({ where: { reversalOfEntryId: id } })).toBe(1);

    // A REVERSED entry and its lines stay frozen.
    const line = await prisma.journalLine.findFirstOrThrow({ where: { entryId: id } });
    await expect(
      prisma.$executeRawUnsafe(`UPDATE "JournalLine" SET "debitPaisa" = 1 WHERE "id" = '${line.id}'`),
    ).rejects.toThrow();
    await expect(prisma.$executeRawUnsafe(`DELETE FROM "JournalLine" WHERE "id" = '${line.id}'`)).rejects.toThrow();
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO "JournalLine" ("id","entryId","lineIndex","accountCode","debitPaisa","creditPaisa") VALUES ('jl_x','${id}',9,'1000',1,0)`,
      ),
    ).rejects.toThrow();
    await expect(
      prisma.$executeRawUnsafe(`UPDATE "JournalEntry" SET "status" = 'POSTED' WHERE "id" = '${id}'`),
    ).rejects.toThrow();
    await expect(prisma.$executeRawUnsafe(`DELETE FROM "JournalEntry" WHERE "id" = '${id}'`)).rejects.toThrow();

    const totals = await ledgerTotals();
    expect(totals.debit).toBe(totals.credit);
  });

  it('rolls back every intermediate write when a sale, purchase or payment fails at its last step', async () => {
    const token = await provisionOwnerAndLogin();
    await openCash(token, '1000', '50000.00');
    const supplierId = await createContact(token, 'supplier', 'QA Supplier', '03001110001');
    const customerId = await createContact(token, 'customer', 'QA Customer', '03001110002');
    const productId = await createProduct(token, 'QA Rollback Item');
    await purchase(token, supplierId, productId, '10', '10.00', 'QA-RB-1');

    const realRecordAudit = auditService.recordAudit;
    const failOn = new Set<string>();
    jest.spyOn(auditService, 'recordAudit').mockImplementation(async (client, input) => {
      if (failOn.has(input.action)) {
        throw new Error(`Injected failure after intermediate writes (${input.action})`);
      }
      return realRecordAudit(client, input);
    });

    const saleBody = {
      mode: 'credit',
      saleType: 'Wholesale',
      contactId: customerId,
      date: DAY,
      paymentAccountCode: '1000',
      tenderAmount: '0',
      items: [{ productId, entryUnit: 'Piece', paidQty: '4', ratePerEnteredUnit: '30.00' }],
    };
    const purchaseBody = {
      contactId: supplierId,
      supplierRef: 'QA-RB-2',
      date: DAY,
      paymentAccountCode: '1000',
      paidAmount: '20.00',
      items: [{ productId, entryUnit: 'Piece', paidQty: '5', ratePerEnteredUnit: '12.00' }],
    };
    const expenseBody = {
      routeKind: 'expenses',
      date: DAY,
      paymentAccountCode: '1000',
      rows: [{ targetId: '6-001', transactionType: 'expense', amount: '300.00', narration: 'Rent' }],
    };

    const before = await tableCounts();
    const lastDocNumber = Number(
      (await prisma.tradeDocument.findFirstOrThrow({ orderBy: { createdAt: 'desc' } })).ref.split('-')[1],
    );
    const docRef = (prefix: string, n: number) => `${prefix}-${String(n).padStart(4, '0')}`;
    const idempotencyBefore = await prisma.idempotencyRecord.count();

    failOn.add('SALE_POSTED');
    failOn.add('PURCHASE_POSTED');
    failOn.add('PAYMENT_BATCH_POSTED');
    const failedSale = await post('/api/sales', token, saleBody, 'qa-rb-sale');
    const failedPurchase = await post('/api/purchases', token, purchaseBody, 'qa-rb-purchase');
    const failedExpense = await post('/api/payments/batch', token, expenseBody, 'qa-rb-expense');
    for (const res of [failedSale, failedPurchase, failedExpense]) {
      expect(res.status).toBe(500);
      // No raw error text or stack trace reaches the caller.
      expect(JSON.stringify(res.body)).not.toMatch(/Injected failure|\.ts:|at .*\(/);
    }

    // Documents, lines, FIFO layers and allocations, movements, journals, settlements, expenses and
    // number sequences are all exactly as they were.
    expect(await tableCounts()).toEqual(before);
    expect(await prisma.idempotencyRecord.count()).toBe(idempotencyBefore);

    // The same requests succeed afterwards and numbering continues without gaps.
    failOn.clear();
    const sale = await post('/api/sales', token, saleBody, 'qa-rb-sale');
    expect(sale.status).toBe(201);
    expect(sale.body.sale.ref).toBe(docRef('INV', lastDocNumber + 1));
    const secondPurchase = await post('/api/purchases', token, purchaseBody, 'qa-rb-purchase');
    expect(secondPurchase.status).toBe(201);
    expect(secondPurchase.body.purchase.ref).toBe(docRef('PUR', lastDocNumber + 2));
    const expense = await post('/api/payments/batch', token, expenseBody, 'qa-rb-expense');
    expect(expense.status).toBe(201);

    const totals = await ledgerTotals();
    expect(totals.debit).toBe(totals.credit);
    expect(await glBalance('1200')).toBe(await fifoValue());
  });

  it('never serves a report or list that mixes the state before and after a financial write', async () => {
    const token = await provisionOwnerAndLogin();
    await openCash(token, '1000', '50000.00');
    const supplierId = await createContact(token, 'supplier', 'QA Supplier', '03001110001');
    const productId = await createProduct(token, 'QA Snapshot Item');
    await purchase(token, supplierId, productId, '10', '10.00', 'QA-SN-1');

    const cashSale = (key: string) =>
      post(
        '/api/sales',
        token,
        {
          mode: 'cash',
          saleType: 'Retail',
          date: DAY,
          paymentAccountCode: '1000',
          tenderAmount: '40.00',
          items: [{ productId, entryUnit: 'Piece', paidQty: '1', ratePerEnteredUnit: '40.00' }],
        },
        key,
      );

    // (a) A read that starts first: a sale is submitted between its two statements and must wait.
    let salePromise: Promise<request.Response> | undefined;
    let saleFinishedDuringRead = false;
    const snapshot = await runConsistentRead(async () => {
      const cashFirst = await glBalance('1000');
      const stockFirst = await fifoValue();
      salePromise = Promise.resolve(cashSale('qa-snap-1')).then((res) => {
        saleFinishedDuringRead = true;
        return res;
      });
      await new Promise((resolve) => setTimeout(resolve, 700));
      const finishedInside = saleFinishedDuringRead;
      const cashSecond = await glBalance('1000');
      const stockSecond = await fifoValue();
      const inventoryGl = await glBalance('1200');
      return { cashFirst, cashSecond, stockFirst, stockSecond, inventoryGl, finishedInside };
    });
    saleFinishedDuringRead = false;
    expect(snapshot.finishedInside).toBe(false);
    expect(snapshot.cashSecond).toBe(snapshot.cashFirst);
    expect(snapshot.stockSecond).toBe(snapshot.stockFirst);
    expect(snapshot.inventoryGl).toBe(snapshot.stockFirst);
    const firstSale = await salePromise!;
    expect(firstSale.status).toBe(201);
    expect(await glBalance('1000')).toBe(snapshot.cashFirst + 4000);

    // (b) A write that starts first and is held open just before it commits: every report and list
    // requested meanwhile must wait and then show the complete post-commit state.
    const cashBefore = await glBalance('1000');
    const realRecordAudit = auditService.recordAudit;
    let writeCommittedAt = 0;
    jest.spyOn(auditService, 'recordAudit').mockImplementation(async (client, input) => {
      if (input.action === 'SALE_POSTED') {
        await new Promise((resolve) => setTimeout(resolve, 900));
      }
      return realRecordAudit(client, input);
    });
    const heldSale = Promise.resolve(cashSale('qa-snap-2')).then((res) => {
      writeCommittedAt = Date.now();
      return res;
    });
    await new Promise((resolve) => setTimeout(resolve, 250));

    const paths = [
      '/api/reports/dashboard',
      '/api/reports/trial-balance',
      '/api/reports/balance-sheet',
      '/api/reports/stock',
      '/api/reports/daily-transactions?page=1&pageSize=2',
      '/api/vouchers',
      '/api/accounts',
      '/api/inventory/summary',
    ];
    const answeredAt: number[] = [];
    const responses = await Promise.all(
      paths.map((p) =>
        Promise.resolve(get(p, token)).then((res) => {
          answeredAt.push(Date.now());
          return res;
        }),
      ),
    );
    expect((await heldSale).status).toBe(201);
    const [dashboard, trialBalance, balanceSheet, stock, daily, vouchers, accounts, inventory] = responses as [
      request.Response,
      request.Response,
      request.Response,
      request.Response,
      request.Response,
      request.Response,
      request.Response,
      request.Response,
    ];
    for (const res of responses) expect(res.status).toBe(200);
    // No read was answered before the write had committed.
    expect(Math.min(...answeredAt)).toBeGreaterThanOrEqual(writeCommittedAt);

    const expectedCash = cashBefore + 4000;
    const expectedStock = 10 * 1000 - 2 * 1000;
    const cashRow = (trialBalance.body.rows as Array<{ code: string; closingDrPaisa: number }>).find((r) => r.code === '1000');
    expect(cashRow?.closingDrPaisa).toBe(expectedCash);
    expect(trialBalance.body.totals.closingDrPaisa).toBe(trialBalance.body.totals.closingCrPaisa);
    expect(JSON.stringify(dashboard.body)).toContain(String(expectedCash));
    expect(JSON.stringify(balanceSheet.body)).toContain(String(expectedStock));
    expect(JSON.stringify(stock.body)).toContain(String(expectedStock));
    // Paginated report: the totals describe the whole dataset, not only the returned page.
    expect((daily.body.rows as unknown[]).length).toBeLessThanOrEqual(2);
    expect(daily.body.totalCount).toBe(await prisma.journalEntry.count({ where: { status: { in: ['POSTED', 'REVERSED'] } } }));

    const journalList = vouchers.body.journals as Array<{ lines: Array<{ accountCode: string; debitPaisa: number; creditPaisa: number }> }>;
    let dr = 0;
    let cr = 0;
    let cashFromList = 0;
    let stockFromList = 0;
    for (const j of journalList) {
      for (const l of j.lines) {
        dr += l.debitPaisa;
        cr += l.creditPaisa;
        if (l.accountCode === '1000') cashFromList += l.debitPaisa - l.creditPaisa;
        if (l.accountCode === '1200') stockFromList += l.debitPaisa - l.creditPaisa;
      }
    }
    expect(dr).toBe(cr);
    expect(cashFromList).toBe(expectedCash);
    expect(stockFromList).toBe(expectedStock);
    const cashAccount = (accounts.body.accounts as Array<{ code: string; balancePaisa: number }>).find((a) => a.code === '1000');
    expect(cashAccount?.balancePaisa).toBe(expectedCash);
    const summaryValue = (inventory.body.summary as Array<{ totalValuePaisa: number }>).reduce((a, r) => a + r.totalValuePaisa, 0);
    expect(summaryValue).toBe(expectedStock);
  });

  it('restores exact original amounts across repeated partial returns, including the rounding residual', async () => {
    const token = await provisionOwnerAndLogin();
    await openCash(token, '1000', '50000.00');
    await openCash(token, '1010', '50000.00');
    const supplierId = await createContact(token, 'supplier', 'QA Supplier', '03001110001');
    const customerId = await createContact(token, 'customer', 'QA Customer', '03001110002');
    const productId = await createProduct(token, 'QA Residual Item');
    // Two cost layers: 2 @ 10.00 and 5 @ 10.01 (stock value 70.05).
    await purchase(token, supplierId, productId, '2', '10.00', 'QA-RS-1');
    await purchase(token, supplierId, productId, '5', '10.01', 'QA-RS-2');
    const stockAtStart = await fifoValue();
    expect(stockAtStart).toBe(7005);

    // Credit sale of 3 @ 33.33 with a 10% bill discount: 99.99 less 10% = 89.99 (not divisible by 3).
    const sale = await post('/api/sales', token, {
      mode: 'credit',
      saleType: 'Wholesale',
      contactId: customerId,
      date: DAY,
      paymentAccountCode: '1000',
      billDiscountPct: '10',
      tenderAmount: '0',
      items: [{ productId, entryUnit: 'Piece', paidQty: '3', ratePerEnteredUnit: '33.33' }],
    });
    expect(sale.status).toBe(201);
    const saleTotal = sale.body.sale.totalPaisa as number;
    const saleCost = sale.body.sale.costPaisa as number;
    expect(saleTotal).toBe(8999);
    expect(saleCost).toBe(3001); // 2 @ 10.00 + 1 @ 10.01, across both layers
    expect(await glBalance('1100')).toBe(8999);
    expect(await glBalance('1200')).toBe(await fifoValue());

    const returnOne = (reason: string) =>
      post('/api/sales/returns', token, {
        saleDocId: sale.body.sale.id,
        reason,
        disposition: 'resellable',
        refundMode: 'credit_only',
        items: [{ lineIndex: 0, returnEntryQty: '1' }],
      });
    const r1 = await returnOne('First piece');
    const r2 = await returnOne('Second piece');
    const r3 = await returnOne('Final piece');
    for (const r of [r1, r2, r3]) expect(r.status).toBe(201);
    const refunds = [r1, r2, r3].map((r) => r.body.returnEvent.totalPaisa as number);
    const costs = [r1, r2, r3].map((r) => r.body.returnEvent.costPaisa as number);
    // Each restored amount is positive, and together they equal the original exactly.
    for (const v of [...refunds, ...costs]) expect(v).toBeGreaterThan(0);
    expect(refunds.reduce((a, b) => a + b, 0)).toBe(saleTotal);
    expect(costs.reduce((a, b) => a + b, 0)).toBe(saleCost);

    // Nothing more can be returned against this invoice.
    const over = await returnOne('One too many');
    expect(over.status).toBeGreaterThanOrEqual(400);
    expect(over.status).toBeLessThan(500);
    expect(await prisma.returnEvent.count()).toBe(3);

    // Books are back to where they were before the sale.
    expect(await glBalance('1100')).toBe(0);
    expect(await glBalance('5000')).toBe(0);
    expect(await fifoValue()).toBe(stockAtStart);
    expect(await glBalance('1200')).toBe(stockAtStart);
    const revenue = await prisma.journalLine.findMany({ where: { accountCode: { startsWith: '4' } } });
    expect(revenue.reduce((a, l) => a + Number(l.creditPaisa) - Number(l.debitPaisa), 0)).toBe(0);
    const totals = await ledgerTotals();
    expect(totals.debit).toBe(totals.credit);
  });

  it('handles a resellable bank refund and a damaged cash refund on one invoice without double counting', async () => {
    const token = await provisionOwnerAndLogin();
    await openCash(token, '1000', '50000.00');
    await openCash(token, '1010', '50000.00');
    const supplierId = await createContact(token, 'supplier', 'QA Supplier', '03001110001');
    const productId = await createProduct(token, 'QA Mixed Return Item');
    await purchase(token, supplierId, productId, '10', '10.00', 'QA-MX-1');

    const sale = await post('/api/sales', token, {
      mode: 'cash',
      saleType: 'Retail',
      date: DAY,
      paymentAccountCode: '1000',
      tenderAmount: '80.00',
      items: [{ productId, entryUnit: 'Piece', paidQty: '2', ratePerEnteredUnit: '40.00' }],
    });
    expect(sale.status).toBe(201);
    const cashAfterSale = await glBalance('1000');
    const bankAfterSale = await glBalance('1010');
    expect(await fifoValue()).toBe(8000);

    const good = await post('/api/sales/returns', token, {
      saleDocId: sale.body.sale.id,
      reason: 'Changed mind',
      disposition: 'resellable',
      refundMode: 'account',
      refundAccountCode: '1010',
      items: [{ lineIndex: 0, returnEntryQty: '1' }],
    });
    expect(good.status).toBe(201);
    expect(await glBalance('1010')).toBe(bankAfterSale - 4000);
    expect(await glBalance('1000')).toBe(cashAfterSale);
    expect(await fifoValue()).toBe(9000);

    const broken = await post('/api/sales/returns', token, {
      saleDocId: sale.body.sale.id,
      reason: 'Arrived broken',
      disposition: 'damaged',
      refundMode: 'account',
      refundAccountCode: '1000',
      items: [{ lineIndex: 0, returnEntryQty: '1' }],
    });
    expect(broken.status).toBe(201);
    expect(await glBalance('1000')).toBe(cashAfterSale - 4000);
    // Damaged goods do not come back into saleable stock.
    expect(await fifoValue()).toBe(9000);
    expect(await glBalance('1200')).toBe(9000);

    // The cost of the damaged piece (10.00) is charged to the result exactly once; revenue nets to zero.
    const resultLines = await prisma.journalLine.findMany({
      where: { OR: [{ accountCode: { startsWith: '4' } }, { accountCode: { startsWith: '5' } }, { accountCode: { startsWith: '6' } }] },
    });
    const netResult = resultLines.reduce((a, l) => a + Number(l.creditPaisa) - Number(l.debitPaisa), 0);
    expect(netResult).toBe(-1000);

    const over = await post('/api/sales/returns', token, {
      saleDocId: sale.body.sale.id,
      reason: 'Third of two',
      disposition: 'resellable',
      refundMode: 'account',
      refundAccountCode: '1000',
      items: [{ lineIndex: 0, returnEntryQty: '1' }],
    });
    expect(over.status).toBeGreaterThanOrEqual(400);
    expect(over.status).toBeLessThan(500);
    const totals = await ledgerTotals();
    expect(totals.debit).toBe(totals.credit);
  });

  it('reconciles customer-advance, supplier-advance and other control accounts with their sub-ledgers', async () => {
    const token = await provisionOwnerAndLogin();
    await openCash(token, '1000', '50000.00');
    const customerA = await createContact(token, 'customer', 'QA Customer A', '03001110011');
    const customerB = await createContact(token, 'customer', 'QA Customer B', '03001110012');
    const supplierA = await createContact(token, 'supplier', 'QA Supplier A', '03001110013');
    const supplierB = await createContact(token, 'supplier', 'QA Supplier B', '03001110014');

    const advance = async (routeKind: string, targetId: string, transactionType: string, amount: string) => {
      const res = await post('/api/payments/batch', token, {
        routeKind,
        date: DAY,
        paymentAccountCode: '1000',
        rows: [{ targetId, transactionType, amount, narration: '' }],
      });
      expect(res.status).toBe(201);
    };
    await advance('cashReceipt', customerA, 'clientAdvance', '2000.00');
    await advance('cashReceipt', customerB, 'clientAdvance', '750.50');
    await advance('cashPayment', supplierA, 'supplierAdvance', '3000.00');
    await advance('cashPayment', supplierB, 'supplierAdvance', '125.25');

    const balances = (await get('/api/payments/contact-balances', token)).body.balances as Array<{
      contactId: string;
      receivableArPaisa: number;
      payableApPaisa: number;
      customerAdvancePaisa: number;
      supplierAdvancePaisa: number;
    }>;
    const sum = (pick: (b: (typeof balances)[number]) => number) => balances.reduce((a, b) => a + pick(b), 0);

    expect(sum((b) => b.customerAdvancePaisa)).toBe(275050);
    expect(-(await glBalance('2010'))).toBe(275050); // Client Advances (liability)
    expect(sum((b) => b.supplierAdvancePaisa)).toBe(312525);
    expect(await glBalance('1110')).toBe(312525); // Supplier Advances (asset)
    expect(sum((b) => b.receivableArPaisa)).toBe(await glBalance('1100'));
    expect(sum((b) => b.payableApPaisa)).toBe(0 - (await glBalance('2000')));
    // Advances are held per contact and are not netted against each other.
    expect(balances.find((b) => b.contactId === customerB)?.customerAdvancePaisa).toBe(75050);
    expect(balances.find((b) => b.contactId === supplierB)?.supplierAdvancePaisa).toBe(12525);

    // Expense Payables has no sub-ledger of its own: it must equal what the journals put there.
    const accounts = (await get('/api/accounts', token)).body.accounts as Array<{ code: string; balancePaisa: number }>;
    for (const code of ['1100', '1110', '1120', '1200', '2000', '2010', '2030', '2040']) {
      const fromList = accounts.find((a) => a.code === code)?.balancePaisa ?? 0;
      expect(Math.abs(fromList)).toBe(Math.abs(await glBalance(code)));
    }
    const totals = await ledgerTotals();
    expect(totals.debit).toBe(totals.credit);
  });

  it('posts a repeated receipt or payment only once and refuses a reused key with different content', async () => {
    const token = await provisionOwnerAndLogin();
    await openCash(token, '1000', '50000.00');
    const customerId = await createContact(token, 'customer', 'QA Customer', '03001110002');
    const body = {
      routeKind: 'cashReceipt',
      date: DAY,
      paymentAccountCode: '1000',
      rows: [{ targetId: customerId, transactionType: 'clientAdvance', amount: '500.00', narration: '' }],
    };
    const first = await post('/api/payments/batch', token, body, 'qa-dup-receipt');
    const second = await post('/api/payments/batch', token, body, 'qa-dup-receipt');
    const [third, fourth] = await Promise.all([
      post('/api/payments/batch', token, { ...body, routeKind: 'expenses', rows: [{ targetId: '6-001', transactionType: 'expense', amount: '100.00', narration: '' }] }, 'qa-dup-expense'),
      post('/api/payments/batch', token, { ...body, routeKind: 'expenses', rows: [{ targetId: '6-001', transactionType: 'expense', amount: '100.00', narration: '' }] }, 'qa-dup-expense'),
    ]);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body.replayed).toBe(true);
    expect([third.status, fourth.status].filter((s) => s === 201).length).toBeGreaterThanOrEqual(1);
    for (const s of [third.status, fourth.status]) expect([201, 409]).toContain(s);

    expect(await prisma.settlementRecord.count({ where: { contactId: customerId } })).toBe(1);
    expect(await prisma.expenseRecord.count()).toBe(1);
    expect(await glBalance('1000')).toBe(5000000 + 50000 - 10000);

    const conflicting = await post(
      '/api/payments/batch',
      token,
      { ...body, rows: [{ targetId: customerId, transactionType: 'clientAdvance', amount: '900.00', narration: '' }] },
      'qa-dup-receipt',
    );
    expect(conflicting.status).toBe(409);
    expect(await prisma.settlementRecord.count({ where: { contactId: customerId } })).toBe(1);
  });

  it('hides cost, profit and ledger balances from users who are not entitled to them', async () => {
    const token = await provisionOwnerAndLogin();
    await openCash(token, '1000', '50000.00');
    const supplierId = await createContact(token, 'supplier', 'QA Supplier', '03001110001');
    const productId = await createProduct(token, 'QA Secret Cost Item');
    await purchase(token, supplierId, productId, '10', '10.00', 'QA-SC-1');

    const cashier = await createOperator(token, 'cashier', ['cashSale', 'saleHistory', 'returnItem22']);
    const salesClerk = await createOperator(token, 'salesclerk', ['salesReport24']);
    const accountant = await createOperator(token, 'accountant', ['profit', 'saleHistory']);
    const nobody = await createOperator(token, 'nobody', []);

    const costKeys = ['costPaisa', 'cogsPaisa', 'grossProfitPaisa', 'netProfitPaisa'];
    const hasCost = (body: unknown) => costKeys.some((k) => collectKeys(body).has(k));

    // The cashier's own posting response carries no cost either.
    const sale = await post('/api/sales', cashier, {
      mode: 'cash',
      saleType: 'Retail',
      date: DAY,
      paymentAccountCode: '1000',
      tenderAmount: '40.00',
      items: [{ productId, entryUnit: 'Piece', paidQty: '1', ratePerEnteredUnit: '40.00' }],
    });
    expect(sale.status).toBe(201);
    expect(sale.body.sale.totalPaisa).toBe(4000);
    expect(hasCost(sale.body)).toBe(false);

    const cashierList = await get('/api/sales', cashier);
    expect(cashierList.status).toBe(200);
    expect(cashierList.body.sales).toHaveLength(1);
    expect(hasCost(cashierList.body)).toBe(false);
    const cashierOne = await get(`/api/sales/${sale.body.sale.id as string}`, cashier);
    expect(cashierOne.status).toBe(200);
    expect(hasCost(cashierOne.body)).toBe(false);
    const cashierReturn = await post('/api/sales/returns', cashier, {
      saleDocId: sale.body.sale.id,
      reason: 'Customer returned',
      disposition: 'resellable',
      refundMode: 'account',
      refundAccountCode: '1000',
      items: [{ lineIndex: 0, returnEntryQty: '1' }],
    });
    expect(cashierReturn.status).toBe(201);
    expect(hasCost(cashierReturn.body)).toBe(false);

    // Entitled users still receive the figures (the redaction is per user, not a data loss).
    const ownerList = await get('/api/sales', token);
    expect(ownerList.body.sales[0].costPaisa).toBe(1000);
    const accountantList = await get('/api/sales', accountant);
    expect(accountantList.status).toBe(200);
    expect(accountantList.body.sales[0].costPaisa).toBe(1000);

    // Sales report without the Profit page: sales figures yes, cost and profit no.
    const clerkSummary = await get('/api/reports/sales-summary', salesClerk);
    expect(clerkSummary.status).toBe(200);
    expect(collectKeys(clerkSummary.body).has('netSalesPaisa')).toBe(true);
    expect(hasCost(clerkSummary.body)).toBe(false);
    expect(hasCost((await get('/api/reports/sales-summary', token)).body)).toBe(true);

    // Account list for a cashier: names for pickers, cash/bank balances, nothing else.
    const cashierAccounts = (await get('/api/accounts', cashier)).body.accounts as Array<{
      code: string;
      name: string;
      isCashBank: boolean;
      balancePaisa: number;
      balanceHidden?: boolean;
    }>;
    expect(cashierAccounts.find((a) => a.code === '1000')?.balancePaisa).toBe(5000000);
    for (const account of cashierAccounts.filter((a) => !a.isCashBank)) {
      expect(account.balancePaisa).toBe(0);
      expect(account.balanceHidden).toBe(true);
      expect(account.name.length).toBeGreaterThan(0);
    }
    const ownerAccounts = (await get('/api/accounts', token)).body.accounts as Array<{ code: string; balancePaisa: number }>;
    expect(Math.abs(ownerAccounts.find((a) => a.code === '1200')?.balancePaisa ?? 0)).toBe(10000);

    // Business overview is not available to users without a reporting page.
    expect((await get('/api/reports/dashboard', nobody)).status).toBe(403);
    expect((await get('/api/reports/dashboard', cashier)).status).toBe(403);
    expect((await get('/api/reports/dashboard', token)).status).toBe(200);
    expect((await get('/api/vouchers', cashier)).status).toBe(403);
    expect((await get('/api/reports/profit-loss', cashier)).status).toBe(403);
  });

  it('rejects expired sessions, unsafe backup paths and unauthenticated restore uploads', async () => {
    const token = await provisionOwnerAndLogin();
    const cashier = await createOperator(token, 'cashier', ['cashSale']);

    // Session expiry is enforced from the database record, not only from the token.
    expect((await get('/api/accounts', cashier)).status).toBe(200);
    const cashierUser = await prisma.user.findFirstOrThrow({ where: { username: 'cashier' } });
    await prisma.authSession.updateMany({
      where: { userId: cashierUser.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    expect((await get('/api/accounts', cashier)).status).toBe(401);

    // Backup download / restore accept only known backups inside the backup folder.
    const created = await post('/api/backups', token, { type: 'Manual' });
    expect(created.status).toBe(201);
    for (const id of ['..%2F..%2Ferp.db', '..%5C..%5Cerp.db', 'does-not-exist', '%2e%2e%2fschema.prisma']) {
      const res = await get(`/api/backups/${id}/download`, token);
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
      expect(res.headers['content-disposition']).toBeUndefined();
    }
    for (const body of [
      { backupId: '../../erp.db', confirmation: 'RESTORE' },
      { backupId: 'C:\\Windows\\win.ini', confirmation: 'RESTORE' },
      { fileName: '..\\..\\erp.db', contentBase64: 'AAAA', confirmation: 'RESTORE' },
    ]) {
      const res = await post('/api/backups/restore', token, body);
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
    }
    // The data is still there and usable after the rejected attempts.
    expect((await get('/api/accounts', token)).status).toBe(200);

    // A large restore body from an unauthenticated or non-owner caller is refused before it is parsed.
    const big = { fileName: 'x.db', contentBase64: 'A'.repeat(3 * 1024 * 1024), confirmation: 'RESTORE' };
    const refusedStatus = async (pending: PromiseLike<request.Response>): Promise<number | 'closed'> => {
      try {
        return (await pending).status;
      } catch (error) {
        if (/ECONNRESET|EPIPE|socket hang up/i.test(String(error))) return 'closed';
        throw error;
      }
    };
    const journalsBeforeUpload = await prisma.journalEntry.count();
    const anonymous = await refusedStatus(request(app).post('/api/backups/restore').send(big));
    expect([401, 'closed']).toContain(anonymous);
    // Without a body the same call is a plain 401.
    expect((await request(app).post('/api/backups/restore').send({})).status).toBe(401);
    const freshCashier = await request(app).post('/api/auth/login').send({ username: 'cashier', password: OP_PASSWORD });
    const nonOwner = await refusedStatus(post('/api/backups/restore', freshCashier.body.token as string, big));
    expect([403, 'closed']).toContain(nonOwner);
    expect(
      (await post('/api/backups/restore', freshCashier.body.token as string, { backupId: 'x', confirmation: 'RESTORE' })).status,
    ).toBe(403);
    expect(await prisma.journalEntry.count()).toBe(journalsBeforeUpload);
    // Ordinary endpoints keep the 1 MB limit.
    const oversized = await post('/api/contacts', token, { roleView: 'customer', name: 'A'.repeat(2 * 1024 * 1024), phone: '0300' });
    expect(oversized.status).toBe(413);
  });

  it('brings back user privileges and Day End history exactly as they were in the backup', async () => {
    const token = await provisionOwnerAndLogin();
    await openCash(token, '1000', '50000.00');
    await createOperator(token, 'cashier', ['cashSale', 'saleHistory']);
    const businessDate = (await request(app).get('/api/system/bootstrap')).body.settings.businessDate as string;
    const expected = (await get('/api/day-end', token)).body.openDay.accounts.find(
      (a: { accountCode: string }) => a.accountCode === '1000',
    ).closingPaisa as number;
    const closed = await post('/api/day-end/close', token, {
      businessDate,
      actualCashPaisa: expected,
      createAutoBackup: false,
    });
    expect(closed.status).toBe(201);

    const backup = await post('/api/backups', token, { type: 'Manual' });
    expect(backup.status).toBe(201);
    const backupId = (backup.body.backup ?? backup.body.meta ?? backup.body).id as string;
    expect(typeof backupId).toBe('string');

    // Diverge after the backup: change privileges and close another day.
    const cashierUser = await prisma.user.findFirstOrThrow({ where: { username: 'cashier' } });
    const changed = await request(app)
      .put(`/api/users/${cashierUser.id}/privileges`)
      .set('Authorization', `Bearer ${token}`)
      .send({ privileges: ['stockReport', 'bs', 'profit'] });
    expect(changed.status).toBe(200);
    const nextDate = (await request(app).get('/api/system/bootstrap')).body.settings.businessDate as string;
    expect(nextDate).not.toBe(businessDate);
    const closedAgain = await post('/api/day-end/close', token, {
      businessDate: nextDate,
      actualCashPaisa: expected,
      createAutoBackup: false,
    });
    expect(closedAgain.status).toBe(201);
    expect(await prisma.dayClosing.count()).toBe(2);

    const restored = await post('/api/backups/restore', token, { backupId, confirmation: 'RESTORE' });
    expect(restored.status).toBe(200);

    // Sessions are revoked by a restore; sign in again.
    expect((await get('/api/accounts', token)).status).toBe(401);
    const ownerAgain = (await request(app).post('/api/auth/login').send({ username: 'owner', password: OWNER_PASSWORD })).body
      .token as string;
    const cashierAgain = (await request(app).post('/api/auth/login').send({ username: 'cashier', password: OP_PASSWORD })).body
      .token as string;

    expect(await prisma.dayClosing.count()).toBe(1);
    const dayEnd = await get('/api/day-end', ownerAgain);
    expect(dayEnd.body.openDay.businessDate).toBe(nextDate);
    expect(dayEnd.body.history).toHaveLength(1);
    // The closed day is still locked after the restore.
    const late = await post('/api/opening-balances/cash', ownerAgain, { accountCode: '1000', amount: '1.00', date: businessDate, note: 'late' });
    expect(late.status).toBeGreaterThanOrEqual(400);

    // Privileges are the backed-up ones: sales allowed, statements not.
    expect((await get('/api/sales', cashierAgain)).status).toBe(200);
    expect((await get('/api/reports/trial-balance', cashierAgain)).status).toBe(403);
    expect((await get('/api/reports/profit-loss', cashierAgain)).status).toBe(403);
    expect(await glBalance('1000')).toBe(5000000);
  });
});
