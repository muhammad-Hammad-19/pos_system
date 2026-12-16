import crypto from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app';
import { disconnectPrisma } from '../src/lib/prisma';

describe('E1 Local API Security (Desktop Token & Narrowed CORS)', () => {
  const desktopToken = crypto.randomBytes(24).toString('hex');
  const app = createApp({
    desktopToken,
    allowedOrigin: 'app://isysware-erp',
  });

  it('blocks anonymous local requests and owner setup without X-Desktop-Token', async () => {
    const resBootstrap = await request(app).get('/api/system/bootstrap');
    expect(resBootstrap.status).toBe(403);
    expect(resBootstrap.body.code).toBe('FORBIDDEN');

    const resSetup = await request(app)
      .post('/api/auth/setup-owner')
      .send({ username: 'attacker', displayName: 'Attacker', password: 'Password123!' });
    expect(resSetup.status).toBe(403);
  });

  it('blocks requests with an invalid X-Desktop-Token', async () => {
    const res = await request(app)
      .get('/api/health')
      .set('X-Desktop-Token', 'wrong-token-value');
    expect(res.status).toBe(403);
  });

  it('rejects untrusted web origins via CORS', async () => {
    const res = await request(app)
      .get('/api/health')
      .set('Origin', 'http://localhost:9999')
      .set('X-Desktop-Token', desktopToken);
    expect(res.status).toBe(403);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('allows requests from the Electron app:// origin with the valid process-scoped token', async () => {
    const res = await request(app)
      .get('/api/health')
      .set('Origin', 'app://isysware-erp')
      .set('X-Desktop-Token', desktopToken);
    expect(res.status).not.toBe(403);
    expect(res.headers['access-control-allow-origin']).toBe('app://isysware-erp');
  });

  afterAll(async () => {
    await disconnectPrisma();
  });
});
