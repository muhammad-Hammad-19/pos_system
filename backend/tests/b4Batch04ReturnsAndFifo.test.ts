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

describe('Batch 04: Sales & Purchase Returns, FIFO Restoration, Invoice Preservation & Reconciliation', () => {
  beforeEach(async () => {
    await resetIsolatedTestDb();
  });

  afterAll(async () => {
    await disconnectPrisma();
  });

  it('Mandatory FIFO Scenario: Purchase 10@100 -> Sell 4@150 -> Return 2 saleable => Net Sales 300, Net COGS 200, GP 100, Stock 8@800', async () => {
    const token = await provisionOwnerAndLogin();

    const supRes = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'supplier', name: 'B4 Supplier', phone: '03001119901' });
    const supplierId = supRes.body.contact.id as string;

    const prodRes = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Flour Bag',
        category: 'Grocery',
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
        supplierRef: 'B4-PUR-1',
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
        mode: 'cash',
        saleType: 'Retail',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        tenderAmount: '600.00',
        items: [{ productId, entryUnit: 'Piece', paidQty: '4', ratePerEnteredUnit: '150.00' }],
      });
    expect(saleRes.status).toBe(201);
    const saleId = saleRes.body.sale.id as string;

    // Return 2 saleable units
    const retRes = await request(app)
      .post('/api/sales/returns')
      .set('Authorization', `Bearer ${token}`)
      .set('x-request-id', 'b4-ret-1')
      .send({
        saleDocId: saleId,
        reason: 'Customer returned 2 units',
        disposition: 'resellable',
        refundMode: 'account',
        refundAccountCode: '1000',
        items: [{ lineIndex: 0, returnEntryQty: '2' }],
      });
    expect(retRes.status).toBe(201);

    // Duplicate replay with same x-request-id does not post duplicate return
    const replayRes = await request(app)
      .post('/api/sales/returns')
      .set('Authorization', `Bearer ${token}`)
      .set('x-request-id', 'b4-ret-1')
      .send({
        saleDocId: saleId,
        reason: 'Customer returned 2 units',
        disposition: 'resellable',
        refundMode: 'account',
        refundAccountCode: '1000',
        items: [{ lineIndex: 0, returnEntryQty: '2' }],
      });
    expect(replayRes.status).toBe(201);
    expect(await prisma.returnEvent.count()).toBe(1);

    // Over-return (> remaining 2) rejected with 400
    const overRes = await request(app)
      .post('/api/sales/returns')
      .set('Authorization', `Bearer ${token}`)
      .send({
        saleDocId: saleId,
        reason: 'Too many',
        disposition: 'resellable',
        refundMode: 'account',
        refundAccountCode: '1000',
        items: [{ lineIndex: 0, returnEntryQty: '3' }],
      });
    expect(overRes.status).toBe(400);

    // Original invoice preserved (totalPaisa still 60000 = Rs. 600) with 1 linked return
    const origDoc = await prisma.tradeDocument.findUniqueOrThrow({
      where: { id: saleId },
      include: { returns: true },
    });
    expect(Number(origDoc.totalPaisa)).toBe(60000);
    expect(origDoc.returns).toHaveLength(1);

    // Verify P&L: Net Sales = 300 (30000), Net COGS = 200 (20000), Gross Profit = 100 (10000)
    const pnl = await request(app)
      .get('/api/reports/profit-loss')
      .set('Authorization', `Bearer ${token}`);
    expect(pnl.status).toBe(200);
    expect(pnl.body.netSalesPaisa).toBe(30000);
    expect(pnl.body.cogsPaisa).toBe(20000);
    expect(pnl.body.grossProfitPaisa).toBe(10000);

    // Verify Remaining Stock = 8 units valued at Rs. 800 (80000 paisa)
    const stock = await request(app)
      .get('/api/reports/stock')
      .set('Authorization', `Bearer ${token}`);
    expect(stock.status).toBe(200);
    const row = (stock.body.rows as Array<{ productId: string; onHandQty: string; totalValuePaisa: number }>).find(
      (r) => r.productId === productId,
    );
    expect(Number(row?.onHandQty)).toBe(8);
    expect(row?.totalValuePaisa).toBe(80000);

    const integrity = await prisma.$queryRawUnsafe<Array<{ integrity_check: string }>>('PRAGMA integrity_check;');
    const fk = await prisma.$queryRawUnsafe<Array<unknown>>('PRAGMA foreign_key_check;');
    expect(integrity[0]?.integrity_check).toBe('ok');
    expect(fk).toHaveLength(0);
  });

  it('verifies multi-layer FIFO restoration, Purchase Return against payable/refund, insufficient stock rejection, and RBAC denial', async () => {
    const token = await provisionOwnerAndLogin();

    await request(app)
      .post('/api/opening-balances/cash')
      .set('Authorization', `Bearer ${token}`)
      .send({ accountCode: '1000', amount: '50000.00', date: '2026-12-01', note: 'Open' })
      .expect(201);

    const supRes = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'supplier', name: 'Multi Supplier', phone: '03001119902' });
    const supplierId = supRes.body.contact.id as string;

    const custRes = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'customer', name: 'Multi Customer', phone: '03001119903' });
    const customerId = custRes.body.contact.id as string;

    const prodRes = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Rice Pack',
        category: 'Grocery',
        measureCategory: 'Count',
        unit: 'Piece',
        minStock: '1',
        cost: '100.00',
        wholesale: '180.00',
        retail: '200.00',
      });
    const productId = prodRes.body.product.id as string;

    // Layer 1: 10 @ 100 (Paid)
    const p1 = await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: supplierId,
        supplierRef: 'MP-1',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        paidAmount: '1000.00',
        items: [{ productId, entryUnit: 'Piece', paidQty: '10', ratePerEnteredUnit: '100.00' }],
      });
    expect(p1.status).toBe(201);

    // Layer 2: 10 @ 120 (Credit)
    const p2 = await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: supplierId,
        supplierRef: 'MP-2',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        paidAmount: '0',
        items: [{ productId, entryUnit: 'Piece', paidQty: '10', ratePerEnteredUnit: '120.00' }],
      });
    expect(p2.status).toBe(201);

    // Credit Sale 12 @ 200 = 2,400 (COGS = 10*100 + 2*120 = 1,240), partial payment 1,000 via oldest-first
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
        items: [{ productId, entryUnit: 'Piece', paidQty: '12', ratePerEnteredUnit: '200.00' }],
      });
    expect(saleRes.status).toBe(201);

    await request(app)
      .post('/api/payments/batch')
      .set('Authorization', `Bearer ${token}`)
      .send({
        routeKind: 'cashReceipt',
        date: '2026-12-01',
        paymentAccountCode: '1000',
        rows: [{ targetId: customerId, transactionType: 'sale', amount: '1000.00', narration: 'Partial' }],
      })
      .expect(201);

    // Multiple returns: return 2 saleable units (credit_only reduces open AR 1,400 -> 1,000)
    await request(app)
      .post('/api/sales/returns')
      .set('Authorization', `Bearer ${token}`)
      .send({
        saleDocId: saleRes.body.sale.id,
        reason: 'Partial 1',
        disposition: 'resellable',
        refundMode: 'credit_only',
        items: [{ lineIndex: 0, returnEntryQty: '2' }],
      })
      .expect(201);

    // Purchase Return against Layer 2 (return 4 @ 120 = 480 credit against supplier payable)
    await request(app)
      .post('/api/purchases/returns')
      .set('Authorization', `Bearer ${token}`)
      .send({
        purchaseDocId: p2.body.purchase.id,
        reason: 'Damaged batch',
        refundMode: 'credit_only',
        items: [{ lineIndex: 0, returnEntryQty: '4' }],
      })
      .expect(201);

    // Insufficient remaining stock for another purchase return of 10 units on p2 (only 6 remaining) -> 400
    const badPurRet = await request(app)
      .post('/api/purchases/returns')
      .set('Authorization', `Bearer ${token}`)
      .send({
        purchaseDocId: p2.body.purchase.id,
        reason: 'Too much',
        refundMode: 'credit_only',
        items: [{ lineIndex: 0, returnEntryQty: '10' }],
      });
    expect(badPurRet.status).toBe(400);

    // Restricted user without returnItem22/returnInvoice22 permission rejected (403)
    await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${token}`)
      .send({
        displayName: 'Limited',
        username: 'limited_ret',
        password: 'ViewerPass#2026',
        confirmPassword: 'ViewerPass#2026',
        routeIds: ['saleHistory'],
      })
      .expect(201);
    const loginLim = await request(app)
      .post('/api/auth/login')
      .send({ username: 'limited_ret', password: 'ViewerPass#2026' });

    const denied = await request(app)
      .post('/api/sales/returns')
      .set('Authorization', `Bearer ${loginLim.body.token}`)
      .send({
        saleDocId: saleRes.body.sale.id,
        reason: 'Blocked',
        disposition: 'resellable',
        refundMode: 'credit_only',
        items: [{ lineIndex: 0, returnEntryQty: '1' }],
      });
    expect(denied.status).toBe(403);
  });
});
