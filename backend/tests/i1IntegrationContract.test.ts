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

async function createOperator(
  ownerToken: string,
  username: string,
  privileges: string[],
): Promise<string> {
  const created = await request(app)
    .post('/api/users')
    .set('Authorization', `Bearer ${ownerToken}`)
    .send({
      displayName: `Operator ${username}`,
      username,
      password: 'OpPassword#123',
      confirmPassword: 'OpPassword#123',
      active: true,
    });
  expect(created.status).toBe(201);
  const granted = await request(app)
    .put(`/api/users/${created.body.user.id as string}/privileges`)
    .set('Authorization', `Bearer ${ownerToken}`)
    .send({ privileges });
  expect(granted.status).toBe(200);
  const login = await request(app)
    .post('/api/auth/login')
    .send({ username, password: 'OpPassword#123' });
  expect(login.status).toBe(200);
  return login.body.token as string;
}

async function get(path: string, token: string) {
  return request(app).get(path).set('Authorization', `Bearer ${token}`);
}

describe('I1 frontend-backend integration contract', () => {
  beforeEach(async () => {
    await resetIsolatedTestDb();
  });

  afterAll(async () => {
    await disconnectPrisma();
  });

  it('lets a page-level user read exactly the datasets their page renders, and nothing else', async () => {
    const ownerToken = await provisionOwnerAndLogin();
    const cashier = await createOperator(ownerToken, 'cashier1', ['cashSale']);
    const nobody = await createOperator(ownerToken, 'nopriv1', []);

    // The Paid Sale screen needs products, stock, accounts, last sold rates, sales and units.
    for (const path of [
      '/api/products',
      '/api/inventory/summary',
      '/api/accounts',
      '/api/sales/last-rates',
      '/api/sales',
      '/api/units',
      '/api/payments/contact-balances',
    ]) {
      expect({ path, status: (await get(path, cashier)).status }).toEqual({ path, status: 200 });
    }

    // It does not render purchases, journals, stock movements, employees, users or backups.
    for (const path of [
      '/api/purchases',
      '/api/vouchers',
      '/api/inventory/movements',
      '/api/employees',
      '/api/payments/staff-balances',
      '/api/users',
      '/api/backups/history',
    ]) {
      expect({ path, status: (await get(path, cashier)).status }).toEqual({ path, status: 403 });
    }

    // A user with no privileges reads no business dataset at all.
    for (const path of [
      '/api/products',
      '/api/inventory/summary',
      '/api/accounts',
      '/api/sales',
      '/api/sales/last-rates',
      '/api/purchases',
      '/api/vouchers',
    ]) {
      expect({ path, status: (await get(path, nobody)).status }).toEqual({ path, status: 403 });
    }

    // Unauthenticated callers are rejected before any permission check.
    expect((await request(app).get('/api/products')).status).toBe(401);
    expect((await request(app).get('/api/sales/last-rates')).status).toBe(401);
  });

  it('honours explicit false query flags instead of treating the text "false" as true', async () => {
    const token = await provisionOwnerAndLogin();
    const prod = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Tea Cup',
        category: 'Cups',
        measureCategory: 'Count',
        unit: 'Piece',
        minStock: '1',
        cost: '100.00',
        wholesale: '200.00',
        retail: '250.00',
      });
    expect(prod.status).toBe(201);
    const prodId = prod.body.product.id as string;
    const off = await request(app)
      .patch(`/api/products/${prodId}/active`)
      .set('Authorization', `Bearer ${token}`)
      .send({ active: false });
    expect(off.status).toBe(200);

    const all = await get('/api/products?activeOnly=false', token);
    expect(all.status).toBe(200);
    expect((all.body.products as Array<{ id: string }>).map((p) => p.id)).toContain(prodId);

    const activeOnly = await get('/api/products?activeOnly=true', token);
    expect((activeOnly.body.products as Array<{ id: string }>).map((p) => p.id)).not.toContain(
      prodId,
    );

    // An unrecognised flag value is a validation error, not silently accepted.
    expect((await get('/api/products?activeOnly=yes', token)).status).toBe(400);
  });

  it('reports last purchase and last sold rates from posted documents only', async () => {
    const token = await provisionOwnerAndLogin();
    const auth = { Authorization: `Bearer ${token}` };
    await request(app)
      .post('/api/opening-balances/cash')
      .set(auth)
      .send({ accountCode: '1000', amount: '200000.00', date: '2026-12-01', note: 'Open cash' });
    const sup = await request(app)
      .post('/api/contacts')
      .set(auth)
      .send({ roleView: 'supplier', name: 'I1 Supplier', phone: '03001112233' });
    const prod = await request(app).post('/api/products').set(auth).send({
      name: 'Dinner Plate',
      category: 'Plates',
      measureCategory: 'Count',
      unit: 'Piece',
      minStock: '1',
      cost: '100.00',
      wholesale: '200.00',
      retail: '250.00',
    });
    const prodId = prod.body.product.id as string;

    const before = await get('/api/inventory/summary', token);
    const rowBefore = (before.body.summary as Array<Record<string, unknown>>).find(
      (r) => r.productId === prodId,
    );
    expect(rowBefore?.lastPurchaseRate ?? null).toBeNull();
    expect((await get('/api/sales/last-rates', token)).body.rates).toEqual({});

    for (const [ref, rate] of [
      ['I1-P1', '100.00'],
      ['I1-P2', '150.00'],
    ] as const) {
      const pur = await request(app)
        .post('/api/purchases')
        .set(auth)
        .send({
          contactId: sup.body.contact.id,
          supplierRef: ref,
          date: '2026-12-02',
          paymentAccountCode: '1000',
          paidAmount: '0',
          items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '10', ratePerEnteredUnit: rate }],
        });
      expect(pur.status).toBe(201);
    }

    const sale = await request(app)
      .post('/api/sales')
      .set(auth)
      .send({
        mode: 'cash',
        saleType: 'Retail',
        date: '2026-12-03',
        paymentAccountCode: '1000',
        tenderAmount: '500.00',
        items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '2', ratePerEnteredUnit: '250.00' }],
      });
    expect(sale.status).toBe(201);

    const after = await get('/api/inventory/summary', token);
    const rowAfter = (after.body.summary as Array<Record<string, unknown>>).find(
      (r) => r.productId === prodId,
    );
    expect(Number(rowAfter?.lastPurchaseRate)).toBe(150);
    expect(Number(rowAfter?.onHandQty)).toBe(18);

    const rates = (await get('/api/sales/last-rates', token)).body.rates as Record<
      string,
      { rate: string; unit: string }
    >;
    expect(Number(rates[prodId]?.rate)).toBe(250);
    expect(rates[prodId]?.unit).toBe('Piece');

    // The list filter accepts the lowercase sale type used by the renderer.
    const retail = await get('/api/sales?saleType=retail', token);
    expect(retail.status).toBe(200);
    expect((retail.body.sales as unknown[]).length).toBe(1);
    const wholesale = await get('/api/sales?saleType=wholesale', token);
    expect((wholesale.body.sales as unknown[]).length).toBe(0);
  });

  it('creates at most one automatic backup per business date and respects the preference', async () => {
    const token = await provisionOwnerAndLogin();
    const auth = { Authorization: `Bearer ${token}` };

    const first = await request(app).post('/api/backups').set(auth).send({ type: 'Automatic' });
    expect(first.status).toBe(201);
    expect(first.body.created).toBe(true);
    expect(first.body.meta.type).toBe('Automatic');

    const second = await request(app).post('/api/backups').set(auth).send({ type: 'Automatic' });
    expect(second.status).toBe(200);
    expect(second.body.created).toBe(false);
    expect(second.body.skippedReason).toBe('already_saved_for_business_date');
    // The existing backup for the date is reported; no second file is written.
    expect(second.body.meta.id).toBe(first.body.meta.id);

    expect(await prisma.backupHistory.count({ where: { backupType: 'Automatic' } })).toBe(1);

    // A manual backup is always created, regardless of the automatic one.
    const manual = await request(app).post('/api/backups').set(auth).send({ type: 'Manual' });
    expect(manual.status).toBe(201);
    expect(manual.body.meta.type).toBe('Manual');
  });

  it('skips the automatic backup when the owner has disabled it', async () => {
    const token = await provisionOwnerAndLogin();
    const auth = { Authorization: `Bearer ${token}` };
    const pref = await request(app)
      .put('/api/backups/preferences')
      .set(auth)
      .send({ autoBackupEnabled: false });
    expect(pref.status).toBe(200);

    const res = await request(app).post('/api/backups').set(auth).send({ type: 'Automatic' });
    expect(res.status).toBe(200);
    expect(res.body.created).toBe(false);
    expect(res.body.skippedReason).toBe('disabled');
    expect(await prisma.backupHistory.count({ where: { backupType: 'Automatic' } })).toBe(0);
  });

  it('exposes download headers to the renderer and keeps the default JSON body limit small', async () => {
    const token = await provisionOwnerAndLogin();
    const cors = await request(app)
      .get('/api/system/bootstrap')
      .set('Origin', 'http://127.0.0.1:5173');
    expect(cors.headers['access-control-expose-headers']).toContain('Content-Disposition');

    const foreign = await request(app)
      .get('/api/system/bootstrap')
      .set('Origin', 'https://example.com');
    expect(foreign.headers['access-control-allow-origin']).toBeUndefined();

    // Ordinary endpoints reject oversized bodies; only restore accepts a database-sized payload.
    const oversized = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'customer', name: 'x'.repeat(2 * 1024 * 1024) });
    expect(oversized.status).toBeGreaterThanOrEqual(400);
    expect(oversized.status).not.toBe(201);
    expect(JSON.stringify(oversized.body)).not.toMatch(/at .*\.(ts|js):\d+/);
  });

  it('keeps later backups (including the safety copy) listed after a restore, so a restore can be undone', async () => {
    let token = await provisionOwnerAndLogin();
    const first = await request(app)
      .post('/api/backups')
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'Manual' });
    expect(first.status).toBe(201);
    const firstId = first.body.meta.id as string;

    const contact = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'customer', name: 'Added After Backup', phone: '03007778899' });
    expect(contact.status).toBe(201);

    const restore = await request(app)
      .post('/api/backups/restore')
      .set('Authorization', `Bearer ${token}`)
      .send({ backupId: firstId, confirmation: 'RESTORE' });
    expect(restore.status).toBe(200);
    const safetyId = restore.body.safetyBackup.id as string;

    // Every session was revoked by the restore.
    expect((await get('/api/contacts', token)).status).toBe(401);
    token = (
      await request(app).post('/api/auth/login').send({ username: 'owner', password: 'OwnerPass#2026' })
    ).body.token as string;

    expect(((await get('/api/contacts', token)).body.contacts as unknown[]).length).toBe(0);
    const history = (await get('/api/backups/history', token)).body.history as Array<{
      id: string;
      type: string;
    }>;
    expect(history.map((h) => h.id)).toEqual(expect.arrayContaining([firstId, safetyId]));
    expect(history.find((h) => h.id === safetyId)?.type).toBe('Before Restore');

    // Undo: restoring the safety copy brings the later entry back.
    const undo = await request(app)
      .post('/api/backups/restore')
      .set('Authorization', `Bearer ${token}`)
      .send({ backupId: safetyId, confirmation: 'RESTORE' });
    expect(undo.status).toBe(200);
    token = (
      await request(app).post('/api/auth/login').send({ username: 'owner', password: 'OwnerPass#2026' })
    ).body.token as string;
    const names = ((await get('/api/contacts', token)).body.contacts as Array<{ name: string }>).map(
      (c) => c.name,
    );
    expect(names).toEqual(['Added After Backup']);
  });
});
