import {
  fromDbPaisa,
  sumBigIntPaisa,
  toDbPaisa,
  MAX_SAFE_PAISA,
} from '../src/common/precision/money';
import { hashPassword } from '../src/common/security/password';
import {
  allocateNextSequence,
  createPostedJournalEntry,
  runInTransaction,
} from '../src/common/transactions/transactionManager';
import { disconnectPrisma, ensureSystemInitialized, prisma } from '../src/lib/prisma';
import {
  ALL_UNITS,
  computeBalanceSheet,
  computeProfitAndLoss,
  computeTrialBalance,
  DEFAULT_COA,
  type ChartAccount as SharedChartAccount,
} from '../src/shared';
import { resetIsolatedTestDb } from './helpers/testDb';

async function seedOwnerUser() {
  const passwordHash = await hashPassword('OwnerTestPass#2026');
  return prisma.user.create({
    data: {
      id: 'owner',
      username: 'owner',
      displayName: 'Test Owner',
      passwordHash,
      isProtectedOwner: true,
      active: true,
    },
  });
}

describe('D1 SQLite database architecture, precision, integrity & zero-data reconciliation', () => {
  beforeEach(async () => {
    await resetIsolatedTestDb();
  });

  afterAll(async () => {
    await disconnectPrisma();
  });

  it('initializes all 29 tables, 31 DEFAULT_COA accounts, UnitSetting, sequences, and reconciles to zero', async () => {
    const tables = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
      "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name;",
    );
    expect(tables.map((t) => t.name)).toEqual(
      expect.arrayContaining([
        'AuditLog',
        'AuthSession',
        'BackupHistory',
        'ChartAccount',
        'Contact',
        'DayClosing',
        'DayClosingAccount',
        'Employee',
        'ExpenseRecord',
        'FifoAllocation',
        'FifoLayer',
        'IdempotencyRecord',
        'InventoryMovement',
        'JournalEntry',
        'JournalLine',
        'Product',
        'ReturnEvent',
        'ReturnLine',
        'SequenceCounter',
        'SettlementRecord',
        'StaffSalaryAccrual',
        'SystemMetadata',
        'TradeDocument',
        'TradeDocumentLine',
        'UnitSetting',
        'User',
        'UserPermission',
        'WorkspaceConfig',
        '_prisma_migrations',
      ]),
    );

    const coaRows = await prisma.chartAccount.findMany({ orderBy: { code: 'asc' } });
    expect(coaRows).toHaveLength(31);
    for (const seed of DEFAULT_COA) {
      const found = coaRows.find((r) => r.code === seed.code);
      expect(found).toBeDefined();
      expect(found?.name).toBe(seed.name);
      expect(found?.type).toBe(seed.type);
      expect(found?.isCashBank).toBe(seed.isCashBank);
      expect(found?.isProtectedControl).toBe(seed.isProtectedControl);
    }

    const unitSetting = await prisma.unitSetting.findUniqueOrThrow({
      where: { id: 'unit_settings_default' },
    });
    expect(unitSetting.mode).toBe('all');
    expect(JSON.parse(unitSetting.enabledUnitsJson)).toEqual(ALL_UNITS);

    // Clean workspace first product SKU must be BT-101
    const firstSku = await runInTransaction((tx) => allocateNextSequence(tx, 'product_sku', 'BT', 3));
    expect(firstSku.ref).toBe('BT-101');

    // Zero business records
    expect(await prisma.contact.count()).toBe(0);
    expect(await prisma.employee.count()).toBe(0);
    expect(await prisma.product.count()).toBe(0);
    expect(await prisma.tradeDocument.count()).toBe(0);
    expect(await prisma.fifoLayer.count()).toBe(0);
    expect(await prisma.journalEntry.count()).toBe(0);
    expect(await prisma.user.count()).toBe(0);

    // Zero-data financial reconciliation using shared canonical engines
    const sharedAccounts: SharedChartAccount[] = coaRows.map((a) => ({
      code: a.code,
      name: a.name,
      type: a.type as SharedChartAccount['type'],
      subGroup: a.subGroup,
      isCashBank: a.isCashBank,
      isProtectedControl: a.isProtectedControl,
      active: a.active,
    }));
    const tb = computeTrialBalance(sharedAccounts, []);
    const pnl = computeProfitAndLoss(sharedAccounts, []);
    const bs = computeBalanceSheet(sharedAccounts, []);

    expect(tb.isBalanced).toBe(true);
    expect(tb.totals.closingDrPaisa).toBe(0);
    expect(tb.totals.closingCrPaisa).toBe(0);
    expect(pnl.netSalesPaisa).toBe(0);
    expect(pnl.netProfitPaisa).toBe(0);
    expect(bs.isBalanced).toBe(true);
    expect(bs.balanceDifferencePaisa).toBe(0);

    // Repeated initialization is idempotent and preserves modified settings
    await prisma.workspaceConfig.update({
      where: { id: 'ws_default' },
      data: { businessName: 'Custom Crockery House' },
    });
    await ensureSystemInitialized(prisma);
    expect(await prisma.chartAccount.count()).toBe(31);
    expect((await prisma.workspaceConfig.findUniqueOrThrow({ where: { id: 'ws_default' } })).businessName).toBe(
      'Custom Crockery House',
    );
  });

  it('persists BigInt paisa beyond 32-bit signed Int range and fractional quantities losslessly', async () => {
    const owner = await seedOwnerUser();
    const largeAmountPaisa = 50_000_000_000; // Rs. 500,000,000.00 (> 2,147,483,647 32-bit max)

    const product = await prisma.product.create({
      data: {
        sku: 'BT-101',
        name: 'Dinner Set',
        category: 'Crockery',
        measureCategory: 'Weight',
        unit: 'Kg',
        barcode: 'BT-101',
        minStockQty: '1.125',
        costPaisa: toDbPaisa(1), // 1 paisa boundary
        wholesalePaisa: toDbPaisa(250_000),
        retailPaisa: toDbPaisa(largeAmountPaisa),
        createdByUserId: owner.id,
      },
    });

    const loaded = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
    expect(fromDbPaisa(loaded.costPaisa)).toBe(1);
    expect(fromDbPaisa(loaded.retailPaisa)).toBe(largeAmountPaisa);
    expect(loaded.minStockQty).toBe('1.125');

    // Fractional 1mg in Kg = 0.000001 and BigInt sum accuracy
    const sum = sumBigIntPaisa([loaded.costPaisa, loaded.retailPaisa]);
    expect(fromDbPaisa(sum)).toBe(largeAmountPaisa + 1);

    expect(() => toDbPaisa(MAX_SAFE_PAISA + 1)).toThrow(/Unsafe/);
    expect(() => fromDbPaisa(BigInt(MAX_SAFE_PAISA) + 1n)).toThrow(/exceeds safe JS bounds/);
  });

  it('enforces foreign keys, per-supplier purchase ref uniqueness, dual-role contacts, and master history protection', async () => {
    const owner = await seedOwnerUser();

    // Dual-role party contact
    const party = await prisma.contact.create({
      data: {
        code: 'C-001',
        name: 'Al-Rehman Traders',
        phone: '03001234567',
        normalizedPhone: '03001234567',
        isCustomer: true,
        isSupplier: true,
        createdByUserId: owner.id,
      },
    });
    const supplier2 = await prisma.contact.create({
      data: {
        code: 'C-002',
        name: 'Lahore Glassware',
        isSupplier: true,
        createdByUserId: owner.id,
      },
    });

    const product = await prisma.product.create({
      data: {
        sku: 'BT-101',
        name: 'Steel Karahi',
        category: 'Utensils',
        measureCategory: 'Weight',
        unit: 'Kg',
        barcode: 'BT-101',
        retailPaisa: toDbPaisa(100_000),
        createdByUserId: owner.id,
      },
    });

    // Two different suppliers can have same external supplierRef 'SUP-99'
    const doc1 = await prisma.tradeDocument.create({
      data: {
        ref: 'PUR-0001',
        kind: 'purchase',
        contactId: party.id,
        supplierRef: 'SUP-99',
        supplierPurchaseRef: 'C-001-0001',
        businessDate: '2026-12-03',
        paymentAccountCode: '1000',
        totalPaisa: toDbPaisa(500_000),
        actorUserId: owner.id,
        actorName: owner.displayName,
        lines: {
          create: {
            lineIndex: 0,
            productId: product.id,
            productName: product.name,
            stockUnit: 'Kg',
            entryUnit: 'Kg',
            paidEntryQty: '5',
            totalEntryQty: '5',
            basePaidQty: '5',
            baseTotalQty: '5',
            stockFactor: '1',
            ratePerEnteredUnit: '1000.00',
            totalPaisa: toDbPaisa(500_000),
          },
        },
      },
    });

    await prisma.tradeDocument.create({
      data: {
        ref: 'PUR-0002',
        kind: 'purchase',
        contactId: supplier2.id,
        supplierRef: 'SUP-99', // Allowed for a different supplier
        supplierPurchaseRef: 'C-002-0001',
        businessDate: '2026-12-03',
        paymentAccountCode: '1000',
        totalPaisa: toDbPaisa(100_000),
        actorUserId: owner.id,
        actorName: owner.displayName,
      },
    });

    // Same supplier cannot reuse 'sup-99' (case-insensitive partial unique index)
    await expect(
      prisma.tradeDocument.create({
        data: {
          ref: 'PUR-0003',
          kind: 'purchase',
          contactId: party.id,
          supplierRef: 'sup-99',
          businessDate: '2026-12-03',
          paymentAccountCode: '1000',
          actorUserId: owner.id,
          actorName: owner.displayName,
        },
      }),
    ).rejects.toThrow();

    // Invalid FK rejected
    await expect(
      prisma.tradeDocument.create({
        data: {
          ref: 'PUR-0004',
          kind: 'purchase',
          contactId: 'non_existent_contact',
          businessDate: '2026-12-03',
          actorUserId: owner.id,
          actorName: owner.displayName,
        },
      }),
    ).rejects.toThrow();

    // Referenced master Product & Contact cannot be deleted (ON DELETE RESTRICT)
    await expect(prisma.product.delete({ where: { id: product.id } })).rejects.toThrow();
    await expect(prisma.contact.delete({ where: { id: party.id } })).rejects.toThrow();

    // Master price update does not rewrite historical document snapshot
    await prisma.product.update({
      where: { id: product.id },
      data: { retailPaisa: toDbPaisa(200_000) },
    });
    const lineAfter = await prisma.tradeDocumentLine.findFirstOrThrow({
      where: { docId: doc1.id },
    });
    expect(fromDbPaisa(lineAfter.totalPaisa)).toBe(500_000);
    expect(lineAfter.ratePerEnteredUnit).toBe('1000.00');
  });

  it('enforces journal posting lifecycle, balance triggers, immutability, and FIFO/return persistence', async () => {
    const owner = await seedOwnerUser();

    // Direct POSTED insert rejected by SQLite trigger (JournalEntry_require_draft_insert)
    await expect(
      prisma.journalEntry.create({
        data: {
          ref: 'JV-BAD',
          businessDate: '2026-12-03',
          entryType: 'JV',
          status: 'POSTED',
          description: 'Bypass attempt',
          actorUserId: owner.id,
          actorName: owner.displayName,
        },
      }),
    ).rejects.toThrow();
    expect(await prisma.journalEntry.count({ where: { ref: 'JV-BAD' } })).toBe(0);

    // Unbalanced DRAFT -> POSTED rejected by SQLite trigger
    const unbalancedDraft = await prisma.journalEntry.create({
      data: {
        ref: 'JV-UNBAL',
        businessDate: '2026-12-03',
        entryType: 'JV',
        status: 'DRAFT',
        description: 'Unbalanced test',
        actorUserId: owner.id,
        actorName: owner.displayName,
      },
    });
    await prisma.journalLine.createMany({
      data: [
        { entryId: unbalancedDraft.id, lineIndex: 0, accountCode: '1000', debitPaisa: 10000n, creditPaisa: 0n },
        { entryId: unbalancedDraft.id, lineIndex: 1, accountCode: '3000', debitPaisa: 0n, creditPaisa: 9000n },
      ],
    });
    await expect(
      prisma.journalEntry.update({ where: { id: unbalancedDraft.id }, data: { status: 'POSTED' } }),
    ).rejects.toThrow();
    expect((await prisma.journalEntry.findUniqueOrThrow({ where: { id: unbalancedDraft.id } })).status).toBe('DRAFT');

    // Invalid JournalLine (both debit & credit > 0) rejected by trigger
    await expect(
      prisma.journalLine.create({
        data: {
          entryId: unbalancedDraft.id,
          lineIndex: 2,
          accountCode: '1000',
          debitPaisa: 100n,
          creditPaisa: 100n,
        },
      }),
    ).rejects.toThrow();

    // Valid balanced posting succeeds and becomes immutable
    const posted = await runInTransaction((tx) =>
      createPostedJournalEntry(tx, {
        ref: 'JV-0001',
        businessDate: '2026-12-03',
        entryType: 'JV',
        description: 'Balanced capital entry',
        actorUserId: owner.id,
        actorName: owner.displayName,
        lines: [
          { accountCode: '1000', debitPaisa: 500_000, creditPaisa: 0 },
          { accountCode: '3000', debitPaisa: 0, creditPaisa: 500_000 },
        ],
      }),
    );
    expect(posted.status).toBe('POSTED');
    await expect(prisma.journalEntry.delete({ where: { id: posted.id } })).rejects.toThrow();
    await expect(
      prisma.journalLine.update({
        where: { id: posted.lines[0]!.id },
        data: { debitPaisa: 600_000n },
      }),
    ).rejects.toThrow();

    // FIFO multi-layer + zero-cost FOC + partial allocation + return traceability
    const product = await prisma.product.create({
      data: {
        sku: 'BT-102',
        name: 'Tea Cup',
        category: 'Crockery',
        measureCategory: 'Weight',
        unit: 'Kg',
        barcode: 'BT-102',
        createdByUserId: owner.id,
      },
    });
    const l1 = await prisma.fifoLayer.create({
      data: {
        productId: product.id,
        sourceRef: 'PUR-0001',
        businessDate: '2026-12-03',
        seq: 1,
        originalQty: '5',
        remainingQty: '0',
        originalValuePaisa: 250_000n,
        remainingValuePaisa: 0n,
      },
    });
    const l2Foc = await prisma.fifoLayer.create({
      data: {
        productId: product.id,
        sourceRef: 'STK-0001',
        businessDate: '2026-12-03',
        seq: 2,
        isFocZeroCost: true,
        originalQty: '2',
        remainingQty: '2',
        originalValuePaisa: 0n,
        remainingValuePaisa: 0n,
      },
    });
    const saleDoc = await prisma.tradeDocument.create({
      data: {
        ref: 'INV-0001',
        kind: 'sale',
        saleType: 'Retail',
        businessDate: '2026-12-03',
        paymentAccountCode: '1000',
        totalPaisa: 350_000n,
        paidPaisa: 350_000n,
        actorUserId: owner.id,
        actorName: owner.displayName,
        lines: {
          create: {
            lineIndex: 0,
            productId: product.id,
            productName: product.name,
            stockUnit: 'Kg',
            entryUnit: 'Kg',
            paidEntryQty: '5',
            totalEntryQty: '5',
            basePaidQty: '5',
            baseTotalQty: '5',
            stockFactor: '1',
            ratePerEnteredUnit: '700.00',
            totalPaisa: 350_000n,
            costPaisa: 250_000n,
          },
        },
      },
      include: { lines: true },
    });
    const alloc = await prisma.fifoAllocation.create({
      data: {
        layerId: l1.id,
        productId: product.id,
        docLineId: saleDoc.lines[0]!.id,
        direction: 'CONSUME',
        qty: '5',
        costPaisa: 250_000n,
      },
    });
    const ret = await prisma.returnEvent.create({
      data: {
        sourceDocId: saleDoc.id,
        returnRef: 'RET-0001',
        returnKind: 'sale_return',
        returnDate: '2026-12-03',
        reason: 'Customer return',
        disposition: 'resellable',
        totalPaisa: 70_000n,
        costPaisa: 50_000n,
        refundPaisa: 70_000n,
        refundMode: 'account',
        refundAccountCode: '1000',
        actorUserId: owner.id,
        actorName: owner.displayName,
        lines: {
          create: {
            sourceDocLineId: saleDoc.lines[0]!.id,
            lineIndex: 0,
            productId: product.id,
            productName: product.name,
            entryUnit: 'Kg',
            returnedEntryQty: '1',
            returnedBaseQty: '1',
            totalPaisa: 70_000n,
            costPaisa: 50_000n,
            disposition: 'resellable',
          },
        },
      },
    });

    expect(l2Foc.isFocZeroCost).toBe(true);
    expect(alloc.costPaisa).toBe(250_000n);
    expect(ret.disposition).toBe('resellable');

    // Negative product price & zero settlement amount rejected by triggers
    await expect(
      prisma.product.update({ where: { id: product.id }, data: { retailPaisa: -1n } }),
    ).rejects.toThrow();
    await expect(
      prisma.settlementRecord.create({
        data: {
          businessDate: '2026-12-03',
          ref: 'SET-0',
          kind: 'Receipt',
          allocationKind: 'document',
          accountCode: '1000',
          amountPaisa: 0n,
          actorUserId: owner.id,
        },
      }),
    ).rejects.toThrow();
  });

  it('uses database indexes in SQLite EXPLAIN QUERY PLAN for core reporting queries', async () => {
    const jlPlan = await prisma.$queryRawUnsafe<Array<{ detail: string }>>(
      "EXPLAIN QUERY PLAN SELECT * FROM JournalLine WHERE accountCode = '1000';",
    );
    const fifoPlan = await prisma.$queryRawUnsafe<Array<{ detail: string }>>(
      "EXPLAIN QUERY PLAN SELECT * FROM FifoLayer WHERE productId = 'p1' ORDER BY businessDate, seq;",
    );
    expect(jlPlan.some((r) => r.detail.toUpperCase().includes('INDEX'))).toBe(true);
    expect(fifoPlan.some((r) => r.detail.toUpperCase().includes('INDEX'))).toBe(true);
  });
});
