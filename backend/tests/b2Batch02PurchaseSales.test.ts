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

async function seedSupplierAndProduct(token: string) {
  const supRes = await request(app)
    .post('/api/contacts')
    .set('Authorization', `Bearer ${token}`)
    .send({ roleView: 'supplier', name: 'Batch02 Supplier', phone: '03001112233' });
  const supplierId = supRes.body.contact.id as string;

  const prodRes = await request(app)
    .post('/api/products')
    .set('Authorization', `Bearer ${token}`)
    .send({
      name: 'Tea Pack',
      category: 'Groceries',
      measureCategory: 'Count',
      unit: 'Piece',
      minStock: '2',
      cost: '100.00',
      wholesale: '180.00',
      retail: '200.00',
    });
  const productId = prodRes.body.product.id as string;
  return { supplierId, productId };
}

async function getAccountBalancePaisa(token: string, code: string): Promise<number> {
  const res = await request(app)
    .get('/api/accounts')
    .set('Authorization', `Bearer ${token}`);
  const acc = (res.body.accounts as Array<{ code: string; balancePaisa: number }>).find(
    (a) => a.code === code,
  );
  return acc?.balancePaisa ?? 0;
}

describe('Batch 02: Purchase Simplification, Add Own Cash, Negative Cash & FIFO Sales', () => {
  beforeEach(async () => {
    await resetIsolatedTestDb();
  });

  afterAll(async () => {
    await disconnectPrisma();
  });

  it('Scenario A: Full Payment with Own Cash (80k cash + 20k own cash -> 100k purchase -> cash 0, capital +20k, payable 0)', async () => {
    const token = await provisionOwnerAndLogin();
    const { supplierId, productId } = await seedSupplierAndProduct(token);

    await request(app)
      .post('/api/opening-balances/cash')
      .set('Authorization', `Bearer ${token}`)
      .send({ accountCode: '1000', amount: '80000.00', date: '2026-12-01', note: 'Opening cash' })
      .expect(201);

    const purRes = await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .set('x-request-id', 'batch02-scen-a-1')
      .send({
        contactId: supplierId,
        supplierRef: 'SUP-A1',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '100000.00',
        addOwnCash: true,
        ownCashAmount: '20000.00',
        ownCashNarration: 'Owner added cash at counter',
        note: 'Scenario A',
        items: [{ productId, entryUnit: 'Piece', paidQty: '1000', ratePerEnteredUnit: '100' }],
      });
    expect(purRes.status).toBe(201);

    expect(await getAccountBalancePaisa(token, '1000')).toBe(0);

    const bsRes = await request(app)
      .get('/api/reports/balance-sheet')
      .set('Authorization', `Bearer ${token}`);
    expect(bsRes.status).toBe(200);
    const bs = bsRes.body as {
      equity: { groups: Array<{ rows: Array<{ code: string; netBalancePaisa: number }> }> };
      liabilities: { groups: Array<{ rows: Array<{ code: string; netBalancePaisa: number }> }> };
      assets: { groups: Array<{ rows: Array<{ code: string; netBalancePaisa: number }> }> };
    };
    const findBs = (sec: { groups: Array<{ rows: Array<{ code: string; netBalancePaisa: number }> }> }, code: string) =>
      sec.groups.flatMap((g) => g.rows).find((r) => r.code === code)?.netBalancePaisa ?? 0;
    const capital = findBs(bs.equity, '3000');
    const payable = findBs(bs.liabilities, '2000');
    const inventory = findBs(bs.assets, '1200');
    expect(capital).toBe(10000000); // 80k opening + 20k own cash
    expect(payable).toBe(0);
    expect(inventory).toBe(10000000);

    // Duplicate submission with same x-request-id replays safely without duplicate posting
    const replayRes = await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .set('x-request-id', 'batch02-scen-a-1')
      .send({
        contactId: supplierId,
        supplierRef: 'SUP-A1',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '100000.00',
        addOwnCash: true,
        ownCashAmount: '20000.00',
        ownCashNarration: 'Owner added cash at counter',
        note: 'Scenario A',
        items: [{ productId, entryUnit: 'Piece', paidQty: '1000', ratePerEnteredUnit: '100' }],
      });
    expect(replayRes.status).toBe(201);
    expect(await prisma.tradeDocument.count({ where: { kind: 'purchase' } })).toBe(1);
  });

  it('Scenario B & E: Full Payment without Own Cash -> Cash -20,000, then Customer Cash Receipt 30,000 clears deficit to +10,000', async () => {
    const token = await provisionOwnerAndLogin();
    const { supplierId, productId } = await seedSupplierAndProduct(token);

    await request(app)
      .post('/api/opening-balances/cash')
      .set('Authorization', `Bearer ${token}`)
      .send({ accountCode: '1000', amount: '80000.00', date: '2026-12-01', note: 'Opening cash' })
      .expect(201);

    // Bank payment still enforces insufficient funds
    const bankFail = await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: supplierId,
        supplierRef: 'SUP-BANK-FAIL',
        date: '2026-12-01',
        paymentAccountCode: '1010',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '1000.00',
        items: [{ productId, entryUnit: 'Piece', paidQty: '10', ratePerEnteredUnit: '100' }],
      });
    expect(bankFail.status).toBe(400);

    // Physical cash purchase allowed into negative balance (-20,000)
    const purRes = await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: supplierId,
        supplierRef: 'SUP-B1',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        billDiscountPct: '0',
        charges: '0',
        paidAmount: '100000.00',
        addOwnCash: false,
        items: [{ productId, entryUnit: 'Piece', paidQty: '1000', ratePerEnteredUnit: '100' }],
      });
    expect(purRes.status).toBe(201);
    expect(await getAccountBalancePaisa(token, '1000')).toBe(-2000000);

    // Scenario E: Customer opening receivable 30,000 collected in cash -> cash becomes +10,000
    const custRes = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'customer', name: 'Ali Mart', phone: '03009998877' });
    const customerId = custRes.body.contact.id as string;

    await request(app)
      .post('/api/opening-balances/contact')
      .set('Authorization', `Bearer ${token}`)
      .send({
        roleView: 'customer',
        contactId: customerId,
        receivable: '30000.00',
        payable: '0',
        date: '2026-12-01',
        note: 'Opening receivable',
      })
      .expect(201);

    await request(app)
      .post('/api/payments/batch')
      .set('Authorization', `Bearer ${token}`)
      .send({
        routeKind: 'cashReceipt',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        rows: [
          {
            targetId: customerId,
            transactionType: 'sale',
            amount: '30000.00',
            narration: 'Clear deficit',
          },
        ],
      })
      .expect(201);

    expect(await getAccountBalancePaisa(token, '1000')).toBe(1000000);
  });

  it('Scenario C & D + FIFO Verification: Partial/Credit Purchase & 10@100 + 10@120 -> Sell 12@200 (COGS 1,240, GP 1,160, Rem 8@960)', async () => {
    const token = await provisionOwnerAndLogin();
    const { supplierId, productId } = await seedSupplierAndProduct(token);

    // Layer 1: 10 @ 100 (Credit Purchase = Scenario D)
    await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: supplierId,
        supplierRef: 'SUP-L1',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        paidAmount: '0',
        items: [{ productId, entryUnit: 'Piece', paidQty: '10', ratePerEnteredUnit: '100' }],
      })
      .expect(201);

    // Layer 2: 10 @ 120 (Partial Payment 800, Payable 400 = Scenario C)
    await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: supplierId,
        supplierRef: 'SUP-L2',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        paidAmount: '800.00',
        items: [{ productId, entryUnit: 'Piece', paidQty: '10', ratePerEnteredUnit: '120' }],
      })
      .expect(201);

    // Sell 12 @ 200
    const saleRes = await request(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .send({
        mode: 'cash',
        saleType: 'Retail',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        tenderAmount: '2400.00',
        items: [{ productId, entryUnit: 'Piece', paidQty: '12', ratePerEnteredUnit: '200' }],
      });
    expect(saleRes.status).toBe(201);

    const pnlRes = await request(app)
      .get('/api/reports/profit-loss?fromDate=2026-12-01&toDate=2026-12-01')
      .set('Authorization', `Bearer ${token}`);
    expect(pnlRes.status).toBe(200);
    expect(pnlRes.body.netSalesPaisa).toBe(240000);
    expect(pnlRes.body.cogsPaisa).toBe(124000);
    expect(pnlRes.body.grossProfitPaisa).toBe(116000);

    const valRes = await request(app)
      .get('/api/reports/stock')
      .set('Authorization', `Bearer ${token}`);
    expect(valRes.status).toBe(200);
    const item = (valRes.body.rows as Array<{ productId: string; onHandQty: string; totalValuePaisa: number }>).find(
      (r) => r.productId === productId,
    );
    expect(Number(item?.onHandQty)).toBe(8);
    expect(item?.totalValuePaisa).toBe(96000);

    const integrity = await prisma.$queryRawUnsafe<Array<{ integrity_check: string }>>('PRAGMA integrity_check;');
    const fk = await prisma.$queryRawUnsafe<Array<unknown>>('PRAGMA foreign_key_check;');
    expect(integrity[0]?.integrity_check).toBe('ok');
    expect(fk).toHaveLength(0);
  });
});
