import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hashPassword } from '../src/common/security/password';
import { createPrismaClient, ensureSystemInitialized } from '../src/lib/prisma';

describe('D1 upgrade from populated B1 database and SQLite backup integrity', () => {
  it('upgrades a populated B1 database to D1 while preserving all B1 data, triggers, and unique owner index', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'erp_b1_to_d1_'));
    const dbPath = path.join(tmpDir, 'b1_upgrade.db');
    const dbUrl = `file:${dbPath}`;
    const backendRoot = path.resolve(__dirname, '..');
    const b1MigrationSql = fs.readFileSync(
      path.join(backendRoot, 'prisma', 'migrations', '20261202141351_b1_foundation', 'migration.sql'),
      'utf-8',
    );
    const d1MigrationSql = fs.readFileSync(
      path.join(backendRoot, 'prisma', 'migrations', '20261203080054_d1_erp_schema', 'migration.sql'),
      'utf-8',
    );

    try {
      // 1. Initialize empty DB and apply ONLY B1 migration via sqlite3 / Prisma executeRawUnsafe
      const clientB1 = createPrismaClient(dbUrl);
      await clientB1.$connect();

      const splitStatements = (sql: string) => {
        const stmts: string[] = [];
        let buf = '';
        let triggerDepth = 0;
        for (const line of sql.split(/\r?\n/)) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith('--')) continue;
          buf += `${line}\n`;
          if (/^CREATE\s+TRIGGER/i.test(trimmed)) {
            triggerDepth = 1;
            continue;
          }
          if (triggerDepth > 0) {
            if (/\bCASE\b/i.test(trimmed)) triggerDepth += 1;
            if (/^END;?$/i.test(trimmed)) {
              triggerDepth -= 1;
              if (triggerDepth === 0) {
                stmts.push(buf.trim());
                buf = '';
              }
            }
          } else if (trimmed.endsWith(';')) {
            stmts.push(buf.trim());
            buf = '';
          }
        }
        return stmts;
      };

      for (const stmt of splitStatements(b1MigrationSql)) {
        await clientB1.$executeRawUnsafe(stmt);
      }

      // Seed legitimate B1 state before D1 upgrade
      const ownerHash = await hashPassword('B1OwnerSecret#2026');
      const opHash = await hashPassword('B1OperatorSecret#2026');
      await clientB1.$executeRawUnsafe(
        `INSERT INTO "WorkspaceConfig" ("id","businessName","language","timezone","businessDate","isOwnerInitialized","updatedAt") VALUES ('ws_default','Owner Crockery Mart','ur','Asia/Karachi','2026-12-03',1,CURRENT_TIMESTAMP);`,
      );
      await clientB1.$executeRawUnsafe(
        `INSERT INTO "User" ("id","username","displayName","passwordHash","isProtectedOwner","active","tokenVersion","updatedAt") VALUES ('owner','owner','Store Owner','${ownerHash}',1,1,1,CURRENT_TIMESTAMP);`,
      );
      await clientB1.$executeRawUnsafe(
        `INSERT INTO "User" ("id","username","displayName","passwordHash","isProtectedOwner","active","tokenVersion","updatedAt") VALUES ('op_1','op1','Operator 1','${opHash}',0,1,1,CURRENT_TIMESTAMP);`,
      );
      await clientB1.$executeRawUnsafe(
        `INSERT INTO "UserPermission" ("id","userId","routeId") VALUES ('perm_1','op_1','language');`,
      );
      await clientB1.$executeRawUnsafe(
        `INSERT INTO "AuthSession" ("id","userId","tokenVersion","expiresAt") VALUES ('sess_1','owner',1,datetime('now', '+1 day'));`,
      );
      await clientB1.$executeRawUnsafe(
        `INSERT INTO "AuditLog" ("id","actorUserId","actorUsername","actorDisplayName","action","entityType","entityId","outcome") VALUES ('aud_1','owner','owner','Store Owner','OWNER_SETUP','User','owner','SUCCESS');`,
      );
      await clientB1.$executeRawUnsafe(
        `INSERT INTO "SequenceCounter" ("key","currentValue","updatedAt") VALUES ('doc',7,CURRENT_TIMESTAMP);`,
      );
      await clientB1.$disconnect();

      // 2. Apply D1 migration SQL on top of populated B1 DB
      const clientD1 = createPrismaClient(dbUrl);
      await clientD1.$connect();
      await clientD1.$queryRawUnsafe('PRAGMA foreign_keys = ON;');
      for (const stmt of splitStatements(d1MigrationSql)) {
        await clientD1.$executeRawUnsafe(stmt);
      }
      await ensureSystemInitialized(clientD1);

      // 3. Verify all B1 data & Company Profile survived intact
      const config = await clientD1.workspaceConfig.findUniqueOrThrow({ where: { id: 'ws_default' } });
      expect(config.businessName).toBe('Owner Crockery Mart');
      expect(config.language).toBe('ur');
      expect(config.isOwnerInitialized).toBe(true);

      const owner = await clientD1.user.findUniqueOrThrow({ where: { id: 'owner' } });
      expect(owner.passwordHash).toBe(ownerHash);
      const opPerms = await clientD1.userPermission.findMany({ where: { userId: 'op_1' } });
      expect(opPerms.map((p) => p.routeId)).toEqual(['language']);
      expect(await clientD1.authSession.count()).toBe(1);
      expect(await clientD1.auditLog.count()).toBe(1);
      expect((await clientD1.sequenceCounter.findUniqueOrThrow({ where: { key: 'doc' } })).currentValue).toBe(7);

      // D1 initialization added 31 COA + UnitSetting without touching existing SequenceCounter('doc')=7
      expect(await clientD1.chartAccount.count()).toBe(31);
      expect(await clientD1.unitSetting.count()).toBe(1);

      // B1 custom partial unique index & AuditLog immutability triggers still enforced
      await expect(
        clientD1.user.create({
          data: {
            username: 'owner2',
            displayName: 'Rogue Owner',
            passwordHash: 'x',
            isProtectedOwner: true,
          },
        }),
      ).rejects.toThrow();
      await expect(
        clientD1.auditLog.delete({ where: { id: 'aud_1' } }),
      ).rejects.toThrow();
      expect(await clientD1.auditLog.count()).toBe(1);

      // 4. Create consistent SQLite backup via VACUUM INTO and verify restored copy
      const backupPath = path.join(tmpDir, 'd1_backup.db');
      await clientD1.$queryRawUnsafe(`VACUUM INTO '${backupPath.replace(/\\/g, '/')}';`);
      await clientD1.$disconnect();

      const backupClient = createPrismaClient(`file:${backupPath}`);
      const bakIntegrity = await backupClient.$queryRawUnsafe<Array<{ integrity_check: string }>>(
        'PRAGMA integrity_check;',
      );
      expect(bakIntegrity[0]?.integrity_check).toBe('ok');
      expect((await backupClient.workspaceConfig.findUniqueOrThrow({ where: { id: 'ws_default' } })).businessName).toBe(
        'Owner Crockery Mart',
      );
      expect(await backupClient.chartAccount.count()).toBe(31);
      await backupClient.$disconnect();

      // 5. Verify Prisma migrate deploy on clean empty DB via CLI
      const cliFreshPath = path.join(tmpDir, 'cli_fresh.db');
      const prismaCli = path.join(backendRoot, 'node_modules', 'prisma', 'build', 'index.js');
      execFileSync(process.execPath, [prismaCli, 'migrate', 'deploy'], {
        cwd: backendRoot,
        env: { ...process.env, NODE_ENV: 'test', DATABASE_URL: `file:${cliFreshPath}` },
        stdio: 'pipe',
      });
      expect(fs.existsSync(cliFreshPath)).toBe(true);
    } finally {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      } catch {
        // Ignore transient Windows SQLite engine handle release in temp cleanup
      }
    }
  });
});
