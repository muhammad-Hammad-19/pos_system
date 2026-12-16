import request from 'supertest';
import { app } from '../src/app';
import { disconnectPrisma } from '../src/lib/prisma';
import { resetIsolatedTestDb } from './helpers/testDb';

describe('Health endpoints', () => {
  beforeAll(async () => {
    await resetIsolatedTestDb();
  });

  afterAll(async () => {
    await disconnectPrisma();
  });

  it('GET /api/health should return 200 with status ok, db up, initialized flag, version, environment, and timestamp', async () => {
    const res = await request(app).get('/api/health');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      status: 'ok',
      db: 'up',
      initialized: false,
      version: expect.any(String),
      environment: 'test',
      timestamp: expect.any(String),
    });
  });

  it('GET /health should remain compatible and return 200', async () => {
    const res = await request(app).get('/health');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      status: 'ok',
      db: 'up',
      initialized: false,
      version: expect.any(String),
      environment: 'test',
      timestamp: expect.any(String),
    });
  });
});
