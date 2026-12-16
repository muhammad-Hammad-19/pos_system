import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { app } from '../src/app';
import { disconnectPrisma, prisma } from '../src/lib/prisma';
import { resetIsolatedTestDb } from './helpers/testDb';

jest.setTimeout(30000);

async function loginUser(username: string, password: string): Promise<string> {
  const res = await request(app).post('/api/auth/login').send({ username, password });
  return res.body.token as string;
}

async function provisionOwnerAndLogin(): Promise<string> {
  await request(app).post('/api/auth/setup-owner').send({
    displayName: 'Store Owner',
    username: 'owner',
    password: 'OwnerPass123!',
    confirmPassword: 'OwnerPass123!',
  });
  return loginUser('owner', 'OwnerPass123!');
}

async function buildScenarioA(token: string, businessDate = '2026-12-03') {
  const openCash = await request(app)
    .post('/api/opening-balances/cash')
    .set('Authorization', `Bearer ${token}`)
    .send({ date: businessDate, accountCode: '1000', amount: '200000.00', note: 'Open cash' });
  expect(openCash.status).toBe(201);
  const openBank = await request(app)
    .post('/api/opening-balances/cash')
    .set('Authorization', `Bearer ${token}`)
    .send({ date: businessDate, accountCode: '1010', amount: '100000.00', note: 'Open bank' });
  expect(openBank.status).toBe(201);

  const supRes = await request(app)
    .post('/api/contacts')
    .set('Authorization', `Bearer ${token}`)
    .send({ roleView: 'supplier', name: 'B7 Supplier', phone: '03001112233' });
  const supId = supRes.body.contact.id as string;

  const custRes = await request(app)
    .post('/api/contacts')
    .set('Authorization', `Bearer ${token}`)
    .send({ roleView: 'customer', name: 'B7 Customer', phone: '03002223344' });
  const custId = custRes.body.contact.id as string;

  const empRes = await request(app)
    .post('/api/employees')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: 'B7 Staff', designation: 'Staff', phone: '03003334455', salary: '15000.00' });
  const empId = empRes.body.employee.id as string;

  const prodRes = await request(app)
    .post('/api/products')
    .set('Authorization', `Bearer ${token}`)
    .send({
      name: 'B7 Dinner Set',
      category: 'Crockery',
      measureCategory: 'Count',
      unit: 'Piece',
      minStock: '2',
      cost: '100.00',
      wholesale: '200.00',
      retail: '250.00',
    });
  const prodId = prodRes.body.product.id as string;

  // Credit purchase 10 @ 100
  const pur1 = await request(app)
    .post('/api/purchases')
    .set('Authorization', `Bearer ${token}`)
    .send({
      contactId: supId,
      supplierRef: 'B7-P1',
      date: businessDate,
      paymentAccountCode: '1000',
      paidAmount: '0',
      items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '10', ratePerEnteredUnit: '100.00' }],
    });

  // Partial purchase 10 @ 150, 500 cash
  await request(app)
    .post('/api/purchases')
    .set('Authorization', `Bearer ${token}`)
    .send({
      contactId: supId,
      supplierRef: 'B7-P2',
      date: businessDate,
      paymentAccountCode: '1000',
      paidAmount: '500.00',
      items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '10', ratePerEnteredUnit: '150.00' }],
    });

  // Wholesale credit sale 12 @ 200
  const sale1 = await request(app)
    .post('/api/sales')
    .set('Authorization', `Bearer ${token}`)
    .send({
      mode: 'credit',
      saleType: 'Wholesale',
      contactId: custId,
      date: businessDate,
      paymentAccountCode: '1000',
      tenderAmount: '0',
      items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '12', ratePerEnteredUnit: '200.00' }],
    });

  expect({ status: sale1.status, body: sale1.body }).toEqual({
    status: 201,
    body: expect.objectContaining({ sale: expect.any(Object) }),
  });
  await request(app)
    .post('/api/sales')
    .set('Authorization', `Bearer ${token}`)
    .send({
      mode: 'cash',
      saleType: 'Retail',
      date: businessDate,
      paymentAccountCode: '1000',
      tenderAmount: '500.00',
      items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '2', ratePerEnteredUnit: '250.00' }],
    });

  // Customer recovery 800 Cash
  const recRes = await request(app)
    .post('/api/payments/batch')
    .set('Authorization', `Bearer ${token}`)
    .send({
      routeKind: 'cashReceipt',
      date: businessDate,
      paymentAccountCode: '1000',
      rows: [{ targetId: custId, transactionType: 'sale', amount: '800.00' }],
    });
  expect(recRes.status).toBe(201);

  // Supplier payment 1000 Bank
  const supPayRes = await request(app)
    .post('/api/payments/batch')
    .set('Authorization', `Bearer ${token}`)
    .send({
      routeKind: 'cashPayment',
      date: businessDate,
      paymentAccountCode: '1010',
      rows: [{ targetId: supId, transactionType: 'purchase', amount: '1000.00' }],
    });
  expect(supPayRes.status).toBe(201);

  // Cash expense 300
  await request(app)
    .post('/api/payments/batch')
    .set('Authorization', `Bearer ${token}`)
    .send({
      routeKind: 'expenses',
      date: businessDate,
      paymentAccountCode: '1000',
      rows: [{ targetId: '6-001', transactionType: 'expense', amount: '300.00', narration: 'Tea' }],
    });

  // Staff advance 400 Cash
  await request(app)
    .post('/api/payments/batch')
    .set('Authorization', `Bearer ${token}`)
    .send({
      routeKind: 'staffPay',
      date: businessDate,
      paymentAccountCode: '1000',
      rows: [{ targetId: empId, transactionType: 'staffAdvance', amount: '400.00' }],
    });

  // Transfer 10,000 Cash -> Bank
  await request(app)
    .post('/api/vouchers/transfer')
    .set('Authorization', `Bearer ${token}`)
    .send({ date: businessDate, fromAccountCode: '1000', toAccountCode: '1010', amount: '10000.00' });

  return {
    supId,
    custId,
    empId,
    prodId,
    pur1Id: pur1.body.purchase.id as string,
    sale1Id: sale1.body.sale.id as string,
  };
}

