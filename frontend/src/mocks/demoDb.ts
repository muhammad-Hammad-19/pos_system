import {
  ALL_UNITS,
  DEFAULT_COA,
  DEFAULT_TIMEZONE,
  getNextCalendarDate,
  type AuthSession,
  type ChartAccount,
  type Contact,
  type DayClosingRecord,
  type DemoUser,
  type Employee,
  type ExpenseRecord,
  type FifoLayer,
  type InventoryMovement,
  type JournalEntry,
  type Product,
  type SettlementRecord,
  type StaffSalaryAccrual,
  type TradeDocument,
  type UnitSettings,
  type WorkspaceSettings,
} from '@shared/index';
import { getLocalIsoDate } from '@/lib/date';
import { hashDemoPassword } from './demoBackupArchive';

export const DEMO_DB_NAME = 'isysware_erp_demo_v1';
export const DEMO_DB_STORE = 'workspace';
export const DEMO_DB_KEY = 'canonical_state';
export const DEMO_SESSION_STORAGE_KEY = 'isysware_erp_demo_session_v1';
export const DEMO_SCHEMA_VERSION = 6;

export interface DemoStoredUser extends DemoUser {
  passwordSalt: string;
  passwordHash: string;
  /** Deprecated legacy field stripped on v5 migration / backup export */
  demoPassword?: string;
}

export interface DemoWorkspaceRecord {
  schemaVersion: number;
  settings: WorkspaceSettings;
  unitSettings: UnitSettings;
  users: DemoStoredUser[];
  accounts: ChartAccount[];
  contacts: Contact[];
  employees: Employee[];
  products: Product[];
  fifoLayers: FifoLayer[];
  inventoryMovements: InventoryMovement[];
  docs: TradeDocument[];
  journal: JournalEntry[];
  settlements: SettlementRecord[];
  salaryAccruals: StaffSalaryAccrual[];
  expenses: ExpenseRecord[];
  dayClosings: DayClosingRecord[];
  autoBackupEnabled: boolean;
  lastSavedAt: string;
  counters: {
    contactSeq: number;
    employeeSeq: number;
    skuSeq: number;
    docSeq: number;
    layerSeq: number;
    supplierPurchaseSeq: Record<string, number>;
  };
  processedRequestIds: Record<string, { at: string; fingerprint: string; result?: unknown }>;
}

function seedAccounts(): ChartAccount[] {
  return DEFAULT_COA.map((a) => ({
    ...a,
    active: true,
  }));
}

/**
 * Temporary development-only owner credential hash used until Backend (B1)
 * introduces first-run admin setup and Node crypto scrypt authentication.
 * Never shipped as production user data.
 */
const TEMP_DEV_OWNER_SALT = 'owner_salt_v5';
const TEMP_DEV_OWNER_PASS = 'demo123';

export function createInitialDemoWorkspace(): DemoWorkspaceRecord {
  const today = getLocalIsoDate(DEFAULT_TIMEZONE);
  const now = new Date().toISOString();

  return {
    schemaVersion: DEMO_SCHEMA_VERSION,
    settings: {
      schemaVersion: DEMO_SCHEMA_VERSION,
      id: 'ws_default',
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
        passwordSalt: TEMP_DEV_OWNER_SALT,
        passwordHash: hashDemoPassword(TEMP_DEV_OWNER_PASS, TEMP_DEV_OWNER_SALT),
      },
    ],
    accounts: seedAccounts(),
    contacts: [],
    employees: [],
    products: [],
    fifoLayers: [],
    inventoryMovements: [],
    docs: [],
    journal: [],
    settlements: [],
    salaryAccruals: [],
    expenses: [],
    dayClosings: [],
    autoBackupEnabled: true,
    lastSavedAt: now,
    counters: {
      contactSeq: 0,
      employeeSeq: 0,
      skuSeq: 100,
      docSeq: 0,
      layerSeq: 0,
      supplierPurchaseSeq: {},
    },
    processedRequestIds: {},
  };
}

let memoryFallbackState: DemoWorkspaceRecord | null = null;

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openDemoDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DEMO_DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(DEMO_DB_STORE)) {
        db.createObjectStore(DEMO_DB_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB'));
  });
}

const EXCLUDED_TAX_CODES = new Set(['1130', '2020', '6200']);

