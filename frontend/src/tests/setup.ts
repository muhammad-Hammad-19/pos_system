import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach, vi } from 'vitest';
import { clearMemoryDemoFallback } from '@/mocks/demoDb';
import '@/lib/i18n';

// Component tests run against the isolated in-memory test double. The production
// `@/services/erpService` module only ever constructs the HTTP adapter for the local backend.
vi.mock('@/services/erpService', async () => {
  const { MockErpService } = await import('@/mocks/mockErpService');
  return { erpService: new MockErpService() };
});

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

if (typeof window !== 'undefined') {
  try {
    if (!window.localStorage || typeof window.localStorage.clear !== 'function') {
      Object.defineProperty(window, 'localStorage', {
        value: createMemoryStorage(),
        configurable: true,
        writable: true,
      });
    }
  } catch {
    Object.defineProperty(window, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    });
  }
}

configure({ asyncUtilTimeout: 10000 });

afterEach(() => {
  cleanup();
  window.localStorage?.clear?.();
  sessionStorage.clear();
  clearMemoryDemoFallback();
});