describe('B7: Day End, Cash Reconciliation, Closed Date Enforcement, Backup & Safe Restore', () => {
  let tempBackupDir: string;

  beforeEach(async () => {
    tempBackupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'isysware_b7_backups_'));
    process.env.ERP_BACKUP_DIR = tempBackupDir;
    await resetIsolatedTestDb();
  });

  afterEach(() => {
    delete process.env.ERP_BACKUP_DIR;
    fs.rmSync(tempBackupDir, { recursive: true, force: true });
  });

  afterAll(async () => {
    await disconnectPrisma();
  });

  it('Scenario A & C: reconciles Day End Cash 190,100 & Bank 109,000, closes day, enforces closed-date rejections, and allows next day', async () => {
    const token = await provisionOwnerAndLogin();
    const bsBefore = await request(app).get('/api/system/bootstrap');
    const bizDate = bsBefore.body.settings.businessDate as string;

    const { supId, custId, empId, prodId, pur1Id, sale1Id } = await buildScenarioA(token, bizDate);

    // 1. Check Day End summary
    const dayState = await request(app).get('/api/day-end').set('Authorization', `Bearer ${token}`);
    expect(dayState.status).toBe(200);
    expect(dayState.body.openDay.businessDate).toBe(bizDate);
    const cashAcc = dayState.body.openDay.accounts.find((a: { accountCode: string }) => a.accountCode === '1000');
    const bankAcc = dayState.body.openDay.accounts.find((a: { accountCode: string }) => a.accountCode === '1010');
    expect(cashAcc.closingPaisa).toBe(19010000);
    expect(bankAcc.closingPaisa).toBe(10900000);

    // 2. Close day with exact cash count 190,100 (zero variance)
    const closeRes = await request(app)
      .post('/api/day-end/close')
      .set('Authorization', `Bearer ${token}`)
      .send({ businessDate: bizDate, actualCashPaisa: 19010000, createAutoBackup: true });
    expect(closeRes.status).toBe(201);
    expect(closeRes.body.closedRecord.variancePaisa).toBe(0);
    expect(closeRes.body.closedRecord.expectedCashPaisa).toBe(19010000);
    expect(closeRes.body.closedRecord.actualCashPaisa).toBe(19010000);
    expect(closeRes.body.closedRecord.autoBackupStatus).toBe('saved');
    expect(closeRes.body.backupCreated.type).toBe('Day End');
    const nextDate = closeRes.body.nextBusinessDate as string;

    // Duplicate Day End must be rejected
    const dupClose = await request(app)
      .post('/api/day-end/close')
      .set('Authorization', `Bearer ${token}`)
      .send({ businessDate: bizDate });
    expect(dupClose.status).toBe(409);

    // 3. Scenario C: Closed date enforcement across all transaction types
    const closedAttempts = [
      request(app).post('/api/sales').set('Authorization', `Bearer ${token}`).send({
        mode: 'cash', saleType: 'Retail', date: bizDate, paymentAccountCode: '1000', tenderAmount: '250.00',
        items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '1', ratePerEnteredUnit: '250.00' }],
      }),
      request(app).post('/api/purchases').set('Authorization', `Bearer ${token}`).send({
        contactId: supId, supplierRef: 'CLOSED-P1', date: bizDate, paymentAccountCode: '1000', paidAmount: '0',
        items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '1', ratePerEnteredUnit: '100.00' }],
      }),
      request(app).post('/api/sales/returns').set('Authorization', `Bearer ${token}`).send({
        saleDocId: sale1Id, date: bizDate, reason: 'Defect', disposition: 'resellable',
        refundMode: 'credit_only', items: [{ lineIndex: 0, returnEntryQty: '1' }],
      }),
      request(app).post('/api/purchases/returns').set('Authorization', `Bearer ${token}`).send({
        purchaseDocId: pur1Id, returnDate: bizDate, reason: 'Damage',
        refundMode: 'credit_only', items: [{ lineIndex: 0, returnEntryQty: '1' }],
      }),
      request(app).post('/api/inventory/events').set('Authorization', `Bearer ${token}`).send({
        eventType: 'breakage', date: bizDate, productId: prodId, entryUnit: 'Piece', qty: '1', note: 'Broken',
      }),
      request(app).post('/api/payments/batch').set('Authorization', `Bearer ${token}`).send({
        routeKind: 'cashReceipt', date: bizDate, paymentAccountCode: '1000',
        rows: [{ targetId: custId, transactionType: 'sale', amount: '100.00' }],
      }),
      request(app).post('/api/payments/batch').set('Authorization', `Bearer ${token}`).send({
        routeKind: 'cashPayment', date: bizDate, paymentAccountCode: '1000',
        rows: [{ targetId: supId, transactionType: 'purchase', amount: '100.00' }],
      }),
      request(app).post('/api/payments/batch').set('Authorization', `Bearer ${token}`).send({
        routeKind: 'expenses', date: bizDate, paymentAccountCode: '1000',
        rows: [{ targetId: '6-001', transactionType: 'expense', amount: '50.00', narration: 'Snack' }],
      }),
      request(app).post('/api/payments/batch').set('Authorization', `Bearer ${token}`).send({
        routeKind: 'staffPay', date: bizDate, paymentAccountCode: '1000',
        rows: [{ targetId: empId, transactionType: 'staffAdvance', amount: '50.00' }],
      }),
      request(app).post('/api/payments/salary-accruals').set('Authorization', `Bearer ${token}`).send({
        employeeId: empId, date: bizDate, amount: '5000.00', note: 'Salary',
      }),
      request(app).post('/api/vouchers/transfer').set('Authorization', `Bearer ${token}`).send({
        date: bizDate, fromAccountCode: '1000', toAccountCode: '1010', amount: '100.00',
      }),
      request(app).post('/api/vouchers/capital-contribution').set('Authorization', `Bearer ${token}`).send({
        date: bizDate, accountCode: '1000', amount: '500.00', note: 'Capital',
      }),
      request(app).post('/api/vouchers').set('Authorization', `Bearer ${token}`).send({
        voucherType: 'JV', date: bizDate, narration: 'Closed JV',
        rows: [{ accountCode: '6-003', debit: '10.00', credit: '0' }, { accountCode: '1000', debit: '0', credit: '10.00' }],
      }),
    ];

    const results = await Promise.all(closedAttempts);
    expect(results.map((r, i) => ({ i, status: r.status, body: r.status === 409 ? undefined : r.body }))).toEqual(
      results.map((_, i) => ({ i, status: 409, body: undefined })),
    );

    // Legitimate transaction on next open business date works
    const nextSale = await request(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .send({
        mode: 'cash', saleType: 'Retail', date: nextDate, paymentAccountCode: '1000', tenderAmount: '250.00',
        items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '1', ratePerEnteredUnit: '250.00' }],
      });
    expect(nextSale.status).toBe(201);

    // Historical reports on closed date still work and match Scenario A
    const histBs = await request(app)
      .get(`/api/reports/balance-sheet?toDate=${bizDate}`)
      .set('Authorization', `Bearer ${token}`);
    expect(histBs.status).toBe(200);
    expect(histBs.body.totalAssetsPaisa).toBe(30200000);
    expect(histBs.body.isBalanced).toBe(true);
  });

  it('Scenario B: records Cash Shortage (-500) and Cash Excess (+250) with required reason and zero auto-journals', async () => {
    const token = await provisionOwnerAndLogin();
    const bsBefore = await request(app).get('/api/system/bootstrap');
    const bizDate = bsBefore.body.settings.businessDate as string;

    await buildScenarioA(token, bizDate);
    const jCountBefore = await prisma.journalEntry.count();

    // Missing reason with variance must fail
    const missingReason = await request(app)
      .post('/api/day-end/close')
      .set('Authorization', `Bearer ${token}`)
      .send({ businessDate: bizDate, actualCashPaisa: 18960000, createAutoBackup: false });
    expect(missingReason.status).toBe(400);

    // Shortage: 189,600 vs 190,100 -> -50,000 paisa (-500 PKR)
    const shortRes = await request(app)
      .post('/api/day-end/close')
      .set('Authorization', `Bearer ${token}`)
      .send({
        businessDate: bizDate,
        actualCashPaisa: 18960000,
        varianceReason: 'Shortage counted in drawer',
        createAutoBackup: false,
      });
    expect(shortRes.status).toBe(201);
    expect(shortRes.body.closedRecord.variancePaisa).toBe(-50000);

    // Next day Excess: 190,350 vs 190,100 -> +25,000 paisa (+250 PKR)
    const nextDate = shortRes.body.nextBusinessDate as string;
    const excessRes = await request(app)
      .post('/api/day-end/close')
      .set('Authorization', `Bearer ${token}`)
      .send({
        businessDate: nextDate,
        actualCashPaisa: 19035000,
        varianceReason: 'Excess coin/note found',
        createAutoBackup: false,
      });
    expect(excessRes.status).toBe(201);
    expect(excessRes.body.closedRecord.variancePaisa).toBe(25000);

    // No unauthorized journals were auto-created by cash variance
    const jCountAfter = await prisma.journalEntry.count();
    expect(jCountAfter).toBe(jCountBefore);
  });

  it('Scenario D, E, F, G, H: Backup under active writes, Restore round-trip, invalid/failure recovery, session invalidation, & security', async () => {
    const token = await provisionOwnerAndLogin();
    const bsInit = await request(app).get('/api/system/bootstrap');
    const bizDate = bsInit.body.settings.businessDate as string;

    // Set isolated test Company Profile + restricted cashier user
    await request(app)
      .put('/api/system/company')
      .set('Authorization', `Bearer ${token}`)
      .send({ businessName: 'B7 Crockery House', phone: '03009998877' });

    const cashierCreate = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${token}`)
      .send({
        displayName: 'Cashier',
        username: 'b7cashier',
        password: 'Password123!',
        confirmPassword: 'Password123!',
        active: true,
      });
    expect(cashierCreate.status).toBe(201);
    const cashierId = cashierCreate.body.user.id as string;
    await request(app)
      .put(`/api/permissions/${cashierId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ userId: cashierId, privileges: ['cashSale', 'dayEnd'] });
    const cashierToken = await loginUser('b7cashier', 'Password123!');

    const { prodId } = await buildScenarioA(token, bizDate);

    // Scenario E: Backup concurrently with an active sale
    const [bkpConc, saleConc] = await Promise.all([
      request(app).post('/api/backups').set('Authorization', `Bearer ${token}`).send({ type: 'Manual' }),
      request(app).post('/api/sales').set('Authorization', `Bearer ${token}`).send({
        mode: 'cash', saleType: 'Retail', date: bizDate, paymentAccountCode: '1000', tenderAmount: '250.00',
        items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '1', ratePerEnteredUnit: '250.00' }],
      }),
    ]);
    expect(bkpConc.status).toBe(201);
    expect(saleConc.status).toBe(201);

    // Create clean Backup A after Scenario A + 1 extra sale? Wait: let's test Scenario D with exact Scenario A state:
    // Actually let's validate Backup A (bkpConc) AND post a second sale + expense AFTER Backup A
    const backupAId = bkpConc.body.meta.id as string;
    const validateA = await request(app)
      .post('/api/backups/restore/validate')
      .set('Authorization', `Bearer ${token}`)
      .send({ backupId: backupAId });
    expect(validateA.status).toBe(200);
    expect(validateA.body.valid).toBe(true);

    // Security (Scenario G): Unauthorized cashier cannot create backup, download backup, or restore
    const unauthBkp = await request(app).post('/api/backups').set('Authorization', `Bearer ${cashierToken}`).send({ type: 'Manual' });
    expect(unauthBkp.status).toBe(403);
    const unauthRestore = await request(app)
      .post('/api/backups/restore')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ backupId: backupAId, confirmation: 'RESTORE' });
    expect(unauthRestore.status).toBe(403);

    // Post post-Backup A transaction (Cash expense 5000) so live DB diverges from Backup A
    await request(app)
      .post('/api/payments/batch')
      .set('Authorization', `Bearer ${token}`)
      .send({
        routeKind: 'expenses',
        date: bizDate,
        paymentAccountCode: '1000',
        rows: [{ targetId: '6-001', transactionType: 'expense', amount: '5000.00', narration: 'Post-backup' }],
      });
    const bsDiverged = await request(app).get('/api/reports/balance-sheet').set('Authorization', `Bearer ${token}`);
    const assetsDiverged = bsDiverged.body.totalAssetsPaisa as number;

    // Scenario F: Invalid candidates & failure recovery leave live DB intact
    const badTextBase64 = Buffer.from('NOT A SQLITE DATABASE', 'utf8').toString('base64');
    const rejText = await request(app)
      .post('/api/backups/restore/validate')
      .set('Authorization', `Bearer ${token}`)
      .send({ base64Db: badTextBase64 });
    expect(rejText.status).toBe(400);

    const rejBadConfirm = await request(app)
      .post('/api/backups/restore')
      .set('Authorization', `Bearer ${token}`)
      .send({ backupId: backupAId, confirmation: 'NOPE' });
    expect(rejBadConfirm.status).toBe(400);

    const simActivationFail = await request(app)
      .post('/api/backups/restore')
      .set('Authorization', `Bearer ${token}`)
      .send({ backupId: backupAId, confirmation: 'RESTORE', simulateFailureStage: 'activation' });
    expect(simActivationFail.status).toBe(409);

    const simPostValFail = await request(app)
      .post('/api/backups/restore')
      .set('Authorization', `Bearer ${token}`)
      .send({ backupId: backupAId, confirmation: 'RESTORE', simulateFailureStage: 'post_validation' });
    expect(simPostValFail.status).toBe(409);

    // Live DB must still have the diverged cash balance after failed restores
    const bsAfterFail = await request(app).get('/api/reports/balance-sheet').set('Authorization', `Bearer ${token}`);
    expect(bsAfterFail.body.totalAssetsPaisa).toBe(assetsDiverged);

    // Scenario D: Execute actual Restore of Backup A
    const restoreRes = await request(app)
      .post('/api/backups/restore')
      .set('Authorization', `Bearer ${token}`)
      .send({ backupId: backupAId, confirmation: 'RESTORE' });
    expect(restoreRes.status).toBe(200);
    expect(restoreRes.body.requiresReauth).toBe(true);

    // Pre-restore token MUST be invalidated (401)
    const staleTokenCheck = await request(app)
      .get('/api/reports/balance-sheet')
      .set('Authorization', `Bearer ${token}`);
    expect(staleTokenCheck.status).toBe(401);

    // Re-authenticate with restored owner credentials
    const freshToken = await loginUser('owner', 'OwnerPass123!');

    // Scenario H: Restored reporting & Company Profile
    const restoredBoot = await request(app).get('/api/system/bootstrap');
    expect(restoredBoot.body.settings.businessName).toBe('B7 Crockery House');

    const [restoredBs, restoredTb, restoredPnl] = await Promise.all([
      request(app).get('/api/reports/balance-sheet').set('Authorization', `Bearer ${freshToken}`),
      request(app).get('/api/reports/trial-balance').set('Authorization', `Bearer ${freshToken}`),
      request(app).get('/api/reports/profit-loss').set('Authorization', `Bearer ${freshToken}`),
    ]);
    expect(restoredBs.status).toBe(200);
    expect(restoredBs.body.isBalanced).toBe(true);
    expect(restoredBs.body.balanceDifferencePaisa).toBe(0);
    expect(restoredTb.body.isBalanced).toBe(true);
    expect(restoredPnl.status).toBe(200);
    // Post-backup 5,000 expense is absent!
    expect(restoredPnl.body.operatingExpensesPaisa).toBe(30000);

    // New transaction posts cleanly after restore without sequence collision
    const postRestoreSale = await request(app)
      .post('/api/sales')
      .set('Authorization', `Bearer ${freshToken}`)
      .send({
        mode: 'cash', saleType: 'Retail', date: bizDate, paymentAccountCode: '1000', tenderAmount: '250.00',
        items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '1', ratePerEnteredUnit: '250.00' }],
      });
    expect(postRestoreSale.status).toBe(201);
  });

  it('verifies concurrent Day End vs Sale serialization, backup download, preferences, and Day End history filters', async () => {
    const token = await provisionOwnerAndLogin();
    const bs = await request(app).get('/api/system/bootstrap');
    const bizDate = bs.body.settings.businessDate as string;

    const { prodId } = await buildScenarioA(token, bizDate);

    // Toggle auto-backup preferences
    const prefSet = await request(app)
      .put('/api/backups/preferences')
      .set('Authorization', `Bearer ${token}`)
      .send({ autoBackupEnabled: false });
    expect(prefSet.status).toBe(200);
    expect(prefSet.body.autoBackupEnabled).toBe(false);

    // Concurrent Day End close + Sale on the same date: serialized cleanly
    const [closeConc, saleConc] = await Promise.all([
      request(app)
        .post('/api/day-end/close')
        .set('Authorization', `Bearer ${token}`)
        .send({ businessDate: bizDate, createAutoBackup: true }),
      request(app)
        .post('/api/sales')
        .set('Authorization', `Bearer ${token}`)
        .send({
          mode: 'cash', saleType: 'Retail', date: bizDate, paymentAccountCode: '1000', tenderAmount: '250.00',
          items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '1', ratePerEnteredUnit: '250.00' }],
        }),
    ]);
    expect(closeConc.status).toBe(201);
    expect([201, 409]).toContain(saleConc.status);
    expect(closeConc.body.closedRecord.autoBackupStatus).toBe('skipped');

    // Day End history filter
    const histRes = await request(app)
      .get(`/api/day-end/history?fromDate=${bizDate}&toDate=${bizDate}`)
      .set('Authorization', `Bearer ${token}`);
    expect(histRes.status).toBe(200);
    expect(histRes.body.history).toHaveLength(1);

    // Manual backup + download + checksum header
    const bkpRes = await request(app)
      .post('/api/backups')
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'Manual' });
    expect(bkpRes.status).toBe(201);
    const dlRes = await request(app)
      .get(`/api/backups/${bkpRes.body.meta.id}/download`)
      .set('Authorization', `Bearer ${token}`);
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers['x-backup-checksum-sha256']).toBe(bkpRes.body.meta.checksum);
  });

  it('mirrors Manual and Automatic backups to configured external destination with matching SHA-256 and handles missing destination gracefully', async () => {
    const token = await provisionOwnerAndLogin();
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'isysware-ext-bkp-'));
    const extDir = path.join(tmpRoot, 'ext-drive');
    fs.mkdirSync(extDir, { recursive: true });
    const appConfigPath = path.join(tmpRoot, 'app-config.json');
    fs.writeFileSync(appConfigPath, JSON.stringify({ externalBackupDir: extDir }), 'utf8');

    const prevAppConfig = process.env.ERP_APP_CONFIG_PATH;
    process.env.ERP_APP_CONFIG_PATH = appConfigPath;
    try {
      const m1 = await request(app).post('/api/backups').set('Authorization', `Bearer ${token}`).send({ type: 'Manual' });
      expect(m1.status).toBe(201);
      expect(m1.body.meta.externalCopy.status).toBe('SUCCESS');
      expect(m1.body.meta.externalCopy.checksumMatched).toBe(true);
      expect(fs.existsSync(m1.body.meta.externalCopy.filePath)).toBe(true);

      const m2 = await request(app).post('/api/backups').set('Authorization', `Bearer ${token}`).send({ type: 'Automatic' });
      expect(m2.status).toBe(201);
      expect(m2.body.meta.externalCopy.status).toBe('SUCCESS');
      expect(m2.body.meta.fileName).not.toBe(m1.body.meta.fileName);

      // Missing/disconnected external destination: internal backup still succeeds, externalCopy reports FAILED
      fs.rmSync(extDir, { recursive: true, force: true });
      const m3 = await request(app).post('/api/backups').set('Authorization', `Bearer ${token}`).send({ type: 'Manual' });
      expect(m3.status).toBe(201);
      expect(m3.body.meta.status).toBe('SUCCESS');
      expect(m3.body.meta.externalCopy.status).toBe('FAILED');
      expect(m3.body.meta.externalCopy.error).toBeTruthy();
    } finally {
      if (prevAppConfig === undefined) delete process.env.ERP_APP_CONFIG_PATH;
      else process.env.ERP_APP_CONFIG_PATH = prevAppConfig;
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
