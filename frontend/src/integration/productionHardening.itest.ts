import { describe, expect, it } from 'vitest';

/**
 * Checks against the compiled backend started in production mode (see e2e/integrationBackend.setup.mjs).
 * These need no signed-in user and change no data.
 */
const API = 'http://127.0.0.1:4031';

describe('QA: production-mode backend surface', () => {
  it('does not serve the interactive API documentation', async () => {
    for (const path of ['/docs', '/docs/', '/docs/swagger-ui.css']) {
      const res = await fetch(`${API}${path}`, { redirect: 'manual' });
      expect(res.status).toBe(404);
    }
    const root = (await (await fetch(`${API}/`)).json()) as Record<string, unknown>;
    expect(root.status).toBe('ok');
    expect(root.docs).toBeUndefined();
  });

  it('refuses business data, reports and backups without a session', async () => {
    for (const path of [
      '/api/accounts',
      '/api/sales',
      '/api/vouchers',
      '/api/reports/dashboard',
      '/api/reports/trial-balance',
      '/api/backups/history',
      '/api/users',
    ]) {
      const res = await fetch(`${API}${path}`);
      expect(res.status).toBe(401);
      const text = await res.text();
      expect(text).not.toMatch(/\.ts:\d+|\.js:\d+|node_modules|prisma\./i);
    }
  });

  it('answers errors without stack traces or file paths', async () => {
    const malformed = await fetch(`${API}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"username": ',
    });
    expect(malformed.status).toBe(400);
    const missing = await fetch(`${API}/api/does-not-exist`);
    expect(missing.status).toBe(404);
    for (const res of [malformed, missing]) {
      const text = await res.text();
      expect(text).not.toMatch(/at .*\(|\.js:\d+|node_modules|[A-Z]:\\/);
    }
  });

  it('does not grant browser access to a foreign web origin', async () => {
    const res = await fetch(`${API}/api/system/bootstrap`, { headers: { Origin: 'https://example.com' } });
    expect(res.headers.get('access-control-allow-origin')).not.toBe('https://example.com');
    expect(res.headers.get('access-control-allow-origin')).not.toBe('*');
  });
});
