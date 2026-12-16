import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { app } from '../src/app';
import {
  allocateNextSequence,
  assertOpenBusinessDate,
  executeIdempotentCommand,
  runInTransaction,
} from '../src/common/transactions/transactionManager';
import { createPrismaClient, disconnectPrisma, prisma } from '../src/lib/prisma';
import { getTestDbPaths, resetIsolatedTestDb } from './helpers/testDb';

describe('SQLite integrity, transactions, idempotency, migrations, and isolation', () => {
  beforeEach(async () => {
    await resetIsolatedTestDb();
  });

  afterAll(async () => {
    await disconnectPrisma();
  });

  it('uses an isolated temporary SQLite database and never targets development erp.db', () => {
    const { workerDbPath, devDbPath } = getTestDbPaths();
    expect(path.resolve(workerDbPath)).not.toBe(path.resolve(devDbPath));
    expect(process.env.NODE_ENV).toBe('test');
    expect(process.env.DATABASE_URL).toContain(workerDbPath);
  });

  it('enforces SQLite foreign keys and unique constraints', async () => {
    await expect(
      prisma.userPermission.create({
        data: {
          userId: 'non_existent_user_id',
          routeId: 'language',
        },
      }),
    ).rejects.toThrow();

    await request(app).post('/api/auth/setup-owner').send({
      displayName: 'Owner',
      username: 'owner',
      password: 'OwnerPass#2026',
      confirmPassword: 'OwnerPass#2026',
    });

    await expect(
      prisma.user.create({
        data: {
          username: 'owner',
          displayName: 'Duplicate',
          passwordHash: 'hash',
          isProtectedOwner: false,
        },
      }),
    ).rejects.toThrow();
  });

  it('rolls back entire transaction atomically when an operation fails mid-way', async () => {
    await expect(
      runInTransaction(async (tx) => {
        await allocateNextSequence(tx, 'test_doc', 'DOC');
        await tx.systemMetadata.create({
          data: { key: 'rollback_probe', value: 'should_not_exist' },
        });
        throw new Error('Simulated mid-transaction failure');
      }),
    ).rejects.toThrow('Simulated mid-transaction failure');

    const seqRow = await prisma.sequenceCounter.findUnique({ where: { key: 'test_doc' } });
    const metaRow = await prisma.systemMetadata.findUnique({ where: { key: 'rollback_probe' } });
    expect(seqRow).toBeNull();
    expect(metaRow).toBeNull();
  });

  it('replays matching idempotent requests and rejects conflicting payloads with 409', async () => {
    let executions = 0;

    const first = await executeIdempotentCommand<{ ref: string }>({
      requestId: 'req-idem-001',
      operation: 'seq.test',
      payload: { kind: 'sale', amount: 1500 },
      statusCode: 201,
      handler: async (tx) => {
        executions += 1;
        const seq = await allocateNextSequence(tx, 'idem_seq', 'INV');
        return { ref: seq.ref };
      },
    });
    expect(first.replayed).toBe(false);
    expect(first.statusCode).toBe(201);
    expect(first.data).toEqual({ ref: 'INV-0001' });

    const replay = await executeIdempotentCommand<{ ref: string }>({
      requestId: 'req-idem-001',
      operation: 'seq.test',
      payload: { amount: 1500, kind: 'sale' }, // Different key order, same canonical payload
      statusCode: 201,
      handler: async () => {
        executions += 1;
        return { ref: 'SHOULD_NOT_RUN' };
      },
    });
    expect(replay.replayed).toBe(true);
    expect(replay.data).toEqual({ ref: 'INV-0001' });
    expect(executions).toBe(1);

    await expect(
      executeIdempotentCommand({
        requestId: 'req-idem-001',
        operation: 'seq.test',
        payload: { kind: 'sale', amount: 2500 },
        handler: async () => ({ ref: 'INV-0002' }),
      }),
    ).rejects.toThrow(/conflict/i);
  });

  it('validates business dates against open workspace businessDate', async () => {
    const config = await prisma.workspaceConfig.findUniqueOrThrow({
      where: { id: 'ws_default' },
    });

    await runInTransaction(async (tx) => {
      await assertOpenBusinessDate(tx, config.businessDate);
    });

    await expect(
      runInTransaction(async (tx) => {
        await assertOpenBusinessDate(tx, '2099-12-31');
      }),
    ).rejects.toThrow(/futureDateNotAllowed/);

    await expect(
      runInTransaction(async (tx) => {
        await assertOpenBusinessDate(tx, '2026-02-31');
      }),
    ).rejects.toThrow(/invalidDate/);
  });

  it('deploys Prisma SQLite migrations cleanly onto a brand new database and passes PRAGMA integrity_check', async () => {
    const freshDir = fs.mkdtempSync(path.join(os.tmpdir(), 'erp_fresh_migrate_'));
    const freshDbPath = path.join(freshDir, 'fresh_deploy.db');
    const backendRoot = path.resolve(__dirname, '..');
    const prismaCli = path.join(backendRoot, 'node_modules', 'prisma', 'build', 'index.js');

    try {
      execFileSync(process.execPath, [prismaCli, 'migrate', 'deploy'], {
        cwd: backendRoot,
        env: {
          ...process.env,
          NODE_ENV: 'test',
          DATABASE_URL: `file:${freshDbPath}`,
        },
        stdio: 'pipe',
      });

      const freshClient = createPrismaClient(`file:${freshDbPath}`);
      try {
        const integrity = await freshClient.$queryRawUnsafe<Array<{ integrity_check: string }>>(
          'PRAGMA integrity_check;',
        );
        expect(integrity[0]?.integrity_check).toBe('ok');

        const tables = await freshClient.$queryRawUnsafe<Array<{ name: string }>>(
          "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name;",
        );
        const tableNames = tables.map((t) => t.name);
        expect(tableNames).toEqual(
          expect.arrayContaining([
            'AuditLog',
            'AuthSession',
            'IdempotencyRecord',
            'SequenceCounter',
            'SystemMetadata',
            'User',
            'UserPermission',
            'WorkspaceConfig',
            '_prisma_migrations',
          ]),
        );
      } finally {
        await freshClient.$disconnect();
      }
    } finally {
      fs.rmSync(freshDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    }
    // Spawns the Prisma CLI for a real `migrate deploy`; allow for slower disks than the 5s default.
  }, 60000);
});
