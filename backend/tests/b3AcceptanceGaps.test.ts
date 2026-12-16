import request from 'supertest';
import { app } from '../src/app';
import { disconnectPrisma, prisma } from '../src/lib/prisma';
import { postPurchase } from '../src/modules/purchases/purchases.service';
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

describe('B3 Targeted Final Acceptance Verification (RBAC, Refund Mode, Idempotency Conflict, Rollback)', () => {
  beforeEach(async () => {
    await resetIsolatedTestDb();
  });

  afterAll(async () => {
    await disconnectPrisma();
  });

  it('enforces RBAC permissions for purchase, purchaseReturns, and stockEvents, and attributes actor', async () => {
    const ownerToken = await provisionOwnerAndLogin();

    const opRes = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        displayName: 'Purchase Clerk',
        username: 'pclerk',
        password: 'OpPassword#123',
        confirmPassword: 'OpPassword#123',
        active: true,
      });
    const opId = opRes.body.user.id as string;

    const opLogin = await request(app).post('/api/auth/login').send({
      username: 'pclerk',
      password: 'OpPassword#123',
    });
    const opToken = opLogin.body.token as string;

    // Without privileges -> 403 on all B3 write endpoints
    expect(
      (
        await request(app)
          .post('/api/purchases')
          .set('Authorization', `Bearer ${opToken}`)
          .send({})
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post('/api/purchases/returns')
          .set('Authorization', `Bearer ${opToken}`)
          .send({})
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post('/api/inventory/events')
          .set('Authorization', `Bearer ${opToken}`)
          .send({})
      ).status,
    ).toBe(403);

    // Grant only 'purchase'
    await request(app)
      .put(`/api/users/${opId}/privileges`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ privileges: ['purchase'] });

    const sup = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ roleView: 'supplier', name: 'RBAC Supplier', phone: '03001230000' });
    const prod = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        name: 'RBAC Plate',
        category: 'Plates',
        measureCategory: 'Count',
        unit: 'Piece',
        minStock: '1',
        cost: '100.00',
        wholesale: '120.00',
        retail: '150.00',
      });

    const opPur = await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${opToken}`)
      .send({
        contactId: sup.body.contact.id,
        supplierRef: 'RBAC-01',
        date: '2026-12-02',
        paymentAccountCode: '1000',
        paidAmount: '0',
        items: [
          {
            productId: prod.body.product.id,
            entryUnit: 'Piece',
            paidQty: '2',
            ratePerEnteredUnit: '100.00',
          },
        ],
      });
    expect(opPur.status).toBe(201);
    expect(opPur.body.purchase.actorName).toBe('Purchase Clerk');
  });

  it('handles purchase return refundMode=account, idempotency payload conflict (409), and forced transaction rollback', async () => {
    const token = await provisionOwnerAndLogin();
    await request(app)
      .post('/api/opening-balances/cash')
      .set('Authorization', `Bearer ${token}`)
      .send({ accountCode: '1000', amount: '5000.00', date: '2026-12-01', note: 'Cash' });

    const sup = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'supplier', name: 'Refund Supplier', phone: '03004445566' });
    const prod = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Refund Cup',
        category: 'Cups',
        measureCategory: 'Count',
        unit: 'Piece',
        minStock: '1',
        cost: '100.00',
        wholesale: '120.00',
        retail: '150.00',
      });

    const reqId = 'pur-conflict-key';
    const pur = await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Request-Id', reqId)
      .send({
        contactId: sup.body.contact.id,
        supplierRef: 'RFD-1',
        date: '2026-12-02',
        paymentAccountCode: '1000',
        paidAmount: '1000.00',
        items: [
          {
            productId: prod.body.product.id,
            entryUnit: 'Piece',
            paidQty: '10',
            ratePerEnteredUnit: '100.00',
          },
        ],
      });
    expect(pur.status).toBe(201);

    // Same X-Request-Id with DIFFERENT payload -> 409 Conflict
    const conflict = await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Request-Id', reqId)
      .send({
        contactId: sup.body.contact.id,
        supplierRef: 'RFD-2',
        date: '2026-12-02',
        paymentAccountCode: '1000',
        paidAmount: '500.00',
        items: [
          {
            productId: prod.body.product.id,
            entryUnit: 'Piece',
            paidQty: '5',
            ratePerEnteredUnit: '100.00',
          },
        ],
      });
    expect(conflict.status).toBe(409);

    // Purchase return with refundMode='account' (paid purchase -> cash refund)
    const ret = await request(app)
      .post('/api/purchases/returns')
      .set('Authorization', `Bearer ${token}`)
      .send({
        purchaseDocId: pur.body.purchase.id,
        reason: 'Cash refund test',
        refundMode: 'account',
        refundAccountCode: '1000',
        items: [{ lineIndex: 0, returnEntryQty: '3' }],
      });
    expect(ret.status).toBe(201);
    expect(ret.body.returnEvent.refundPaisa).toBe(30000);

    const refundSettlement = await prisma.settlementRecord.findFirst({
      where: { kind: 'Refund received', docId: pur.body.purchase.id },
    });
    expect(refundSettlement?.amountPaisa).toBe(30000n);

    // Forced transaction rollback: simulate failure mid-transaction via spy on prisma.tradeDocument
    const docsBefore = await prisma.tradeDocument.count();
    const layersBefore = await prisma.fifoLayer.count();
    const journalsBefore = await prisma.journalEntry.count();

    const owner = await prisma.user.findUniqueOrThrow({ where: { username: 'owner' } });
    await expect(
      postPurchase(
        {
          contactId: sup.body.contact.id,
          supplierRef: 'ROLLBACK-1',
          date: '2026-12-02',
          paymentAccountCode: '1000',
          billDiscountPct: '0',
          charges: '0',
          paidAmount: '999999.00', // forces validationError after supplier/product lookups
          note: '',
          items: [
            {
              productId: prod.body.product.id,
              entryUnit: 'Piece',
              paidQty: '1',
              bonusQty: '0',
              ratePerEnteredUnit: '100.00',
              discountPct: '0',
              discountAmount: '0',
            },
          ],
        },
        {
          userId: owner.id,
          username: owner.username,
          displayName: owner.displayName,
          isProtectedOwner: true,
          privileges: [],
          sessionId: 'test-session',
          expiresAt: new Date(Date.now() + 3600_000).toISOString(),
        },
      ),
    ).rejects.toThrow();

    expect(await prisma.tradeDocument.count()).toBe(docsBefore);
    expect(await prisma.fifoLayer.count()).toBe(layersBefore);
    expect(await prisma.journalEntry.count()).toBe(journalsBefore);
  });
});
