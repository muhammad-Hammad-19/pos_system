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

describe('Batch 05: Complete Reporting & Financial Reconciliation', () => {
  beforeEach(async () => {
    await resetIsolatedTestDb();
  });

  afterAll(async () => {
    await disconnectPrisma();
  });

  it('Mandatory Integrated Financial Scenario (8 transactions -> zero-difference P&L, Inventory, Ledgers, Balance Sheet, Trial Balance & Product Profitability)', async () => {
    const token = await provisionOwnerAndLogin();

    const supRes = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'supplier', name: 'B5 Supplier', phone: '03001115501' });
    const supplierId = supRes.body.contact.id as string;

    const custRes = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'customer', name: 'B5 Customer', phone: '03001115502' });
    const customerId = custRes.body.contact.id as string;

    const prodRes = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Cooking Oil',
        category: 'Oils',
        measureCategory: 'Count',
        unit: 'Piece',
        minStock: '1',
        cost: '100.00',
        wholesale: '180.00',
        retail: '200.00',
      });
    const productId = prodRes.body.product.id as string;

    // 1. Owner contributes Rs. 10,000 cash
    await request(app)
      .post('/api/vouchers/capital-contribution')
      .set('Authorization', `Bearer ${token}`)
      .send({
        date: '2026-12-01',
        accountCode: '1000',
        amount: '10000.00',
        note: 'Owner capital contribution',
      })
      .expect(201);

    // 2. Purchase 10 @ 100 = 1,000 full cash
    await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: supplierId,
        supplierRef: 'B5-P1',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        paidAmount: '1000.00',
        items: [{ productId, entryUnit: 'Piece', paidQty: '10', ratePerEnteredUnit: '100.00' }],
      })
      .expect(201);

    // 3. Purchase 10 @ 120 = 1,200 full credit
    await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: supplierId,
        supplierRef: 'B5-P2',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        paidAmount: '0',
        items: [{ productId, entryUnit: 'Piece', paidQty: '10', ratePerEnteredUnit: '120.00' }],
      })
      .expect(201);

    // 4. Sell 12 @ 200 = 2,400 full credit
    await request(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .send({
        mode: 'credit',
        saleType: 'Retail',
        contactId: customerId,
        date: '2026-12-01',
        paymentAccountCode: '1000',
        tenderAmount: '0',
        items: [{ productId, entryUnit: 'Piece', paidQty: '12', ratePerEnteredUnit: '200.00' }],
      })
      .expect(201);

    // 5. Receive Rs. 1,000 from customer
    await request(app)
      .post('/api/payments/batch')
      .set('Authorization', `Bearer ${token}`)
      .send({
        routeKind: 'cashReceipt',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        rows: [{ targetId: customerId, transactionType: 'sale', amount: '1000.00', narration: 'Receipt' }],
      })
      .expect(201);

    // 6. Pay Rs. 500 to supplier
    await request(app)
      .post('/api/payments/batch')
      .set('Authorization', `Bearer ${token}`)
      .send({
        routeKind: 'cashPayment',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        rows: [{ targetId: supplierId, transactionType: 'purchase', amount: '500.00', narration: 'Payment' }],
      })
      .expect(201);

    // 7. Operating expense Rs. 200 in cash
    await request(app)
      .post('/api/payments/batch')
      .set('Authorization', `Bearer ${token}`)
      .send({
        routeKind: 'expenses',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        rows: [{ targetId: '6-006', transactionType: 'expense', amount: '200.00', narration: 'Tea & snacks' }],
      })
      .expect(201);

    // 8. Other income Rs. 100 in cash
    await request(app)
      .post('/api/vouchers')
      .set('Authorization', `Bearer ${token}`)
      .send({
        voucherType: 'CRV',
        date: '2026-12-01',
        cashBankAccountCode: '1000',
        narration: 'Scrap box sale',
        rows: [{ accountCode: '4100', debit: '0', credit: '100.00', note: 'Scrap box sale' }],
      })
      .expect(201);

    // Verify P&L
    const pnl = await request(app)
      .get('/api/reports/profit-loss?fromDate=2026-12-01&toDate=2026-12-01')
      .set('Authorization', `Bearer ${token}`);
    expect(pnl.status).toBe(200);
    expect(pnl.body.netSalesPaisa).toBe(240000);
    expect(pnl.body.cogsPaisa).toBe(124000);
    expect(pnl.body.grossProfitPaisa).toBe(116000);
    expect(pnl.body.operatingExpensesPaisa).toBe(20000);
    expect(pnl.body.otherOperatingIncomePaisa).toBe(10000);
    expect(pnl.body.operatingProfitPaisa).toBe(106000); // GP 1,160 + OtherOpInc 100 - OpExp 200
    expect(pnl.body.netProfitPaisa).toBe(106000);

    // Verify Product & Category Profitability (no arbitrary operating expense allocation)
    const prodProf = await request(app)
      .get(`/api/reports/product-profitability?fromDate=2026-12-01&toDate=2026-12-01&category=Oils&productId=${productId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(prodProf.status).toBe(200);
    expect(prodProf.body.rows).toHaveLength(1);
    expect(prodProf.body.rows[0].netSoldQty).toBe('12');
    expect(prodProf.body.rows[0].netSalesPaisa).toBe(240000);
    expect(prodProf.body.rows[0].fifoCogsPaisa).toBe(124000);
    expect(prodProf.body.rows[0].grossProfitPaisa).toBe(116000);
    expect(prodProf.body.rows[0].grossMarginPct).toBe(48.33);

    // Verify Inventory Valuation: 8 units @ 960
    const stock = await request(app)
      .get('/api/reports/stock')
      .set('Authorization', `Bearer ${token}`);
    const stockRow = (stock.body.rows as Array<{ productId: string; onHandQty: string; totalValuePaisa: number }>).find(
      (r) => r.productId === productId,
    );
    expect(Number(stockRow?.onHandQty)).toBe(8);
    expect(stockRow?.totalValuePaisa).toBe(96000);

    // Verify Ledgers & Cash: Receivable 1,400, Payable 700, Cash 9,400
    const sideBal = await request(app)
      .get('/api/payments/contact-balances')
      .set('Authorization', `Bearer ${token}`);
    const custBal = (sideBal.body.balances as Array<{ contactId: string; receivableArPaisa: number }>).find(
      (b) => b.contactId === customerId,
    );
    const supBal = (sideBal.body.balances as Array<{ contactId: string; payableApPaisa: number }>).find(
      (b) => b.contactId === supplierId,
    );
    expect(custBal?.receivableArPaisa).toBe(140000);
    expect(supBal?.payableApPaisa).toBe(70000);

    const accRes = await request(app)
      .get('/api/accounts')
      .set('Authorization', `Bearer ${token}`);
    const cashAcc = (accRes.body.accounts as Array<{ code: string; balancePaisa: number }>).find(
      (a) => a.code === '1000',
    );
    expect(cashAcc?.balancePaisa).toBe(940000);

    // Verify Balance Sheet: Assets 11,760 = Liabilities 700 + Equity 11,060 (Diff 0)
    const bs = await request(app)
      .get('/api/reports/balance-sheet?fromDate=2026-12-01&toDate=2026-12-01')
      .set('Authorization', `Bearer ${token}`);
    expect(bs.status).toBe(200);
    expect(bs.body.assets.totalPaisa).toBe(1176000);
    expect(bs.body.liabilities.totalPaisa).toBe(70000);
    expect(bs.body.equity.totalPaisa).toBe(1000000);
    expect(bs.body.netProfitPaisa).toBe(106000);
    expect(bs.body.totalLiabilitiesAndEquityPaisa).toBe(1176000);
    expect(bs.body.isBalanced).toBe(true);

    // Verify Internal Trial Balance
    const tb = await request(app)
      .get('/api/reports/trial-balance?fromDate=2026-12-01&toDate=2026-12-01')
      .set('Authorization', `Bearer ${token}`);
    expect(tb.status).toBe(200);
    expect(tb.body.isBalanced).toBe(true);
    expect(tb.body.totals.closingDrPaisa).toBe(tb.body.totals.closingCrPaisa);
  });

  it('Cross-Date Return & Historical As-of-Date Verification: Dec 1 Sale (4@150, FIFO 100) + Dec 2 Return (2 saleable)', async () => {
    const token = await provisionOwnerAndLogin();

    const supRes = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'supplier', name: 'CD Supplier', phone: '03001115503' });
    const supplierId = supRes.body.contact.id as string;

    const custRes = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'customer', name: 'CD Customer', phone: '03001115504' });
    const customerId = custRes.body.contact.id as string;

    const prodRes = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Soap Bar',
        category: 'Care',
        measureCategory: 'Count',
        unit: 'Piece',
        minStock: '1',
        cost: '100.00',
        wholesale: '140.00',
        retail: '150.00',
      });
    const productId = prodRes.body.product.id as string;

    await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: supplierId,
        supplierRef: 'CD-P1',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        paidAmount: '0',
        items: [{ productId, entryUnit: 'Piece', paidQty: '10', ratePerEnteredUnit: '100.00' }],
      })
      .expect(201);

    const saleRes = await request(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .send({
        mode: 'credit',
        saleType: 'Retail',
        contactId: customerId,
        date: '2026-12-01',
        paymentAccountCode: '1000',
        tenderAmount: '0',
        items: [{ productId, entryUnit: 'Piece', paidQty: '4', ratePerEnteredUnit: '150.00' }],
      });
    expect(saleRes.status).toBe(201);

    // Advance workspace businessDate to 2026-12-02 (no silent backdating)
    await prisma.workspaceConfig.update({
      where: { id: 'ws_default' },
      data: { businessDate: '2026-12-02' },
    });

    await request(app)
      .post('/api/sales/returns')
      .set('Authorization', `Bearer ${token}`)
      .send({
        saleDocId: saleRes.body.sale.id,
        reason: 'Returned next day',
        disposition: 'resellable',
        refundMode: 'credit_only',
        items: [{ lineIndex: 0, returnEntryQty: '2' }],
      })
      .expect(201);

    // Dec 1 report: Net Sales 600, COGS 400, GP 200
    const dec1 = await request(app)
      .get('/api/reports/profit-loss?fromDate=2026-12-01&toDate=2026-12-01')
      .set('Authorization', `Bearer ${token}`);
    expect(dec1.body.netSalesPaisa).toBe(60000);
    expect(dec1.body.cogsPaisa).toBe(40000);
    expect(dec1.body.grossProfitPaisa).toBe(20000);

    // Dec 2 report: Net Sales -300, Net COGS -200, GP -100
    const dec2 = await request(app)
      .get('/api/reports/profit-loss?fromDate=2026-12-02&toDate=2026-12-02')
      .set('Authorization', `Bearer ${token}`);
    expect(dec2.body.netSalesPaisa).toBe(-30000);
    expect(dec2.body.cogsPaisa).toBe(-20000);
    expect(dec2.body.grossProfitPaisa).toBe(-10000);

    // Combined Dec 1-2 report: Net Sales 300, Net COGS 200, GP 100
    const combined = await request(app)
      .get('/api/reports/profit-loss?fromDate=2026-12-01&toDate=2026-12-02')
      .set('Authorization', `Bearer ${token}`);
    expect(combined.body.netSalesPaisa).toBe(30000);
    expect(combined.body.cogsPaisa).toBe(20000);
    expect(combined.body.grossProfitPaisa).toBe(10000);

    // Historical as-of-date receivables on Dec 1 must still show 600 (excluding Dec 2 return)
    const asOfDec1 = await request(app)
      .get('/api/reports/contact-balances?roleScope=client&asOfDate=2026-12-01')
      .set('Authorization', `Bearer ${token}`);
    expect(asOfDec1.status).toBe(200);
    const dec1Row = (asOfDec1.body.rows as Array<{ contactId: string; receivableArPaisa: number }>).find(
      (r) => r.contactId === customerId,
    );
    expect(dec1Row?.receivableArPaisa).toBe(60000);

    const integrity = await prisma.$queryRawUnsafe<Array<{ integrity_check: string }>>('PRAGMA integrity_check;');
    const fk = await prisma.$queryRawUnsafe<Array<unknown>>('PRAGMA foreign_key_check;');
    expect(integrity[0]?.integrity_check).toBe('ok');
    expect(fk).toHaveLength(0);
  });
});
