import request from 'supertest';
import { app } from '../src/app';
import { disconnectPrisma, prisma } from '../src/lib/prisma';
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

async function createAndLoginUser(
  ownerToken: string,
  username: string,
  displayName: string,
  privileges: string[],
): Promise<{ userId: string; token: string }> {
  const createRes = await request(app)
    .post('/api/users')
    .set('Authorization', `Bearer ${ownerToken}`)
    .send({
      displayName,
      username,
      password: 'Operator#123',
      confirmPassword: 'Operator#123',
      active: true,
    });
  expect(createRes.status).toBe(201);
  expect(createRes.body.user.privileges).toEqual([]);
  const userId = createRes.body.user.id as string;

  if (privileges.length > 0) {
    const privRes = await request(app)
      .put(`/api/users/${userId}/privileges`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ privileges });
    expect(privRes.status).toBe(200);
  }

  const loginRes = await request(app).post('/api/auth/login').send({
    username,
    password: 'Operator#123',
  });
  expect(loginRes.status).toBe(200);
  return { userId, token: loginRes.body.token as string };
}

describe('Batch 08: Assignable Catalog, Add Own Cash Capability, Ledger Payment Auth & Stock Validation', () => {
  beforeEach(async () => {
    await resetIsolatedTestDb();
  });

  afterAll(async () => {
    await disconnectPrisma();
  });

  it('Scenario A & G: exposes canonical assignable catalog without removed/admin routes, blocks removed routes & ignores stale SQLite grants', async () => {
    const ownerToken = await provisionOwnerAndLogin();

    const catalogRes = await request(app)
      .get('/api/permissions/catalog')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(catalogRes.status).toBe(200);
    const assignable = catalogRes.body.assignableRoutes as string[];
    expect(assignable).toContain('purchaseAddOwnCash');
    expect(assignable).toContain('saleHistory');

    const removedRoutes = ['coa', 'jv24', 'cpv24', 'crv24', 'bpv24', 'brv24', 'gl', 'cashbook', 'daily24', 'tb'];
    const adminRoutes = ['users', 'privileges', 'backup', 'reset27'];
    for (const r of [...removedRoutes, ...adminRoutes]) {
      expect(assignable).not.toContain(r);
    }

    const op = await createAndLoginUser(ownerToken, 'op_removed', 'Removed Probe', []);

    // Direct API attempts to assign removed technical routes must fail with 403
    for (const r of removedRoutes) {
      const assignRes = await request(app)
        .put(`/api/users/${op.userId}/privileges`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ privileges: [r] });
      expect(assignRes.status).toBe(403);
    }

    // Even if a stale DB permission record existed for 'coa' or 'tb', non-owner cannot access removed screens/APIs
    await prisma.userPermission.createMany({
      data: [
        { userId: op.userId, routeId: 'coa', grantedBy: 'legacy-seed' },
        { userId: op.userId, routeId: 'tb', grantedBy: 'legacy-seed' },
      ],
    });

    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${op.token}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.privileges).toEqual([]);

    const tbDenied = await request(app)
      .get('/api/reports/trial-balance')
      .set('Authorization', `Bearer ${op.token}`);
    expect(tbDenied.status).toBe(403);

    const coaDenied = await request(app)
      .post('/api/accounts')
      .set('Authorization', `Bearer ${op.token}`)
      .send({ name: 'Rogue Expense', type: 'Expense', subGroup: 'Operating Expenses', isCashBank: false, active: true });
    expect(coaDenied.status).toBe(403);

    // Owner retains internal reconciliation access
    const tbOwner = await request(app)
      .get('/api/reports/trial-balance')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(tbOwner.status).toBe(200);
  });

  it('Scenario C & D: separates Add Own Cash permission from ordinary/negative-cash purchases and keeps atomic idempotency', async () => {
    const ownerToken = await provisionOwnerAndLogin();

    await request(app)
      .post('/api/opening-balances/cash')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ accountCode: '1000', amount: '80000.00', date: '2026-12-01', note: 'Open cash' })
      .expect(201);

    const supRes = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ roleView: 'supplier', name: 'Batch08 Supplier', phone: '03001112233' });
    const supplierId = supRes.body.contact.id as string;

    const prodRes = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        name: 'Sugar Pack',
        category: 'Grocery',
        measureCategory: 'Count',
        unit: 'Piece',
        minStock: '1',
        cost: '100.00',
        wholesale: '140.00',
        retail: '160.00',
      });
    const productId = prodRes.body.product.id as string;

    // Scenario C: Purchase Operator WITHOUT purchaseAddOwnCash
    const purBasic = await createAndLoginUser(ownerToken, 'pur_basic', 'Basic Purchase Op', ['purchase']);

    // Denied when addOwnCash is true — must leave zero purchase/capital entries created
    const forbiddenOwnCash = await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${purBasic.token}`)
      .send({
        contactId: supplierId,
        supplierRef: 'DENY-CAP-01',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        paidAmount: '10000.00',
        addOwnCash: true,
        ownCashAmount: '5000.00',
        ownCashNarration: 'Unauthorized owner cash',
        items: [{ productId, entryUnit: 'Piece', paidQty: '100', ratePerEnteredUnit: '100' }],
      });
    expect(forbiddenOwnCash.status).toBe(403);
    expect(await prisma.tradeDocument.count({ where: { kind: 'purchase' } })).toBe(0);
    expect(await prisma.journalEntry.count({ where: { entryType: 'Capital' } })).toBe(0);

    // Ordinary credit & negative-cash purchases still succeed for basic Purchase Operator
    const negCashPur = await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${purBasic.token}`)
      .send({
        contactId: supplierId,
        supplierRef: 'NEG-OK-01',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        paidAmount: '100000.00',
        addOwnCash: false,
        items: [{ productId, entryUnit: 'Piece', paidQty: '1000', ratePerEnteredUnit: '100' }],
      });
    expect(negCashPur.status).toBe(201);

    // Cash book balance becomes -20,000
    const accAfterNeg = await request(app)
      .get('/api/accounts')
      .set('Authorization', `Bearer ${ownerToken}`);
    const cashAfterNeg = (accAfterNeg.body.accounts as Array<{ code: string; balancePaisa: number }>).find(
      (a) => a.code === '1000',
    )?.balancePaisa;
    expect(cashAfterNeg).toBe(-2000000);

    // Scenario D: Purchase Operator WITH purchaseAddOwnCash
    const purOwnCash = await createAndLoginUser(ownerToken, 'pur_cap', 'Capital Purchase Op', [
      'purchase',
      'purchaseAddOwnCash',
    ]);

    const capPurRes = await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${purOwnCash.token}`)
      .set('x-request-id', 'b8-owncash-1')
      .send({
        contactId: supplierId,
        supplierRef: 'CAP-OK-01',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        paidAmount: '1000.00',
        addOwnCash: true,
        ownCashAmount: '25000.00',
        ownCashNarration: 'Replenish drawer & buy stock',
        items: [{ productId, entryUnit: 'Piece', paidQty: '10', ratePerEnteredUnit: '100' }],
      });
    expect(capPurRes.status).toBe(201);

    // Replay protection
    const capPurReplay = await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${purOwnCash.token}`)
      .set('x-request-id', 'b8-owncash-1')
      .send({
        contactId: supplierId,
        supplierRef: 'CAP-OK-01',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        paidAmount: '1000.00',
        addOwnCash: true,
        ownCashAmount: '25000.00',
        ownCashNarration: 'Replenish drawer & buy stock',
        items: [{ productId, entryUnit: 'Piece', paidQty: '10', ratePerEnteredUnit: '100' }],
      });
    expect(capPurReplay.status).toBe(201);
    expect(await prisma.journalEntry.count({ where: { entryType: 'Capital' } })).toBe(1);
  });

  it('Scenario B, E, F, H & Section 9: enforces ledger/payment permissions, persistence/revocation, and descriptive stock messages', async () => {
    const ownerToken = await provisionOwnerAndLogin();

    const custRes = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ roleView: 'customer', name: 'Raza Store', phone: '03005556677' });
    const customerId = custRes.body.contact.id as string;

    const supRes = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ roleView: 'supplier', name: 'Tariq Traders', phone: '03005556688' });
    const supplierId = supRes.body.contact.id as string;

    const prodRes = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        name: 'bottel',
        category: 'Drinks',
        measureCategory: 'Count',
        unit: 'Piece',
        minStock: '1',
        cost: '70.00',
        wholesale: '90.00',
        retail: '100.00',
      });
    const productId = prodRes.body.product.id as string;

    // Seed 1 piece @ Rs. 70 via unpaid credit purchase (Balance Sheet Assets 70 = Liabilities 70)
    await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        contactId: supplierId,
        supplierRef: 'BOT-1',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        paidAmount: '0',
        items: [{ productId, entryUnit: 'Piece', paidQty: '1', ratePerEnteredUnit: '70' }],
      })
      .expect(201);

    // Scenario E: Ledger Viewer (read-only ledger permissions only)
    const ledgerViewer = await createAndLoginUser(ownerToken, 'ledger_view', 'Ledger Viewer', [
      'clientLedger',
      'supplierLedger',
      'partyLedger',
    ]);
    const dirRes = await request(app)
      .get('/api/reports/contact-balances?roleScope=client')
      .set('Authorization', `Bearer ${ledgerViewer.token}`);
    expect(dirRes.status).toBe(200);

    const viewRes = await request(app)
      .get(`/api/reports/contact-ledger?contactId=${customerId}&roleScope=client`)
      .set('Authorization', `Bearer ${ledgerViewer.token}`);
    expect(viewRes.status).toBe(200);

    const deniedPay = await request(app)
      .post('/api/payments/batch')
      .set('Authorization', `Bearer ${ledgerViewer.token}`)
      .send({
        routeKind: 'cashReceipt',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        rows: [{ targetId: customerId, transactionType: 'clientAdvance', amount: '100.00' }],
      });
    expect(deniedPay.status).toBe(403);

    // Scenario F: Selective Payment Operator (only cashReceipt allowed, customerPay & cashPayment denied)
    const selectiveOp = await createAndLoginUser(ownerToken, 'pay_select', 'Selective Receipt Op', [
      'clientLedger',
      'cashReceipt',
    ]);
    const allowedRcpt = await request(app)
      .post('/api/payments/batch')
      .set('Authorization', `Bearer ${selectiveOp.token}`)
      .send({
        routeKind: 'cashReceipt',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        rows: [{ targetId: customerId, transactionType: 'clientAdvance', amount: '200.00' }],
      });
    expect(allowedRcpt.status).toBe(201);

    const deniedCustRefund = await request(app)
      .post('/api/payments/batch')
      .set('Authorization', `Bearer ${selectiveOp.token}`)
      .send({
        routeKind: 'customerPay',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        rows: [{ targetId: customerId, transactionType: 'clientRefund', amount: '50.00' }],
      });
    expect(deniedCustRefund.status).toBe(403);

    // Scenario B & Section 9: Sales Operator stock validation message on Paid Sale & Credit Sale
    const salesOp = await createAndLoginUser(ownerToken, 'sales_op', 'Sales Operator', [
      'cashSale',
      'creditSale',
      'saleHistory',
    ]);
    expect((await request(app).get('/api/reports/profit-loss').set('Authorization', `Bearer ${salesOp.token}`)).status).toBe(403);
    expect((await request(app).get('/api/users').set('Authorization', `Bearer ${salesOp.token}`)).status).toBe(403);

    const overCashSale = await request(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${salesOp.token}`)
      .send({
        mode: 'cash',
        saleType: 'Retail',
        contactId: '',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        tenderAmount: '500.00',
        items: [{ productId, entryUnit: 'Piece', paidQty: '5', ratePerEnteredUnit: '100' }],
      });
    expect(overCashSale.status).toBe(409);
    expect(overCashSale.body.message).toContain('Insufficient stock for bottel');
    expect(overCashSale.body.message).toContain('Available: 1 Piece');
    expect(overCashSale.body.message).toContain('Requested: 5 Piece');
    expect(overCashSale.body.message).toContain('Short by 4 Piece');

    const overCreditSale = await request(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${salesOp.token}`)
      .send({
        mode: 'credit',
        saleType: 'Retail',
        contactId: customerId,
        date: '2026-12-01',
        paymentAccountCode: '1000',
        tenderAmount: '0',
        items: [{ productId, entryUnit: 'Piece', paidQty: '5', ratePerEnteredUnit: '100' }],
      });
    expect(overCreditSale.status).toBe(409);
    expect(overCreditSale.body.message).toContain('Available: 1 Piece | Requested: 5 Piece');

    // Scenario H: Persistence & live revocation + self-escalation rejection
    const selfEsc = await request(app)
      .put(`/api/users/${salesOp.userId}/privileges`)
      .set('Authorization', `Bearer ${salesOp.token}`)
      .send({ privileges: ['purchase'] });
    expect(selfEsc.status).toBe(403);

    // Re-login preserves privileges
    const reLogin = await request(app).post('/api/auth/login').send({
      username: 'sales_op',
      password: 'Operator#123',
    });
    expect(reLogin.status).toBe(200);
    expect(reLogin.body.user.privileges).toEqual(['cashSale', 'creditSale', 'saleHistory']);

    // Revoke creditSale live -> immediate 403 on existing session token
    await request(app)
      .put(`/api/users/${salesOp.userId}/privileges`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ privileges: ['cashSale'] })
      .expect(200);

    const revokedCheck = await request(app)
      .post('/api/auth/check-route')
      .set('Authorization', `Bearer ${salesOp.token}`)
      .send({ routeId: 'creditSale' });
    expect(revokedCheck.status).toBe(200);
    expect(revokedCheck.body.allowed).toBe(false);
  });
});
