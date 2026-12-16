import type { ServiceError, ServiceErrorCode, ServiceResult } from '@shared/index';
import { getElectronDesktop } from '@/lib/desktopBridge';

/**
 * Centralized typed client for the local loopback ERP backend.
 *
 * - No business data is ever cached or persisted here; SQLite behind the backend is authoritative.
 * - Only the session token is kept in localStorage so active operators stay logged in across
 *   reloads/restarts until they explicitly log out or their sliding session expires.
 * - Mutations are never retried automatically: after an uncertain response the caller may resubmit
 *   with the SAME request id, which the backend replays idempotently instead of posting twice.
 */

declare global {
  interface Window {
    /** Optional runtime override injected by the desktop shell (process-scoped local API address). */
    __ERP_API_BASE_URL__?: string;
  }
}

const DEFAULT_API_BASE_URL = 'http://127.0.0.1:4001';
const TOKEN_STORAGE_KEY = 'isysware.erp.sessionToken';
const DEFAULT_TIMEOUT_MS = 30_000;
const SAFE_READ_RETRIES = 2;

const LOOPBACK_URL_PATTERN = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?$/;
const CLOUD_UAT_HTTPS_PATTERN = /^https:\/\/[a-zA-Z0-9.-]+(:\d{1,5})?$/;

export function resolveApiBaseUrl(): string {
  const desktop = getElectronDesktop();
  const fromDesktop = desktop ? desktop.getApiConfig().apiBaseUrl : undefined;
  const fromWindow = typeof window !== 'undefined' ? window.__ERP_API_BASE_URL__ : undefined;
  const env = (import.meta as { env?: { VITE_API_BASE_URL?: string; VITE_CLOUD_UAT_MODE?: string } }).env;
  const fromEnv = env?.VITE_API_BASE_URL;
  const isCloudUat = !desktop && env?.VITE_CLOUD_UAT_MODE === 'true';
  const candidate = (fromDesktop || fromWindow || fromEnv || DEFAULT_API_BASE_URL).trim().replace(/\/+$/, '');
  if (isCloudUat && fromEnv && candidate === fromEnv.trim().replace(/\/+$/, '') && CLOUD_UAT_HTTPS_PATTERN.test(candidate)) {
    return candidate;
  }
  // The ERP is a single-PC offline product: refuse anything that is not a loopback address.
  return LOOPBACK_URL_PATTERN.test(candidate) ? candidate : DEFAULT_API_BASE_URL;
}

let memoryToken: string | null = null;

export function getSessionToken(): string | null {
  if (memoryToken) return memoryToken;
  try {
    memoryToken = window.localStorage.getItem(TOKEN_STORAGE_KEY);
    if (!memoryToken) {
      memoryToken = window.sessionStorage.getItem(TOKEN_STORAGE_KEY);
      if (memoryToken) {
        window.localStorage.setItem(TOKEN_STORAGE_KEY, memoryToken);
      }
    }
  } catch {
    try {
      memoryToken = window.sessionStorage.getItem(TOKEN_STORAGE_KEY);
    } catch {
      memoryToken = null;
    }
  }
  return memoryToken;
}

export function setSessionToken(token: string | null): void {
  memoryToken = token;
  try {
    if (token) {
      window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
      window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    } else {
      window.localStorage.removeItem(TOKEN_STORAGE_KEY);
      window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    try {
      if (token) {
        window.sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
      } else {
        window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
      }
    } catch {
      // Storage unavailable: the in-memory token still works for this window.
    }
  }
}

type SessionExpiredListener = (messageKey: string) => void;
const sessionExpiredListeners = new Set<SessionExpiredListener>();

/** Notified when the backend rejects the current session (expired, revoked, user deactivated). */
export function onSessionExpired(listener: SessionExpiredListener): () => void {
  sessionExpiredListeners.add(listener);
  return () => sessionExpiredListeners.delete(listener);
}

export type QueryValue = string | number | boolean | undefined | null;

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  query?: Record<string, QueryValue>;
  body?: unknown;
  /** Idempotency key for mutating commands (the caller's CommandMeta.requestId). */
  requestId?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Public endpoints (bootstrap, setup, login) must not trigger session-expired handling. */
  anonymous?: boolean;
  /** Send the token but do not raise session-expired handling (used while signing out). */
  silentAuthFailure?: boolean;
}

const KNOWN_CODES: ReadonlySet<string> = new Set<ServiceErrorCode>([
  'VALIDATION_ERROR',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'STORAGE_ERROR',
  'INTERNAL_ERROR',
]);

function codeFromStatus(status: number): ServiceErrorCode {
  if (status === 400 || status === 422) return 'VALIDATION_ERROR';
  if (status === 401) return 'UNAUTHORIZED';
  if (status === 403 || status === 429) return 'FORBIDDEN';
  if (status === 404) return 'NOT_FOUND';
  if (status === 409) return 'CONFLICT';
  if (status === 503) return 'STORAGE_ERROR';
  return 'INTERNAL_ERROR';
}

function fail(code: ServiceErrorCode, message: string, fieldErrors?: Record<string, string>): {
  ok: false;
  error: ServiceError;
} {
  return { ok: false, error: fieldErrors ? { code, message, fieldErrors } : { code, message } };
}

