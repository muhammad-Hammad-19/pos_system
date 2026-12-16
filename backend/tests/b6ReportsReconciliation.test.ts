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

describe('B6 Scenario D: Complete Integrated Financial Reporting & Subledger Reconciliation', () => {
  beforeEach(async () => {
    await resetIsolatedTestDb();
  });

  afterAll(async () => {
    await disconnectPrisma();
  });

  it('reconciles all B6 /api/reports/* endpoints against persisted Scenario D transactions (Assets 302,000, Profit 1,000, TB 303,900)', async () => {
    const token = await provisionOwnerAndLogin();

    // 1-2. Opening Cash 200k & Bank 100k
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
      .send({ roleView: 'supplier', name: 'B6 Supplier', phone: '03001112233' });
    const cust = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'customer', name: 'B6 Customer', phone: '03004445566' });
    const emp = await request(app)
      .post('/api/employees')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'B6 Employee', designation: 'Staff', phone: '03007778899', salary: '15000.00' });
    const prod = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Crockery Bowl',
        category: 'Bowls',
        measureCategory: 'Count',
        unit: 'Piece',
        minStock: '1',
        cost: '100.00',
        wholesale: '200.00',
        retail: '250.00',
      });
    const prodId = prod.body.product.id as string;
    const custId = cust.body.contact.id as string;
    const supId = sup.body.contact.id as string;
    const empId = emp.body.employee.id as string;

    // 3. Credit Purchase 10 @ 100
    await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: supId,
        supplierRef: 'RPT-P1',
        date: '2026-12-02',
        paymentAccountCode: '1000',
        paidAmount: '0',
        items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '10', ratePerEnteredUnit: '100.00' }],
      });

    // 4. Partial Purchase 10 @ 150, Cash 500
    await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: supId,
        supplierRef: 'RPT-P2',
        date: '2026-12-02',
        paymentAccountCode: '1000',
        paidAmount: '500.00',
        items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '10', ratePerEnteredUnit: '150.00' }],
      });

    // 5. Wholesale Credit Sale 12 @ 200
    await request(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .send({
        mode: 'credit',
        saleType: 'Wholesale',
        contactId: custId,
        date: '2026-12-03',
        paymentAccountCode: '1000',
        tenderAmount: '0',
        items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '12', ratePerEnteredUnit: '200.00' }],
      });

    // 6. Paid Retail Sale 2 @ 250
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

    // 7. Customer Recovery 800 Cash
    await request(app)
      .post('/api/payments/batch')
      .set('Authorization', `Bearer ${token}`)
      .send({
        routeKind: 'cashReceipt',
        date: '2026-12-03',
        paymentAccountCode: '1000',
        rows: [{ targetId: custId, transactionType: 'sale', amount: '800.00' }],
      });

    // 8. Supplier Payment 1,000 Bank
    await request(app)
      .post('/api/payments/batch')
      .set('Authorization', `Bearer ${token}`)
      .send({
        routeKind: 'cashPayment',
        date: '2026-12-03',
        paymentAccountCode: '1010',
        rows: [{ targetId: supId, transactionType: 'purchase', amount: '1000.00' }],
      });

    // 9. Expense 300 Cash
    await request(app)
      .post('/api/payments/batch')
      .set('Authorization', `Bearer ${token}`)
      .send({
        routeKind: 'expenses',
        date: '2026-12-03',
        paymentAccountCode: '1000',
        rows: [{ targetId: '6-001', transactionType: 'expense', amount: '300.00', narration: 'Rent' }],
      });

    // 10. Staff Advance 400 Cash
    await request(app)
      .post('/api/payments/batch')
      .set('Authorization', `Bearer ${token}`)
      .send({
        routeKind: 'staffPay',
        date: '2026-12-03',
        paymentAccountCode: '1000',
        rows: [{ targetId: empId, transactionType: 'staffAdvance', amount: '400.00' }],
      });

    // 11. Transfer 10,000 Cash -> Bank
    await request(app)
      .post('/api/vouchers/transfer')
      .set('Authorization', `Bearer ${token}`)
      .send({ date: '2026-12-03', fromAccountCode: '1000', toAccountCode: '1010', amount: '10000.00' });

    const [
      dash,
      tb,
      pnl,
      bs,
      cbCash,
      cbBank,
      glInv,
      stock,
      prodLedger,
      custBal,
      supBal,
      custLedger,
      empLedger,
      salesSum,
      purSum,
      recov,
      expDet,
      daily,
    ] = await Promise.all([
      request(app).get('/api/reports/dashboard').set('Authorization', `Bearer ${token}`),
      request(app).get('/api/reports/trial-balance').set('Authorization', `Bearer ${token}`),
      request(app).get('/api/reports/profit-loss').set('Authorization', `Bearer ${token}`),
      request(app).get('/api/reports/balance-sheet').set('Authorization', `Bearer ${token}`),
      request(app).get('/api/reports/cash-book?accountCode=1000').set('Authorization', `Bearer ${token}`),
      request(app).get('/api/reports/cash-book?accountCode=1010').set('Authorization', `Bearer ${token}`),
      request(app).get('/api/reports/general-ledger?accountCode=1200').set('Authorization', `Bearer ${token}`),
      request(app).get('/api/reports/stock').set('Authorization', `Bearer ${token}`),
      request(app).get(`/api/reports/product-ledger?productId=${prodId}`).set('Authorization', `Bearer ${token}`),
      request(app).get('/api/reports/contact-balances?roleScope=client').set('Authorization', `Bearer ${token}`),
      request(app).get('/api/reports/contact-balances?roleScope=supplier').set('Authorization', `Bearer ${token}`),
      request(app).get(`/api/reports/contact-ledger?contactId=${custId}&roleScope=client`).set('Authorization', `Bearer ${token}`),
      request(app).get(`/api/reports/employee-ledger?employeeId=${empId}`).set('Authorization', `Bearer ${token}`),
      request(app).get('/api/reports/sales-summary').set('Authorization', `Bearer ${token}`),
      request(app).get('/api/reports/purchase-summary').set('Authorization', `Bearer ${token}`),
      request(app).get('/api/reports/recovery').set('Authorization', `Bearer ${token}`),
      request(app).get('/api/reports/expenses-detail').set('Authorization', `Bearer ${token}`),
      request(app).get('/api/reports/daily-transactions?page=1&pageSize=2').set('Authorization', `Bearer ${token}`),
    ]);

    expect(dash.status).toBe(200);
    expect(dash.body.netSalesPaisa).toBe(290000);
    expect(dash.body.cogsPaisa).toBe(160000);
    expect(dash.body.grossProfitPaisa).toBe(130000);
    expect(dash.body.netProfitPaisa).toBe(100000);
    expect(dash.body.receivablesPaisa).toBe(160000);
    expect(dash.body.payablesPaisa).toBe(100000);
    expect(dash.body.fifoInventoryValuePaisa).toBe(90000);
    expect(dash.body.inventoryGlPaisa).toBe(90000);

    expect(tb.body.isBalanced).toBe(true);
    expect(tb.body.totals.closingDrPaisa).toBe(30390000);
    expect(tb.body.totals.closingCrPaisa).toBe(30390000);

    expect(pnl.body.retailSalesPaisa).toBe(50000);
    expect(pnl.body.wholesaleSalesPaisa).toBe(240000);
    expect(pnl.body.netSalesPaisa).toBe(290000);
    expect(pnl.body.cogsPaisa).toBe(160000);
    expect(pnl.body.operatingExpensesPaisa).toBe(30000);
    expect(pnl.body.netProfitPaisa).toBe(100000);

    expect(bs.body.isBalanced).toBe(true);
    expect(bs.body.balanceDifferencePaisa).toBe(0);
    expect(bs.body.totalAssetsPaisa).toBe(30200000);
    expect(bs.body.totalLiabilitiesPaisa).toBe(100000);
    expect(bs.body.totalEquityIncludingProfitPaisa).toBe(30100000);

    expect(cbCash.body.closingSignedPaisa).toBe(19010000);
    expect(cbBank.body.closingSignedPaisa).toBe(10900000);
    expect(glInv.body.closingSignedPaisa).toBe(90000);

    expect(stock.body.totalValuePaisa).toBe(90000);
    expect(stock.body.rows[0].onHandQty).toBe('6');
    expect(prodLedger.body.closingQty).toBe('6');
    expect(prodLedger.body.closingValuePaisa).toBe(90000);

    expect(custBal.body.totals.receivableArPaisa).toBe(160000);
    expect(supBal.body.totals.payableApPaisa).toBe(100000);
    expect(custLedger.body.closing.receivablePaisa).toBe(160000);
    expect(empLedger.body.totals.staffAdvancePaisa).toBe(40000);

    expect(salesSum.body.totals.netSalesPaisa).toBe(290000);
    expect(salesSum.body.totals.cogsPaisa).toBe(160000);
    expect(purSum.body.totals.netPurchasesPaisa).toBe(250000);
    expect(recov.body.totalRecoveredPaisa).toBe(130000);
    expect(expDet.body.operatingExpensesPaisa).toBe(30000);

    expect(daily.body.rows).toHaveLength(2);
    expect(daily.body.totalCount).toBeGreaterThan(2);
    expect(daily.body.totalDebitPaisa).toBe(daily.body.totalCreditPaisa);
  });
});
