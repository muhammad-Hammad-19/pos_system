import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface BackupDestinationStatus {
  configuredPath: string | null;
  available: boolean;
  writable: boolean;
  reason?: string;
}

export function readAppConfig(appConfigPath: string): Record<string, unknown> {
  try {
    if (!fs.existsSync(appConfigPath)) {
      return {};
    }
    const raw = fs.readFileSync(appConfigPath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function writeAppConfig(appConfigPath: string, nextConfig: Record<string, unknown>): void {
  fs.mkdirSync(path.dirname(appConfigPath), { recursive: true });
  const tempPath = `${appConfigPath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(nextConfig, null, 2), { encoding: 'utf8' });
  fs.renameSync(tempPath, appConfigPath);
}

/**
 * Checks whether an existing directory is accessible and writable without creating
 * any nonexistent drive or folder.
 */
export function checkDirectoryWritable(dirPath: string): {
  available: boolean;
  writable: boolean;
  reason?: string;
} {
  try {
    if (!fs.existsSync(dirPath)) {
      return { available: false, writable: false, reason: 'Destination path does not exist or drive is disconnected.' };
    }
    const stat = fs.statSync(dirPath);
    if (!stat.isDirectory()) {
      return { available: false, writable: false, reason: 'Destination path is not a directory.' };
    }
    const probeName = `.isysware-probe-${process.pid}-${crypto.randomBytes(4).toString('hex')}.tmp`;
    const probePath = path.join(dirPath, probeName);
    fs.writeFileSync(probePath, 'ok', { encoding: 'utf8' });
    fs.rmSync(probePath, { force: true });
    return { available: true, writable: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Destination is not writable.';
    return { available: true, writable: false, reason: message };
  }
}

export function resolveOrInitExternalBackupDir(
  appConfigPath: string,
  defaultCandidateDir: string = 'D:\\',
): string | null {
  const config = readAppConfig(appConfigPath);
  if (Object.prototype.hasOwnProperty.call(config, 'externalBackupDir')) {
    const val = config.externalBackupDir;
    return typeof val === 'string' && val.trim().length > 0 ? val.trim() : null;
  }

  const probe = checkDirectoryWritable(defaultCandidateDir);
  if (probe.available && probe.writable) {
    writeAppConfig(appConfigPath, {
      ...config,
      externalBackupDir: defaultCandidateDir,
    });
    return defaultCandidateDir;
  }

  return null;
}

export function getBackupDestinationStatus(
  appConfigPath: string,
  defaultCandidateDir: string = 'D:\\',
): BackupDestinationStatus {
  const configuredPath = resolveOrInitExternalBackupDir(appConfigPath, defaultCandidateDir);
  if (!configuredPath) {
    return {
      configuredPath: null,
      available: false,
      writable: false,
      reason: 'No external backup destination configured.',
    };
  }
  const check = checkDirectoryWritable(configuredPath);
  return {
    configuredPath,
    available: check.available,
    writable: check.writable,
    ...(check.reason ? { reason: check.reason } : {}),
  };
}

export function saveBackupDestination(appConfigPath: string, chosenPath: string): BackupDestinationStatus {
  const normalized = path.resolve(chosenPath);
  const check = checkDirectoryWritable(normalized);
  const config = readAppConfig(appConfigPath);
  writeAppConfig(appConfigPath, {
    ...config,
    externalBackupDir: normalized,
  });
  return {
    configuredPath: normalized,
    available: check.available,
    writable: check.writable,
    ...(check.reason ? { reason: check.reason } : {}),
  };
}