function buildUrl(path: string, query?: Record<string, QueryValue>): string {
  const url = new URL(`${resolveApiBaseUrl()}${path}`);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null || value === '') continue;
      url.searchParams.set(key, String(value));
    }
  }
  return url.toString();
}

/** Never surface server internals: only short structured messages reach the UI. */
function sanitizeMessage(raw: unknown, status: number): string {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return status >= 500 ? 'api.serverError' : 'api.requestRejected';
  }
  const text = raw.trim();
  if (text.length > 240 || /\n\s+at\s|prisma|sqlite_|\.ts:\d+|\.js:\d+/i.test(text)) {
    return status >= 500 ? 'api.serverError' : 'api.requestRejected';
  }
  return text;
}

async function parseErrorResponse(response: Response): Promise<{ ok: false; error: ServiceError }> {
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  const record = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
  const rawCode = typeof record.code === 'string' ? record.code : '';
  const code: ServiceErrorCode = KNOWN_CODES.has(rawCode)
    ? (rawCode as ServiceErrorCode)
    : codeFromStatus(response.status);
  const fieldErrors =
    record.fieldErrors && typeof record.fieldErrors === 'object'
      ? (record.fieldErrors as Record<string, string>)
      : undefined;
  return fail(code, sanitizeMessage(record.message, response.status), fieldErrors);
}

async function performFetch(
  path: string,
  options: ApiRequestOptions,
  accept: string,
): Promise<{ response: Response } | { ok: false; error: ServiceError }> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = { Accept: accept };
  const desktop = getElectronDesktop();
  if (desktop) {
    headers['X-Desktop-Token'] = desktop.getApiConfig().desktopToken;
  }
  const token = getSessionToken();
  if (token && !options.anonymous) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.requestId) {
    headers['X-Idempotency-Key'] = options.requestId;
  }

  let serializedBody: string | undefined;
  if (options.body !== undefined) {
    try {
      serializedBody = JSON.stringify(options.body);
    } catch {
      return fail('VALIDATION_ERROR', 'api.requestRejected');
    }
  }

  const attempts = method === 'GET' ? SAFE_READ_RETRIES + 1 : 1;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    const onCallerAbort = () => controller.abort();
    options.signal?.addEventListener('abort', onCallerAbort, { once: true });
    try {
      const response = await fetch(buildUrl(path, options.query), {
        method,
        headers,
        body: serializedBody,
        signal: controller.signal,
        cache: 'no-store',
        credentials: 'omit',
      });
      return { response };
    } catch {
      if (options.signal?.aborted) {
        return fail('STORAGE_ERROR', 'api.requestCancelled');
      }
      if (attempt < attempts) {
        await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
        continue;
      }
      // Mutations: the outcome is unknown. The UI keeps the form so the user can resubmit
      // with the same request id; nothing is retried here with a fresh key.
      return fail('STORAGE_ERROR', method === 'GET' ? 'api.backendUnavailable' : 'api.uncertainResult');
    } finally {
      clearTimeout(timeout);
      options.signal?.removeEventListener('abort', onCallerAbort);
    }
  }
  return fail('STORAGE_ERROR', 'api.backendUnavailable');
}

function handleUnauthorized(error: ServiceError, options: ApiRequestOptions): void {
  if (options.anonymous || options.silentAuthFailure) return;
  if (!getSessionToken()) return;
  setSessionToken(null);
  for (const listener of sessionExpiredListeners) {
    listener(error.message);
  }
}

function applyRefreshedToken(response: Response, options: ApiRequestOptions): void {
  if (options.anonymous || options.silentAuthFailure) return;
  const refreshedToken = response.headers.get('X-Refreshed-Token');
  if (refreshedToken && refreshedToken.trim().length > 0) {
    setSessionToken(refreshedToken.trim());
  }
}

export async function apiRequest<T>(path: string, options: ApiRequestOptions = {}): Promise<ServiceResult<T>> {
  const fetched = await performFetch(path, options, 'application/json');
  if (!('response' in fetched)) return fetched;
  const { response } = fetched;

  if (!response.ok) {
    const failure = await parseErrorResponse(response);
    if (response.status === 401) handleUnauthorized(failure.error, options);
    return failure;
  }
  applyRefreshedToken(response, options);
  if (response.status === 204) {
    return { ok: true, data: undefined as T };
  }
  try {
    const data = (await response.json()) as T;
    return { ok: true, data };
  } catch {
    return fail('INTERNAL_ERROR', 'api.invalidResponse');
  }
}

export interface ApiBinaryPayload {
  blob: Blob;
  fileName: string;
}

export async function apiDownload(
  path: string,
  options: ApiRequestOptions = {},
): Promise<ServiceResult<ApiBinaryPayload>> {
  const fetched = await performFetch(path, options, '*/*');
  if (!('response' in fetched)) return fetched;
  const { response } = fetched;
  if (!response.ok) {
    const failure = await parseErrorResponse(response);
    if (response.status === 401) handleUnauthorized(failure.error, options);
    return failure;
  }
  applyRefreshedToken(response, options);
  try {
    const blob = await response.blob();
    const disposition = response.headers.get('Content-Disposition') ?? '';
    const match = /filename="?([^";]+)"?/i.exec(disposition);
    return { ok: true, data: { blob, fileName: match?.[1] ?? '' } };
  } catch {
    return fail('INTERNAL_ERROR', 'api.invalidResponse');
  }
}
