import request from 'supertest';
import { app } from '../src/app';
import { disconnectPrisma } from '../src/lib/prisma';
import { resetIsolatedTestDb } from './helpers/testDb';

describe('GET /', () => {
  beforeAll(async () => {
    await resetIsolatedTestDb();
  });

  afterAll(async () => {
    await disconnectPrisma();
  });

  it('should return 200 confirming the server is running', async () => {
    const res = await request(app).get('/');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      status: 'ok',
      message: 'ERP Backend server is running',
      docs: '/docs',
      health: '/health',
    });
  });
});
