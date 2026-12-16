import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { DesktopLogger } from './logger';

export interface DbMigrationResult {
  isFreshInstall: boolean;
  appliedCount: number;
  safetyBackupPath: string | null;
}

export function listKnownMigrations(migrationsDir: string): string[] {
  if (!fs.existsSync(migrationsDir)) {
    throw new Error(`Prisma migrations directory not found: ${migrationsDir}`);
  }
  return fs
    .readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(migrationsDir, entry.name, 'migration.sql')))
    .map((entry) => entry.name)
    .sort();
}

function runNodeScript(
  nodeExecPath: string,
  args: string[],
  env: Record<string, string | undefined>,
  cwd: string,
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(nodeExecPath, args, {
      cwd,
      env: {
        ...process.env,
        ...env,
        ELECTRON_RUN_AS_NODE: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}

function sqliteFileUrl(dbPath: string): string {
  return `file:${path.resolve(dbPath)}?connection_limit=1&socket_timeout=30`;
}

async function runPrismaInspectScript(params: {
  nodeExecPath: string;
  backendRoot: string;
  databasePath: string;
  script: string;
  extraEnv?: Record<string, string>;
}): Promise<string> {
  const clientPath = path.join(params.backendRoot, 'node_modules', '@prisma', 'client');
  if (!fs.existsSync(clientPath)) {
    throw new Error(`Prisma Client not found at ${clientPath}`);
  }
  const result = await runNodeScript(
    params.nodeExecPath,
    ['-e', params.script],
    {
      DATABASE_URL: sqliteFileUrl(params.databasePath),
      PRISMA_CLIENT_PATH: clientPath,
      ...params.extraEnv,
    },
    params.backendRoot,
  );
  if (result.code !== 0) {
    throw new Error(result.stderr.trim() || result.stdout.trim() || `Database inspection failed (exit ${result.code})`);
  }
  return result.stdout.trim();
}

export async function prepareAndMigrateDatabase(params: {
  nodeExecPath: string;
  backendRoot: string;
  databasePath: string;
  backupDir: string;
  logger: DesktopLogger;
}): Promise<DbMigrationResult> {
  const { nodeExecPath, backendRoot, databasePath, backupDir, logger } = params;
  const schemaPath = path.join(backendRoot, 'prisma', 'schema.prisma');
  const migrationsDir = path.join(backendRoot, 'prisma', 'migrations');
  const prismaCliPath = path.join(backendRoot, 'node_modules', 'prisma', 'build', 'index.js');

  if (!fs.existsSync(schemaPath)) {
    throw new Error(`Prisma schema not found: ${schemaPath}`);
  }
  if (!fs.existsSync(prismaCliPath)) {
    throw new Error(`Prisma CLI not found: ${prismaCliPath}`);
  }

  const knownMigrations = listKnownMigrations(migrationsDir);
  const dbExisted = fs.existsSync(databasePath) && fs.statSync(databasePath).size > 0;
  let safetyBackupPath: string | null = null;
  let pendingMigrations = knownMigrations;

  if (!dbExisted) {
    const clientSeedPath = path.join(backendRoot, 'prisma', 'client-seed.sqlite');
    if (fs.existsSync(clientSeedPath)) {
      fs.mkdirSync(path.dirname(databasePath), { recursive: true });
      fs.copyFileSync(clientSeedPath, databasePath);
      const todayIso = new Date().toLocaleDateString('en-CA');
      const setDateScript = `
        const { PrismaClient } = require(process.env.PRISMA_CLIENT_PATH);
        (async () => {
          const prisma = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
          try {
            await prisma.workspaceConfig.updateMany({ data: { businessDate: ${JSON.stringify(todayIso)} } });
          } finally {
            await prisma.$disconnect();
          }
        })().catch((e) => { console.error(e.message || String(e)); process.exit(1); });
      `;
      await runPrismaInspectScript({
        nodeExecPath,
        backendRoot,
        databasePath,
        script: setDateScript,
      });
      const deploySeedRes = await runNodeScript(
        nodeExecPath,
        [prismaCliPath, 'migrate', 'deploy', '--schema', schemaPath],
        {
          DATABASE_URL: sqliteFileUrl(databasePath),
          PRISMA_HIDE_UPDATE_MESSAGE: '1',
          CHECKPOINT_DISABLE: '1',
        },
        backendRoot,
      );
      if (deploySeedRes.code !== 0) {
        throw new Error(
          `Prisma migrate deploy on seeded DB failed (exit ${deploySeedRes.code}): ${deploySeedRes.stderr || deploySeedRes.stdout}`,
        );
      }
      logger.info('Initialized fresh client database from preconfigured seed', { businessDate: todayIso });
      return {
        isFreshInstall: true,
        appliedCount: knownMigrations.length,
        safetyBackupPath: null,
      };
    }
  }

  if (dbExisted) {
    // Inspect existing schema compatibility before touching the database.
    const inspectScript = `
      const { PrismaClient } = require(process.env.PRISMA_CLIENT_PATH);
      (async () => {
        const prisma = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
        try {
          const tables = await prisma.$queryRawUnsafe("SELECT name FROM sqlite_master WHERE type='table'");
          const hasMigrationsTable = tables.some((t) => t.name === '_prisma_migrations');
          let applied = [];
          if (hasMigrationsTable) {
            applied = await prisma.$queryRawUnsafe("SELECT migration_name, finished_at, rolled_back_at FROM _prisma_migrations");
          }
          console.log(JSON.stringify({ tableCount: tables.length, hasMigrationsTable, applied }));
        } finally {
          await prisma.$disconnect();
        }
      })().catch((e) => { console.error(e.message || String(e)); process.exit(1); });
    `;
    const raw = await runPrismaInspectScript({
      nodeExecPath,
      backendRoot,
      databasePath,
      script: inspectScript,
    });
    const info = JSON.parse(raw) as {
      tableCount: number;
      hasMigrationsTable: boolean;
      applied: Array<{ migration_name: string; finished_at: string | null; rolled_back_at: string | null }>;
    };

    const knownSet = new Set(knownMigrations);
    const futureMigrations = info.applied
      .map((m) => m.migration_name)
      .filter((name) => !knownSet.has(name));
    if (futureMigrations.length > 0) {
      throw new Error(
        `Unsupported future database schema detected (${futureMigrations.join(', ')}). Update the application before opening this database.`,
      );
    }

    const incomplete = info.applied.filter((m) => !m.finished_at && !m.rolled_back_at);
    if (incomplete.length > 0) {
      throw new Error(
        `Interrupted migration detected (${incomplete.map((m) => m.migration_name).join(', ')}). Restore from a verified backup before continuing.`,
      );
    }

    const appliedNames = new Set(info.applied.filter((m) => m.finished_at).map((m) => m.migration_name));
    pendingMigrations = knownMigrations.filter((name) => !appliedNames.has(name));

    if (pendingMigrations.length > 0 && info.tableCount > 0) {
      fs.mkdirSync(backupDir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      safetyBackupPath = path.join(backupDir, `pre-migration-${stamp}.db`);

      const backupScript = `
        const { PrismaClient } = require(process.env.PRISMA_CLIENT_PATH);
        (async () => {
          const prisma = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
          try {
            // The path travels through the environment: embedding a Windows path in this script text
            // would have its backslashes read as escape characters.
            const target = String(process.env.BACKUP_PATH).split("'").join("''");
            await prisma.$executeRawUnsafe("VACUUM INTO '" + target + "'");
          } finally {
            await prisma.$disconnect();
          }
          const backupUrl = 'file:' + process.env.BACKUP_PATH + '?connection_limit=1';
          const checkClient = new PrismaClient({ datasources: { db: { url: backupUrl } } });
          try {
            const ic = await checkClient.$queryRawUnsafe("PRAGMA integrity_check;");
            const fk = await checkClient.$queryRawUnsafe("PRAGMA foreign_key_check;");
            if (!ic[0] || ic[0].integrity_check !== 'ok') throw new Error('Safety backup integrity_check failed');
            if (fk.length > 0) throw new Error('Safety backup foreign_key_check failed');
          } finally {
            await checkClient.$disconnect();
          }
        })().catch((e) => { console.error(e.message || String(e)); process.exit(1); });
      `;
      await runPrismaInspectScript({
        nodeExecPath,
        backendRoot,
        databasePath,
        script: backupScript,
        extraEnv: { BACKUP_PATH: safetyBackupPath },
      });
      logger.info('Created and verified pre-migration safety backup', { safetyBackupPath });
    }
  }

  if (pendingMigrations.length > 0 || !dbExisted) {
    logger.info('Applying Prisma migrations', {
      isFreshInstall: !dbExisted,
      pendingCount: pendingMigrations.length,
    });
    const deployRes = await runNodeScript(
      nodeExecPath,
      [prismaCliPath, 'migrate', 'deploy', '--schema', schemaPath],
      {
        DATABASE_URL: sqliteFileUrl(databasePath),
        PRISMA_HIDE_UPDATE_MESSAGE: '1',
        CHECKPOINT_DISABLE: '1',
      },
      backendRoot,
    );
    if (deployRes.code !== 0) {
      logger.error('Prisma migrate deploy failed', {
        code: deployRes.code,
        stderr: deployRes.stderr.slice(0, 1000),
      });
      throw new Error(
        `Database migration failed. ${safetyBackupPath ? `A pre-migration safety backup was saved at: ${safetyBackupPath}` : ''}`,
      );
    }
  }

  // Post-migration integrity verification
  const verifyScript = `
    const { PrismaClient } = require(process.env.PRISMA_CLIENT_PATH);
    (async () => {
      const prisma = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
      try {
        const ic = await prisma.$queryRawUnsafe("PRAGMA integrity_check;");
        const fk = await prisma.$queryRawUnsafe("PRAGMA foreign_key_check;");
        if (!ic[0] || ic[0].integrity_check !== 'ok') throw new Error('Database integrity_check failed');
        if (fk.length > 0) throw new Error('Database foreign_key_check failed');
      } finally {
        await prisma.$disconnect();
      }
    })().catch((e) => { console.error(e.message || String(e)); process.exit(1); });
  `;
  await runPrismaInspectScript({
    nodeExecPath,
    backendRoot,
    databasePath,
    script: verifyScript,
  });

  logger.info('Database migration and integrity verification passed', {
    isFreshInstall: !dbExisted,
    appliedCount: pendingMigrations.length,
  });

  return {
    isFreshInstall: !dbExisted,
    appliedCount: pendingMigrations.length,
    safetyBackupPath,
  };
}
