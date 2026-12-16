import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { ChildProcess } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { BackendManager } from './backendManager';
import { listKnownMigrations, prepareAndMigrateDatabase } from './dbLifecycle';
import { createDesktopLogger } from './logger';
import { APP_ORIGIN, ensureDataDirectories, loadOrCreateJwtSecret, resolveDataPaths, resolveWorkspaceRoot } from './paths';

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void> | void> = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function electronExe(appRoot: string): string {
  const exe = path.join(appRoot, 'node_modules', 'electron', 'dist', 'electron.exe');
  if (!fs.existsSync(exe)) throw new Error(`Electron binary not found at ${exe}`);
  return exe;
}

function portIsOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    socket.setTimeout(1000);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
    socket.once('timeout', () => {
      socket.destroy();
      resolve(false);
    });
  });
}

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

describe('E1 upgrade safety, crash reporting and port conflicts', () => {
  it('upgrades an older database with a verified safety backup and applies only the missing migration', async () => {
    const appRoot = resolveWorkspaceRoot(__dirname);
    const backendRoot = path.join(appRoot, 'backend');
    const exe = electronExe(appRoot);
    const paths = resolveDataPaths(makeTempDir('erp-e1-upgrade-'));
    ensureDataDirectories(paths, '1.0.0');
    const logger = createDesktopLogger(paths.logsDir);

    // An "older release": the same backend with the newest migration left out.
    const all = listKnownMigrations(path.join(backendRoot, 'prisma', 'migrations'));
    const newest = all[all.length - 1]!;
    const oldRoot = makeTempDir('erp-e1-oldrelease-');
    fs.mkdirSync(path.join(oldRoot, 'prisma', 'migrations'), { recursive: true });
    fs.copyFileSync(path.join(backendRoot, 'prisma', 'schema.prisma'), path.join(oldRoot, 'prisma', 'schema.prisma'));
    fs.copyFileSync(
      path.join(backendRoot, 'prisma', 'migrations', 'migration_lock.toml'),
      path.join(oldRoot, 'prisma', 'migrations', 'migration_lock.toml'),
    );
    for (const name of all.slice(0, -1)) {
      fs.cpSync(path.join(backendRoot, 'prisma', 'migrations', name), path.join(oldRoot, 'prisma', 'migrations', name), {
        recursive: true,
      });
    }
    fs.symlinkSync(path.join(backendRoot, 'node_modules'), path.join(oldRoot, 'node_modules'), 'junction');
    cleanups.push(() => fs.rmSync(path.join(oldRoot, 'node_modules'), { force: true }));

    const installedOld = await prepareAndMigrateDatabase({
      nodeExecPath: exe,
      backendRoot: oldRoot,
      databasePath: paths.databasePath,
      backupDir: paths.backupDir,
      logger,
    });
    expect(installedOld.isFreshInstall).toBe(true);
    expect(installedOld.appliedCount).toBe(all.length - 1);
    expect(fs.readdirSync(paths.backupDir)).toHaveLength(0);
    const sizeBeforeUpgrade = fs.statSync(paths.databasePath).size;

    // Launching the current release upgrades it.
    const upgraded = await prepareAndMigrateDatabase({
      nodeExecPath: exe,
      backendRoot,
      databasePath: paths.databasePath,
      backupDir: paths.backupDir,
      logger,
    });
    expect(upgraded.isFreshInstall).toBe(false);
    expect(upgraded.appliedCount).toBe(1);
    expect(upgraded.safetyBackupPath).not.toBeNull();
    const backup = fs.readFileSync(upgraded.safetyBackupPath!);
    expect(backup.subarray(0, 15).toString('latin1')).toBe('SQLite format 3');
    expect(backup.length).toBeGreaterThan(0);
    expect(backup.length).toBeLessThanOrEqual(sizeBeforeUpgrade);
    expect(path.dirname(upgraded.safetyBackupPath!)).toBe(paths.backupDir);

    // Next launch has nothing to do and takes no further backup.
    const again = await prepareAndMigrateDatabase({
      nodeExecPath: exe,
      backendRoot,
      databasePath: paths.databasePath,
      backupDir: paths.backupDir,
      logger,
    });
    expect(again.appliedCount).toBe(0);
    expect(again.safetyBackupPath).toBeNull();
    expect(fs.readdirSync(paths.backupDir)).toHaveLength(1);

    // The older release refuses the upgraded (newer) database and leaves it untouched.
    const upgradedBytes = fs.readFileSync(paths.databasePath);
    await expect(
      prepareAndMigrateDatabase({
        nodeExecPath: exe,
        backendRoot: oldRoot,
        databasePath: paths.databasePath,
        backupDir: paths.backupDir,
        logger,
      }),
    ).rejects.toThrow(new RegExp(`Unsupported future database schema.*${newest}`));
    expect(fs.readFileSync(paths.databasePath).equals(upgradedBytes)).toBe(true);
    expect(fs.readFileSync(logger.logFilePath, 'utf8')).toContain('pre-migration safety backup');
  }, 120_000);

  it('reports an unexpected backend exit and a port conflict, and leaves no process behind', async () => {
    const appRoot = resolveWorkspaceRoot(__dirname);
    const backendRoot = path.join(appRoot, 'backend');
    const exe = electronExe(appRoot);
    const paths = resolveDataPaths(makeTempDir('erp-e1-crash-'));
    ensureDataDirectories(paths, '1.0.0');
    const logger = createDesktopLogger(paths.logsDir);
    await prepareAndMigrateDatabase({
      nodeExecPath: exe,
      backendRoot,
      databasePath: paths.databasePath,
      backupDir: paths.backupDir,
      logger,
    });
    const common = {
      nodeExecPath: exe,
      backendRoot,
      databasePath: paths.databasePath,
      backupDir: paths.backupDir,
      jwtSecret: loadOrCreateJwtSecret(paths.runtimeKeyPath),
      desktopToken: crypto.randomBytes(24).toString('hex'),
      allowedOrigin: APP_ORIGIN,
      logger,
    };

    // Crash: the backend is killed from outside while the app is running.
    const backend = new BackendManager();
    cleanups.push(() => backend.stop());
    let reported: { code: number | null; signal: NodeJS.Signals | null } | null = null;
    const started = await backend.start({
      ...common,
      onUnexpectedExit: (code, signal) => {
        reported = { code, signal };
      },
    });
    expect(await portIsOpen(started.port)).toBe(true);
    const child = (backend as unknown as { child: ChildProcess | null }).child;
    expect(child).not.toBeNull();
    child!.kill('SIGKILL');
    for (let i = 0; i < 50 && reported === null; i++) {
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(reported).not.toBeNull();
    expect(await portIsOpen(started.port)).toBe(false);
    expect(fs.readFileSync(logger.logFilePath, 'utf8')).toContain('Local ERP backend exited unexpectedly');
    // The database file is still there for the next launch; nothing was deleted.
    expect(fs.existsSync(paths.databasePath)).toBe(true);

    // Port conflict: the chosen port is already taken by another program.
    const blockerSockets = new Set<net.Socket>();
    const blocker = net.createServer((socket) => {
      blockerSockets.add(socket);
      socket.on('close', () => blockerSockets.delete(socket));
      socket.on('error', () => undefined);
    });
    await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', resolve));
    cleanups.push(
      () =>
        new Promise<void>((resolve) => {
          for (const socket of blockerSockets) socket.destroy();
          blocker.close(() => resolve());
        }),
    );
    const takenPort = (blocker.address() as net.AddressInfo).port;
    const second = new BackendManager();
    cleanups.push(() => second.stop());
    await expect(second.start({ ...common, port: takenPort })).rejects.toThrow(
      /exited before becoming ready|Timed out waiting/,
    );
    expect((second as unknown as { child: ChildProcess | null }).child).toBeNull();

    // A normal start afterwards picks a free port and works.
    const third = new BackendManager();
    cleanups.push(() => third.stop());
    const ok = await third.start(common);
    expect(ok.port).not.toBe(takenPort);
    expect(await portIsOpen(ok.port)).toBe(true);
    await third.stop();
    expect(await portIsOpen(ok.port)).toBe(false);
  }, 120_000);
});
