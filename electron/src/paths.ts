import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const APP_PROTOCOL = 'app';
export const APP_HOST = 'isysware-erp';
export const APP_ORIGIN = `${APP_PROTOCOL}://${APP_HOST}`;
export const APP_DISPLAY_NAME = 'iSysware Trading ERP';

export interface DesktopDataPaths {
  dataDir: string;
  databaseDir: string;
  databasePath: string;
  backupDir: string;
  assetsDir: string;
  logsDir: string;
  configDir: string;
  runtimeKeyPath: string;
  appConfigPath: string;
}

export function resolveWorkspaceRoot(startDir: string = __dirname): string {
  let current = path.resolve(startDir);
  for (let i = 0; i < 8; i++) {
    const hasFrontendDist = fs.existsSync(path.join(current, 'frontend', 'dist', 'index.html'));
    const hasBackendPkg = fs.existsSync(path.join(current, 'backend', 'package.json'));
    if (hasFrontendDist && hasBackendPkg) {
      return current;
    }
    if (
      fs.existsSync(path.join(current, 'frontend', 'package.json')) &&
      hasBackendPkg
    ) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return path.resolve(startDir, '..', '..');
}

export function resolveDataPaths(baseDataDir: string): DesktopDataPaths {
  const dataDir = path.resolve(baseDataDir);
  const databaseDir = path.join(dataDir, 'Database');
  const backupDir = path.join(dataDir, 'Backups');
  const assetsDir = path.join(dataDir, 'Assets');
  const logsDir = path.join(dataDir, 'Logs');
  const configDir = path.join(dataDir, 'config');
  return {
    dataDir,
    databaseDir,
    databasePath: path.join(databaseDir, 'trading_erp.sqlite'),
    backupDir,
    assetsDir,
    logsDir,
    configDir,
    runtimeKeyPath: path.join(configDir, 'runtime.key'),
    appConfigPath: path.join(configDir, 'app-config.json'),
  };
}

export function ensureDataDirectories(paths: DesktopDataPaths, appVersion: string): void {
  for (const dir of [
    paths.dataDir,
    paths.databaseDir,
    paths.backupDir,
    paths.assetsDir,
    paths.logsDir,
    paths.configDir,
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  if (!fs.existsSync(paths.appConfigPath)) {
    const config = {
      appName: APP_DISPLAY_NAME,
      appVersion,
      createdAt: new Date().toISOString(),
      databaseRelativePath: 'Database/trading_erp.sqlite',
      backupRelativePath: 'Backups',
    };
    fs.writeFileSync(paths.appConfigPath, JSON.stringify(config, null, 2), { encoding: 'utf8' });
  }
}

export function loadOrCreateJwtSecret(runtimeKeyPath: string): string {
  if (fs.existsSync(runtimeKeyPath)) {
    const existing = fs.readFileSync(runtimeKeyPath, 'utf8').trim();
    if (/^[a-f0-9]{64,}$/i.test(existing)) {
      return existing;
    }
  }
  const secret = crypto.randomBytes(32).toString('hex');
  fs.mkdirSync(path.dirname(runtimeKeyPath), { recursive: true });
  fs.writeFileSync(runtimeKeyPath, `${secret}\n`, { encoding: 'utf8', mode: 0o600 });
  return secret;
}

export function isPathProtected(
  candidatePath: string,
  paths: DesktopDataPaths,
  appRoot: string,
): boolean {
  const resolved = path.resolve(candidatePath).toLowerCase();
  const protectedFiles = [
    paths.databasePath,
    `${paths.databasePath}-wal`,
    `${paths.databasePath}-shm`,
    `${paths.databasePath}-journal`,
    paths.runtimeKeyPath,
    paths.appConfigPath,
  ].map((p) => path.resolve(p).toLowerCase());

  if (protectedFiles.includes(resolved)) {
    return true;
  }

  const normalizedAppRoot = path.resolve(appRoot).toLowerCase();
  if (
    resolved === normalizedAppRoot ||
    resolved.startsWith(normalizedAppRoot + path.sep)
  ) {
    // Allow writing outside app binaries/resources only; never allow overwriting app files.
    return true;
  }

  return false;
}
