import { defineConfig } from 'vitest/config';
import path from 'node:path';

/**
 * Integration run: the production HTTP service against the real compiled backend and a fresh
 * temporary SQLite database. No mock service is registered here (the unit setup file is not loaded).
 */
export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@shared': path.resolve(__dirname, '../shared/src'),
    },
  },
  test: {
    // Node environment: real network calls to the loopback backend (the test provides a tiny window shim).
    environment: 'node',
    include: ['src/integration/**/*.itest.ts'],
    globalSetup: ['./e2e/integrationBackend.setup.mjs'],
    globals: true,
    testTimeout: 120000,
    hookTimeout: 120000,
    fileParallelism: false,
  },
});
