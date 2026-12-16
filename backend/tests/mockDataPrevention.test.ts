import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { app } from '../src/app';
import { disconnectPrisma, prisma } from '../src/lib/prisma';
import { resetIsolatedTestDb } from './helpers/testDb';

function walkTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkTsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      results.push(full);
    }
  }
  return results;
}

describe('Zero mock business data & no hardcoded credentials policy', () => {
  beforeEach(async () => {
    await resetIsolatedTestDb();
  });

  afterAll(async () => {
    await disconnectPrisma();
  });

  it('initializes fresh database with neutral system config, 31 COA, UnitSetting, and zero business or dummy user rows', async () => {
    const [
      userCount,
      permissionCount,
      sessionCount,
      auditCount,
      idemCount,
      seqCount,
      coaCount,
      unitSettingCount,
      contactCount,
      productCount,
      docCount,
      journalCount,
      config,
    ] = await Promise.all([
      prisma.user.count(),
      prisma.userPermission.count(),
      prisma.authSession.count(),
      prisma.auditLog.count(),
      prisma.idempotencyRecord.count(),
      prisma.sequenceCounter.count(),
      prisma.chartAccount.count(),
      prisma.unitSetting.count(),
      prisma.contact.count(),
      prisma.product.count(),
      prisma.tradeDocument.count(),
      prisma.journalEntry.count(),
      prisma.workspaceConfig.findUniqueOrThrow({ where: { id: 'ws_default' } }),
    ]);

    expect(userCount).toBe(0);
    expect(permissionCount).toBe(0);
    expect(sessionCount).toBe(0);
    expect(auditCount).toBe(0);
    expect(idemCount).toBe(0);
    expect(seqCount).toBe(9);
    expect(coaCount).toBe(31);
    expect(unitSettingCount).toBe(1);
    expect(contactCount).toBe(0);
    expect(productCount).toBe(0);
    expect(docCount).toBe(0);
    expect(journalCount).toBe(0);

    expect(config.isOwnerInitialized).toBe(false);
    expect(config.businessName).toBe('iSysware Trading ERP');
    expect(config.businessNameUr).toBe('');
    expect(config.address).toBe('');
    expect(config.phone).toBe('');
    expect(config.email).toBe('');
    expect(config.logoDataUrl).toBe('');
    expect(config.currencyCode).toBe('PKR');
    expect(config.timezone).toBe('Asia/Karachi');
  });

  it('rejects legacy demo credentials (owner/demo123 and cashier/demo123) on uninitialized DB', async () => {
    const ownerDemoRes = await request(app).post('/api/auth/login').send({
      username: 'owner',
      password: 'demo123',
    });
    expect(ownerDemoRes.status).toBe(401);

    const cashierDemoRes = await request(app).post('/api/auth/login').send({
      username: 'cashier',
      password: 'demo123',
    });
    expect(cashierDemoRes.status).toBe(401);
  });

  it('contains no dummy business names, hardcoded demo passwords, or test fixture imports in backend/src', () => {
    const srcDir = path.resolve(__dirname, '..', 'src');
    const files = walkTsFiles(srcDir);
    const forbiddenLiterals = [
      'Sample Bartan House',
      'Ahmed Traders',
      'Ali Bartan Store',
      'Khan Metal Traders',
      'demo123',
      'TEMP_DEV_OWNER',
      'testFixtures',
      'mockErpService',
      'indexedDB',
    ];

    for (const filePath of files) {
      const content = fs.readFileSync(filePath, 'utf-8');
      for (const token of forbiddenLiterals) {
        expect(content).not.toContain(token);
      }
    }
  });
});
