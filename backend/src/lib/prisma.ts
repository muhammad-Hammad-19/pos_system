import { PrismaClient } from '@prisma/client';
import { env, resolveSqliteDatabaseUrl } from '../config/env';
import { ALL_UNITS, DEFAULT_COA, DEFAULT_TIMEZONE, type AccountType } from '../shared';
import { logger } from './logger';

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
};

export function createPrismaClient(databaseUrl: string = env.RESOLVED_DATABASE_URL): PrismaClient {
  return new PrismaClient({
    datasources: {
      db: {
        url: resolveSqliteDatabaseUrl(databaseUrl),
      },
    },
  });
}

export const prisma: PrismaClient =
  globalForPrisma.prisma ?? createPrismaClient(env.RESOLVED_DATABASE_URL);

if (env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function getLocalIsoDate(timezone: string = DEFAULT_TIMEZONE): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(new Date());
}

/**
 * Configures SQLite PRAGMA settings for concurrency (WAL),
 * crash durability (synchronous = FULL), referential integrity (foreign_keys),
 * and lock contention (busy_timeout).
 */
export async function configureSqlitePragmas(client: PrismaClient = prisma): Promise<void> {
  await client.$queryRawUnsafe('PRAGMA journal_mode = WAL;');
  await client.$queryRawUnsafe('PRAGMA synchronous = FULL;');
  await client.$queryRawUnsafe('PRAGMA foreign_keys = ON;');
  await client.$queryRawUnsafe('PRAGMA busy_timeout = 5000;');
}

function getNormalBalance(type: AccountType): 'Debit' | 'Credit' {
  return type === 'Asset' || type === 'COGS' || type === 'Expense' ? 'Debit' : 'Credit';
}

const INITIAL_SEQUENCES: ReadonlyArray<{ key: string; currentValue: number }> = [
  { key: 'contact', currentValue: 0 },
  { key: 'employee', currentValue: 0 },
  { key: 'product_sku', currentValue: 100 }, // First product SKU = BT-101
  { key: 'doc', currentValue: 0 },
  { key: 'journal', currentValue: 0 },
  { key: 'return', currentValue: 0 },
  { key: 'settlement', currentValue: 0 },
  { key: 'salary_accrual', currentValue: 0 },
  { key: 'expense', currentValue: 0 },
];

/**
 * Ensures clean neutral system configuration rows, the 31 approved tax-free
 * DEFAULT_COA accounts, default UnitSetting, and initial sequence counters exist
 * without seeding any mock business data or sample user accounts.
 */
export async function ensureSystemInitialized(client: PrismaClient = prisma): Promise<void> {
  const [ws, unit, coaCount] = await Promise.all([
    client.workspaceConfig.findUnique({ where: { id: 'ws_default' }, select: { id: true } }),
    client.unitSetting.findUnique({ where: { id: 'unit_settings_default' }, select: { id: true } }),
    client.chartAccount.count(),
  ]);
  if (ws && unit && coaCount >= DEFAULT_COA.length) {
    return;
  }

  const today = getLocalIsoDate(DEFAULT_TIMEZONE);

  await client.$transaction(async (tx) => {
    await tx.workspaceConfig.upsert({
      where: { id: 'ws_default' },
      update: {},
      create: {
        id: 'ws_default',
        schemaVersion: 1,
        businessName: 'iSysware Trading ERP',
        businessNameUr: '',
        address: '',
        addressUr: '',
        phone: '',
        email: '',
        logoDataUrl: '',
        language: 'en',
        timezone: DEFAULT_TIMEZONE,
        printWidthMm: 80,
        currencyCode: 'PKR',
        businessDate: today,
        isOwnerInitialized: false,
      },
    });

    await tx.unitSetting.upsert({
      where: { id: 'unit_settings_default' },
      update: {},
      create: {
        id: 'unit_settings_default',
        mode: 'all',
        enabledUnitsJson: JSON.stringify(ALL_UNITS),
      },
    });

    for (const acc of DEFAULT_COA) {
      const parentCode = /^6-\d{3}$/.test(acc.code) ? '6000' : null;
      const isPostable = acc.code !== '6000';
      await tx.chartAccount.upsert({
        where: { code: acc.code },
        update: {},
        create: {
          code: acc.code,
          name: acc.name,
          nameUr: '',
          type: acc.type,
          subGroup: acc.subGroup,
          normalBalance: getNormalBalance(acc.type),
          parentCode,
          isCashBank: acc.isCashBank,
          isProtectedControl: acc.isProtectedControl,
          isPostable,
          active: true,
        },
      });
    }

    for (const seq of INITIAL_SEQUENCES) {
      await tx.sequenceCounter.upsert({
        where: { key: seq.key },
        update: {},
        create: {
          key: seq.key,
          currentValue: seq.currentValue,
        },
      });
    }

    await tx.systemMetadata.upsert({
      where: { key: 'b1_foundation_version' },
      update: {},
      create: { key: 'b1_foundation_version', value: '1.0' },
    });

    await tx.systemMetadata.upsert({
      where: { key: 'd1_schema_version' },
      update: {},
      create: { key: 'd1_schema_version', value: '1.0' },
    });

    await tx.systemMetadata.upsert({
      where: { key: 'zero_mock_data_policy' },
      update: {},
      create: { key: 'zero_mock_data_policy', value: 'enforced' },
    });
  });
}

/**
 * Connects to SQLite with retry logic, applies recommended PRAGMAs,
 * and initializes neutral system metadata if absent.
 */
export async function connectWithRetry(
  maxAttempts = 10,
  delayMs = 2000,
  client: PrismaClient = prisma,
): Promise<void> {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await client.$connect();
      await configureSqlitePragmas(client);
      await client.$queryRaw`SELECT 1`;
      await ensureSystemInitialized(client);
      logger.info({ attempt }, 'Connected to SQLite database');
      return;
    } catch (err) {
      logger.warn(
        { attempt, maxAttempts, err: err instanceof Error ? err.message : String(err) },
        'SQLite database connection attempt failed',
      );
      if (attempt === maxAttempts) {
        logger.error(
          'Could not connect to SQLite database after maximum attempts. Please check DATABASE_URL and directory write permissions.',
        );
        throw err;
      }
      await sleep(delayMs);
    }
  }
}

export async function checkDatabaseHealth(
  client: PrismaClient = prisma,
): Promise<{ dbUp: boolean; initialized: boolean }> {
  await client.$queryRaw`SELECT 1`;
  const ownerCount = await client.user.count({
    where: { isProtectedOwner: true, active: true },
  });
  return {
    dbUp: true,
    initialized: ownerCount > 0,
  };
}

export async function disconnectPrisma(client: PrismaClient = prisma): Promise<void> {
  await client.$disconnect();
}
