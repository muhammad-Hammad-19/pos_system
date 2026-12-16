import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  apiRequest,
  getSessionToken,
  onSessionExpired,
  resolveApiBaseUrl,
  setSessionToken,
} from '@/services/apiClient';
import { HttpErpService } from '@/services/httpErpService';

type FetchCall = { url: string; init: RequestInit };

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function headerOf(call: FetchCall, name: string): string | undefined {
  return (call.init.headers as Record<string, string> | undefined)?.[name];
}

describe('I1 HTTP ERP service (local backend adapter)', () => {
  const calls: FetchCall[] = [];
  let responder: (call: FetchCall) => Response | Promise<Response>;

  beforeEach(() => {
    calls.length = 0;
    setSessionToken(null);
    delete window.__ERP_API_BASE_URL__;
    responder = () => jsonResponse(200, {});
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        const call = { url: String(url), init };
        calls.push(call);
        return responder(call);
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setSessionToken(null);
  });

  it('only ever targets a loopback address', () => {
    expect(resolveApiBaseUrl()).toBe('http://127.0.0.1:4001');
    window.__ERP_API_BASE_URL__ = 'http://127.0.0.1:51234/';
    expect(resolveApiBaseUrl()).toBe('http://127.0.0.1:51234');
    window.__ERP_API_BASE_URL__ = 'https://erp.example.com';
    expect(resolveApiBaseUrl()).toBe('http://127.0.0.1:4001');
    window.__ERP_API_BASE_URL__ = 'http://192.168.1.20:4000';
    expect(resolveApiBaseUrl()).toBe('http://127.0.0.1:4001');
  });

  it('never retries a mutation after a network failure and reports an uncertain result', async () => {
    setSessionToken('tok');
    responder = () => {
      throw new TypeError('Failed to fetch');
    };
    const res = await apiRequest('/api/sales', {
      method: 'POST',
      body: { any: 'thing' },
      requestId: 'req-1',
    });
    expect(calls).toHaveLength(1);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('STORAGE_ERROR');
      expect(res.error.message).toBe('api.uncertainResult');
    }
    expect(headerOf(calls[0]!, 'X-Idempotency-Key')).toBe('req-1');
  });

  it('retries safe reads a bounded number of times, then reports the backend as unavailable', async () => {
    responder = () => {
      throw new TypeError('Failed to fetch');
    };
    const res = await apiRequest('/api/products');
    expect(calls).toHaveLength(3);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.message).toBe('api.backendUnavailable');
  });

  it('fails bootstrap when the backend is unreachable instead of falling back to any other data', async () => {
    responder = () => {
      throw new TypeError('Failed to fetch');
    };
    const res = await new HttpErpService().getBootstrapState();
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.message).toBe('api.backendUnavailable');
  });

  it('sends the bearer token and the caller idempotency key with a posting command', async () => {
    setSessionToken('tok-123');
    responder = () => jsonResponse(201, { replayed: false, journal: { id: 'j1' } });
    const res = await new HttpErpService().postAccountTransfer(
      { fromAccountCode: '1000', toAccountCode: '1010', amount: '10000', date: '2026-12-03', note: '' },
      { requestId: 'transfer-req-9' },
    );
    expect(res.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('http://127.0.0.1:4001/api/vouchers/transfer');
    expect(headerOf(calls[0]!, 'Authorization')).toBe('Bearer tok-123');
    expect(headerOf(calls[0]!, 'X-Idempotency-Key')).toBe('transfer-req-9');
    expect(calls[0]!.init.credentials).toBe('omit');
  });

  it('rejects invalid input locally without calling the backend', async () => {
    setSessionToken('tok');
    const res = await new HttpErpService().login({ username: '', password: '' });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('VALIDATION_ERROR');
    expect(calls).toHaveLength(0);
  });

  it('clears the session and notifies the app when the backend rejects the token', async () => {
    setSessionToken('expired-token');
    const seen: string[] = [];
    const off = onSessionExpired((key) => seen.push(key));
    responder = () => jsonResponse(401, { code: 'UNAUTHORIZED', message: 'auth.sessionExpired' });
    const res = await new HttpErpService().listProducts();
    off();
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('UNAUTHORIZED');
    expect(getSessionToken()).toBeNull();
    expect(seen).toEqual(['auth.sessionExpired']);
  });

  it('does not treat a wrong password as an expired session', async () => {
    const seen: string[] = [];
    const off = onSessionExpired((key) => seen.push(key));
    responder = () =>
      jsonResponse(401, { code: 'UNAUTHORIZED', message: 'login.invalidCredentials' });
    const res = await new HttpErpService().login({ username: 'someone', password: 'wrong-pass' });
    off();
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.message).toBe('login.invalidCredentials');
    expect(seen).toEqual([]);
  });

  it('never shows raw server internals or stack traces', async () => {
    setSessionToken('tok');
    responder = () =>
      jsonResponse(500, {
        code: 'INTERNAL_ERROR',
        message:
          'PrismaClientKnownRequestError: \nInvalid `prisma.tradeDocument.create()` invocation\n    at Object.<anonymous> (D:\\app\\src\\sales.service.ts:120:11)',
      });
    const res = await new HttpErpService().listAccounts();
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('INTERNAL_ERROR');
      expect(res.error.message).toBe('api.serverError');
    }
  });

  it('keeps field errors and conflict codes from the backend', async () => {
    setSessionToken('tok');
    responder = () =>
      jsonResponse(409, { code: 'CONFLICT', message: 'Duplicate request ID conflict' });
    const conflict = await apiRequest('/api/sales', { method: 'POST', body: {}, requestId: 'r' });
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) expect(conflict.error.code).toBe('CONFLICT');

    responder = () =>
      jsonResponse(400, {
        code: 'VALIDATION_ERROR',
        message: 'validation.invalidInput',
        fieldErrors: { name: 'master.nameRequired' },
      });
    const invalid = await apiRequest('/api/contacts', { method: 'POST', body: {}, requestId: 'r2' });
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.error.fieldErrors).toEqual({ name: 'master.nameRequired' });
  });

  it('maps backend list shapes onto the service contract', async () => {
    setSessionToken('tok');
    const svc = new HttpErpService();

    responder = () =>
      jsonResponse(200, {
        summary: [
          { productId: 'p1', onHandQty: '6', totalValuePaisa: 90000, lastPurchaseRate: '150' },
        ],
      });
    const stock = await svc.listProductStockSummaries();
    expect(stock.ok && stock.data).toEqual([
      { productId: 'p1', onHandQty: '6', stockValuePaisa: 90000, lastPurchaseRate: '150' },
    ]);

    responder = () =>
      jsonResponse(200, {
        sales: [
          { id: 's1', returns: [{ id: 'r1', lines: [{ disposition: 'damaged' }] }] },
          { id: 'oi1', isOtherIncome: true, returns: [] },
        ],
      });
    const sales = await svc.listTradeDocuments('sale', { includeOpening: true });
    expect(calls.at(-1)!.url).toBe('http://127.0.0.1:4001/api/sales?includeOpening=true');
    expect(sales.ok).toBe(true);
    if (sales.ok) {
      expect(sales.data.map((d) => d.id)).toEqual(['s1']);
      expect(sales.data[0]!.returns![0]!.disposition).toBe('damaged');
    }
  });

  it('refuses the demo-era bulk reset: the real database has no such operation', async () => {
    setSessionToken('tok');
    const res = await new HttpErpService().resetDemoWorkspace(
      { mode: 'all', confirmation: 'CLEAR' },
      { requestId: 'x' },
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.message).toBe('utilities.resetNotAvailable');
    expect(calls).toHaveLength(0);
  });

  it('drops the local token on sign-out even when the backend cannot be reached', async () => {
    setSessionToken('tok');
    responder = () => {
      throw new TypeError('Failed to fetch');
    };
    const res = await new HttpErpService().logout({ requestId: 'bye' });
    expect(res.ok).toBe(true);
    expect(getSessionToken()).toBeNull();
    expect(window.localStorage.getItem('isysware.erp.sessionToken')).toBeNull();
    expect(window.sessionStorage.getItem('isysware.erp.sessionToken')).toBeNull();
  });

  it('persists session token in localStorage and automatically applies X-Refreshed-Token', async () => {
    setSessionToken('initial-tok');
    expect(window.localStorage.getItem('isysware.erp.sessionToken')).toBe('initial-tok');

    responder = () =>
      new Response(JSON.stringify({ user: { userId: 'owner' } }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'X-Refreshed-Token': 'rotated-tok',
        },
      });

    const res = await apiRequest('/api/auth/me');
    expect(res.ok).toBe(true);
    expect(getSessionToken()).toBe('rotated-tok');
    expect(window.localStorage.getItem('isysware.erp.sessionToken')).toBe('rotated-tok');
  });
});
