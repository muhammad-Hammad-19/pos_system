import request from 'supertest';
import { app, createApp } from '../src/app';
import { signAccessToken } from '../src/common/security/jwt';
import { verifyPassword } from '../src/common/security/password';
import { disconnectPrisma, prisma } from '../src/lib/prisma';
import { resetIsolatedTestDb } from './helpers/testDb';

describe('Authentication, first-run owner setup, and session lifecycle', () => {
  beforeEach(async () => {
    await resetIsolatedTestDb();
  });

  afterAll(async () => {
    await disconnectPrisma();
  });

  it('reports uninitialized setup status before owner provisioning and initializes owner securely', async () => {
    const statusBefore = await request(app).get('/api/auth/setup-status');
    expect(statusBefore.status).toBe(200);
    expect(statusBefore.body).toEqual({
      initialized: false,
      requiresOwnerSetup: true,
    });

    const weakPassRes = await request(app).post('/api/auth/setup-owner').send({
      displayName: 'Store Owner',
      username: 'owner',
      password: '123',
      confirmPassword: '123',
    });
    expect(weakPassRes.status).toBe(400);
    expect(weakPassRes.body.code).toBe('VALIDATION_ERROR');

    const setupRes = await request(app).post('/api/auth/setup-owner').send({
      displayName: 'Junaid Owner',
      username: 'owner',
      password: 'StrongOwnerPassword#2026',
      confirmPassword: 'StrongOwnerPassword#2026',
    });
    expect(setupRes.status).toBe(201);
    expect(setupRes.body.initialized).toBe(true);
    expect(setupRes.body.user).toMatchObject({
      id: 'owner',
      username: 'owner',
      displayName: 'Junaid Owner',
      isProtectedOwner: true,
      active: true,
    });
    expect(setupRes.body.user.passwordHash).toBeUndefined();

    const dbUser = await prisma.user.findUniqueOrThrow({ where: { id: 'owner' } });
    expect(dbUser.passwordHash).toMatch(/^scrypt\$16384\$8\$1\$/);
    expect(dbUser.passwordHash).not.toContain('StrongOwnerPassword#2026');
    expect(await verifyPassword('StrongOwnerPassword#2026', dbUser.passwordHash)).toBe(true);

    const statusAfter = await request(app).get('/api/auth/setup-status');
    expect(statusAfter.status).toBe(200);
    expect(statusAfter.body).toEqual({
      initialized: true,
      requiresOwnerSetup: false,
    });

    const dupSetupRes = await request(app).post('/api/auth/setup-owner').send({
      displayName: 'Attacker Owner',
      username: 'owner2',
      password: 'AttackerPassword#2026',
      confirmPassword: 'AttackerPassword#2026',
    });
    expect(dupSetupRes.status).toBe(409);
    expect(dupSetupRes.body.code).toBe('CONFLICT');
  });

  it('protects against concurrent first-run owner provisioning race conditions', async () => {
    const [resA, resB] = await Promise.all([
      request(app).post('/api/auth/setup-owner').send({
        displayName: 'Owner One',
        username: 'owner',
        password: 'FirstOwnerPassword#1',
        confirmPassword: 'FirstOwnerPassword#1',
      }),
      request(app).post('/api/auth/setup-owner').send({
        displayName: 'Owner Two',
        username: 'owner_b',
        password: 'SecondOwnerPassword#2',
        confirmPassword: 'SecondOwnerPassword#2',
      }),
    ]);

    const statuses = [resA.status, resB.status].sort();
    expect(statuses).toEqual([201, 409]);

    const owners = await prisma.user.findMany({ where: { isProtectedOwner: true } });
    expect(owners).toHaveLength(1);
  });

  it('authenticates valid user, rejects bad password/unknown/inactive user, verifies tokens, and invalidates logout sessions', async () => {
    await request(app).post('/api/auth/setup-owner').send({
      displayName: 'Store Owner',
      username: 'owner',
      password: 'OwnerPass#2026',
      confirmPassword: 'OwnerPass#2026',
    });

    const wrongPass = await request(app).post('/api/auth/login').send({
      username: 'owner',
      password: 'WrongPassword!',
    });
    expect(wrongPass.status).toBe(401);
    expect(wrongPass.body.code).toBe('UNAUTHORIZED');

    const unknownUser = await request(app).post('/api/auth/login').send({
      username: 'ghost_user',
      password: 'SomePassword#1',
    });
    expect(unknownUser.status).toBe(401);
    expect(unknownUser.body.code).toBe('UNAUTHORIZED');

    const loginRes = await request(app).post('/api/auth/login').send({
      username: 'owner',
      password: 'OwnerPass#2026',
    });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.token).toEqual(expect.any(String));
    expect(loginRes.body.user.username).toBe('owner');
    expect(loginRes.body.user.isProtectedOwner).toBe(true);

    const token = loginRes.body.token as string;
    const sessionId = loginRes.body.sessionId as string;

    // Missing token
    const missingTokenRes = await request(app).get('/api/auth/me');
    expect(missingTokenRes.status).toBe(401);

    // Invalid token
    const invalidTokenRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', 'Bearer invalid.jwt.token');
    expect(invalidTokenRes.status).toBe(401);

    // Expired token
    const expiredToken = signAccessToken(
      { sub: 'owner', jti: sessionId, tv: 1, username: 'owner' },
      '-10s',
    );
    const expiredRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${expiredToken}`);
    expect(expiredRes.status).toBe(401);

    // Valid token succeeds
    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.username).toBe('owner');

    // Logout revokes session
    const logoutRes = await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${token}`);
    expect(logoutRes.status).toBe(200);

    const afterLogoutRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token}`);
    expect(afterLogoutRes.status).toBe(401);

    // Create inactive operator and reject login
    await request(app)
      .post('/api/users')
      .set(
        'Authorization',
        `Bearer ${(
          await request(app).post('/api/auth/login').send({
            username: 'owner',
            password: 'OwnerPass#2026',
          })
        ).body.token}`,
      )
      .send({
        displayName: 'Inactive Staff',
        username: 'inactive_op',
        password: 'OperatorPass#1',
        confirmPassword: 'OperatorPass#1',
        active: false,
      });

    const inactiveLogin = await request(app).post('/api/auth/login').send({
      username: 'inactive_op',
      password: 'OperatorPass#1',
    });
    expect(inactiveLogin.status).toBe(403);
    expect(inactiveLogin.body.code).toBe('FORBIDDEN');
  });

  it('enforces login rate limiting after configured maximum attempts', async () => {
    const rateLimitedApp = createApp({
      loginRateLimitWindowMs: 60_000,
      loginRateLimitMax: 3,
    });

    for (let i = 0; i < 3; i++) {
      const attempt = await request(rateLimitedApp).post('/api/auth/login').send({
        username: 'nobody',
        password: 'wrongpassword',
      });
      expect(attempt.status).toBe(401);
    }

    const blocked = await request(rateLimitedApp).post('/api/auth/login').send({
      username: 'nobody',
      password: 'wrongpassword',
    });
    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe('RATE_LIMITED');
  });

  it('supports sliding token renewal, explicit /api/auth/refresh, max session cap, and logout revocation', async () => {
    await request(app).post('/api/auth/setup-owner').send({
      displayName: 'Store Owner',
      username: 'owner',
      password: 'OwnerPass#2026',
      confirmPassword: 'OwnerPass#2026',
    });

    const loginRes = await request(app).post('/api/auth/login').send({
      username: 'owner',
      password: 'OwnerPass#2026',
    });
    expect(loginRes.status).toBe(200);
    const token1 = loginRes.body.token as string;
    const sessionId = loginRes.body.sessionId as string;

    // Move expiresAt into the second half of the 8h window (2h remaining < 4h threshold)
    const twoHoursFromNow = new Date(Date.now() + 2 * 60 * 60 * 1000);
    await prisma.authSession.update({
      where: { id: sessionId },
      data: { expiresAt: twoHoursFromNow },
    });

    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token1}`);
    expect(meRes.status).toBe(200);
    const refreshedFromHeader = meRes.headers['x-refreshed-token'] as string | undefined;
    expect(refreshedFromHeader).toBeTruthy();
    expect(new Date(meRes.body.expiresAt).getTime()).toBeGreaterThan(twoHoursFromNow.getTime());

    // Explicit /api/auth/refresh issues a fresh active token
    const refreshRes = await request(app)
      .post('/api/auth/refresh')
      .set('Authorization', `Bearer ${refreshedFromHeader!}`);
    expect(refreshRes.status).toBe(200);
    expect(refreshRes.body.token).toEqual(expect.any(String));
    expect(refreshRes.body.sessionId).toBe(sessionId);

    // Explicit logout revokes session so neither old nor refreshed tokens work
    const logoutRes = await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${refreshRes.body.token}`);
    expect(logoutRes.status).toBe(200);

    const reuseOld = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token1}`);
    expect(reuseOld.status).toBe(401);

    const reuseRefreshed = await request(app)
      .post('/api/auth/refresh')
      .set('Authorization', `Bearer ${refreshRes.body.token}`);
    expect(reuseRefreshed.status).toBe(401);

    // Absolute SESSION_MAX_AGE cap rejects sessions older than max age even if expiresAt is future
    const login2 = await request(app).post('/api/auth/login').send({
      username: 'owner',
      password: 'OwnerPass#2026',
    });
    expect(login2.status).toBe(200);
    await prisma.authSession.update({
      where: { id: login2.body.sessionId },
      data: { createdAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000) },
    });
    const overMaxAge = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${login2.body.token}`);
    expect(overMaxAge.status).toBe(401);
  });
});
