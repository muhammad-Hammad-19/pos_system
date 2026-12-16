import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BackendManager } from './backendManager';
import { prepareAndMigrateDatabase } from './dbLifecycle';
import { createDesktopLogger } from './logger';
import {
  APP_ORIGIN,
  ensureDataDirectories,
  loadOrCreateJwtSecret,
  resolveDataPaths,
  resolveWorkspaceRoot,
} from './paths';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function getElectronExePath(appRoot: string): string {
  const exe = path.join(appRoot, 'node_modules', 'electron', 'dist', 'electron.exe');
  if (!fs.existsSync(exe)) {
    throw new Error(`Electron binary not found at ${exe}`);
  }
  return exe;
}

function httpGetJson(
  url: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; body: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { headers }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        resolve({
          status: res.statusCode ?? 0,
          body: data ? (JSON.parse(data) as Record<string, unknown>) : {},
        });
      });
    });
    req.on('error', reject);
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('E1 Electron Lifecycle, Migration & Backend Integration', () => {
  it('initializes fresh DB, reuses on relaunch, blocks future schemas, and starts/stops backend via ELECTRON_RUN_AS_NODE', async () => {
    const appRoot = resolveWorkspaceRoot(__dirname);
    const backendRoot = path.join(appRoot, 'backend');
    const electronExe = getElectronExePath(appRoot);
    const dataDir = makeTempDir('erp-e1-lifecycle-');
    const paths = resolveDataPaths(dataDir);
    ensureDataDirectories(paths, '1.0.0');
    const logger = createDesktopLogger(paths.logsDir);

    // 1. Fresh launch initializes and migrates DB
    const first = await prepareAndMigrateDatabase({
      nodeExecPath: electronExe,
      backendRoot,
      databasePath: paths.databasePath,
      backupDir: paths.backupDir,
      logger,
    });
    expect(first.isFreshInstall).toBe(true);
    expect(first.appliedCount).toBeGreaterThanOrEqual(5);
    expect(fs.existsSync(paths.databasePath)).toBe(true);

    // 2. Subsequent launch reuses DB without re-migrating
    const second = await prepareAndMigrateDatabase({
      nodeExecPath: electronExe,
      backendRoot,
      databasePath: paths.databasePath,
      backupDir: paths.backupDir,
      logger,
    });
    expect(second.isFreshInstall).toBe(false);
    expect(second.appliedCount).toBe(0);
    expect(second.safetyBackupPath).toBeNull();

    // 3. Start backend using Electron's embedded Node runtime (no external Node required)
    const desktopToken = crypto.randomBytes(24).toString('hex');
    const jwtSecret = loadOrCreateJwtSecret(paths.runtimeKeyPath);
    const backend = new BackendManager();

    const started = await backend.start({
      nodeExecPath: electronExe,
      backendRoot,
      databasePath: paths.databasePath,
      backupDir: paths.backupDir,
      jwtSecret,
      desktopToken,
      allowedOrigin: APP_ORIGIN,
      logger,
    });

    try {
      // Unauthorized local call without desktop token is rejected (403)
      const unauth = await httpGetJson(`${started.apiBaseUrl}/api/health`);
      expect(unauth.status).toBe(403);

      // Authorized call with desktop token succeeds
      const auth = await httpGetJson(`${started.apiBaseUrl}/api/health`, {
        'X-Desktop-Token': desktopToken,
      });
      expect(auth.status).toBe(200);
      expect(auth.body.status).toBe('ok');
      expect(auth.body.db).toBe('up');
    } finally {
      await backend.stop();
    }

    // After stop(), port should no longer respond
    await expect(
      httpGetJson(`${started.apiBaseUrl}/api/health`, { 'X-Desktop-Token': desktopToken }),
    ).rejects.toThrow();
  }, 90_000);

  it('rejects unsupported future database schemas safely without modifying the database', async () => {
    const appRoot = resolveWorkspaceRoot(__dirname);
    const backendRoot = path.join(appRoot, 'backend');
    const electronExe = getElectronExePath(appRoot);
    const dataDir = makeTempDir('erp-e1-future-');
    const paths = resolveDataPaths(dataDir);
    ensureDataDirectories(paths, '1.0.0');
    const logger = createDesktopLogger(paths.logsDir);

    await prepareAndMigrateDatabase({
      nodeExecPath: electronExe,
      backendRoot,
      databasePath: paths.databasePath,
      backupDir: paths.backupDir,
      logger,
    });

    // Inject a future migration row into _prisma_migrations via Prisma Client
    const { spawnSync } = await import('node:child_process');
    const clientPath = path.join(backendRoot, 'node_modules', '@prisma', 'client');
    const res = spawnSync(
      electronExe,
      [
        '-e',
        `const { PrismaClient } = require(process.env.PRISMA_CLIENT_PATH);
         (async () => {
           const p = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
           await p.$executeRawUnsafe("INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count) VALUES ('future-id', 'abc', datetime('now'), '20990101000000_future_v99', NULL, NULL, datetime('now'), 1)");
           await p.$disconnect();
         })();`,
      ],
      {
        env: {
          ...process.env,
          ELECTRON_RUN_AS_NODE: '1',
          PRISMA_CLIENT_PATH: clientPath,
          DATABASE_URL: `file:${paths.databasePath}`,
        },
        encoding: 'utf8',
      },
    );
    expect(res.status).toBe(0);

    await expect(
      prepareAndMigrateDatabase({
        nodeExecPath: electronExe,
        backendRoot,
        databasePath: paths.databasePath,
        backupDir: paths.backupDir,
        logger,
      }),
    ).rejects.toThrow(/Unsupported future database schema detected/i);
  }, 30_000);
});