function migrateUserPrivileges(rawPrivileges: unknown): DemoUser['privileges'] {
  if (!Array.isArray(rawPrivileges)) return [];
  const next: DemoUser['privileges'] = [];
  const seen = new Set<string>();
  for (const item of rawPrivileges) {
    if (typeof item !== 'string') continue;
    if (item === 'partyPay') {
      for (const replacement of ['partyReceipt', 'partyPayment'] as DemoUser['privileges']) {
        if (!seen.has(replacement)) {
          seen.add(replacement);
          next.push(replacement);
        }
      }
      continue;
    }
    if (!seen.has(item)) {
      seen.add(item);
      next.push(item as DemoUser['privileges'][number]);
    }
  }
  return next;
}

function migrateStoredUser(u: Partial<DemoStoredUser>): DemoStoredUser | null {
  if (!u.id || !u.username || !u.displayName) return null;
  const salt = u.passwordSalt || `${u.id}_salt_v5`;
  const hash =
    u.passwordHash || hashDemoPassword(u.demoPassword ?? 'demo123', salt);
  return {
    id: u.id,
    username: u.username,
    displayName: u.displayName,
    isProtectedOwner: Boolean(u.isProtectedOwner || u.id === 'owner'),
    active: u.active !== false,
    privileges: migrateUserPrivileges(u.privileges),
    linkedEmployeeId: u.linkedEmployeeId || undefined,
    passwordSalt: salt,
    passwordHash: hash,
  };
}

export function migrateWorkspaceRecord(raw: unknown): DemoWorkspaceRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<DemoWorkspaceRecord>;
  if (
    !candidate.settings ||
    typeof candidate.settings.businessName !== 'string' ||
    (candidate.settings.language !== 'en' && candidate.settings.language !== 'ur') ||
    !Array.isArray(candidate.users) ||
    !candidate.users.some((u) => u.id === 'owner')
  ) {
    return null;
  }

  // Reject backups or records with excluded legacy tax accounts or tax amounts
  if (
    (Array.isArray(candidate.accounts) &&
      candidate.accounts.some((a) => EXCLUDED_TAX_CODES.has(a.code))) ||
    (Array.isArray(candidate.journal) &&
      candidate.journal.some((j) =>
        j.lines.some((l) => EXCLUDED_TAX_CODES.has(l.accountCode) && (l.debitPaisa > 0 || l.creditPaisa > 0)),
      ))
  ) {
    return null;
  }

  const migratedUsers = candidate.users
    .map(migrateStoredUser)
    .filter((u): u is DemoStoredUser => Boolean(u));
  if (!migratedUsers.some((u) => u.id === 'owner')) {
    return null;
  }

  const defaults = createInitialDemoWorkspace();
  const dayClosings = Array.isArray(candidate.dayClosings) ? candidate.dayClosings : [];
  const closedMax = dayClosings.map((c) => c.date).sort().at(-1) ?? '';
  let businessDate = candidate.settings.businessDate || defaults.settings.businessDate;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(businessDate)) {
    businessDate = defaults.settings.businessDate;
  }
  if (closedMax && businessDate <= closedMax) {
    businessDate = getNextCalendarDate(closedMax);
  }

  if (
    candidate.schemaVersion === DEMO_SCHEMA_VERSION &&
    Array.isArray(candidate.accounts) &&
    Array.isArray(candidate.journal) &&
    Array.isArray(candidate.fifoLayers) &&
    Array.isArray(candidate.salaryAccruals) &&
    Array.isArray(candidate.expenses) &&
    Array.isArray(candidate.dayClosings) &&
    migratedUsers.every((_, idx) => Boolean(candidate.users?.[idx]?.passwordHash) && !candidate.users?.[idx]?.demoPassword)
  ) {
    return {
      ...(candidate as DemoWorkspaceRecord),
      settings: {
        ...candidate.settings,
        businessDate,
      },
      users: migratedUsers,
      counters: {
        ...defaults.counters,
        ...(candidate.counters ?? {}),
        supplierPurchaseSeq: {
          ...(candidate.counters?.supplierPurchaseSeq ?? {}),
        },
      },
    };
  }

  // Upgrade v1..v4 workspace cleanly while preserving saved settings, users, master records, and posted history
  const existingAccounts = Array.isArray(candidate.accounts)
    ? candidate.accounts
    : defaults.accounts;
  const existingCodes = new Set(existingAccounts.map((a) => a.code));
  const mergedAccounts = [
    ...existingAccounts,
    ...defaults.accounts.filter((a) => !existingCodes.has(a.code)),
  ];

  return {
    ...defaults,
    settings: {
      ...candidate.settings,
      businessDate,
      schemaVersion: DEMO_SCHEMA_VERSION,
    },
    unitSettings: candidate.unitSettings ?? defaults.unitSettings,
    users: migratedUsers,
    accounts: mergedAccounts,
    contacts: Array.isArray(candidate.contacts) ? candidate.contacts : [],
    employees: Array.isArray(candidate.employees) ? candidate.employees : [],
    products: Array.isArray(candidate.products) ? candidate.products : [],
    fifoLayers: Array.isArray(candidate.fifoLayers) ? candidate.fifoLayers : [],
    inventoryMovements: Array.isArray(candidate.inventoryMovements)
      ? candidate.inventoryMovements
      : [],
    docs: Array.isArray(candidate.docs) ? candidate.docs : [],
    journal: Array.isArray(candidate.journal) ? candidate.journal : [],
    settlements: Array.isArray(candidate.settlements) ? candidate.settlements : [],
    salaryAccruals: Array.isArray(candidate.salaryAccruals) ? candidate.salaryAccruals : [],
    expenses: Array.isArray(candidate.expenses) ? candidate.expenses : [],
    dayClosings,
    autoBackupEnabled: candidate.autoBackupEnabled !== false,
    lastSavedAt: candidate.lastSavedAt || candidate.settings.updatedAt || defaults.lastSavedAt,
    counters: {
      ...defaults.counters,
      ...(candidate.counters ?? {}),
      supplierPurchaseSeq: {
        ...(candidate.counters?.supplierPurchaseSeq ?? {}),
      },
    },
    processedRequestIds: candidate.processedRequestIds ?? {},
  };
}

