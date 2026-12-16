import fs from 'node:fs';
import path from 'node:path';
import { connectWithRetry, disconnectPrisma, prisma } from '../../src/lib/prisma';

export function getTestDbPaths(): {
  workerDbPath: string;
  templateDbPath: string;
  devDbPath: string;
} {
  const workerDbPath = process.env.ERP_TEST_WORKER_DB!;
  const templateDbPath = process.env.ERP_TEST_TEMPLATE_DB!;
  const devDbPath = path.resolve(__dirname, '..', '..', 'prisma', 'erp.db');
  return { workerDbPath, templateDbPath, devDbPath };
}

async function retryOnFileLock(action: () => void, attempts = 20, delayMs = 100): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      action();
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (attempt >= attempts || (code !== 'EBUSY' && code !== 'EPERM' && code !== 'EACCES')) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

/**
 * Resets the isolated worker SQLite database back to a fresh migrated state
 * without ever touching the development database or triggering AuditLog delete triggers.
 */
export async function resetIsolatedTestDb(options?: { ensureInit?: boolean }): Promise<void> {
  const { workerDbPath, templateDbPath } = getTestDbPaths();

  await disconnectPrisma(prisma);
  // Windows can keep the SQLite files locked for a moment after the client disconnects.
  await retryOnFileLock(() => {
    fs.rmSync(`${workerDbPath}-wal`, { force: true });
    fs.rmSync(`${workerDbPath}-shm`, { force: true });
    fs.copyFileSync(templateDbPath, workerDbPath);
  });

  if (options?.ensureInit !== false) {
    await connectWithRetry(2, 50, prisma);
  } else {
    await prisma.$connect();
    await prisma.$queryRawUnsafe('PRAGMA journal_mode = WAL;');
    await prisma.$queryRawUnsafe('PRAGMA synchronous = FULL;');
    await prisma.$queryRawUnsafe('PRAGMA foreign_keys = ON;');
    await prisma.$queryRawUnsafe('PRAGMA busy_timeout = 5000;');
  }
}
