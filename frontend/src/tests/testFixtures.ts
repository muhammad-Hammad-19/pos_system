import dayjs from 'dayjs';
import {
  ALL_UNITS,
  DEFAULT_COA,
  DEFAULT_TIMEZONE,
  toMinorUnits,
  type Contact,
  type Employee,
  type FifoLayer,
  type InventoryMovement,
  type JournalEntry,
  type Product,
  type SettlementRecord,
  type TradeDocument,
} from '@shared/index';
import { getLocalIsoDate } from '@/lib/date';
import { hashDemoPassword } from '@/mocks/demoBackupArchive';
import {
  clearMemoryDemoFallback,
  DEMO_SCHEMA_VERSION,
  writeDemoSession,
  writeDemoWorkspace,
  type DemoWorkspaceRecord,
} from '@/mocks/demoDb';

/**
 * Isolated test-only fixture dataset for Vitest regression suites.
 * Never imported by runtime application startup or production initialization.
 */
export function createSampleTestWorkspaceRecord(): DemoWorkspaceRecord {
  const today = getLocalIsoDate(DEFAULT_TIMEZONE);
  const now = new Date().toISOString();
  const dayMinus = (days: number) =>
    dayjs(`${today}T00:00:00Z`).subtract(days, 'day').format('YYYY-MM-DD');
  const dOpen = dayMinus(5);
  const dPur = dayMinus(4);

  const contacts: Contact[] = [
    {
      id: 'con_ahmed_traders',
      code: 'C-001',
      name: 'Ahmed Traders',
      nameUr: 'احمد ٹریڈرز',
      phone: '03001234567',
      normalizedPhone: '03001234567',
      address: 'Karachi',
      email: '',
      isCustomer: true,
      isSupplier: true,
      active: true,
      hasActivity: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'con_ali_bartan',
      code: 'C-002',
      name: 'Ali Bartan Store',
      nameUr: 'علی برتن اسٹور',
      phone: '03111234567',
      normalizedPhone: '03111234567',
      address: 'Karachi',
      email: '',
      isCustomer: true,
      isSupplier: false,
      active: true,
      hasActivity: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'con_khan_metal',
      code: 'C-003',
      name: 'Khan Metal Traders',
      nameUr: 'خان میٹل ٹریڈرز',
      phone: '03211234567',
      normalizedPhone: '03211234567',
      address: 'Lahore',
      email: '',
      isCustomer: false,
      isSupplier: true,
      active: true,
      hasActivity: true,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const employees: Employee[] = [
    {
      id: 'emp_bilal',
      code: 'EMP-001',
      name: 'Bilal',
      designation: 'Counter Assistant',
      phone: '03020000000',
      normalizedPhone: '03020000000',
      email: '',
      address: 'Karachi',
      salary: '22000.00',
      pictureDataUrl: '',
      active: true,
      hasActivity: true,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const productRows: Array<
    [string, string, string, string, string, string, string, string, string, string, boolean]
  > = [
    ['BT-101', 'Iron Karahi', 'لوہے کی کڑاہی', 'Metal utensils', 'Weight', 'Kg', '10', '500.00', '750.00', '950.00', true],
    ['BT-102', 'Steel Degchi', 'اسٹیل کی دیگچی', 'Metal utensils', 'Weight', 'Kg', '15', '300.00', '450.00', '600.00', true],
    ['BT-103', 'Iron Tawa', 'لوہے کا توا', 'Metal utensils', 'Weight', 'Kg', '10', '650.00', '850.00', '1100.00', true],
    ['BT-104', 'Pressure Cooker', 'پریشر ککر', 'Cookware', 'Count', 'Piece', '3', '2400.00', '2850.00', '3200.00', true],
    ['BT-105', 'Pressure Cooker Whistle (Weight Valve)', 'پریشر ککر کی سیٹی', 'Cooker spare parts', 'Count', 'Piece', '5', '100.00', '150.00', '200.00', true],
    ['BT-106', 'Cooker Rubber Gasket', 'ککر کا ربڑ', 'Cooker spare parts', 'Count', 'Piece', '5', '80.00', '120.00', '160.00', true],
    ['BT-107', 'Steel Mesh', 'اسٹیل کی جالی', 'Accessories', 'Length', 'Meter', '3', '300.00', '450.00', '600.00', false],
    ['BT-108', 'Utensil Cleaning Liquid', 'برتن دھونے کا محلول', 'Cleaning supplies', 'Volume', 'Liter', '4', '150.00', '220.00', '300.00', false],
  ];

  const products: Product[] = productRows.map(
    ([sku, name, nameUr, category, measureCategory, unit, minStock, cost, wholesale, retail, hasActivity], idx) => ({
      id: `prd_${idx + 101}`,
      sku,
      name,
      nameUr,
      category,
      measureCategory,
      unit,
      packing: '',
      barcode: sku,
      pictureDataUrl: '',
      minStock,
      cost,
      wholesale,
      retail,
      packRatios: {},
      openingStock: '0',
      active: true,
      hasActivity,
      createdAt: now,
      updatedAt: now,
    }),
  );

  const openCashPaisa = toMinorUnits('180000');
  const openBankPaisa = toMinorUnits('120000');
  const journal: JournalEntry[] = [
    {
      id: 'jrn_seed_open_1',
      ref: 'OPEN-001',
      date: dOpen,
      type: 'Opening',
      desc: 'Opening owner capital',
      actorName: 'Administrator',
      createdAt: now,
      lines: [
        { accountCode: '1000', debitPaisa: openCashPaisa, creditPaisa: 0 },
        { accountCode: '1010', debitPaisa: openBankPaisa, creditPaisa: 0 },
        { accountCode: '3000', debitPaisa: 0, creditPaisa: openCashPaisa + openBankPaisa },
      ],
    },
  ];

  const seedLineSpecs: Array<{ idx: number; qty: string }> = [
    { idx: 0, qty: '100' },
    { idx: 1, qty: '140' },
    { idx: 2, qty: '80' },
    { idx: 3, qty: '12' },
    { idx: 4, qty: '40' },
    { idx: 5, qty: '30' },
  ];

  const fifoLayers: FifoLayer[] = [];
  const inventoryMovements: InventoryMovement[] = [];
  const docLines: TradeDocument['lines'] = [];
  let totalPurchasePaisa = 0;

  seedLineSpecs.forEach((spec, i) => {
    const p = products[spec.idx]!;
    const lineValuePaisa = toMinorUnits(Number(spec.qty) * Number(p.cost));
    totalPurchasePaisa += lineValuePaisa;
    const layerId = `lyr_seed_${i + 1}`;
    fifoLayers.push({
      id: layerId,
      productId: p.id,
      sourceRef: 'PUR-0001',
      sourceDocId: 'doc_seed_pur_1',
      businessDate: dPur,
      seq: i + 1,
      originalQty: spec.qty,
      remainingQty: spec.qty,
      originalValuePaisa: lineValuePaisa,
      remainingValuePaisa: lineValuePaisa,
    });
    inventoryMovements.push({
      id: `mov_seed_${i + 1}`,
      date: dPur,
      ref: 'PUR-0001',
      productId: p.id,
      unit: p.unit,
      qtyChange: spec.qty,
      costPaisa: lineValuePaisa,
      reason: 'Purchase',
      kind: 'purchase',
      actorName: 'Administrator',
      createdAt: now,
    });
    docLines.push({
      id: `line_seed_${i + 1}`,
      productId: p.id,
      productName: p.name,
      productNameUr: p.nameUr,
      stockUnit: p.unit,
      entryUnit: p.unit,
      paidEntryQty: spec.qty,
      bonusEntryQty: '0',
      totalEntryQty: spec.qty,
      basePaidQty: spec.qty,
      baseBonusQty: '0',
      baseTotalQty: spec.qty,
      stockFactor: '1',
      ratePerEnteredUnit: p.cost,
      grossPaisa: lineValuePaisa,
      lineDiscountPct: '0',
      lineDiscountPaisa: 0,
      billDiscountAllocatedPaisa: 0,
      chargesAllocatedPaisa: 0,
      netPaisa: lineValuePaisa,
      totalPaisa: lineValuePaisa,
      layerId,
    });
  });

  const paidPaisa = toMinorUnits('70000');
  const docs: TradeDocument[] = [
    {
      id: 'doc_seed_pur_1',
      ref: 'PUR-0001',
      kind: 'purchase',
      isOpening: false,
      contactId: 'con_khan_metal',
      supplierRef: 'KMT-8821',
      date: dPur,
      paymentAccountCode: '1000',
      note: 'Test fixture stock purchase',
      billDiscountPct: '0',
      billDiscountPaisa: 0,
      chargesPaisa: 0,
      grossPaisa: totalPurchasePaisa,
      itemDiscountPaisa: 0,
      netPaisa: totalPurchasePaisa,
      totalPaisa: totalPurchasePaisa,
      paidPaisa,
      offsetPaisa: 0,
      returned: false,
      returns: [],
      lines: docLines,
      actorName: 'Administrator',
      createdAt: now,
    },
  ];

  journal.push(
    {
      id: 'jrn_seed_pur_1',
      ref: 'PUR-0001',
      date: dPur,
      type: 'Purchase',
      desc: 'Purchase invoice · Khan Metal Traders',
      contactId: 'con_khan_metal',
      sourceId: 'doc_seed_pur_1',
      actorName: 'Administrator',
      createdAt: now,
      lines: [
        { accountCode: '1200', debitPaisa: totalPurchasePaisa, creditPaisa: 0 },
        { accountCode: '2000', debitPaisa: 0, creditPaisa: totalPurchasePaisa },
      ],
    },
    {
      id: 'jrn_seed_pur_1_pay',
      ref: 'PUR-0001',
      date: dPur,
      type: 'Payment',
      desc: 'Invoice payment · Khan Metal Traders',
      contactId: 'con_khan_metal',
      sourceId: 'doc_seed_pur_1',
      actorName: 'Administrator',
      createdAt: now,
      lines: [
        { accountCode: '2000', debitPaisa: paidPaisa, creditPaisa: 0 },
        { accountCode: '1000', debitPaisa: 0, creditPaisa: paidPaisa },
      ],
    },
  );

  const settlements: SettlementRecord[] = [
    {
      id: 'stl_seed_1',
      date: dPur,
      ref: 'PUR-0001',
      contactId: 'con_khan_metal',
      docId: 'doc_seed_pur_1',
      kind: 'Payment',
      accountCode: '1000',
      amountPaisa: paidPaisa,
      createdAt: now,
    },
  ];

  return {
    schemaVersion: DEMO_SCHEMA_VERSION,
    settings: {
      schemaVersion: DEMO_SCHEMA_VERSION,
      id: 'ws_test_fixture',
      businessName: 'Test Fixture Store',
      businessNameUr: 'ٹیسٹ اسٹور',
      address: 'Karachi, Pakistan',
      addressUr: 'کراچی، پاکستان',
      phone: '0300 0000000',
      email: '',
      logoDataUrl: '',
      language: 'en',
      timezone: DEFAULT_TIMEZONE,
      printWidthMm: 80,
      currencyCode: 'PKR',
      businessDate: today,
      updatedAt: now,
    },
    unitSettings: {
      mode: 'all',
      enabledUnits: [...ALL_UNITS],
      updatedAt: now,
    },
    users: [
      {
        id: 'owner',
        username: 'owner',
        displayName: 'Administrator',
        isProtectedOwner: true,
        active: true,
        privileges: [],
        passwordSalt: 'owner_salt_v5',
        passwordHash: hashDemoPassword('demo123', 'owner_salt_v5'),
      },
      {
        id: 'usr_cashier_test',
        username: 'cashier',
        displayName: 'Counter Cashier',
        isProtectedOwner: false,
        active: true,
        privileges: [
          'cashSale',
          'creditSale',
          'returnItem22',
          'returnInvoice22',
          'saleHistory',
          'clientLedger',
          'language',
        ],
        passwordSalt: 'cashier_salt_v5',
        passwordHash: hashDemoPassword('demo123', 'cashier_salt_v5'),
      },
    ],
    accounts: DEFAULT_COA.map((a) => ({ ...a, active: true })),
    contacts,
    employees,
    products,
    fifoLayers,
    inventoryMovements,
    docs,
    journal,
    settlements,
    salaryAccruals: [],
    expenses: [],
    dayClosings: [],
    autoBackupEnabled: true,
    lastSavedAt: now,
    counters: {
      contactSeq: 3,
      employeeSeq: 1,
      skuSeq: 108,
      docSeq: 1,
      layerSeq: seedLineSpecs.length,
      supplierPurchaseSeq: {},
    },
    processedRequestIds: {},
  };
}

export async function seedTestSampleWorkspace(): Promise<DemoWorkspaceRecord> {
  clearMemoryDemoFallback();
  writeDemoSession(null);
  const record = createSampleTestWorkspaceRecord();
  await writeDemoWorkspace(record);
  return record;
}
