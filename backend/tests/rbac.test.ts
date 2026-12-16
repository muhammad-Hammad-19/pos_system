import request from 'supertest';
import { app } from '../src/app';
import { disconnectPrisma } from '../src/lib/prisma';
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

describe('Authorization, RBAC, protected owner safeguards, and session revocation', () => {
  beforeEach(async () => {
    await resetIsolatedTestDb();
  });

  afterAll(async () => {
    await disconnectPrisma();
  });

  it('enforces owner-only routes, operator route permissions, and blocks direct API bypasses', async () => {
    const ownerToken = await provisionOwnerAndLogin();

    // Owner creates operator
    const createOp = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        displayName: 'Counter Operator',
        username: 'op1',
        password: 'OpPassword#123',
        confirmPassword: 'OpPassword#123',
        active: true,
      });
    expect(createOp.status).toBe(201);
    const opId = createOp.body.user.id as string;

    // Operator logs in with zero privileges initially
    const opLogin = await request(app).post('/api/auth/login').send({
      username: 'op1',
      password: 'OpPassword#123',
    });
    expect(opLogin.status).toBe(200);
    const opToken = opLogin.body.token as string;

    // Operator denied admin-only endpoints
    const usersGet = await request(app)
      .get('/api/users')
      .set('Authorization', `Bearer ${opToken}`);
    expect(usersGet.status).toBe(403);

    const createAsOp = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${opToken}`)
      .send({
        displayName: 'Rogue User',
        username: 'rogue',
        password: 'Password#123',
        confirmPassword: 'Password#123',
      });
    expect(createAsOp.status).toBe(403);

    const privAsOp = await request(app)
      .put(`/api/users/${opId}/privileges`)
      .set('Authorization', `Bearer ${opToken}`)
      .send({ privileges: ['language'] });
    expect(privAsOp.status).toBe(403);

    const catalogAsOp = await request(app)
      .get('/api/permissions/catalog')
      .set('Authorization', `Bearer ${opToken}`);
    expect(catalogAsOp.status).toBe(403);

    // Operator denied unassigned route permissions
    const langDenied = await request(app)
      .put('/api/system/language')
      .set('Authorization', `Bearer ${opToken}`)
      .send({ language: 'ur', timezone: 'Asia/Karachi' });
    expect(langDenied.status).toBe(403);

    // Owner grants only 'language' to operator
    const grantRes = await request(app)
      .put(`/api/users/${opId}/privileges`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ privileges: ['language'] });
    expect(grantRes.status).toBe(200);
    expect(grantRes.body.user.privileges).toEqual(['language']);

    // Server-side route check reflects newly persisted DB privilege immediately
    const routeCheckAllowed = await request(app)
      .post('/api/auth/check-route')
      .set('Authorization', `Bearer ${opToken}`)
      .send({ routeId: 'language' });
    expect(routeCheckAllowed.status).toBe(200);
    expect(routeCheckAllowed.body.allowed).toBe(true);

    const routeCheckDenied = await request(app)
      .post('/api/auth/check-route')
      .set('Authorization', `Bearer ${opToken}`)
      .send({ routeId: 'company' });
    expect(routeCheckDenied.status).toBe(200);
    expect(routeCheckDenied.body.allowed).toBe(false);

    // Operator can now update language, but still cannot update company profile
    const langAllowed = await request(app)
      .put('/api/system/language')
      .set('Authorization', `Bearer ${opToken}`)
      .send({ language: 'ur', timezone: 'Asia/Karachi' });
    expect(langAllowed.status).toBe(200);
    expect(langAllowed.body.settings.language).toBe('ur');

    const companyDenied = await request(app)
      .put('/api/system/company')
      .set('Authorization', `Bearer ${opToken}`)
      .send({ businessName: 'Unauthorized Rename' });
    expect(companyDenied.status).toBe(403);

    // Owner succeeds on company profile
    const ownerCompany = await request(app)
      .put('/api/system/company')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ businessName: 'Authorized Trading House' });
    expect(ownerCompany.status).toBe(200);
    expect(ownerCompany.body.settings.businessName).toBe('Authorized Trading House');
  });

  it('prevents privilege escalation and protects owner account from modification or deactivation', async () => {
    const ownerToken = await provisionOwnerAndLogin();

    const createOp = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        displayName: 'Operator Two',
        username: 'op2',
        password: 'OpPassword#123',
        confirmPassword: 'OpPassword#123',
        active: true,
        isProtectedOwner: true, // Spoofed escalation field in payload must be ignored
      });
    expect(createOp.status).toBe(201);
    expect(createOp.body.user.isProtectedOwner).toBe(false);
    const opId = createOp.body.user.id as string;

    // Protected admin-only routes cannot be assigned even by owner
    for (const adminRoute of ['users', 'privileges', 'backup', 'reset27']) {
      const escalationAttempt = await request(app)
        .put(`/api/users/${opId}/privileges`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ privileges: [adminRoute] });
      expect(escalationAttempt.status).toBe(403);
    }

    // Cannot modify, deactivate, or alter owner account
    const editOwnerRes = await request(app)
      .put('/api/users/owner')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        displayName: 'Disabled Owner',
        username: 'owner',
        active: false,
      });
    expect(editOwnerRes.status).toBe(403);

    const ownerPrivRes = await request(app)
      .put('/api/users/owner/privileges')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ privileges: ['language'] });
    expect(ownerPrivRes.status).toBe(403);
  });

  it('immediately revokes active sessions when an operator is deactivated', async () => {
    const ownerToken = await provisionOwnerAndLogin();

    const createOp = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        displayName: 'Operator Three',
        username: 'op3',
        password: 'OpPassword#123',
        confirmPassword: 'OpPassword#123',
        active: true,
      });
    const opId = createOp.body.user.id as string;

    const opLogin = await request(app).post('/api/auth/login').send({
      username: 'op3',
      password: 'OpPassword#123',
    });
    const opToken = opLogin.body.token as string;

    // Works before deactivation
    const beforeMe = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${opToken}`);
    expect(beforeMe.status).toBe(200);

    // Deactivate operator
    const deactivate = await request(app)
      .put(`/api/users/${opId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        displayName: 'Operator Three',
        username: 'op3',
        active: false,
      });
    expect(deactivate.status).toBe(200);
    expect(deactivate.body.user.active).toBe(false);

    // Previously issued token is immediately rejected
    const afterMe = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${opToken}`);
    expect(afterMe.status).toBe(403);
    expect(afterMe.body.code).toBe('FORBIDDEN');
  });
});