export async function readDemoWorkspace(): Promise<{
  record: DemoWorkspaceRecord;
  backend: 'indexeddb' | 'memory-fallback';
}> {
  if (!hasIndexedDb()) {
    if (!memoryFallbackState) {
      memoryFallbackState = createInitialDemoWorkspace();
    }
    return {
      record: structuredClone(memoryFallbackState),
      backend: 'memory-fallback',
    };
  }

  try {
    const db = await openDemoDatabase();
    const raw = await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction(DEMO_DB_STORE, 'readonly');
      const store = tx.objectStore(DEMO_DB_STORE);
      const req = store.get(DEMO_DB_KEY);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('Failed to read IndexedDB'));
    });

    const migrated = migrateWorkspaceRecord(raw);
    if (migrated) {
      if ((raw as Partial<DemoWorkspaceRecord>)?.schemaVersion !== DEMO_SCHEMA_VERSION) {
        await writeDemoWorkspace(migrated);
      }
      return { record: migrated, backend: 'indexeddb' };
    }

    const seeded = createInitialDemoWorkspace();
    await writeDemoWorkspace(seeded);
    return { record: seeded, backend: 'indexeddb' };
  } catch {
    if (!memoryFallbackState) {
      memoryFallbackState = createInitialDemoWorkspace();
    }
    return {
      record: structuredClone(memoryFallbackState),
      backend: 'memory-fallback',
    };
  }
}

export async function writeDemoWorkspace(
  record: DemoWorkspaceRecord,
): Promise<'indexeddb' | 'memory-fallback'> {
  record.lastSavedAt = new Date().toISOString();
  if (!hasIndexedDb()) {
    memoryFallbackState = structuredClone(record);
    return 'memory-fallback';
  }

  try {
    const db = await openDemoDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(DEMO_DB_STORE, 'readwrite');
      const store = tx.objectStore(DEMO_DB_STORE);
      store.put(record, DEMO_DB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB write aborted'));
    });
    return 'indexeddb';
  } catch {
    memoryFallbackState = structuredClone(record);
    return 'memory-fallback';
  }
}

export function readDemoSession(): AuthSession | null {
  try {
    const raw = sessionStorage.getItem(DEMO_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AuthSession;
    if (!parsed.userId || !parsed.username) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeDemoSession(session: AuthSession | null): void {
  try {
    if (!session) {
      sessionStorage.removeItem(DEMO_SESSION_STORAGE_KEY);
    } else {
      sessionStorage.setItem(DEMO_SESSION_STORAGE_KEY, JSON.stringify(session));
    }
  } catch {
    // Ignore storage unavailability in restricted contexts
  }
}

export function clearMemoryDemoFallback(): void {
  memoryFallbackState = null;
}
