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

describe('B2 Master Accounts, Units, Products, Bulk Import, COA, and RBAC', () => {
  beforeEach(async () => {
    await resetIsolatedTestDb();
  });

  afterAll(async () => {
    await disconnectPrisma();
  });

  it('handles Contacts: Pakistani phone normalization, C-001+ sequence, dual-role confirmation, and delete guard', async () => {
    const token = await provisionOwnerAndLogin();

    const createCust = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({
        roleView: 'customer',
        name: 'Al-Madina Crockery',
        nameUr: 'المدینہ کراکری',
        phone: '0300-1234567',
        address: 'Shah Alam Market, Lahore',
        email: 'almadina@example.com',
      });
    expect(createCust.status).toBe(201);
    expect(createCust.body.status).toBe('saved');
    expect(createCust.body.contact.code).toBe('C-001');
    expect(createCust.body.contact.normalizedPhone).toBe('03001234567');
    expect(createCust.body.contact.isCustomer).toBe(true);
    expect(createCust.body.contact.isSupplier).toBe(false);
    const contactId = createCust.body.contact.id as string;

    // Attempting to create a supplier with same phone prompts dual-role confirmation
    const needsConfirm = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({
        roleView: 'supplier',
        name: 'Al-Madina Crockery',
        nameUr: '',
        phone: '+92 300 1234567',
        address: '',
        email: '',
      });
    expect(needsConfirm.status).toBe(200);
    expect(needsConfirm.body.status).toBe('needs_dual_role_confirmation');
    expect(needsConfirm.body.existingContact.id).toBe(contactId);

    // Confirm dual-role upgrade: single canonical contact, no duplicate ID
    const upgraded = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({
        roleView: 'supplier',
        confirmDualRole: true,
        name: 'Al-Madina Crockery',
        nameUr: '',
        phone: '+92 300 1234567',
        address: '',
        email: '',
      });
    expect(upgraded.status).toBe(201);
    expect(upgraded.body.status).toBe('saved');
    expect(upgraded.body.contact.id).toBe(contactId);
    expect(upgraded.body.contact.isCustomer).toBe(true);
    expect(upgraded.body.contact.isSupplier).toBe(true);

    // Appears in customer, supplier, and party queries
    const [custList, supList, partyList] = await Promise.all([
      request(app).get('/api/contacts?roleView=customer').set('Authorization', `Bearer ${token}`),
      request(app).get('/api/contacts?roleView=supplier').set('Authorization', `Bearer ${token}`),
      request(app).get('/api/contacts?roleView=party').set('Authorization', `Bearer ${token}`),
    ]);
    expect(custList.body.contacts).toHaveLength(1);
    expect(supList.body.contacts).toHaveLength(1);
    expect(partyList.body.contacts).toHaveLength(1);

    // Delete unused contact succeeds
    const delUnused = await request(app)
      .delete(`/api/contacts/${contactId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(delUnused.status).toBe(200);
    expect(delUnused.body.ok).toBe(true);
  });

  it('handles Employees: EMP-001+ codes, salary config without auto-journals, and user linkage protection', async () => {
    const token = await provisionOwnerAndLogin();

    const empRes = await request(app)
      .post('/api/employees')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Bilal Ahmed',
        designation: 'Salesman',
        phone: '0321-7654321',
        email: 'bilal@store.local',
        address: 'Model Town',
        salary: '35000.00',
      });
    expect(empRes.status).toBe(201);
    expect(empRes.body.employee.code).toBe('EMP-001');
    expect(empRes.body.employee.salary).toBe('35000.00');
    const empId = empRes.body.employee.id as string;

    // Salary configuration must NOT create any journal entries
    const journalCount = await prisma.journalEntry.count();
    expect(journalCount).toBe(0);

    // Link an operator user to this employee
    const createOp = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${token}`)
      .send({
        displayName: 'Bilal User',
        username: 'bilal_op',
        password: 'OpPassword#123',
        confirmPassword: 'OpPassword#123',
        linkedEmployeeId: empId,
        active: true,
      });
    expect(createOp.status).toBe(201);

    // Linked employee cannot be deleted
    const delLinked = await request(app)
      .delete(`/api/employees/${empId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(delLinked.status).toBe(409);
  });

  it('handles Products (BT-101+, immutable unit, unique barcode, packRatios) and Unit disabling protection', async () => {
    const token = await provisionOwnerAndLogin();

    const unitsRes = await request(app)
      .get('/api/units')
      .set('Authorization', `Bearer ${token}`);
    expect(unitsRes.status).toBe(200);
    expect(unitsRes.body.settings.enabledUnits).toHaveLength(36);

    // Create first product -> BT-101
    const p1 = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Bone China Dinner Set 24pc',
        nameUr: 'ڈنر سیٹ 24 پیس',
        category: 'Dinnerware',
        measureCategory: 'Count',
        unit: 'Piece',
        minStock: '5',
        cost: '4500.00',
        wholesale: '5200.00',
        retail: '5800.00',
        packRatios: { Box: 6, Carton: 24 },
      });
    expect(p1.status).toBe(201);
    expect(p1.body.product.sku).toBe('BT-101');
    expect(p1.body.product.barcode).toBe('BT-101');
    expect(p1.body.product.packRatios).toEqual({ Box: 6, Carton: 24 });
    const p1Id = p1.body.product.id as string;

    // Creating a product must NOT auto-create stock or journals
    expect(await prisma.fifoLayer.count()).toBe(0);
    expect(await prisma.inventoryMovement.count()).toBe(0);
    expect(await prisma.journalEntry.count()).toBe(0);

    // Attempting to disable 'Piece' while active product uses it -> 409
    const disableUnit = await request(app)
      .put('/api/units')
      .set('Authorization', `Bearer ${token}`)
      .send({
        mode: 'selected',
        enabledUnits: ['Kg', 'Dozen'],
      });
    expect(disableUnit.status).toBe(409);

    // Attempting to change base unit on edit -> 409
    const changeUnit = await request(app)
      .put(`/api/products/${p1Id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Bone China Dinner Set 24pc',
        category: 'Dinnerware',
        measureCategory: 'Count',
        unit: 'Dozen',
        minStock: '5',
        cost: '4500.00',
        wholesale: '5200.00',
        retail: '5800.00',
      });
    expect(changeUnit.status).toBe(409);

    // Duplicate barcode rejected -> 409
    const dupBarcode = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Tea Cup Set',
        category: 'Cups',
        measureCategory: 'Count',
        unit: 'Dozen',
        barcode: 'BT-101',
        minStock: '2',
        cost: '1200.00',
        wholesale: '1500.00',
        retail: '1800.00',
      });
    expect(dupBarcode.status).toBe(409);
  });

  it('handles Atomic Bulk Import (rollback on error, opening stock FIFO/journal, and idempotency)', async () => {
    const token = await provisionOwnerAndLogin();

    // Atomic rollback: row 2 has invalid unit -> 0 products should be created
    const failedBatch = await request(app)
      .post('/api/products/bulk-import')
      .set('Authorization', `Bearer ${token}`)
      .send({
        openingDate: '2026-12-01',
        rows: [
          {
            rowNumber: 1,
            name: 'Glass Jug 1.5L',
            nameUr: '',
            category: 'Glassware',
            unit: 'Piece',
            openingQty: '10',
            minStock: '2',
            cost: '450.00',
            wholesale: '550.00',
            retail: '650.00',
          },
          {
            rowNumber: 2,
            name: 'Broken Unit Item',
            nameUr: '',
            category: 'Glassware',
            unit: 'InvalidUnit',
            openingQty: '5',
            minStock: '1',
            cost: '100.00',
            wholesale: '120.00',
            retail: '150.00',
          },
        ],
      });
    expect(failedBatch.status).toBe(400);
    expect(await prisma.product.count()).toBe(0);
    expect(await prisma.fifoLayer.count()).toBe(0);
    expect(await prisma.journalEntry.count()).toBe(0);

    // Valid batch with idempotency key
    const reqId = 'bulk-import-req-001';
    const okBatch = await request(app)
      .post('/api/products/bulk-import')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Request-Id', reqId)
      .send({
        openingDate: '2026-12-01',
        rows: [
          {
            rowNumber: 1,
            name: 'Glass Jug 1.5L',
            nameUr: '',
            category: 'Glassware',
            unit: 'Piece',
            openingQty: '10',
            minStock: '2',
            cost: '450.00',
            wholesale: '550.00',
            retail: '650.00',
          },
          {
            rowNumber: 2,
            name: 'Crystal Bowl',
            nameUr: '',
            category: 'Glassware',
            unit: 'Piece',
            openingQty: '0',
            minStock: '5',
            cost: '300.00',
            wholesale: '380.00',
            retail: '450.00',
          },
        ],
      });
    expect(okBatch.status).toBe(201);
    expect(okBatch.body.importedCount).toBe(2);
    expect(okBatch.body.products[0].sku).toBe('BT-101');
    expect(okBatch.body.products[1].sku).toBe('BT-102');

    // Replay same X-Request-Id -> no duplicate products
    const replayBatch = await request(app)
      .post('/api/products/bulk-import')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Request-Id', reqId)
      .send({
        openingDate: '2026-12-01',
        rows: [
          {
            rowNumber: 1,
            name: 'Glass Jug 1.5L',
            nameUr: '',
            category: 'Glassware',
            unit: 'Piece',
            openingQty: '10',
            minStock: '2',
            cost: '450.00',
            wholesale: '550.00',
            retail: '650.00',
          },
          {
            rowNumber: 2,
            name: 'Crystal Bowl',
            nameUr: '',
            category: 'Glassware',
            unit: 'Piece',
            openingQty: '0',
            minStock: '5',
            cost: '300.00',
            wholesale: '380.00',
            retail: '450.00',
          },
        ],
      });
    expect(replayBatch.status).toBe(201);
    expect(replayBatch.body.replayed).toBe(true);
    expect(await prisma.product.count()).toBe(2);
    expect(await prisma.fifoLayer.count()).toBe(1);
    expect(await prisma.journalEntry.count()).toBe(1);
  });

  it('handles Chart of Accounts protection and RBAC operator attribution', async () => {
    const ownerToken = await provisionOwnerAndLogin();

    const coaRes = await request(app)
      .get('/api/accounts')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(coaRes.status).toBe(200);
    expect(coaRes.body.accounts).toHaveLength(31);

    // Protected control account 1100 and system header 6000 cannot be edited
    const edit1100 = await request(app)
      .put('/api/accounts/1100')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        name: 'Hacked Receivables',
        type: 'Asset',
        subGroup: 'Current Assets',
        isCashBank: false,
        active: true,
      });
    expect(edit1100.status).toBe(403);

    const edit6000 = await request(app)
      .put('/api/accounts/6000')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        name: 'Modified Header',
        type: 'Expense',
        subGroup: 'Operating Expenses',
        isCashBank: false,
        active: true,
      });
    expect(edit6000.status).toBe(403);

    // Create new Expense account -> auto code 6-008
    const createExp = await request(app)
      .post('/api/accounts')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        name: 'Packaging Supplies',
        type: 'Expense',
        subGroup: 'Operating Expenses',
        isCashBank: false,
        active: true,
      });
    expect(createExp.status).toBe(201);
    expect(createExp.body.account.code).toBe('6-008');

    // Create operator with ONLY 'products' permission
    const createOp = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        displayName: 'Inventory Clerk',
        username: 'clerk1',
        password: 'OpPassword#123',
        confirmPassword: 'OpPassword#123',
        active: true,
      });
    const opId = createOp.body.user.id as string;
    const permRes = await request(app)
      .put(`/api/users/${opId}/privileges`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ privileges: ['products'] });
    expect(permRes.status).toBe(200);

    const opLogin = await request(app).post('/api/auth/login').send({
      username: 'clerk1',
      password: 'OpPassword#123',
    });
    const opToken = opLogin.body.token as string;

    // Operator denied COA creation -> 403
    const deniedCoa = await request(app)
      .post('/api/accounts')
      .set('Authorization', `Bearer ${opToken}`)
      .send({
        name: 'Unauthorized Account',
        type: 'Expense',
        subGroup: 'Operating Expenses',
        isCashBank: false,
        active: true,
      });
    expect(deniedCoa.status).toBe(403);

    // Operator creates product -> attributed to clerk1
    const opProduct = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${opToken}`)
      .send({
        name: 'Melamine Tray',
        category: 'Serving',
        measureCategory: 'Count',
        unit: 'Piece',
        minStock: '3',
        cost: '250.00',
        wholesale: '320.00',
        retail: '400.00',
      });
    expect(opProduct.status).toBe(201);
    const dbProduct = await prisma.product.findUnique({
      where: { id: opProduct.body.product.id },
    });
    expect(dbProduct?.createdByUserId).toBe(opId);
  });
});
