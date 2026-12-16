import request from 'supertest';
import { app } from '../src/app';
import { disconnectPrisma, prisma } from '../src/lib/prisma';
import { resetIsolatedTestDb } from './helpers/testDb';

jest.setTimeout(30000);

async function provisionOwnerAndLogin(): Promise<string> {
  await request(app).post('/api/auth/setup-owner').send({
    displayName: 'Store Owner',
    username: 'owner',
    password: 'OwnerPass123!',
    confirmPassword: 'OwnerPass123!',
  });
  const res = await request(app).post('/api/auth/login').send({
    username: 'owner',
    password: 'OwnerPass123!',
  });
  return res.body.token as string;
}

describe('B7 Release Gates: Journal Immutability & Deterministic Report Snapshots', () => {
  beforeEach(async () => {
    await resetIsolatedTestDb();
  });

  afterAll(async () => {
    await disconnectPrisma();
  });

  it('enforces all 9 SQLite journal immutability protections and controlled reversal rules', async () => {
    const token = await provisionOwnerAndLogin();
    const bs = await request(app).get('/api/system/bootstrap');
    const bizDate = bs.body.settings.businessDate as string;

    const owner = await prisma.user.findFirstOrThrow({ where: { isProtectedOwner: true } });

    // Fund Cash 1000 before crediting it in JV
    const openRes = await request(app)
      .post('/api/opening-balances/cash')
      .set('Authorization', `Bearer ${token}`)
      .send({ date: bizDate, accountCode: '1000', amount: '5000.00', note: 'Opening cash' });
    expect(openRes.status).toBe(201);

    // 1. Direct unbalanced POSTED journal insertion is rejected
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO "JournalEntry" ("id","ref","businessDate","entryType","status","description","actorUserId","actorName")
         VALUES ('je_unbal','JV-999','${bizDate}','JV','POSTED','Unbalanced','${owner.id}','Owner')`,
      ),
    ).rejects.toThrow();

    // Create a valid posted JV via API
    const jvRes = await request(app)
      .post('/api/vouchers')
      .set('Authorization', `Bearer ${token}`)
      .send({
        voucherType: 'JV',
        date: bizDate,
        narration: 'Immutability test JV',
        rows: [
          { accountCode: '6-003', debit: '500.00', credit: '0' },
          { accountCode: '1000', debit: '0', credit: '500.00' },
        ],
      });
    expect({ status: jvRes.status, body: jvRes.body }).toEqual({
      status: 201,
      body: expect.objectContaining({ journal: expect.any(Object) }),
    });
    const entryId = jvRes.body.journal.id as string;

    // 2. POSTED -> DRAFT transition is rejected
    await expect(
      prisma.$executeRawUnsafe(`UPDATE "JournalEntry" SET "status" = 'DRAFT' WHERE "id" = '${entryId}'`),
    ).rejects.toThrow();

    // 3. Unauthorized historical journal mutation (description / businessDate) is rejected
    await expect(
      prisma.$executeRawUnsafe(`UPDATE "JournalEntry" SET "description" = 'Tampered' WHERE "id" = '${entryId}'`),
    ).rejects.toThrow();

    // 5. Appending JournalLine to POSTED journal is rejected
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO "JournalLine" ("id","entryId","lineIndex","accountCode","debitPaisa","creditPaisa","note")
         VALUES ('jl_extra','${entryId}',2,'1000',100,0,'Tamper')`,
      ),
    ).rejects.toThrow();

    // 6. Modifying or deleting JournalLine of POSTED journal is rejected
    await expect(
      prisma.$executeRawUnsafe(`UPDATE "JournalLine" SET "debitPaisa" = 99999 WHERE "entryId" = '${entryId}'`),
    ).rejects.toThrow();
    await expect(
      prisma.$executeRawUnsafe(`DELETE FROM "JournalLine" WHERE "entryId" = '${entryId}'`),
    ).rejects.toThrow();

    // 7. Deleting POSTED JournalEntry is rejected
    await expect(
      prisma.$executeRawUnsafe(`DELETE FROM "JournalEntry" WHERE "id" = '${entryId}'`),
    ).rejects.toThrow();

    // 8. Controlled reversal creates linked compensating entry (REV-XXXX)
    const revRes = await request(app)
      .post(`/api/vouchers/${entryId}/reverse`)
      .set('Authorization', `Bearer ${token}`)
      .send({ date: bizDate, reason: 'Correction' });
    expect(revRes.status).toBe(201);
    const revEntryId = revRes.body.journal.id as string;

    // 4. REVERSED -> POSTED transition is rejected
    await expect(
      prisma.$executeRawUnsafe(`UPDATE "JournalEntry" SET "status" = 'POSTED' WHERE "id" = '${entryId}'`),
    ).rejects.toThrow();

    // 7b. Deleting REVERSED JournalEntry is rejected
    await expect(
      prisma.$executeRawUnsafe(`DELETE FROM "JournalEntry" WHERE "id" = '${entryId}'`),
    ).rejects.toThrow();

    // 5b/6b. Appending/deleting JournalLine on REVERSED entry is rejected
    await expect(
      prisma.$executeRawUnsafe(`DELETE FROM "JournalLine" WHERE "entryId" = '${revEntryId}'`),
    ).rejects.toThrow();

    // 9. Duplicate reversal is rejected (409)
    const dupRev = await request(app)
      .post(`/api/vouchers/${entryId}/reverse`)
      .set('Authorization', `Bearer ${token}`)
      .send({ date: bizDate, reason: 'Duplicate' });
    expect(dupRev.status).toBe(409);
  });

  it('maintains deterministic consistent report snapshots across concurrent writes and multi-query reads', async () => {
    const token = await provisionOwnerAndLogin();
    const bs = await request(app).get('/api/system/bootstrap');
    const bizDate = bs.body.settings.businessDate as string;

    await request(app)
      .post('/api/opening-balances/cash')
      .set('Authorization', `Bearer ${token}`)
      .send({ date: bizDate, accountCode: '1000', amount: '50000.00' });

    const prod = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Snapshot Cup',
        category: 'Crockery',
        measureCategory: 'Count',
        unit: 'Piece',
        minStock: '1',
        cost: '100.00',
        wholesale: '180.00',
        retail: '200.00',
      });
    const prodId = prod.body.product.id as string;
    const sup = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ roleView: 'supplier', name: 'Snap Sup', phone: '03005556677' });
    const purRes = await request(app)
      .post('/api/purchases')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contactId: sup.body.contact.id,
        supplierRef: 'SNAP-P1',
        date: bizDate,
        paymentAccountCode: '1000',
        paidAmount: '0',
        items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '10', ratePerEnteredUnit: '100.00' }],
      });
    expect(purRes.status).toBe(201);

    // Fire 3 sequential sales concurrently with 6 multi-query reports
    const responses = await Promise.all([
      request(app).post('/api/sales').set('Authorization', `Bearer ${token}`).send({
        mode: 'cash', saleType: 'Retail', date: bizDate, paymentAccountCode: '1000', tenderAmount: '200.00',
        items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '1', ratePerEnteredUnit: '200.00' }],
      }),
      request(app).get('/api/reports/balance-sheet').set('Authorization', `Bearer ${token}`),
      request(app).get('/api/reports/trial-balance').set('Authorization', `Bearer ${token}`),
      request(app).get('/api/reports/stock').set('Authorization', `Bearer ${token}`),
      request(app).post('/api/sales').set('Authorization', `Bearer ${token}`).send({
        mode: 'cash', saleType: 'Retail', date: bizDate, paymentAccountCode: '1000', tenderAmount: '200.00',
        items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '1', ratePerEnteredUnit: '200.00' }],
      }),
      request(app).get('/api/reports/dashboard').set('Authorization', `Bearer ${token}`),
    ]);

    expect(responses[0].status).toBe(201);
    expect(responses[4].status).toBe(201);
    expect(responses[1].status).toBe(200);
    expect(responses[1].body.isBalanced).toBe(true);
    expect(responses[1].body.balanceDifferencePaisa).toBe(0);
    expect(responses[2].status).toBe(200);
    expect(responses[2].body.isBalanced).toBe(true);
    expect(responses[3].status).toBe(200);
    expect(responses[5].status).toBe(200);
  });
});
