import request from 'supertest';
import { app } from '../src/app';
import { disconnectPrisma, prisma } from '../src/lib/prisma';
import { resetIsolatedTestDb } from './helpers/testDb';

describe('Audit trail attribution, persistence, secret redaction, and immutability', () => {
  beforeEach(async () => {
    await resetIsolatedTestDb();
  });

  afterAll(async () => {
    await disconnectPrisma();
  });

  it('captures authenticated actor, excludes secrets, records denials, and blocks non-owner access', async () => {
    const ownerPass = 'SecretOwnerPass#2026';
    const opPass = 'SecretOperatorPass#99';

    await request(app).post('/api/auth/setup-owner').send({
      displayName: 'Audit Owner',
      username: 'owner',
      password: ownerPass,
      confirmPassword: ownerPass,
    });

    // Failed login recorded without exposing password
    await request(app).post('/api/auth/login').send({
      username: 'owner',
      password: 'WrongAuditPassword!',
    });

    const ownerLogin = await request(app).post('/api/auth/login').send({
      username: 'owner',
      password: ownerPass,
    });
    const ownerToken = ownerLogin.body.token as string;

    // Create operator
    const createOp = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        displayName: 'Cashier Audit',
        username: 'cashier_audit',
        password: opPass,
        confirmPassword: opPass,
      });
    const opId = createOp.body.user.id as string;

    await request(app)
      .put(`/api/users/${opId}/privileges`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ privileges: ['language'] });

    const opLogin = await request(app).post('/api/auth/login').send({
      username: 'cashier_audit',
      password: opPass,
    });
    const opToken = opLogin.body.token as string;

    // Operator attempts to spoof actorUserId in body while updating language
    const langRes = await request(app)
      .put('/api/system/language')
      .set('Authorization', `Bearer ${opToken}`)
      .send({
        language: 'ur',
        timezone: 'Asia/Karachi',
        actorUserId: 'owner', // Spoof attempt must be ignored
        actorName: 'Fake Admin',
      });
    expect(langRes.status).toBe(200);

    // Operator attempts unauthorized audit read -> rejected & audited
    const opAuditDenied = await request(app)
      .get('/api/audit')
      .set('Authorization', `Bearer ${opToken}`);
    expect(opAuditDenied.status).toBe(403);

    // Unauthenticated audit read -> 401
    const anonAudit = await request(app).get('/api/audit');
    expect(anonAudit.status).toBe(401);

    // Owner inspects audit logs
    const auditRes = await request(app)
      .get('/api/audit?limit=100')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(auditRes.status).toBe(200);
    expect(auditRes.body.total).toBeGreaterThanOrEqual(6);

    const items = auditRes.body.items as Array<{
      id: string;
      action: string;
      outcome: string;
      actorUserId: string | null;
      actorUsername: string;
      after?: { language?: string };
    }>;

    // Verify server-side actor attribution on SETTINGS_LANGUAGE_UPDATED
    const langAudit = items.find((i) => i.action === 'SETTINGS_LANGUAGE_UPDATED');
    expect(langAudit).toBeDefined();
    expect(langAudit?.actorUserId).toBe(opId);
    expect(langAudit?.actorUsername).toBe('cashier_audit');
    expect(langAudit?.after?.language).toBe('ur');

    // Verify failed login and denied authorization records exist
    expect(
      items.some((i) => i.action === 'AUTH_LOGIN_FAILED' && i.outcome === 'FAILURE'),
    ).toBe(true);
    expect(items.some((i) => i.action === 'AUTHZ_DENIED' && i.outcome === 'DENIED')).toBe(true);

    // Verify zero secrets, password hashes, or tokens appear anywhere in raw AuditLog table
    const rawLogs = await prisma.auditLog.findMany();
    const serialized = JSON.stringify(rawLogs);
    expect(serialized).not.toContain(ownerPass);
    expect(serialized).not.toContain(opPass);
    expect(serialized).not.toContain('WrongAuditPassword!');
    expect(serialized).not.toContain('scrypt$');
    expect(serialized).not.toContain(ownerToken);
    expect(serialized).not.toContain(opToken);

    // Verify SQLite append-only immutability triggers block updates and deletes
    const sampleLog = rawLogs[0]!;
    await expect(
      prisma.auditLog.update({
        where: { id: sampleLog.id },
        data: { outcome: 'TAMPERED' },
      }),
    ).rejects.toThrow();

    await expect(
      prisma.auditLog.delete({
        where: { id: sampleLog.id },
      }),
    ).rejects.toThrow();
  });
});
