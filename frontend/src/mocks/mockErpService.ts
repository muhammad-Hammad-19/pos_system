import Decimal from 'decimal.js';
import {
  ALL_UNITS,
  COA_SUBGROUPS,
  PROTECTED_CONTROL_CODES,
  UOM_GROUPS,
  allocatePaymentOldestFirst,
  calculateFifoConsumption,
  changePasswordSchema,
  companyProfileSchema,
  composeLedgerNarration,
  computeBalanceSheet,
  computeContactPositionAtDate,
  computeOpenDaySummary,
  computeProductStockAtDate,
  computeProfitAndLoss,
  computeTradeBillTotals,
  computeTrialBalance,
  contactUpsertSchema,
  convertEntryToBaseQty,
  dayEndCloseSchema,
  distributeByLargestRemainder,
  employeeUpsertSchema,
  formatSupplierPurchaseRef,
  generateNextAccountCode,
  getDocumentOpenPaisa,
  getDocumentReturnedLineCostPaisa,
  getDocumentReturnedLineEntryQty,
  getDocumentReturnedLineTotalPaisa,
  getNextCalendarDate,
  isRouteAllowed,
  isSingleCountUnit,
  isValidEntryQty,
  languageSettingsSchema,
  loginSchema,
  normalizePakistaniPhone,
  openingCashSchema,
  openingContactSchema,
  openingStockSchema,
  packageSizesSchema,
  postAccountTransferSchema,
  postOtherIncomeSchema,
  postPartySetoffSchema,
  postPaymentBatchSchema,
  postPurchaseReturnSchema,
  postPurchaseSchema,
  postSalaryAccrualSchema,
  postSaleReturnSchema,
  postSaleSchema,
  postVoucherSchema,
  productUpsertSchema,
  qtyRound,
  resetDemoSchema,
  roundMoney,
  stockEventSchema,
  sumAccountDrCr,
  toMinorUnits,
  unitSettingsSchema,
  upsertCoaAccountSchema,
  userPrivilegesSchema,
  userUpsertSchema,
  type AccountLedgerReport,
  type AccountWithBalance,
  type AuthSession,
  type BackupRestoreSource,
  type BalanceSheetReport,
  type BootstrapPayload,
  type BulkImportResult,
  type BulkImportRowInput,
  type ChangePasswordInput,
  type ChartAccount,
  type CommandMeta,
  type CompanyProfileInput,
  type Contact,
  type ContactBalancesReport,
  type ContactLedgerReport,
  type ContactRoleView,
  type ContactSideBalances,
  type ContactUpsertInput,
  type ContactUpsertOutcome,
  type DailyTransactionsReport,
  type DashboardReport,
  type DayClosingRecord,
  type DayEndCloseInput,
  type DemoBackupMeta,
  type DemoBackupType,
  type DemoUser,
  type EditPurchaseInput,
  type EditSaleInput,
  type Employee,
  type EmployeeLedgerReport,
  type EmployeeUpsertInput,
  type ExpenseRecord,
  type ExpensesDetailReport,
  type FifoLayer,
  type IErpService,
  type InventoryMovement,
  type InvoiceRevisionRecord,
  type JournalEntry,
  type JournalLine,
  type LanguageSettingsInput,
  type LoginInput,
  type OpenDaySummary,
  type OpenItemPreview,
  type OpeningCashInput,
  type OpeningContactInput,
  type OpeningStockInput,
  type PackageSizesInput,
  type PaymentRouteKind,
  type PostAccountTransferInput,
  type PostOtherIncomeInput,
  type PostPartySetoffInput,
  type PostPaymentBatchInput,
  type PostPurchaseInput,
  type PostPurchaseReturnInput,
  type PostSalaryAccrualInput,
  type PostSaleInput,
  type PostSaleReturnInput,
  type PostVoucherInput,
  type Product,
  type ProductLedgerReport,
  type ProductProfitabilityReport,
  type ProductStockSummary,
  type ProductUpsertInput,
  type ProfitAndLossReport,
  type PurchaseSummaryReport,
  type RecoveryReport,
  type ResetDemoInput,
  type ReturnEvent,
  type ReturnLine,
  type RouteId,
  type SalesSummaryReport,
  type ServiceResult,
  type SettlementRecord,
  type StaffBalanceSummary,
  type StaffSalaryAccrual,
  type StockEventInput,
  type StockReport,
  type SupplierPurchaseReferenceEntry,
  type SupplierPurchaseReferencesPayload,
  type TradeDocument,
  type TradeDocumentLine,
  type TrialBalanceReport,
  type UnitSettings,
  type UnitSettingsInput,
  type UpsertCoaAccountInput,
  type UserPrivilegesInput,
  type UserUpsertInput,
  type WorkspaceSettings,
} from '@shared/index';
import {
  createInitialDemoWorkspace,
  migrateWorkspaceRecord,
  readDemoSession,
  readDemoWorkspace,
  writeDemoSession,
  writeDemoWorkspace,
  type DemoStoredUser,
  type DemoWorkspaceRecord,
} from './demoDb';
import {
  getBackupSnapshotById,
  hashDemoPassword,
  listBackupSnapshots,
  saveBackupSnapshot,
  sha256Hex,
  type BackupEnvelope,
} from './demoBackupArchive';
import { getLocalIsoDate, resolveTimezone } from '@/lib/date';
import { createRequestId } from '@/lib/utils';

export class MockErpService implements IErpService {
  private writeQueue: Promise<unknown> = Promise.resolve();

  private serializeWrite<T>(task: () => Promise<ServiceResult<T>>): Promise<ServiceResult<T>> {
    const run = this.writeQueue.then(task, task);
    this.writeQueue = run.catch(() => undefined);
    return run;
  }

  private async getCurrentActor(record: DemoWorkspaceRecord): Promise<DemoUser | null> {
    const session = readDemoSession();
    if (!session) return null;
    const found = record.users.find((u) => u.id === session.userId && u.active);
    if (!found) {
      writeDemoSession(null);
      return null;
    }
    return {
      id: found.id,
      username: found.username,
      displayName: found.displayName,
      isProtectedOwner: found.isProtectedOwner,
      active: found.active,
      privileges: [...found.privileges],
      linkedEmployeeId: found.linkedEmployeeId,
    };
  }

  private checkIdempotency<T>(
    record: DemoWorkspaceRecord,
    meta: CommandMeta | undefined,
    payload: unknown,
  ): { duplicate: boolean; conflict: boolean; cachedResult?: T } {
    if (!meta?.requestId) return { duplicate: false, conflict: false };
    const existing = record.processedRequestIds[meta.requestId];
    if (!existing) return { duplicate: false, conflict: false };
    const fingerprint = JSON.stringify(payload);
    if (existing.fingerprint !== fingerprint) {
      return { duplicate: false, conflict: true };
    }
    return { duplicate: true, conflict: false, cachedResult: existing.result as T | undefined };
  }

  private recordIdempotency(
    record: DemoWorkspaceRecord,
    meta: CommandMeta | undefined,
    payload: unknown,
    result?: unknown,
  ): void {
    if (!meta?.requestId) return;
    record.processedRequestIds[meta.requestId] = {
      at: new Date().toISOString(),
      fingerprint: JSON.stringify(payload),
      result,
    };
  }

  private nextDocRef(record: DemoWorkspaceRecord, prefix: string): string {
    record.counters.docSeq += 1;
    return `${prefix}-${String(record.counters.docSeq).padStart(4, '0')}`;
  }

  private collectUsedSupplierRefs(record: DemoWorkspaceRecord, supplierId: string): Set<string> {
    const used = new Set<string>();
    for (const d of record.docs) {
      if (d.kind !== 'purchase' || d.isOpening || d.contactId !== supplierId) continue;
      const ext = d.supplierRef?.trim().toLowerCase();
      if (ext) used.add(ext);
      const sys = d.supplierPurchaseRef?.trim().toLowerCase();
      if (sys) used.add(sys);
    }
    return used;
  }

  private peekNextSupplierPurchaseSeq(
    record: DemoWorkspaceRecord,
    supplier: Contact,
  ): { seq: number; ref: string } {
    let seq = record.counters.supplierPurchaseSeq?.[supplier.id] ?? 0;
    const prefix = `${supplier.code.trim().toUpperCase()}-`;
    for (const d of record.docs) {
      if (d.kind !== 'purchase' || d.isOpening || d.contactId !== supplier.id) continue;
      const sys = d.supplierPurchaseRef?.trim().toUpperCase() ?? '';
      if (sys.startsWith(prefix)) {
        const parsedSeq = Number.parseInt(sys.slice(prefix.length), 10);
        if (Number.isFinite(parsedSeq) && parsedSeq > seq) seq = parsedSeq;
      }
    }
    const usedRefs = this.collectUsedSupplierRefs(record, supplier.id);
    let nextSeq = seq + 1;
    let formatted = formatSupplierPurchaseRef(supplier.code, nextSeq);
    while (usedRefs.has(formatted.toLowerCase())) {
      nextSeq += 1;
      formatted = formatSupplierPurchaseRef(supplier.code, nextSeq);
    }
    return { seq: nextSeq, ref: formatted };
  }

  private nextLayerSeq(record: DemoWorkspaceRecord): number {
    record.counters.layerSeq += 1;
    return record.counters.layerSeq;
  }

  private nextContactCode(record: DemoWorkspaceRecord): string {
    let seq = Math.max(record.counters.contactSeq, record.contacts.length);
    let code = '';
    do {
      seq += 1;
      code = `C-${String(seq).padStart(3, '0')}`;
    } while (record.contacts.some((c) => c.code.toUpperCase() === code));
    record.counters.contactSeq = seq;
    return code;
  }

  private nextEmployeeCode(record: DemoWorkspaceRecord): string {
    let seq = Math.max(record.counters.employeeSeq, record.employees.length);
    let code = '';
    do {
      seq += 1;
      code = `EMP-${String(seq).padStart(3, '0')}`;
    } while (record.employees.some((e) => e.code.toUpperCase() === code));
    record.counters.employeeSeq = seq;
    return code;
  }

  private nextProductSku(record: DemoWorkspaceRecord): string {
    const maxFromProducts = record.products.reduce((max, p) => {
      const m = /^BT-(\d+)$/i.exec(p.sku);
      return m ? Math.max(max, Number(m[1])) : max;
    }, 100);
    let seq = Math.max(record.counters.skuSeq, maxFromProducts);
    let sku = '';
    do {
      seq += 1;
      sku = `BT-${String(seq).padStart(3, '0')}`;
    } while (
      record.products.some(
        (p) => p.sku.toUpperCase() === sku || p.barcode.toUpperCase() === sku,
      )
    );
    record.counters.skuSeq = seq;
    return sku;
  }

  private getAccountBalancePaisa(
    record: DemoWorkspaceRecord,
    accountCode: string,
    upToDate?: string,
  ): number {
    let bal = 0;
    for (const j of record.journal) {
      if (upToDate && j.date > upToDate) continue;
      for (const l of j.lines) {
        if (l.accountCode === accountCode) {
          bal += l.debitPaisa - l.creditPaisa;
        }
      }
    }
    return bal;
  }

  private validateBusinessDate(record: DemoWorkspaceRecord, date: string): string | null {
    if (date > record.settings.businessDate) {
      return 'validation.futureDateNotAllowed';
    }
    const latestClosed = record.dayClosings
      .map((c) => c.date)
      .sort()
      .at(-1);
    if (latestClosed && date <= latestClosed) {
      return 'utilities.closedDayNotAllowed';
    }
    return null;
  }

  private toPublicUser(user: DemoStoredUser): DemoUser {
    return {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      isProtectedOwner: user.isProtectedOwner,
      active: user.active,
      privileges: user.privileges.filter((id) => isRouteAllowed({ isProtectedOwner: false, privileges: user.privileges }, id)),
      linkedEmployeeId: user.linkedEmployeeId,
    };
  }

  private verifyStoredPassword(user: DemoStoredUser, plain: string): boolean {
    if (user.passwordHash && user.passwordSalt) {
      return hashDemoPassword(plain, user.passwordSalt) === user.passwordHash;
    }
    return Boolean(user.demoPassword && user.demoPassword === plain);
  }

  private buildExportWorkspace(record: DemoWorkspaceRecord): DemoWorkspaceRecord {
    const clean = structuredClone(record);
    clean.users = clean.users.map((u) => {
      const salt = u.passwordSalt || `${u.id}_salt_v5`;
      const hash = u.passwordHash || hashDemoPassword(u.demoPassword ?? 'demo123', salt);
      return {
        id: u.id,
        username: u.username,
        displayName: u.displayName,
        isProtectedOwner: u.isProtectedOwner,
        active: u.active,
        privileges: [...u.privileges],
        linkedEmployeeId: u.linkedEmployeeId,
        passwordSalt: salt,
        passwordHash: hash,
      };
    });
    return clean;
  }

  private async archiveBackupRecord(
    record: DemoWorkspaceRecord,
    type: DemoBackupType,
  ): Promise<{ meta: DemoBackupMeta; jsonText: string }> {
    const at = new Date().toISOString();
    const tz = resolveTimezone(record.settings.timezone);
    const day = getLocalIsoDate(tz, new Date(at));
    const exportWorkspace = this.buildExportWorkspace(record);
    const workspaceJson = JSON.stringify(exportWorkspace);
    const checksum = sha256Hex(workspaceJson);
    const envelope: BackupEnvelope = {
      format: 'isysware-demo-backup-v1',
      backupType: type,
      exportedAt: at,
      schemaVersion: exportWorkspace.schemaVersion,
      checksum,
      workspace: exportWorkspace,
    };
    const jsonText = JSON.stringify(envelope, null, 2);
    const slugType = type.toLowerCase().replace(/[^a-z]+/g, '-');
    const stamp = at.replace(/[-:]/g, '').replace('T', '_').replace(/\.\d+Z$/, 'Z');
    const meta: DemoBackupMeta = {
      id: `bkp_${createRequestId().slice(0, 12)}`,
      at,
      day,
      type,
      fileName: `TradingERP_${stamp}_${slugType}.json`,
      byteSize: new TextEncoder().encode(jsonText).byteLength,
      checksum,
      schemaVersion: exportWorkspace.schemaVersion,
    };
    await saveBackupSnapshot({ meta, jsonText });
    return { meta, jsonText };
  }

  private appendBalancedJournal(
    record: DemoWorkspaceRecord,
    params: {
      ref: string;
      date: string;
      type: JournalEntry['type'];
      desc: string;
      contactId?: string;
      sourceId?: string;
      actorName: string;
      lines: JournalLine[];
    },
  ): JournalEntry {
    const debitSum = params.lines.reduce((acc, l) => acc + l.debitPaisa, 0);
    const creditSum = params.lines.reduce((acc, l) => acc + l.creditPaisa, 0);
    if (debitSum <= 0 || debitSum !== creditSum) {
      throw new Error('Unbalanced journal entry rejected');
    }
    const entry: JournalEntry = {
      id: `jrn_${createRequestId().slice(0, 8)}`,
      ref: params.ref,
      date: params.date,
      type: params.type,
      desc: params.desc,
      contactId: params.contactId,
      sourceId: params.sourceId,
      actorName: params.actorName,
      createdAt: new Date().toISOString(),
      lines: params.lines.filter((l) => l.debitPaisa > 0 || l.creditPaisa > 0),
    };
    record.journal.push(entry);
    return entry;
  }

  // ==================== Bootstrap / Auth / Settings ====================

  async getBootstrapState(): Promise<ServiceResult<BootstrapPayload>> {
    try {
      const { record, backend } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      const session = actor ? readDemoSession() : null;
      return {
        ok: true,
        data: {
          settings: record.settings,
          unitSettings: record.unitSettings,
          session: session
            ? {
                ...session,
                displayName: actor?.displayName ?? session.displayName,
                privileges: actor?.privileges ?? session.privileges,
                isProtectedOwner: actor?.isProtectedOwner ?? session.isProtectedOwner,
              }
            : null,
          storageBackend: backend,
          requiresOwnerSetup: false,
        },
      };
    } catch (err) {
      return {
        ok: false,
        error: {
          code: 'STORAGE_ERROR',
          message: err instanceof Error ? err.message : 'Unable to initialize local demo workspace',
        },
      };
    }
  }

  async login(input: LoginInput): Promise<ServiceResult<AuthSession>> {
    const parsed = loginSchema.safeParse(input);
    if (!parsed.success) {
      return {
        ok: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Invalid login input',
        },
      };
    }

    const { record } = await readDemoWorkspace();
    const normalizedUsername = parsed.data.username.trim().toLowerCase();
    const matched = record.users.find((u) => u.username.toLowerCase() === normalizedUsername);

    if (!matched || !this.verifyStoredPassword(matched, parsed.data.password)) {
      return { ok: false, error: { code: 'UNAUTHORIZED', message: 'login.invalidCredentials' } };
    }
    if (!matched.active) {
      return { ok: false, error: { code: 'FORBIDDEN', message: 'login.inactiveUser' } };
    }

    const session: AuthSession = {
      userId: matched.id,
      username: matched.username,
      displayName: matched.displayName,
      isProtectedOwner: matched.isProtectedOwner,
      privileges: [...matched.privileges],
      loggedInAt: new Date().toISOString(),
    };
    writeDemoSession(session);
    return { ok: true, data: session };
  }

  async logout(): Promise<ServiceResult<void>> {
    writeDemoSession(null);
    return { ok: true, data: undefined };
  }

  async changePassword(input: ChangePasswordInput): Promise<ServiceResult<AuthSession>> {
    const parsed = changePasswordSchema.safeParse(input);
    if (!parsed.success) {
      return {
        ok: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Invalid password input',
        },
      };
    }
    const session = readDemoSession();
    if (!session) {
      return { ok: false, error: { code: 'UNAUTHORIZED', message: 'auth.tokenRequired' } };
    }
    return { ok: true, data: session };
  }

  /** Test double only: its fixture owner always exists, so first-run setup is never open. */
  async setupOwner(): Promise<ServiceResult<void>> {
    return { ok: false, error: { code: 'CONFLICT', message: 'auth.ownerAlreadyInitialized' } };
  }

  /** Test double only: exposes its JSON snapshot through the file-based backup contract. */
  async downloadBackupFile(
    backupId: string,
  ): Promise<ServiceResult<{ fileName: string; blob: Blob }>> {
    const snapshot = await this.getBackupSnapshotText(backupId);
    if (!snapshot.ok) return snapshot;
    return {
      ok: true,
      data: {
        fileName: snapshot.data.meta.fileName,
        blob: new Blob([snapshot.data.jsonText], { type: 'application/json' }),
      },
    };
  }

  /** Test double only: restores from a history entry or an uploaded JSON snapshot. */
  async restoreBackup(
    source: BackupRestoreSource,
    meta: CommandMeta,
  ): Promise<
    ServiceResult<{
      safetyBackup: DemoBackupMeta;
      restoredSchemaVersion: number;
      requiresReauth: boolean;
    }>
  > {
    let jsonText: string;
    if (source.kind === 'history') {
      const snapshot = await this.getBackupSnapshotText(source.backupId);
      if (!snapshot.ok) return snapshot;
      jsonText = snapshot.data.jsonText;
    } else {
      jsonText = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('read failed'));
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
        reader.readAsText(source.blob);
      });
    }
    const restored = await this.restoreBackupSnapshot(jsonText, meta);
    if (!restored.ok) return restored;
    return { ok: true, data: { ...restored.data, requiresReauth: false } };
  }

  async getSettings(): Promise<ServiceResult<WorkspaceSettings>> {
    const { record } = await readDemoWorkspace();
    return { ok: true, data: record.settings };
  }

  async updateLanguageSettings(
    input: LanguageSettingsInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<WorkspaceSettings>> {
    return this.serializeWrite(async () => {
      const parsed = languageSettingsSchema.safeParse(input);
      if (!parsed.success) {
        return {
          ok: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'validation.invalidTimezone',
          },
        };
      }
      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      if (!actor || !isRouteAllowed(actor, 'language')) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
      }

      const idem = this.checkIdempotency<WorkspaceSettings>(record, meta, {
        op: 'language',
        ...parsed.data,
      });
      if (idem.conflict) return { ok: false, error: { code: 'CONFLICT', message: 'Duplicate request ID conflict' } };
      if (idem.duplicate) return { ok: true, data: record.settings };

      const nextSettings: WorkspaceSettings = {
        ...record.settings,
        language: parsed.data.language,
        timezone: resolveTimezone(parsed.data.timezone),
        updatedAt: new Date().toISOString(),
      };
      record.settings = nextSettings;
      this.recordIdempotency(record, meta, { op: 'language', ...parsed.data }, nextSettings);
      await writeDemoWorkspace(record);
      return { ok: true, data: nextSettings };
    });
  }

  async updateCompanyProfile(
    input: CompanyProfileInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<WorkspaceSettings>> {
    return this.serializeWrite(async () => {
      const parsed = companyProfileSchema.safeParse(input);
      if (!parsed.success) {
        return {
          ok: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'validation.businessNameRequired',
          },
        };
      }
      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      if (!actor || !isRouteAllowed(actor, 'company')) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
      }

      const idem = this.checkIdempotency<WorkspaceSettings>(record, meta, {
        op: 'company',
        ...parsed.data,
      });
      if (idem.conflict) return { ok: false, error: { code: 'CONFLICT', message: 'Duplicate request ID conflict' } };
      if (idem.duplicate) return { ok: true, data: record.settings };

      const nextSettings: WorkspaceSettings = {
        ...record.settings,
        businessName: parsed.data.businessName,
        businessNameUr: parsed.data.businessNameUr,
        address: parsed.data.address,
        addressUr: parsed.data.addressUr,
        phone: parsed.data.phone,
        email: parsed.data.email,
        logoDataUrl: parsed.data.logoDataUrl,
        updatedAt: new Date().toISOString(),
      };
      record.settings = nextSettings;
      this.recordIdempotency(record, meta, { op: 'company', ...parsed.data }, nextSettings);
      await writeDemoWorkspace(record);
      return { ok: true, data: nextSettings };
    });
  }

  async checkRouteAccess(
    routeId: RouteId,
  ): Promise<ServiceResult<{ allowed: boolean; reason?: string }>> {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor) return { ok: true, data: { allowed: false, reason: 'UNAUTHORIZED' } };
    const allowed = isRouteAllowed(actor, routeId);
    return { ok: true, data: { allowed, reason: allowed ? undefined : 'FORBIDDEN' } };
  }

  // ==================== Batch F1: Contacts / Employees / Units / Products ====================

  private getContactRouteForView(view: ContactRoleView): RouteId {
    return view === 'customer' ? 'customers' : view === 'supplier' ? 'suppliers' : 'parties';
  }

  async listContacts(roleView?: ContactRoleView): Promise<ServiceResult<Contact[]>> {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor) return { ok: false, error: { code: 'UNAUTHORIZED', message: 'common.accessDenied' } };

    const filtered = record.contacts.filter((c) => {
      if (roleView === 'customer') return c.isCustomer;
      if (roleView === 'supplier') return c.isSupplier;
      if (roleView === 'party') return c.isCustomer && c.isSupplier;
      return true;
    });
    return { ok: true, data: filtered };
  }

  async upsertContact(
    input: ContactUpsertInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<ContactUpsertOutcome>> {
    return this.serializeWrite(async () => {
      const parsed = contactUpsertSchema.safeParse(input);
      if (!parsed.success) {
        return {
          ok: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'validation.nameRequired',
          },
        };
      }

      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      const requiredRoute = this.getContactRouteForView(parsed.data.roleView);
      if (!actor || !isRouteAllowed(actor, requiredRoute)) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
      }

      const idem = this.checkIdempotency<ContactUpsertOutcome>(record, meta, {
        op: 'upsertContact',
        ...parsed.data,
      });
      if (idem.conflict) return { ok: false, error: { code: 'CONFLICT', message: 'Duplicate request ID conflict' } };
      if (idem.duplicate && idem.cachedResult) return { ok: true, data: idem.cachedResult };

      const normalizedPhone = normalizePakistaniPhone(parsed.data.phone);
      const editing = parsed.data.id
        ? record.contacts.find((c) => c.id === parsed.data.id)
        : undefined;
      if (parsed.data.id && !editing) {
        return { ok: false, error: { code: 'NOT_FOUND', message: 'contacts.notFound' } };
      }

      const phoneConflict = normalizedPhone
        ? record.contacts.find(
            (c) => c.id !== editing?.id && c.normalizedPhone === normalizedPhone,
          )
        : undefined;

      if (phoneConflict) {
        const alreadyHasRole =
          (parsed.data.roleView === 'customer' && phoneConflict.isCustomer) ||
          (parsed.data.roleView === 'supplier' && phoneConflict.isSupplier) ||
          (parsed.data.roleView === 'party' &&
            phoneConflict.isCustomer &&
            phoneConflict.isSupplier);

        if (editing || alreadyHasRole) {
          return { ok: false, error: { code: 'CONFLICT', message: 'contacts.phoneExistsError' } };
        }
        if (!parsed.data.confirmDualRole) {
          return {
            ok: true,
            data: { status: 'needs_dual_role_confirmation', existingContact: phoneConflict },
          };
        }

        phoneConflict.isCustomer = true;
        phoneConflict.isSupplier = true;
        phoneConflict.active = true;
        phoneConflict.updatedAt = new Date().toISOString();
        const outcome: ContactUpsertOutcome = { status: 'saved', contact: phoneConflict };
        this.recordIdempotency(record, meta, { op: 'upsertContact', ...parsed.data }, outcome);
        await writeDemoWorkspace(record);
        return { ok: true, data: outcome };
      }

      const now = new Date().toISOString();
      let saved: Contact;
      if (editing) {
        editing.name = parsed.data.name;
        editing.nameUr = parsed.data.nameUr;
        editing.phone = parsed.data.phone;
        editing.normalizedPhone = normalizedPhone;
        editing.address = parsed.data.address;
        editing.email = parsed.data.email;
        if (parsed.data.roleView === 'customer') editing.isCustomer = true;
        if (parsed.data.roleView === 'supplier') editing.isSupplier = true;
        if (parsed.data.roleView === 'party') {
          editing.isCustomer = true;
          editing.isSupplier = true;
        }
        editing.updatedAt = now;
        saved = editing;
      } else {
        saved = {
          id: `con_${createRequestId().slice(0, 8)}`,
          code: this.nextContactCode(record),
          name: parsed.data.name,
          nameUr: parsed.data.nameUr,
          phone: parsed.data.phone,
          normalizedPhone,
          address: parsed.data.address,
          email: parsed.data.email,
          isCustomer: parsed.data.roleView === 'customer' || parsed.data.roleView === 'party',
          isSupplier: parsed.data.roleView === 'supplier' || parsed.data.roleView === 'party',
          active: true,
          hasActivity: false,
          createdAt: now,
          updatedAt: now,
        };
        record.contacts.push(saved);
      }

      const outcome: ContactUpsertOutcome = { status: 'saved', contact: saved };
      this.recordIdempotency(record, meta, { op: 'upsertContact', ...parsed.data }, outcome);
      await writeDemoWorkspace(record);
      return { ok: true, data: outcome };
    });
  }

  async setContactActive(
    id: string,
    active: boolean,
    meta: CommandMeta,
  ): Promise<ServiceResult<Contact>> {
    return this.serializeWrite(async () => {
      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      if (
        !actor ||
        (!isRouteAllowed(actor, 'customers') &&
          !isRouteAllowed(actor, 'suppliers') &&
          !isRouteAllowed(actor, 'parties'))
      ) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
      }
      const target = record.contacts.find((c) => c.id === id);
      if (!target) return { ok: false, error: { code: 'NOT_FOUND', message: 'contacts.notFound' } };
      target.active = active;
      target.updatedAt = new Date().toISOString();
      this.recordIdempotency(record, meta, { op: 'setContactActive', id, active }, target);
      await writeDemoWorkspace(record);
      return { ok: true, data: target };
    });
  }

  async deleteContact(id: string, meta: CommandMeta): Promise<ServiceResult<void>> {
    return this.serializeWrite(async () => {
      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      if (
        !actor ||
        (!isRouteAllowed(actor, 'customers') &&
          !isRouteAllowed(actor, 'suppliers') &&
          !isRouteAllowed(actor, 'parties'))
      ) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
      }
      const idx = record.contacts.findIndex((c) => c.id === id);
      if (idx < 0) return { ok: false, error: { code: 'NOT_FOUND', message: 'contacts.notFound' } };
      const target = record.contacts[idx]!;
      const hasRefs =
        target.hasActivity ||
        record.docs.some((d) => d.contactId === id) ||
        record.journal.some((j) => j.contactId === id);
      if (hasRefs) {
        return { ok: false, error: { code: 'CONFLICT', message: 'master.referencedCannotDelete' } };
      }
      record.contacts.splice(idx, 1);
      this.recordIdempotency(record, meta, { op: 'deleteContact', id });
      await writeDemoWorkspace(record);
      return { ok: true, data: undefined };
    });
  }

  async listEmployees(): Promise<ServiceResult<Employee[]>> {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor || !isRouteAllowed(actor, 'employees')) {
      return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
    }
    return { ok: true, data: record.employees };
  }

  async upsertEmployee(
    input: EmployeeUpsertInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<Employee>> {
    return this.serializeWrite(async () => {
      const parsed = employeeUpsertSchema.safeParse(input);
      if (!parsed.success) {
        return {
          ok: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'validation.nameRequired',
          },
        };
      }
      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      if (!actor || !isRouteAllowed(actor, 'employees')) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
      }

      const idem = this.checkIdempotency<Employee>(record, meta, {
        op: 'upsertEmployee',
        ...parsed.data,
      });
      if (idem.conflict) return { ok: false, error: { code: 'CONFLICT', message: 'Duplicate request ID conflict' } };
      if (idem.duplicate && idem.cachedResult) return { ok: true, data: idem.cachedResult };

      const normalizedPhone = normalizePakistaniPhone(parsed.data.phone);
      const editing = parsed.data.id
        ? record.employees.find((e) => e.id === parsed.data.id)
        : undefined;
      if (parsed.data.id && !editing) {
        return { ok: false, error: { code: 'NOT_FOUND', message: 'employees.notFound' } };
      }
      if (
        normalizedPhone &&
        record.employees.some((e) => e.id !== editing?.id && e.normalizedPhone === normalizedPhone)
      ) {
        return { ok: false, error: { code: 'CONFLICT', message: 'contacts.phoneExistsError' } };
      }

      const formattedSalary = roundMoney(parsed.data.salary).toFixed(2);
      const now = new Date().toISOString();
      let saved: Employee;

      if (editing) {
        editing.name = parsed.data.name;
        editing.designation = parsed.data.designation;
        editing.phone = parsed.data.phone;
        editing.normalizedPhone = normalizedPhone;
        editing.email = parsed.data.email;
        editing.address = parsed.data.address;
        editing.salary = formattedSalary;
        editing.pictureDataUrl = parsed.data.pictureDataUrl;
        editing.updatedAt = now;
        saved = editing;
      } else {
        saved = {
          id: `emp_${createRequestId().slice(0, 8)}`,
          code: this.nextEmployeeCode(record),
          name: parsed.data.name,
          designation: parsed.data.designation,
          phone: parsed.data.phone,
          normalizedPhone,
          email: parsed.data.email,
          address: parsed.data.address,
          salary: formattedSalary,
          pictureDataUrl: parsed.data.pictureDataUrl,
          active: true,
          hasActivity: false,
          createdAt: now,
          updatedAt: now,
        };
        record.employees.push(saved);
      }

      this.recordIdempotency(record, meta, { op: 'upsertEmployee', ...parsed.data }, saved);
      await writeDemoWorkspace(record);
      return { ok: true, data: saved };
    });
  }

  async setEmployeeActive(
    id: string,
    active: boolean,
    meta: CommandMeta,
  ): Promise<ServiceResult<Employee>> {
    return this.serializeWrite(async () => {
      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      if (!actor || !isRouteAllowed(actor, 'employees')) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
      }
      const target = record.employees.find((e) => e.id === id);
      if (!target) return { ok: false, error: { code: 'NOT_FOUND', message: 'employees.notFound' } };
      target.active = active;
      target.updatedAt = new Date().toISOString();
      this.recordIdempotency(record, meta, { op: 'setEmployeeActive', id, active }, target);
      await writeDemoWorkspace(record);
      return { ok: true, data: target };
    });
  }

  async deleteEmployee(id: string, meta: CommandMeta): Promise<ServiceResult<void>> {
    return this.serializeWrite(async () => {
      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      if (!actor || !isRouteAllowed(actor, 'employees')) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
      }
      const idx = record.employees.findIndex((e) => e.id === id);
      if (idx < 0) return { ok: false, error: { code: 'NOT_FOUND', message: 'employees.notFound' } };
      if (record.employees[idx]!.hasActivity) {
        return { ok: false, error: { code: 'CONFLICT', message: 'master.referencedCannotDelete' } };
      }
      record.employees.splice(idx, 1);
      this.recordIdempotency(record, meta, { op: 'deleteEmployee', id });
      await writeDemoWorkspace(record);
      return { ok: true, data: undefined };
    });
  }

  async getUnitSettings(): Promise<ServiceResult<UnitSettings>> {
    const { record } = await readDemoWorkspace();
    return { ok: true, data: record.unitSettings };
  }

  async updateUnitSettings(
    input: UnitSettingsInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<UnitSettings>> {
    return this.serializeWrite(async () => {
      const parsed = unitSettingsSchema.safeParse(input);
      if (!parsed.success) {
        return {
          ok: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'validation.atLeastOneUnit',
          },
        };
      }
      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      if (!actor || !isRouteAllowed(actor, 'units')) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
      }

      const idem = this.checkIdempotency<UnitSettings>(record, meta, {
        op: 'updateUnitSettings',
        ...parsed.data,
      });
      if (idem.conflict) return { ok: false, error: { code: 'CONFLICT', message: 'Duplicate request ID conflict' } };
      if (idem.duplicate && idem.cachedResult) return { ok: true, data: idem.cachedResult };

      const nextUnits: UnitSettings = {
        mode: parsed.data.mode,
        enabledUnits:
          parsed.data.mode === 'all'
            ? [...ALL_UNITS]
            : ALL_UNITS.filter((u) => parsed.data.enabledUnits.includes(u)),
        updatedAt: new Date().toISOString(),
      };
      record.unitSettings = nextUnits;
      this.recordIdempotency(record, meta, { op: 'updateUnitSettings', ...parsed.data }, nextUnits);
      await writeDemoWorkspace(record);
      return { ok: true, data: nextUnits };
    });
  }

  async listProducts(): Promise<ServiceResult<Product[]>> {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor) return { ok: false, error: { code: 'UNAUTHORIZED', message: 'common.accessDenied' } };
    return { ok: true, data: record.products };
  }

  async upsertProduct(
    input: ProductUpsertInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<Product>> {
    return this.serializeWrite(async () => {
      const parsed = productUpsertSchema.safeParse(input);
      if (!parsed.success) {
        return {
          ok: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'validation.productNameRequired',
          },
        };
      }
      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      if (!actor || !isRouteAllowed(actor, 'products')) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
      }

      const idem = this.checkIdempotency<Product>(record, meta, {
        op: 'upsertProduct',
        ...parsed.data,
      });
      if (idem.conflict) return { ok: false, error: { code: 'CONFLICT', message: 'Duplicate request ID conflict' } };
      if (idem.duplicate && idem.cachedResult) return { ok: true, data: idem.cachedResult };

      const editing = parsed.data.id
        ? record.products.find((p) => p.id === parsed.data.id)
        : undefined;
      if (parsed.data.id && !editing) {
        return { ok: false, error: { code: 'NOT_FOUND', message: 'products.notFound' } };
      }

      const enabledSet = new Set(
        record.unitSettings.mode === 'selected' ? record.unitSettings.enabledUnits : ALL_UNITS,
      );
      if (!editing) {
        const group = UOM_GROUPS.find((g) => g.category === parsed.data.measureCategory);
        if (
          !group ||
          !group.units.some((u) => u.name === parsed.data.unit) ||
          !enabledSet.has(parsed.data.unit)
        ) {
          return {
            ok: false,
            error: { code: 'VALIDATION_ERROR', message: 'products.incompatibleUnitError' },
          };
        }
      }

      const sku = editing ? editing.sku : this.nextProductSku(record);
      const barcode = parsed.data.barcode.trim() || sku;
      const dupBarcode = record.products.some(
        (p) =>
          p.id !== editing?.id &&
          (p.barcode.toUpperCase() === barcode.toUpperCase() ||
            p.sku.toUpperCase() === barcode.toUpperCase()),
      );
      if (dupBarcode) {
        return { ok: false, error: { code: 'CONFLICT', message: 'products.duplicateBarcodeError' } };
      }

      const cost = roundMoney(parsed.data.cost).toFixed(2);
      const wholesale = roundMoney(parsed.data.wholesale).toFixed(2);
      const retail = roundMoney(parsed.data.retail).toFixed(2);
      const minStock = new Decimal(parsed.data.minStock).toString();
      const effectiveUnit = editing ? editing.unit : parsed.data.unit;
      const sanitizedPackRatios = isSingleCountUnit(effectiveUnit) ? parsed.data.packRatios : {};
      const now = new Date().toISOString();
      let saved: Product;

      if (editing) {
        editing.name = parsed.data.name;
        editing.nameUr = parsed.data.nameUr;
        editing.category = parsed.data.category;
        editing.packing = parsed.data.packing;
        editing.barcode = barcode;
        editing.pictureDataUrl = parsed.data.pictureDataUrl;
        editing.minStock = minStock;
        editing.cost = cost;
        editing.wholesale = wholesale;
        editing.retail = retail;
        if (isSingleCountUnit(editing.unit)) {
          editing.packRatios = { ...editing.packRatios, ...sanitizedPackRatios };
        }
        editing.updatedAt = now;
        saved = editing;
      } else {
        saved = {
          id: `prd_${createRequestId().slice(0, 8)}`,
          sku,
          name: parsed.data.name,
          nameUr: parsed.data.nameUr,
          category: parsed.data.category,
          measureCategory: parsed.data.measureCategory,
          unit: parsed.data.unit,
          packing: parsed.data.packing,
          barcode,
          pictureDataUrl: parsed.data.pictureDataUrl,
          minStock,
          cost,
          wholesale,
          retail,
          packRatios: sanitizedPackRatios,
          openingStock: '0',
          active: true,
          hasActivity: false,
          createdAt: now,
          updatedAt: now,
        };
        record.products.push(saved);
      }

      this.recordIdempotency(record, meta, { op: 'upsertProduct', ...parsed.data }, saved);
      await writeDemoWorkspace(record);
      return { ok: true, data: saved };
    });
  }

  async updateProductPackageSizes(
    input: PackageSizesInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<Product>> {
    return this.serializeWrite(async () => {
      const parsed = packageSizesSchema.safeParse(input);
      if (!parsed.success) {
        return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'products.invalidPackageSize' } };
      }
      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      if (!actor || !isRouteAllowed(actor, 'products')) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
      }
      const target = record.products.find((p) => p.id === parsed.data.productId);
      if (!target || !isSingleCountUnit(target.unit)) {
        return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'products.packageSingleCountOnly' } };
      }
      target.packRatios = { ...parsed.data.packRatios };
      target.updatedAt = new Date().toISOString();
      this.recordIdempotency(record, meta, { op: 'updateProductPackageSizes', ...parsed.data }, target);
      await writeDemoWorkspace(record);
      return { ok: true, data: target };
    });
  }

  async setProductActive(
    id: string,
    active: boolean,
    meta: CommandMeta,
  ): Promise<ServiceResult<Product>> {
    return this.serializeWrite(async () => {
      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      if (!actor || !isRouteAllowed(actor, 'products')) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
      }
      const target = record.products.find((p) => p.id === id);
      if (!target) return { ok: false, error: { code: 'NOT_FOUND', message: 'products.notFound' } };
      target.active = active;
      target.updatedAt = new Date().toISOString();
      this.recordIdempotency(record, meta, { op: 'setProductActive', id, active }, target);
      await writeDemoWorkspace(record);
      return { ok: true, data: target };
    });
  }

  async deleteProduct(id: string, meta: CommandMeta): Promise<ServiceResult<void>> {
    return this.serializeWrite(async () => {
      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      if (!actor || !isRouteAllowed(actor, 'products')) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
      }
      const idx = record.products.findIndex((p) => p.id === id);
      if (idx < 0) return { ok: false, error: { code: 'NOT_FOUND', message: 'products.notFound' } };
      const target = record.products[idx]!;
      const hasRefs =
        target.hasActivity ||
        record.inventoryMovements.some((m) => m.productId === id) ||
        record.fifoLayers.some((l) => l.productId === id);
      if (hasRefs) {
        return { ok: false, error: { code: 'CONFLICT', message: 'master.referencedCannotDelete' } };
      }
      record.products.splice(idx, 1);
      this.recordIdempotency(record, meta, { op: 'deleteProduct', id });
      await writeDemoWorkspace(record);
      return { ok: true, data: undefined };
    });
  }

  async bulkImportProducts(
    rows: BulkImportRowInput[],
    meta: CommandMeta,
  ): Promise<ServiceResult<BulkImportResult>> {
    return this.serializeWrite(async () => {
      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      if (!actor || !isRouteAllowed(actor, 'products')) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
      }
      const idem = this.checkIdempotency<BulkImportResult>(record, meta, {
        op: 'bulkImportProducts',
        rows,
      });
      if (idem.conflict) return { ok: false, error: { code: 'CONFLICT', message: 'Duplicate request ID conflict' } };
      if (idem.duplicate && idem.cachedResult) return { ok: true, data: idem.cachedResult };

      if (rows.length === 0 || rows.length > 1000) {
        return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'import.invalidRowCount' } };
      }

      const enabledSet = new Set(
        record.unitSettings.mode === 'selected' ? record.unitSettings.enabledUnits : ALL_UNITS,
      );
      const existingKeys = new Set(
        record.products.map((p) => `${p.name.trim().toLowerCase()}|${p.unit}`),
      );

      const created: Product[] = [];
      const newLayers: FifoLayer[] = [];
      const newMovements: InventoryMovement[] = [];
      const pendingJournals: Array<{ ref: string; valuePaisa: number; name: string }> = [];
      const now = new Date().toISOString();
      const dt = record.settings.businessDate;

      for (const row of rows) {
        const key = `${row.name.trim().toLowerCase()}|${row.unit}`;
        if (!row.name.trim() || !row.category.trim()) {
          return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'import.validationFailed' } };
        }
        if (!enabledSet.has(row.unit)) {
          return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'products.incompatibleUnitError' } };
        }
        if (existingKeys.has(key)) {
          return { ok: false, error: { code: 'CONFLICT', message: 'import.duplicateProductError' } };
        }
        if (!isValidEntryQty(row.openingQty, row.unit, true) || !isValidEntryQty(row.minStock, row.unit, true)) {
          return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'validation.invalidMeasurePrecision' } };
        }
        const group = UOM_GROUPS.find((g) => g.units.some((u) => u.name === row.unit));
        if (!group) {
          return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'validation.invalidUnit' } };
        }

        existingKeys.add(key);
        const sku = this.nextProductSku(record);
        const openingDec = new Decimal(row.openingQty);
        const costStr = roundMoney(row.cost).toFixed(2);
        const productId = `prd_${createRequestId().slice(0, 8)}`;

        const product: Product = {
          id: productId,
          sku,
          name: row.name.trim(),
          nameUr: row.nameUr.trim(),
          category: row.category.trim(),
          measureCategory: group.category,
          unit: row.unit,
          packing: '',
          barcode: sku,
          pictureDataUrl: '',
          minStock: new Decimal(row.minStock).toString(),
          cost: costStr,
          wholesale: roundMoney(row.wholesale).toFixed(2),
          retail: roundMoney(row.retail).toFixed(2),
          packRatios: {},
          openingStock: openingDec.toString(),
          active: true,
          hasActivity: openingDec.gt(0),
          createdAt: now,
          updatedAt: now,
        };
        created.push(product);

        if (openingDec.gt(0)) {
          const ref = this.nextDocRef(record, 'STK');
          const valuePaisa = toMinorUnits(openingDec.mul(new Decimal(costStr)));
          newLayers.push({
            id: `lyr_${createRequestId().slice(0, 8)}`,
            productId,
            sourceRef: ref,
            businessDate: dt,
            seq: this.nextLayerSeq(record),
            originalQty: openingDec.toString(),
            remainingQty: openingDec.toString(),
            originalValuePaisa: valuePaisa,
            remainingValuePaisa: valuePaisa,
          });
          newMovements.push({
            id: `mov_${createRequestId().slice(0, 8)}`,
            date: dt,
            ref,
            productId,
            unit: row.unit,
            qtyChange: openingDec.toString(),
            costPaisa: valuePaisa,
            reason: 'Opening stock',
            kind: 'opening',
            actorName: actor.displayName,
            createdAt: now,
          });
          if (valuePaisa > 0) {
            pendingJournals.push({ ref, valuePaisa, name: product.name });
          }
        }
      }

      record.products.push(...created);
      record.fifoLayers.push(...newLayers);
      record.inventoryMovements.push(...newMovements);
      for (const pj of pendingJournals) {
        this.appendBalancedJournal(record, {
          ref: pj.ref,
          date: dt,
          type: 'Opening',
          desc: `Bulk opening stock · ${pj.name}`,
          actorName: actor.displayName,
          lines: [
            { accountCode: '1200', debitPaisa: pj.valuePaisa, creditPaisa: 0 },
            { accountCode: '3000', debitPaisa: 0, creditPaisa: pj.valuePaisa },
          ],
        });
      }

      const result: BulkImportResult = { importedCount: created.length, products: created };
      this.recordIdempotency(record, meta, { op: 'bulkImportProducts', rows }, result);
      await writeDemoWorkspace(record);
      return { ok: true, data: result };
    });
  }

  // ==================== Batch F2: Opening Balances ====================

  async listAccounts(): Promise<ServiceResult<AccountWithBalance[]>> {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor) return { ok: false, error: { code: 'UNAUTHORIZED', message: 'common.accessDenied' } };

    const result: AccountWithBalance[] = record.accounts.map((acc) => ({
      ...acc,
      balancePaisa: this.getAccountBalancePaisa(record, acc.code),
    }));
    return { ok: true, data: result };
  }

  async listOpeningRegister(): Promise<ServiceResult<JournalEntry[]>> {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor) return { ok: false, error: { code: 'UNAUTHORIZED', message: 'common.accessDenied' } };
    const entries = record.journal
      .filter((j) => j.type === 'Opening')
      .slice()
      .reverse();
    return { ok: true, data: entries };
  }

  async postOpeningContact(
    input: OpeningContactInput,
    roleView: ContactRoleView,
    meta: CommandMeta,
  ): Promise<ServiceResult<JournalEntry[]>> {
    return this.serializeWrite(async () => {
      const parsed = openingContactSchema.safeParse(input);
      if (!parsed.success) {
        return {
          ok: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'validation.invalidAmount',
          },
        };
      }
      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      const requiredRoute: RouteId =
        roleView === 'customer' ? 'openCustomer' : roleView === 'supplier' ? 'openSupplier' : 'openParty';
      if (!actor || !isRouteAllowed(actor, requiredRoute)) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
      }

      const dateErr = this.validateBusinessDate(record, parsed.data.date);
      if (dateErr) return { ok: false, error: { code: 'VALIDATION_ERROR', message: dateErr } };

      const idem = this.checkIdempotency<JournalEntry[]>(record, meta, {
        op: 'postOpeningContact',
        roleView,
        ...parsed.data,
      });
      if (idem.conflict) return { ok: false, error: { code: 'CONFLICT', message: 'Duplicate request ID conflict' } };
      if (idem.duplicate && idem.cachedResult) return { ok: true, data: idem.cachedResult };

      const contact = record.contacts.find((c) => c.id === parsed.data.contactId);
      if (!contact) {
        return { ok: false, error: { code: 'NOT_FOUND', message: 'contacts.notFound' } };
      }
      if (
        record.docs.some((d) => d.contactId === contact.id && d.isOpening) ||
        record.journal.some((j) => j.contactId === contact.id && j.type === 'Opening')
      ) {
        return { ok: false, error: { code: 'CONFLICT', message: 'opening.duplicateContactOpening' } };
      }
      if (record.docs.some((d) => d.contactId === contact.id && d.date < parsed.data.date)) {
        return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'opening.dateAfterInvoices' } };
      }

      const receivablePaisa = toMinorUnits(parsed.data.receivable);
      const payablePaisa = toMinorUnits(parsed.data.payable);

      if (roleView === 'customer') {
        contact.isCustomer = true;
      } else if (roleView === 'supplier') {
        contact.isSupplier = true;
      } else {
        if (receivablePaisa > 0) contact.isCustomer = true;
        if (payablePaisa > 0) contact.isSupplier = true;
      }
      contact.hasActivity = true;

      const baseRef = this.nextDocRef(record, 'OB');
      const createdJournals: JournalEntry[] = [];
      const now = new Date().toISOString();

      if (receivablePaisa > 0) {
        const ref = `${baseRef}-DR`;
        if (roleView === 'supplier') {
          // Supplier opening receivable = Supplier Advance asset (1110)
          createdJournals.push(
            this.appendBalancedJournal(record, {
              ref,
              date: parsed.data.date,
              type: 'Opening',
              desc: `Opening receivable (supplier advance) · ${contact.name}${parsed.data.note ? ` · ${parsed.data.note}` : ''}`,
              contactId: contact.id,
              sourceId: `opn_${createRequestId().slice(0, 8)}`,
              actorName: actor.displayName,
              lines: [
                { accountCode: '1110', debitPaisa: receivablePaisa, creditPaisa: 0 },
                { accountCode: '3000', debitPaisa: 0, creditPaisa: receivablePaisa },
              ],
            }),
          );
        } else {
          const docId = `doc_${createRequestId().slice(0, 8)}`;
          record.docs.push({
            id: docId,
            ref,
            kind: 'sale',
            isOpening: true,
            contactId: contact.id,
            date: parsed.data.date,
            paymentAccountCode: '1000',
            note: parsed.data.note,
            billDiscountPct: '0',
            billDiscountPaisa: 0,
            chargesPaisa: 0,
            grossPaisa: receivablePaisa,
            itemDiscountPaisa: 0,
            netPaisa: receivablePaisa,
            totalPaisa: receivablePaisa,
            paidPaisa: 0,
            offsetPaisa: 0,
            returned: false,
            returns: [],
            lines: [],
            actorName: actor.displayName,
            createdAt: now,
          });
          createdJournals.push(
            this.appendBalancedJournal(record, {
              ref,
              date: parsed.data.date,
              type: 'Opening',
              desc: `Opening receivable · ${contact.name}${parsed.data.note ? ` · ${parsed.data.note}` : ''}`,
              contactId: contact.id,
              sourceId: docId,
              actorName: actor.displayName,
              lines: [
                { accountCode: '1100', debitPaisa: receivablePaisa, creditPaisa: 0 },
                { accountCode: '3000', debitPaisa: 0, creditPaisa: receivablePaisa },
              ],
            }),
          );
        }
      }

      if (payablePaisa > 0) {
        const ref = `${baseRef}-CR`;
        if (roleView === 'customer') {
          // Customer opening payable = Customer Advance liability (2010)
          createdJournals.push(
            this.appendBalancedJournal(record, {
              ref,
              date: parsed.data.date,
              type: 'Opening',
              desc: `Opening payable (customer advance) · ${contact.name}${parsed.data.note ? ` · ${parsed.data.note}` : ''}`,
              contactId: contact.id,
              sourceId: `opn_${createRequestId().slice(0, 8)}`,
              actorName: actor.displayName,
              lines: [
                { accountCode: '3000', debitPaisa: payablePaisa, creditPaisa: 0 },
                { accountCode: '2010', debitPaisa: 0, creditPaisa: payablePaisa },
              ],
            }),
          );
        } else {
          const docId = `doc_${createRequestId().slice(0, 8)}`;
          record.docs.push({
            id: docId,
            ref,
            kind: 'purchase',
            isOpening: true,
            contactId: contact.id,
            date: parsed.data.date,
            paymentAccountCode: '1000',
            note: parsed.data.note,
            billDiscountPct: '0',
            billDiscountPaisa: 0,
            chargesPaisa: 0,
            grossPaisa: payablePaisa,
            itemDiscountPaisa: 0,
            netPaisa: payablePaisa,
            totalPaisa: payablePaisa,
            paidPaisa: 0,
            offsetPaisa: 0,
            returned: false,
            returns: [],
            lines: [],
            actorName: actor.displayName,
            createdAt: now,
          });
          createdJournals.push(
            this.appendBalancedJournal(record, {
              ref,
              date: parsed.data.date,
              type: 'Opening',
              desc: `Opening payable · ${contact.name}${parsed.data.note ? ` · ${parsed.data.note}` : ''}`,
              contactId: contact.id,
              sourceId: docId,
              actorName: actor.displayName,
              lines: [
                { accountCode: '3000', debitPaisa: payablePaisa, creditPaisa: 0 },
                { accountCode: '2000', debitPaisa: 0, creditPaisa: payablePaisa },
              ],
            }),
          );
        }
      }

      this.recordIdempotency(
        record,
        meta,
        { op: 'postOpeningContact', roleView, ...parsed.data },
        createdJournals,
      );
      await writeDemoWorkspace(record);
      return { ok: true, data: createdJournals };
    });
  }

  async postOpeningStock(
    input: OpeningStockInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<JournalEntry>> {
    return this.serializeWrite(async () => {
      const parsed = openingStockSchema.safeParse(input);
      if (!parsed.success) {
        return {
          ok: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'validation.invalidMeasurePrecision',
          },
        };
      }
      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      if (!actor || !isRouteAllowed(actor, 'openStock')) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
      }

      const dateErr = this.validateBusinessDate(record, parsed.data.date);
      if (dateErr) return { ok: false, error: { code: 'VALIDATION_ERROR', message: dateErr } };

      const idem = this.checkIdempotency<JournalEntry>(record, meta, {
        op: 'postOpeningStock',
        ...parsed.data,
      });
      if (idem.conflict) return { ok: false, error: { code: 'CONFLICT', message: 'Duplicate request ID conflict' } };
      if (idem.duplicate && idem.cachedResult) return { ok: true, data: idem.cachedResult };

      const product = record.products.find((p) => p.id === parsed.data.productId);
      if (!product) return { ok: false, error: { code: 'NOT_FOUND', message: 'products.notFound' } };

      if (!isValidEntryQty(parsed.data.qty, product.unit, false)) {
        return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'validation.invalidMeasurePrecision' } };
      }
      if (record.inventoryMovements.some((m) => m.productId === product.id)) {
        return { ok: false, error: { code: 'CONFLICT', message: 'opening.stockHistoryExists' } };
      }

      const qtyDec = new Decimal(parsed.data.qty);
      const costDec = new Decimal(parsed.data.cost);
      const valuePaisa = toMinorUnits(qtyDec.mul(costDec));
      if (valuePaisa <= 0) {
        return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'opening.stockValuePositive' } };
      }

      const ref = this.nextDocRef(record, 'OB');
      const now = new Date().toISOString();

      record.fifoLayers.push({
        id: `lyr_${createRequestId().slice(0, 8)}`,
        productId: product.id,
        sourceRef: ref,
        businessDate: parsed.data.date,
        seq: this.nextLayerSeq(record),
        originalQty: qtyDec.toString(),
        remainingQty: qtyDec.toString(),
        originalValuePaisa: valuePaisa,
        remainingValuePaisa: valuePaisa,
      });
      record.inventoryMovements.push({
        id: `mov_${createRequestId().slice(0, 8)}`,
        date: parsed.data.date,
        ref,
        productId: product.id,
        unit: product.unit,
        qtyChange: qtyDec.toString(),
        costPaisa: valuePaisa,
        reason: `Opening stock · ${parsed.data.note}`,
        kind: 'opening',
        actorName: actor.displayName,
        createdAt: now,
      });
      product.hasActivity = true;

      const entry = this.appendBalancedJournal(record, {
        ref,
        date: parsed.data.date,
        type: 'Opening',
        desc: `Opening stock · ${product.name} · ${parsed.data.note}`,
        actorName: actor.displayName,
        lines: [
          { accountCode: '1200', debitPaisa: valuePaisa, creditPaisa: 0 },
          { accountCode: '3000', debitPaisa: 0, creditPaisa: valuePaisa },
        ],
      });

      this.recordIdempotency(record, meta, { op: 'postOpeningStock', ...parsed.data }, entry);
      await writeDemoWorkspace(record);
      return { ok: true, data: entry };
    });
  }

  async postOpeningCash(
    input: OpeningCashInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<JournalEntry>> {
    return this.serializeWrite(async () => {
      const parsed = openingCashSchema.safeParse(input);
      if (!parsed.success) {
        return {
          ok: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'validation.invalidAmount',
          },
        };
      }
      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      if (!actor || !isRouteAllowed(actor, 'openCash')) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
      }

      const dateErr = this.validateBusinessDate(record, parsed.data.date);
      if (dateErr) return { ok: false, error: { code: 'VALIDATION_ERROR', message: dateErr } };

      const idem = this.checkIdempotency<JournalEntry>(record, meta, {
        op: 'postOpeningCash',
        ...parsed.data,
      });
      if (idem.conflict) return { ok: false, error: { code: 'CONFLICT', message: 'Duplicate request ID conflict' } };
      if (idem.duplicate && idem.cachedResult) return { ok: true, data: idem.cachedResult };

      const account = record.accounts.find(
        (a) => a.code === parsed.data.accountCode && a.isCashBank && a.active,
      );
      if (!account) {
        return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'validation.accountRequired' } };
      }
      if (record.journal.some((j) => j.lines.some((l) => l.accountCode === account.code))) {
        return { ok: false, error: { code: 'CONFLICT', message: 'opening.accountActivityExists' } };
      }

      const amountPaisa = toMinorUnits(parsed.data.amount);
      const ref = this.nextDocRef(record, 'OB');
      const entry = this.appendBalancedJournal(record, {
        ref,
        date: parsed.data.date,
        type: 'Opening',
        desc: `Opening cash / bank · ${account.name} · ${parsed.data.note}`,
        actorName: actor.displayName,
        lines: [
          { accountCode: account.code, debitPaisa: amountPaisa, creditPaisa: 0 },
          { accountCode: '3000', debitPaisa: 0, creditPaisa: amountPaisa },
        ],
      });

      this.recordIdempotency(record, meta, { op: 'postOpeningCash', ...parsed.data }, entry);
      await writeDemoWorkspace(record);
      return { ok: true, data: entry };
    });
  }

  // ==================== Batch F2: Stock Summary, Movements & FOC/Expiry/Breakage ====================

  async listProductStockSummaries(): Promise<ServiceResult<ProductStockSummary[]>> {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor) return { ok: false, error: { code: 'UNAUTHORIZED', message: 'common.accessDenied' } };

    const summaries: ProductStockSummary[] = record.products.map((p) => {
      const layers = record.fifoLayers.filter((l) => l.productId === p.id);
      const onHand = layers.reduce(
        (acc, l) => acc.plus(new Decimal(l.remainingQty)),
        new Decimal(0),
      );
      const stockValuePaisa = layers.reduce((acc, l) => acc + l.remainingValuePaisa, 0);
      const lastPurchaseLine = record.docs
        .filter((d) => d.kind === 'purchase' && !d.isOpening && !d.returned)
        .flatMap((d) => d.lines)
        .filter((l) => l.productId === p.id)
        .at(-1);

      return {
        productId: p.id,
        onHandQty: qtyRound(onHand).toString(),
        stockValuePaisa,
        lastPurchaseRate: lastPurchaseLine?.ratePerEnteredUnit ?? null,
      };
    });

    return { ok: true, data: summaries };
  }

  async listInventoryMovements(
    kinds?: InventoryMovement['kind'][],
  ): Promise<ServiceResult<InventoryMovement[]>> {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor) return { ok: false, error: { code: 'UNAUTHORIZED', message: 'common.accessDenied' } };

    const list = kinds?.length
      ? record.inventoryMovements.filter((m) => kinds.includes(m.kind))
      : record.inventoryMovements;
    return { ok: true, data: list.slice().reverse() };
  }

  async postStockEvent(
    input: StockEventInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<InventoryMovement>> {
    return this.serializeWrite(async () => {
      const parsed = stockEventSchema.safeParse(input);
      if (!parsed.success) {
        return {
          ok: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'validation.invalidMeasurePrecision',
          },
        };
      }
      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      if (!actor || !isRouteAllowed(actor, 'stockEvents')) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
      }

      const dateErr = this.validateBusinessDate(record, parsed.data.date);
      if (dateErr) return { ok: false, error: { code: 'VALIDATION_ERROR', message: dateErr } };

      const idem = this.checkIdempotency<InventoryMovement>(record, meta, {
        op: 'postStockEvent',
        ...parsed.data,
      });
      if (idem.conflict) return { ok: false, error: { code: 'CONFLICT', message: 'Duplicate request ID conflict' } };
      if (idem.duplicate && idem.cachedResult) return { ok: true, data: idem.cachedResult };

      const product = record.products.find((p) => p.id === parsed.data.productId);
      if (!product) return { ok: false, error: { code: 'NOT_FOUND', message: 'products.notFound' } };

      if (!isValidEntryQty(parsed.data.qty, product.unit, false)) {
        return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'validation.invalidMeasurePrecision' } };
      }

      const qtyDec = new Decimal(parsed.data.qty);
      const ref = this.nextDocRef(record, 'STK');
      const now = new Date().toISOString();
      let movement: InventoryMovement;

      if (parsed.data.eventType === 'foc_in') {
        record.fifoLayers.push({
          id: `lyr_${createRequestId().slice(0, 8)}`,
          productId: product.id,
          sourceRef: ref,
          businessDate: parsed.data.date,
          seq: this.nextLayerSeq(record),
          originalQty: qtyDec.toString(),
          remainingQty: qtyDec.toString(),
          originalValuePaisa: 0,
          remainingValuePaisa: 0,
        });
        movement = {
          id: `mov_${createRequestId().slice(0, 8)}`,
          date: parsed.data.date,
          ref,
          productId: product.id,
          unit: product.unit,
          qtyChange: qtyDec.toString(),
          costPaisa: 0,
          reason: `FOC · ${parsed.data.note}`,
          kind: 'foc_in',
          actorName: actor.displayName,
          createdAt: now,
        };
      } else {
        const productLayers = record.fifoLayers.filter((l) => l.productId === product.id);
        const consumed = calculateFifoConsumption(productLayers, qtyDec);
        if (!consumed.ok) {
          return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'stock.insufficientStock' } };
        }
        for (const upd of consumed.data.updatedLayers) {
          const targetLayer = record.fifoLayers.find((l) => l.id === upd.layerId);
          if (targetLayer) {
            targetLayer.remainingQty = upd.remainingQty;
            targetLayer.remainingValuePaisa = upd.remainingValuePaisa;
          }
        }
        const label = parsed.data.eventType === 'expiry' ? 'Expiry' : 'Breakage / Damage';
        const costPaisa = consumed.data.totalCostPaisa;
        movement = {
          id: `mov_${createRequestId().slice(0, 8)}`,
          date: parsed.data.date,
          ref,
          productId: product.id,
          unit: product.unit,
          qtyChange: qtyDec.neg().toString(),
          costPaisa,
          reason: `${label} · ${parsed.data.note}`,
          kind: parsed.data.eventType,
          actorName: actor.displayName,
          createdAt: now,
        };
        if (costPaisa > 0) {
          this.appendBalancedJournal(record, {
            ref,
            date: parsed.data.date,
            type: 'Adjustment',
            desc: `${label} · ${product.name} · ${parsed.data.note}`,
            actorName: actor.displayName,
            lines: [
              { accountCode: '6020', debitPaisa: costPaisa, creditPaisa: 0 },
              { accountCode: '1200', debitPaisa: 0, creditPaisa: costPaisa },
            ],
          });
        }
      }

      product.hasActivity = true;
      record.inventoryMovements.push(movement);
      this.recordIdempotency(record, meta, { op: 'postStockEvent', ...parsed.data }, movement);
      await writeDemoWorkspace(record);
      return { ok: true, data: movement };
    });
  }

  // ==================== Batch F2: Purchases & Purchase Returns ====================

  async listTradeDocuments(
    kind: 'purchase' | 'sale',
    options?: { includeOpening?: boolean },
  ): Promise<ServiceResult<TradeDocument[]>> {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor) return { ok: false, error: { code: 'UNAUTHORIZED', message: 'common.accessDenied' } };

    const docs = record.docs
      .filter(
        (d) =>
          d.kind === kind &&
          !d.isOtherIncome &&
          (options?.includeOpening ? true : !d.isOpening),
      )
      .slice()
      .reverse();
    return { ok: true, data: docs };
  }

  async getSupplierPurchaseReferences(
    contactId: string,
  ): Promise<ServiceResult<SupplierPurchaseReferencesPayload>> {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor || !isRouteAllowed(actor, 'purchase')) {
      return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
    }

    const supplier = record.contacts.find((c) => c.id === contactId && c.active);
    if (!supplier) {
      return { ok: false, error: { code: 'NOT_FOUND', message: 'purchase.supplierRequired' } };
    }

    const { ref: suggestedRef } = this.peekNextSupplierPurchaseSeq(record, supplier);
    const previousRefs: SupplierPurchaseReferenceEntry[] = [];
    const seen = new Set<string>();

    const supplierDocs = record.docs
      .filter((d) => d.kind === 'purchase' && !d.isOpening && d.contactId === supplier.id)
      .slice()
      .reverse();

    for (const d of supplierDocs) {
      const extRef = d.supplierRef?.trim();
      if (extRef && !seen.has(extRef.toLowerCase())) {
        seen.add(extRef.toLowerCase());
        previousRefs.push({
          docId: d.id,
          invoiceRef: d.ref,
          refValue: extRef,
          refKind: 'external',
          date: d.date,
          totalPaisa: d.totalPaisa,
        });
      }
      const sysRef = d.supplierPurchaseRef?.trim();
      if (sysRef && !seen.has(sysRef.toLowerCase())) {
        seen.add(sysRef.toLowerCase());
        previousRefs.push({
          docId: d.id,
          invoiceRef: d.ref,
          refValue: sysRef,
          refKind: 'system',
          date: d.date,
          totalPaisa: d.totalPaisa,
        });
      }
    }

    return {
      ok: true,
      data: {
        contactId: supplier.id,
        supplierCode: supplier.code,
        suggestedRef,
        previousRefs,
      },
    };
  }

  async postPurchase(
    input: PostPurchaseInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<TradeDocument>> {
    return this.serializeWrite(async () => {
      const parsed = postPurchaseSchema.safeParse(input);
      if (!parsed.success) {
        return {
          ok: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'purchase.invalidBill',
          },
        };
      }

      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      if (!actor || !isRouteAllowed(actor, 'purchase')) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
      }
      if (parsed.data.addOwnCash && !isRouteAllowed(actor, 'purchaseAddOwnCash')) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'purchase.ownCashForbidden' } };
      }

      const dateErr = this.validateBusinessDate(record, parsed.data.date);
      if (dateErr) return { ok: false, error: { code: 'VALIDATION_ERROR', message: dateErr } };

      const idem = this.checkIdempotency<TradeDocument>(record, meta, {
        op: 'postPurchase',
        ...parsed.data,
      });
      if (idem.conflict) return { ok: false, error: { code: 'CONFLICT', message: 'Duplicate request ID conflict' } };
      if (idem.duplicate && idem.cachedResult) return { ok: true, data: idem.cachedResult };

      const supplier = record.contacts.find((c) => c.id === parsed.data.contactId && c.active);
      if (!supplier) {
        return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'purchase.supplierRequired' } };
      }

      const normalizedSupplierRef = parsed.data.supplierRef.trim().toLowerCase();
      if (!parsed.data.useAutoSupplierRef && normalizedSupplierRef) {
        const usedRefs = this.collectUsedSupplierRefs(record, supplier.id);
        if (usedRefs.has(normalizedSupplierRef)) {
          return {
            ok: false,
            error: { code: 'CONFLICT', message: 'purchase.duplicateSupplierRef' },
          };
        }
      }

      const payAccount = record.accounts.find(
        (a) => a.code === parsed.data.paymentAccountCode && a.isCashBank && a.active,
      );
      if (!payAccount) {
        return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'validation.accountRequired' } };
      }

      const enabledUnits =
        record.unitSettings.mode === 'selected' ? record.unitSettings.enabledUnits : ALL_UNITS;

      const billDiscPct = new Decimal(parsed.data.billDiscountPct || '0');
      const chargesDec = new Decimal(parsed.data.charges || '0');
      const paidDec = new Decimal(parsed.data.paidAmount || '0');
      if (
        !billDiscPct.isFinite() ||
        billDiscPct.lt(0) ||
        billDiscPct.gt(100) ||
        !chargesDec.isFinite() ||
        chargesDec.lt(0) ||
        !paidDec.isFinite() ||
        paidDec.lt(0)
      ) {
        return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'purchase.invalidTotals' } };
      }

      interface PreparedLine {
        id: string;
        product: Product;
        entryUnit: string;
        paidEntryDec: Decimal;
        bonusEntryDec: Decimal;
        basePaidDec: Decimal;
        baseBonusDec: Decimal;
        factorDec: Decimal;
        rateDec: Decimal;
        discountPctStr: string;
        discountPaisa: number;
      }

      const preparedLines: PreparedLine[] = [];
      for (let i = 0; i < parsed.data.items.length; i++) {
        const item = parsed.data.items[i]!;
        const product = record.products.find((p) => p.id === item.productId && p.active);
        if (!product) {
          return { ok: false, error: { code: 'NOT_FOUND', message: 'products.notFound' } };
        }
        if (!enabledUnits.includes(item.entryUnit) && item.entryUnit !== product.unit) {
          return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'products.incompatibleUnitError' } };
        }
        const paidConv = convertEntryToBaseQty(
          product.unit,
          item.paidQty,
          item.entryUnit,
          product.packRatios,
        );
        if (!paidConv.ok) {
          return { ok: false, error: { code: 'VALIDATION_ERROR', message: paidConv.error } };
        }

        const bonusEntryStr = item.bonusQty || '0';
        if (!isValidEntryQty(bonusEntryStr, item.entryUnit, true)) {
          return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'validation.invalidMeasurePrecision' } };
        }
        const bonusDec = new Decimal(bonusEntryStr);
        const baseBonusDec = qtyRound(bonusDec.mul(paidConv.factor));

        const rateDec = new Decimal(item.ratePerEnteredUnit || '0');
        if (!rateDec.isFinite() || rateDec.lt(0)) {
          return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'validation.invalidAmount' } };
        }
        if (paidConv.baseQty.gt(0) && rateDec.lte(0)) {
          return {
            ok: false,
            error: { code: 'VALIDATION_ERROR', message: 'purchase.ratePositiveRequired' },
          };
        }

        const grossPaisa = toMinorUnits(
          roundMoney(new Decimal(item.paidQty).mul(rateDec)),
        );
        const discPaisa = toMinorUnits(item.discountAmount || '0');
        if (discPaisa < 0 || discPaisa > grossPaisa) {
          return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'purchase.discountExceedsGross' } };
        }

        preparedLines.push({
          id: `line_${createRequestId().slice(0, 8)}`,
          product,
          entryUnit: item.entryUnit,
          paidEntryDec: new Decimal(item.paidQty),
          bonusEntryDec: bonusDec,
          basePaidDec: paidConv.baseQty,
          baseBonusDec,
          factorDec: paidConv.factor,
          rateDec,
          discountPctStr: new Decimal(item.discountPct || '0').toFixed(2),
          discountPaisa: discPaisa,
        });
      }

      const totals = computeTradeBillTotals(
        preparedLines.map((l) => ({
          id: l.id,
          paidQty: l.paidEntryDec,
          ratePerEnteredUnit: l.rateDec,
          discountPaisa: l.discountPaisa,
        })),
        billDiscPct,
        chargesDec,
      );

      const paidPaisa = toMinorUnits(paidDec);
      if (paidPaisa > totals.invoiceTotalPaisa) {
        return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'purchase.paidExceedsTotal' } };
      }

      if (paidPaisa > 0 && payAccount.code !== '1000') {
        const cashBal = this.getAccountBalancePaisa(record, payAccount.code, parsed.data.date);
        if (paidPaisa > cashBal) {
          return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'purchase.insufficientFunds' } };
        }
      }

      const docId = `doc_${createRequestId().slice(0, 8)}`;
      const ref = this.nextDocRef(record, 'PUR');
      const now = new Date().toISOString();

      let reservedSupplierPurchaseRef: string | undefined;
      if (parsed.data.useAutoSupplierRef) {
        const nextSupSeq = this.peekNextSupplierPurchaseSeq(record, supplier);
        if (!record.counters.supplierPurchaseSeq) {
          record.counters.supplierPurchaseSeq = {};
        }
        record.counters.supplierPurchaseSeq[supplier.id] = nextSupSeq.seq;
        reservedSupplierPurchaseRef = nextSupSeq.ref;
      }

      const docLines: TradeDocumentLine[] = preparedLines.map((pl, idx) => {
        const comp = totals.lines[idx]!;
        const totalEntryDec = pl.paidEntryDec.plus(pl.bonusEntryDec);
        const baseTotalDec = qtyRound(pl.basePaidDec.plus(pl.baseBonusDec));
        const layerId = `lyr_${createRequestId().slice(0, 8)}`;

        record.fifoLayers.push({
          id: layerId,
          productId: pl.product.id,
          sourceRef: ref,
          sourceDocId: docId,
          businessDate: parsed.data.date,
          seq: this.nextLayerSeq(record),
          originalQty: baseTotalDec.toString(),
          remainingQty: baseTotalDec.toString(),
          originalValuePaisa: comp.lineTotalPaisa,
          remainingValuePaisa: comp.lineTotalPaisa,
        });

        record.inventoryMovements.push({
          id: `mov_${createRequestId().slice(0, 8)}`,
          date: parsed.data.date,
          ref,
          productId: pl.product.id,
          unit: pl.product.unit,
          qtyChange: baseTotalDec.toString(),
          costPaisa: comp.lineTotalPaisa,
          reason: pl.bonusEntryDec.gt(0)
            ? `Purchase (+${pl.bonusEntryDec.toString()} ${pl.entryUnit} bonus)`
            : 'Purchase',
          kind: 'purchase',
          actorName: actor.displayName,
          createdAt: now,
        });

        pl.product.hasActivity = true;

        return {
          id: pl.id,
          productId: pl.product.id,
          productName: pl.product.name,
          productNameUr: pl.product.nameUr,
          stockUnit: pl.product.unit,
          entryUnit: pl.entryUnit,
          paidEntryQty: pl.paidEntryDec.toString(),
          bonusEntryQty: pl.bonusEntryDec.toString(),
          totalEntryQty: totalEntryDec.toString(),
          basePaidQty: pl.basePaidDec.toString(),
          baseBonusQty: pl.baseBonusDec.toString(),
          baseTotalQty: baseTotalDec.toString(),
          stockFactor: pl.factorDec.toString(),
          ratePerEnteredUnit: pl.rateDec.toString(),
          grossPaisa: comp.grossPaisa,
          lineDiscountPct: pl.discountPctStr,
          lineDiscountPaisa: comp.lineDiscountPaisa,
          billDiscountAllocatedPaisa: comp.billDiscountAllocatedPaisa,
          chargesAllocatedPaisa: comp.chargesAllocatedPaisa,
          netPaisa: comp.netBeforeBillPaisa - comp.billDiscountAllocatedPaisa,
          totalPaisa: comp.lineTotalPaisa,
          layerId,
        };
      });

      const previousBalancePaisa = this.getEligibleOpenDocs(record, supplier.id, 'purchase').reduce(
        (acc, d) => acc + getDocumentOpenPaisa(d),
        0,
      );

      const doc: TradeDocument = {
        id: docId,
        ref,
        kind: 'purchase',
        isOpening: false,
        contactId: supplier.id,
        supplierRef: parsed.data.useAutoSupplierRef ? '' : parsed.data.supplierRef,
        supplierPurchaseRef: reservedSupplierPurchaseRef,
        date: parsed.data.date,
        paymentAccountCode: payAccount.code,
        note: parsed.data.note,
        billDiscountPct: billDiscPct.toFixed(2),
        billDiscountPaisa: totals.billDiscountPaisa,
        chargesPaisa: totals.chargesPaisa,
        chargesReason: totals.chargesPaisa > 0 ? parsed.data.chargesReason?.trim() || undefined : undefined,
        grossPaisa: totals.grossTotalPaisa,
        itemDiscountPaisa: totals.itemDiscountTotalPaisa,
        netPaisa: totals.netGoodsPaisa,
        totalPaisa: totals.invoiceTotalPaisa,
        paidPaisa,
        previousBalancePaisa,
        offsetPaisa: 0,
        returned: false,
        returns: [],
        lines: docLines,
        actorName: actor.displayName,
        createdAt: now,
      };

      record.docs.push(doc);
      // Canonical party promotion if customer becomes supplier via purchase
      supplier.isSupplier = true;
      supplier.hasActivity = true;

      if (totals.invoiceTotalPaisa > 0) {
        this.appendBalancedJournal(record, {
          ref,
          date: parsed.data.date,
          type: 'Purchase',
          desc: `Purchase invoice · ${supplier.name}`,
          contactId: supplier.id,
          sourceId: docId,
          actorName: actor.displayName,
          lines: [
            { accountCode: '1200', debitPaisa: totals.invoiceTotalPaisa, creditPaisa: 0 },
            { accountCode: '2000', debitPaisa: 0, creditPaisa: totals.invoiceTotalPaisa },
          ],
        });
      }

      if (paidPaisa > 0) {
        this.appendBalancedJournal(record, {
          ref,
          date: parsed.data.date,
          type: 'Payment',
          desc: `Invoice payment · ${supplier.name}`,
          contactId: supplier.id,
          sourceId: docId,
          actorName: actor.displayName,
          lines: [
            { accountCode: '2000', debitPaisa: paidPaisa, creditPaisa: 0 },
            { accountCode: payAccount.code, debitPaisa: 0, creditPaisa: paidPaisa },
          ],
        });
        record.settlements.push({
          id: `stl_${createRequestId().slice(0, 8)}`,
          date: parsed.data.date,
          ref,
          contactId: supplier.id,
          docId,
          kind: 'Payment',
          accountCode: payAccount.code,
          amountPaisa: paidPaisa,
          createdAt: now,
        });
      }

      this.recordIdempotency(record, meta, { op: 'postPurchase', ...parsed.data }, doc);
      await writeDemoWorkspace(record);
      return { ok: true, data: doc };
    });
  }

  async postPurchaseReturn(
    input: PostPurchaseReturnInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<ReturnEvent>> {
    return this.serializeWrite(async () => {
      const parsed = postPurchaseReturnSchema.safeParse(input);
      if (!parsed.success) {
        return {
          ok: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'purchaseReturn.reasonRequired',
          },
        };
      }

      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      if (!actor || !isRouteAllowed(actor, 'purchaseReturns')) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
      }

      const idem = this.checkIdempotency<ReturnEvent>(record, meta, {
        op: 'postPurchaseReturn',
        ...parsed.data,
      });
      if (idem.conflict) return { ok: false, error: { code: 'CONFLICT', message: 'Duplicate request ID conflict' } };
      if (idem.duplicate && idem.cachedResult) return { ok: true, data: idem.cachedResult };

      const doc = record.docs.find(
        (d) => d.id === parsed.data.purchaseDocId && d.kind === 'purchase' && !d.isOpening,
      );
      if (!doc) {
        return { ok: false, error: { code: 'NOT_FOUND', message: 'purchaseReturn.originalRequired' } };
      }
      if (doc.returned || doc.offsetPaisa > 0) {
        return { ok: false, error: { code: 'CONFLICT', message: 'purchaseReturn.notEligible' } };
      }

      const dt = record.settings.businessDate;
      const now = new Date().toISOString();
      const returnLines: ReturnLine[] = [];
      const layerUpdates: Array<{ layer: FifoLayer; nextQty: string; nextVal: number; costPaisa: number; baseQty: string }> = [];

      for (const item of parsed.data.items) {
        const origLine = doc.lines[item.lineIndex];
        if (!origLine) {
          return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'purchaseReturn.invalidLine' } };
        }
        const retEntryStr = item.returnEntryQty.trim();
        if (!retEntryStr || new Decimal(retEntryStr).lte(0)) continue;

        if (!isValidEntryQty(retEntryStr, origLine.entryUnit, false)) {
          return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'validation.invalidMeasurePrecision' } };
        }

        const retEntryDec = new Decimal(retEntryStr);
        const prevEntryDec = getDocumentReturnedLineEntryQty(doc, item.lineIndex);
        const origTotalEntryDec = new Decimal(origLine.totalEntryQty);
        const remainingEntryDec = origTotalEntryDec.minus(prevEntryDec);

        if (retEntryDec.gt(remainingEntryDec)) {
          return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'purchaseReturn.exceedsRemaining' } };
        }

        const isFinalLineReturn = retEntryDec.eq(remainingEntryDec);
        const factorDec = new Decimal(origLine.stockFactor);
        const retBaseDec = isFinalLineReturn
          ? qtyRound(
              new Decimal(origLine.baseTotalQty).minus(
                doc.returns
                  .flatMap((r) => r.lines)
                  .filter((l) => l.lineIndex === item.lineIndex)
                  .reduce((acc, l) => acc.plus(new Decimal(l.returnedBaseQty)), new Decimal(0)),
              ),
            )
          : qtyRound(retEntryDec.mul(factorDec));

        // Verify original acquisition FIFO layer still holds enough unconsumed stock
        const layer = record.fifoLayers.find(
          (l) =>
            l.id === origLine.layerId ||
            (!origLine.layerId && l.sourceDocId === doc.id && l.productId === origLine.productId),
        );
        if (!layer || new Decimal(layer.remainingQty).lt(retBaseDec)) {
          return {
            ok: false,
            error: { code: 'CONFLICT', message: 'purchaseReturn.stockAlreadyConsumed' },
          };
        }

        const prevLineTotalPaisa = getDocumentReturnedLineTotalPaisa(doc, item.lineIndex);
        const lineReturnPaisa = isFinalLineReturn
          ? Math.max(0, origLine.totalPaisa - prevLineTotalPaisa)
          : new Decimal(origLine.totalPaisa)
              .mul(prevEntryDec.plus(retEntryDec))
              .div(origTotalEntryDec)
              .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
              .toNumber() - prevLineTotalPaisa;

        const layerRemQty = new Decimal(layer.remainingQty);
        const isLayerFull = retBaseDec.eq(layerRemQty);
        const costPaisa = isLayerFull
          ? layer.remainingValuePaisa
          : new Decimal(layer.remainingValuePaisa)
              .mul(retBaseDec)
              .div(layerRemQty)
              .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
              .toNumber();

        layerUpdates.push({
          layer,
          nextQty: qtyRound(layerRemQty.minus(retBaseDec)).toString(),
          nextVal: Math.max(0, layer.remainingValuePaisa - costPaisa),
          costPaisa,
          baseQty: retBaseDec.toString(),
        });

        returnLines.push({
          lineIndex: item.lineIndex,
          productId: origLine.productId,
          productName: origLine.productName,
          entryUnit: origLine.entryUnit,
          returnedEntryQty: retEntryDec.toString(),
          returnedBaseQty: retBaseDec.toString(),
          totalPaisa: lineReturnPaisa,
          costPaisa,
        });
      }

      if (returnLines.length === 0) {
        return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'purchaseReturn.enterQuantity' } };
      }

      const returnTotalPaisa = returnLines.reduce((acc, l) => acc + l.totalPaisa, 0);
      const totalCostPaisa = returnLines.reduce((acc, l) => acc + l.costPaisa, 0);
      const openBeforePaisa = getDocumentOpenPaisa(doc);
      const payableReductionPaisa = Math.min(returnTotalPaisa, openBeforePaisa);
      const excessPaisa = Math.max(0, returnTotalPaisa - payableReductionPaisa);

      let refundAccountCode: string | undefined;
      if (excessPaisa > 0 && parsed.data.refundMode === 'account') {
        const acc = record.accounts.find(
          (a) => a.code === parsed.data.refundAccountCode && a.isCashBank && a.active,
        );
        if (!acc) {
          return {
            ok: false,
            error: { code: 'VALIDATION_ERROR', message: 'purchaseReturn.selectRefundAccount' },
          };
        }
        refundAccountCode = acc.code;
      }

      const ref = this.nextDocRef(record, 'RET');

      // Apply layer & movement updates atomically
      layerUpdates.forEach((upd, i) => {
        upd.layer.remainingQty = upd.nextQty;
        upd.layer.remainingValuePaisa = upd.nextVal;
        const rl = returnLines[i]!;
        const product = record.products.find((p) => p.id === rl.productId);
        record.inventoryMovements.push({
          id: `mov_${createRequestId().slice(0, 8)}`,
          date: dt,
          ref,
          productId: rl.productId,
          unit: product?.unit ?? rl.entryUnit,
          qtyChange: new Decimal(upd.baseQty).neg().toString(),
          costPaisa: upd.costPaisa,
          reason: `Purchase return · ${parsed.data.reason}`,
          kind: 'purchase_return',
          actorName: actor.displayName,
          createdAt: now,
        });
      });

      const variancePaisa = totalCostPaisa - returnTotalPaisa;
      const supplier = record.contacts.find((c) => c.id === doc.contactId);
      const previousBalancePaisa = doc.contactId
        ? this.getEligibleOpenDocs(record, doc.contactId, 'purchase').reduce(
            (acc, d) => acc + getDocumentOpenPaisa(d),
            0,
          )
        : 0;
      const returnEvent: ReturnEvent = {
        id: `ret_${createRequestId().slice(0, 8)}`,
        returnRef: ref,
        returnDate: dt,
        reason: parsed.data.reason,
        totalPaisa: returnTotalPaisa,
        costPaisa: totalCostPaisa,
        variancePaisa,
        refundPaisa: excessPaisa > 0 && parsed.data.refundMode === 'account' ? excessPaisa : 0,
        refundMode: parsed.data.refundMode,
        refundAccountCode,
        previousBalancePaisa,
        lines: returnLines,
        createdAt: now,
      };

      doc.returns.push(returnEvent);
      doc.returned = doc.lines.every((line, idx) =>
        getDocumentReturnedLineEntryQty(doc, idx).eq(new Decimal(line.totalEntryQty)),
      );

      // Balanced debit note journal: reduce AP (2000) + receivable/refund (1110) vs Inventory (1200) + variance (6020)
      const debitNoteLines: JournalLine[] = [];
      if (payableReductionPaisa > 0) {
        debitNoteLines.push({ accountCode: '2000', debitPaisa: payableReductionPaisa, creditPaisa: 0 });
      }
      if (excessPaisa > 0) {
        debitNoteLines.push({ accountCode: '1110', debitPaisa: excessPaisa, creditPaisa: 0 });
      }
      if (totalCostPaisa > 0) {
        debitNoteLines.push({ accountCode: '1200', debitPaisa: 0, creditPaisa: totalCostPaisa });
      }
      if (variancePaisa > 0) {
        debitNoteLines.push({ accountCode: '6020', debitPaisa: variancePaisa, creditPaisa: 0 });
      } else if (variancePaisa < 0) {
        debitNoteLines.push({ accountCode: '6020', debitPaisa: 0, creditPaisa: -variancePaisa });
      }

      if (debitNoteLines.length > 0) {
        this.appendBalancedJournal(record, {
          ref,
          date: dt,
          type: 'Debit note',
          desc: `Purchase return · ${doc.ref} · ${parsed.data.reason}`,
          contactId: doc.contactId,
          sourceId: doc.id,
          actorName: actor.displayName,
          lines: debitNoteLines,
        });
      }

      if (excessPaisa > 0 && refundAccountCode) {
        this.appendBalancedJournal(record, {
          ref,
          date: dt,
          type: 'Refund',
          desc: `Supplier refund · ${supplier?.name ?? doc.ref}`,
          contactId: doc.contactId,
          sourceId: doc.id,
          actorName: actor.displayName,
          lines: [
            { accountCode: refundAccountCode, debitPaisa: excessPaisa, creditPaisa: 0 },
            { accountCode: '1110', debitPaisa: 0, creditPaisa: excessPaisa },
          ],
        });
        record.settlements.push({
          id: `stl_${createRequestId().slice(0, 8)}`,
          date: dt,
          ref,
          contactId: doc.contactId,
          docId: doc.id,
          kind: 'Refund received',
          accountCode: refundAccountCode,
          amountPaisa: excessPaisa,
          createdAt: now,
        });
      }

      this.recordIdempotency(record, meta, { op: 'postPurchaseReturn', ...parsed.data }, returnEvent);
      await writeDemoWorkspace(record);
      return { ok: true, data: returnEvent };
    });
  }

  // ==================== Batch F3: Sales & Sales Returns ====================

  private getContactJournalBalancePaisa(
    record: DemoWorkspaceRecord,
    contactId: string,
    accountCode: string,
    upToDate?: string,
  ): number {
    let bal = 0;
    for (const j of record.journal) {
      if (j.contactId !== contactId) continue;
      if (upToDate && j.date > upToDate) continue;
      for (const l of j.lines) {
        if (l.accountCode === accountCode) {
          bal += l.debitPaisa - l.creditPaisa;
        }
      }
    }
    return bal;
  }

  private getEligibleOpenDocs(
    record: DemoWorkspaceRecord,
    contactId: string,
    side: 'sale' | 'purchase',
    upToDate?: string,
  ): TradeDocument[] {
    return record.docs
      .filter(
        (d) =>
          d.contactId === contactId &&
          d.kind === side &&
          !d.returned &&
          (!upToDate || d.date <= upToDate) &&
          getDocumentOpenPaisa(d) > 0,
      )
      .sort((a, b) => a.date.localeCompare(b.date) || a.ref.localeCompare(b.ref));
  }

  async getLastSoldRates(): Promise<
    ServiceResult<Record<string, { rate: string; unit: string }>>
  > {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor) return { ok: false, error: { code: 'UNAUTHORIZED', message: 'common.accessDenied' } };

    const map: Record<string, { rate: string; unit: string }> = {};
    for (const doc of record.docs) {
      if (doc.kind !== 'sale' || doc.isOpening || doc.returned) continue;
      for (const line of doc.lines) {
        map[line.productId] = {
          rate: line.ratePerEnteredUnit,
          unit: line.entryUnit,
        };
      }
    }
    return { ok: true, data: map };
  }

  async getContactSideBalances(
    contactId?: string,
  ): Promise<ServiceResult<ContactSideBalances[]>> {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor) return { ok: false, error: { code: 'UNAUTHORIZED', message: 'common.accessDenied' } };

    const targets = contactId
      ? record.contacts.filter((c) => c.id === contactId)
      : record.contacts;

    const balances: ContactSideBalances[] = targets.map((c) => {
      const arOpen = this.getEligibleOpenDocs(record, c.id, 'sale').reduce(
        (acc, d) => acc + getDocumentOpenPaisa(d),
        0,
      );
      const apOpen = this.getEligibleOpenDocs(record, c.id, 'purchase').reduce(
        (acc, d) => acc + getDocumentOpenPaisa(d),
        0,
      );
      const customerAdvance = Math.max(0, -this.getContactJournalBalancePaisa(record, c.id, '2010'));
      const supplierAdvance = Math.max(0, this.getContactJournalBalancePaisa(record, c.id, '1110'));

      return {
        contactId: c.id,
        receivableArPaisa: arOpen,
        payableApPaisa: apOpen,
        customerAdvancePaisa: customerAdvance,
        supplierAdvancePaisa: supplierAdvance,
      };
    });

    return { ok: true, data: balances };
  }

  async listInvoiceRevisions(
    _kind: 'purchase' | 'sale',
    docId: string,
  ): Promise<ServiceResult<InvoiceRevisionRecord[]>> {
    const map = (this as unknown as { revisionsByDoc?: Map<string, InvoiceRevisionRecord[]> })
      .revisionsByDoc;
    return { ok: true, data: map?.get(docId) ?? [] };
  }

  async editPurchaseInvoice(
    id: string,
    input: EditPurchaseInput,
    _meta: CommandMeta,
  ): Promise<ServiceResult<TradeDocument>> {
    return this.serializeWrite(async () => {
      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      const doc = record.docs.find((d) => d.id === id && d.kind === 'purchase');
      if (!doc) return { ok: false, error: { code: 'NOT_FOUND', message: 'Purchase not found' } };
      const chargesPaisa = toMinorUnits(new Decimal(input.charges || '0'));
      const nextChargesReason = chargesPaisa > 0 ? input.chargesReason?.trim() ?? '' : '';
      const nextNote = input.note.trim();
      const nextSupplierRef = input.supplierRef.trim();
      const billDiscPct = new Decimal(input.billDiscountPct || '0');
      const linesChanged =
        input.items.length !== doc.lines.length ||
        input.items.some((item, idx) => {
          const old = doc.lines[idx]!;
          return (
            item.productId !== old.productId ||
            item.entryUnit !== old.entryUnit ||
            !new Decimal(item.paidQty).eq(new Decimal(old.paidEntryQty)) ||
            !new Decimal(item.ratePerEnteredUnit || '0').eq(new Decimal(old.ratePerEnteredUnit))
          );
        });
      const changed =
        input.contactId !== doc.contactId ||
        input.date !== doc.date ||
        nextSupplierRef !== (doc.supplierRef ?? '') ||
        !billDiscPct.eq(new Decimal(doc.billDiscountPct || '0')) ||
        chargesPaisa !== doc.chargesPaisa ||
        nextChargesReason !== (doc.chargesReason ?? '') ||
        nextNote !== doc.note ||
        linesChanged;
      if (!changed) {
        return {
          ok: false,
          error: { code: 'VALIDATION_ERROR', message: 'trade.noChangesDetected' },
        };
      }
      const computed = computeTradeBillTotals(
        input.items.map((item, idx) => ({
          id: `line_${idx}`,
          paidQty: new Decimal(item.paidQty),
          ratePerEnteredUnit: new Decimal(item.ratePerEnteredUnit || '0'),
          discountPaisa: 0,
        })),
        billDiscPct,
        new Decimal(input.charges || '0'),
      );
      const prevTotal = doc.totalPaisa;
      const totalPaisa = computed.invoiceTotalPaisa;
      doc.contactId = input.contactId;
      doc.date = input.date;
      doc.supplierRef = nextSupplierRef;
      doc.billDiscountPct = billDiscPct.toFixed(2);
      doc.billDiscountPaisa = computed.billDiscountPaisa;
      doc.netPaisa = computed.netGoodsPaisa;
      doc.chargesPaisa = chargesPaisa;
      doc.chargesReason = chargesPaisa > 0 ? nextChargesReason : undefined;
      doc.note = nextNote;
      doc.totalPaisa = totalPaisa;
      doc.currentRevision = (doc.currentRevision ?? 1) + 1;
      await writeDemoWorkspace(record);
      const revMap =
        ((this as unknown as { revisionsByDoc?: Map<string, InvoiceRevisionRecord[]> })
          .revisionsByDoc ??= new Map());
      const arr = revMap.get(id) ?? [];
      arr.unshift({
        id: `rev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        docId: id,
        docRef: doc.ref,
        revisionNumber: doc.currentRevision,
        editReason: input.editReason,
        previousTotalPaisa: prevTotal,
        revisedTotalPaisa: totalPaisa,
        editedByUserId: actor?.id ?? 'owner',
        editedByName: actor?.displayName ?? 'Owner',
        createdAt: new Date().toISOString(),
      });
      revMap.set(id, arr);
      return { ok: true, data: doc };
    });
  }

  async editSaleInvoice(
    id: string,
    input: EditSaleInput,
    _meta: CommandMeta,
  ): Promise<ServiceResult<TradeDocument>> {
    return this.serializeWrite(async () => {
      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      const doc = record.docs.find((d) => d.id === id && d.kind === 'sale');
      if (!doc) return { ok: false, error: { code: 'NOT_FOUND', message: 'Sale not found' } };
      const chargesPaisa = toMinorUnits(new Decimal(input.charges || '0'));
      const nextChargesReason = chargesPaisa > 0 ? input.chargesReason?.trim() ?? '' : '';
      const nextNote = input.note.trim();
      const billDiscPct = new Decimal(input.billDiscountPct || '0');
      const linesChanged =
        input.items.length !== doc.lines.length ||
        input.items.some((item, idx) => {
          const old = doc.lines[idx]!;
          return (
            item.productId !== old.productId ||
            item.entryUnit !== old.entryUnit ||
            !new Decimal(item.paidQty).eq(new Decimal(old.paidEntryQty)) ||
            !new Decimal(item.bonusQty || '0').eq(new Decimal(old.bonusEntryQty || '0')) ||
            !new Decimal(item.ratePerEnteredUnit || '0').eq(new Decimal(old.ratePerEnteredUnit))
          );
        });
      const changed =
        input.contactId !== (doc.contactId ?? '') ||
        input.date !== doc.date ||
        input.saleType !== (doc.saleType ?? 'Retail') ||
        (input.printName.trim() || undefined) !== doc.printName ||
        !billDiscPct.eq(new Decimal(doc.billDiscountPct || '0')) ||
        chargesPaisa !== doc.chargesPaisa ||
        nextChargesReason !== (doc.chargesReason ?? '') ||
        nextNote !== doc.note ||
        linesChanged;
      if (!changed) {
        return {
          ok: false,
          error: { code: 'VALIDATION_ERROR', message: 'trade.noChangesDetected' },
        };
      }
      const netGoodsPaisa = doc.netPaisa;
      const totalPaisa = netGoodsPaisa + chargesPaisa;
      const prevTotal = doc.totalPaisa;
      doc.chargesPaisa = chargesPaisa;
      doc.chargesReason = chargesPaisa > 0 ? nextChargesReason : undefined;
      doc.note = nextNote;
      doc.totalPaisa = totalPaisa;
      doc.currentRevision = (doc.currentRevision ?? 1) + 1;
      await writeDemoWorkspace(record);
      const revMap =
        ((this as unknown as { revisionsByDoc?: Map<string, InvoiceRevisionRecord[]> })
          .revisionsByDoc ??= new Map());
      const arr = revMap.get(id) ?? [];
      arr.unshift({
        id: `rev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        docId: id,
        docRef: doc.ref,
        revisionNumber: doc.currentRevision,
        editReason: input.editReason,
        previousTotalPaisa: prevTotal,
        revisedTotalPaisa: totalPaisa,
        editedByUserId: actor?.id ?? 'owner',
        editedByName: actor?.displayName ?? 'Owner',
        createdAt: new Date().toISOString(),
      });
      revMap.set(id, arr);
      return { ok: true, data: doc };
    });
  }

  async postSale(
    input: PostSaleInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<TradeDocument>> {
    return this.serializeWrite(async () => {
      const parsed = postSaleSchema.safeParse(input);
      if (!parsed.success) {
        return {
          ok: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'sale.invalidBill',
          },
        };
      }

      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      const requiredRoute: RouteId = parsed.data.mode === 'cash' ? 'cashSale' : 'creditSale';
      if (!actor || !isRouteAllowed(actor, requiredRoute)) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
      }

      const dateErr = this.validateBusinessDate(record, parsed.data.date);
      if (dateErr) return { ok: false, error: { code: 'VALIDATION_ERROR', message: dateErr } };

      const idem = this.checkIdempotency<TradeDocument>(record, meta, {
        op: 'postSale',
        ...parsed.data,
      });
      if (idem.conflict) {
        return { ok: false, error: { code: 'CONFLICT', message: 'Duplicate request ID conflict' } };
      }
      if (idem.duplicate && idem.cachedResult) return { ok: true, data: idem.cachedResult };

      const payAccount = record.accounts.find(
        (a) => a.code === parsed.data.paymentAccountCode && a.isCashBank && a.active,
      );
      if (!payAccount) {
        return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'validation.accountRequired' } };
      }

      let customer: Contact | undefined;
      if (parsed.data.contactId) {
        customer = record.contacts.find((c) => c.id === parsed.data.contactId && c.active);
        if (!customer) {
          return { ok: false, error: { code: 'NOT_FOUND', message: 'contacts.notFound' } };
        }
      } else if (parsed.data.inlineCustomerName || parsed.data.inlineCustomerPhone) {
        const inlineName = parsed.data.inlineCustomerName.trim();
        const normPhone = normalizePakistaniPhone(parsed.data.inlineCustomerPhone);
        if (!inlineName || !/^03\d{9}$/.test(normPhone)) {
          return {
            ok: false,
            error: { code: 'VALIDATION_ERROR', message: 'sale.invalidInlineCustomer' },
          };
        }
        const existingByPhone = record.contacts.find((c) => c.normalizedPhone === normPhone);
        if (existingByPhone) {
          return {
            ok: false,
            error: { code: 'CONFLICT', message: 'sale.existingPhoneSelectContact' },
          };
        }
      }

      const enabledUnits =
        record.unitSettings.mode === 'selected' ? record.unitSettings.enabledUnits : ALL_UNITS;

      const billDiscPct = new Decimal(parsed.data.billDiscountPct || '0');
      const chargesDec = new Decimal(parsed.data.charges || '0');
      const tenderDec = new Decimal(parsed.data.tenderAmount || '0');
      if (
        !billDiscPct.isFinite() ||
        billDiscPct.lt(0) ||
        billDiscPct.gt(100) ||
        !chargesDec.isFinite() ||
        chargesDec.lt(0) ||
        !tenderDec.isFinite() ||
        tenderDec.lt(0)
      ) {
        return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'purchase.invalidTotals' } };
      }

      interface PreparedSaleLine {
        id: string;
        product: Product;
        entryUnit: string;
        paidEntryDec: Decimal;
        bonusEntryDec: Decimal;
        basePaidDec: Decimal;
        baseBonusDec: Decimal;
        baseTotalDec: Decimal;
        factorDec: Decimal;
        rateDec: Decimal;
        discountPctStr: string;
        discountPaisa: number;
      }

      const preparedLines: PreparedSaleLine[] = [];
      const requestedByProduct = new Map<string, Decimal>();

      for (const item of parsed.data.items) {
        const product = record.products.find((p) => p.id === item.productId && p.active);
        if (!product) {
          return { ok: false, error: { code: 'NOT_FOUND', message: 'products.notFound' } };
        }
        if (!enabledUnits.includes(item.entryUnit) && item.entryUnit !== product.unit) {
          return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'products.incompatibleUnitError' } };
        }
        const paidConv = convertEntryToBaseQty(
          product.unit,
          item.paidQty,
          item.entryUnit,
          product.packRatios,
        );
        if (!paidConv.ok) {
          return { ok: false, error: { code: 'VALIDATION_ERROR', message: paidConv.error } };
        }

        const bonusEntryStr = item.bonusQty || '0';
        if (!isValidEntryQty(bonusEntryStr, item.entryUnit, true)) {
          return {
            ok: false,
            error: { code: 'VALIDATION_ERROR', message: 'validation.invalidMeasurePrecision' },
          };
        }
        const bonusDec = new Decimal(bonusEntryStr);
        const baseBonusDec = qtyRound(bonusDec.mul(paidConv.factor));
        const baseTotalDec = qtyRound(paidConv.baseQty.plus(baseBonusDec));

        const rateDec = new Decimal(item.ratePerEnteredUnit || '0');
        if (!rateDec.isFinite() || rateDec.lt(0)) {
          return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'validation.invalidAmount' } };
        }

        const grossPaisa = toMinorUnits(roundMoney(new Decimal(item.paidQty).mul(rateDec)));
        const discPaisa = toMinorUnits(item.discountAmount || '0');
        if (discPaisa < 0 || discPaisa > grossPaisa) {
          return {
            ok: false,
            error: { code: 'VALIDATION_ERROR', message: 'purchase.discountExceedsGross' },
          };
        }

        requestedByProduct.set(
          product.id,
          qtyRound((requestedByProduct.get(product.id) ?? new Decimal(0)).plus(baseTotalDec)),
        );

        preparedLines.push({
          id: `line_${createRequestId().slice(0, 8)}`,
          product,
          entryUnit: item.entryUnit,
          paidEntryDec: new Decimal(item.paidQty),
          bonusEntryDec: bonusDec,
          basePaidDec: paidConv.baseQty,
          baseBonusDec,
          baseTotalDec,
          factorDec: paidConv.factor,
          rateDec,
          discountPctStr: new Decimal(item.discountPct || '0').toFixed(2),
          discountPaisa: discPaisa,
        });
      }

      // Check cumulative FIFO stock per product before mutating any layer
      for (const [productId, reqQty] of requestedByProduct.entries()) {
        const productLayers = record.fifoLayers.filter((l) => l.productId === productId);
        const avail = productLayers.reduce(
          (acc, l) => acc.plus(new Decimal(l.remainingQty)),
          new Decimal(0),
        );
        const availRounded = qtyRound(avail);
        if (availRounded.lt(reqQty)) {
          const prod = record.products.find((p) => p.id === productId);
          const shortage = qtyRound(reqQty.minus(availRounded));
          const unitLabel = prod?.unit ? ` ${prod.unit}` : '';
          return {
            ok: false,
            error: {
              code: 'VALIDATION_ERROR',
              message: prod
                ? `Insufficient stock for ${prod.name}. Available: ${availRounded.toString()}${unitLabel} | Requested: ${reqQty.toString()}${unitLabel} (Short by ${shortage.toString()}${unitLabel})`
                : 'stock.insufficientStock',
            },
          };
        }
      }

      const totals = computeTradeBillTotals(
        preparedLines.map((l) => ({
          id: l.id,
          paidQty: l.paidEntryDec,
          ratePerEnteredUnit: l.rateDec,
          discountPaisa: l.discountPaisa,
        })),
        billDiscPct,
        chargesDec,
      );

      const tenderPaisa = toMinorUnits(tenderDec);
      const hasInlineCustomer = Boolean(
        !customer && (parsed.data.inlineCustomerName.trim() || parsed.data.inlineCustomerPhone.trim()),
      );

      let paidPaisa = 0;
      let changePaisa = 0;

      if (parsed.data.mode === 'cash') {
        if (tenderPaisa < totals.invoiceTotalPaisa) {
          return {
            ok: false,
            error: { code: 'VALIDATION_ERROR', message: 'sale.cashRequiresFullPayment' },
          };
        }
        if (payAccount.code !== '1000' && tenderPaisa > totals.invoiceTotalPaisa) {
          return {
            ok: false,
            error: { code: 'VALIDATION_ERROR', message: 'sale.nonCashExactTender' },
          };
        }
        paidPaisa = totals.invoiceTotalPaisa;
        changePaisa = Math.max(0, tenderPaisa - paidPaisa);
      } else {
        if (!customer && !hasInlineCustomer) {
          return {
            ok: false,
            error: { code: 'VALIDATION_ERROR', message: 'sale.creditCustomerRequired' },
          };
        }
        if (tenderPaisa >= totals.invoiceTotalPaisa && totals.invoiceTotalPaisa > 0) {
          return {
            ok: false,
            error: { code: 'VALIDATION_ERROR', message: 'sale.creditRequiresDue' },
          };
        }
        paidPaisa = Math.min(tenderPaisa, totals.invoiceTotalPaisa);
        changePaisa = 0;
      }

      const now = new Date().toISOString();
      if (!customer && hasInlineCustomer) {
        const normPhone = normalizePakistaniPhone(parsed.data.inlineCustomerPhone);
        customer = {
          id: `con_${createRequestId().slice(0, 8)}`,
          code: this.nextContactCode(record),
          name: parsed.data.inlineCustomerName.trim(),
          nameUr: '',
          phone: parsed.data.inlineCustomerPhone.trim(),
          normalizedPhone: normPhone,
          address: '',
          email: '',
          isCustomer: true,
          isSupplier: false,
          active: true,
          hasActivity: true,
          createdAt: now,
          updatedAt: now,
        };
        record.contacts.push(customer);
      }

      const docId = `doc_${createRequestId().slice(0, 8)}`;
      const ref = this.nextDocRef(record, 'INV');
      let totalCostPaisa = 0;

      const docLines: TradeDocumentLine[] = preparedLines.map((pl, idx) => {
        const comp = totals.lines[idx]!;
        const totalEntryDec = pl.paidEntryDec.plus(pl.bonusEntryDec);
        const productLayers = record.fifoLayers.filter((l) => l.productId === pl.product.id);
        const fifo = calculateFifoConsumption(productLayers, pl.baseTotalDec);
        if (!fifo.ok) {
          throw new Error(fifo.error);
        }

        for (const upd of fifo.data.updatedLayers) {
          const targetLayer = record.fifoLayers.find((l) => l.id === upd.layerId);
          if (targetLayer) {
            targetLayer.remainingQty = upd.remainingQty;
            targetLayer.remainingValuePaisa = upd.remainingValuePaisa;
          }
        }

        totalCostPaisa += fifo.data.totalCostPaisa;
        pl.product.hasActivity = true;

        record.inventoryMovements.push({
          id: `mov_${createRequestId().slice(0, 8)}`,
          date: parsed.data.date,
          ref,
          productId: pl.product.id,
          unit: pl.product.unit,
          qtyChange: pl.baseTotalDec.neg().toString(),
          costPaisa: fifo.data.totalCostPaisa,
          reason: `Sale (${parsed.data.saleType})`,
          kind: 'sale',
          actorName: actor.displayName,
          createdAt: now,
        });

        return {
          id: pl.id,
          productId: pl.product.id,
          productName: pl.product.name,
          productNameUr: pl.product.nameUr,
          stockUnit: pl.product.unit,
          entryUnit: pl.entryUnit,
          paidEntryQty: pl.paidEntryDec.toString(),
          bonusEntryQty: pl.bonusEntryDec.toString(),
          totalEntryQty: totalEntryDec.toString(),
          basePaidQty: pl.basePaidDec.toString(),
          baseBonusQty: pl.baseBonusDec.toString(),
          baseTotalQty: pl.baseTotalDec.toString(),
          stockFactor: pl.factorDec.toString(),
          ratePerEnteredUnit: pl.rateDec.toFixed(2),
          grossPaisa: comp.grossPaisa,
          lineDiscountPct: pl.discountPctStr,
          lineDiscountPaisa: comp.lineDiscountPaisa,
          billDiscountAllocatedPaisa: comp.billDiscountAllocatedPaisa,
          chargesAllocatedPaisa: comp.chargesAllocatedPaisa,
          netPaisa: comp.netBeforeBillPaisa - comp.billDiscountAllocatedPaisa,
          totalPaisa: comp.lineTotalPaisa,
          fifoAllocations: fifo.data.allocations,
          costPaisa: fifo.data.totalCostPaisa,
        };
      });

      const previousBalancePaisa = customer
        ? this.getEligibleOpenDocs(record, customer.id, 'sale').reduce(
            (acc, d) => acc + getDocumentOpenPaisa(d),
            0,
          )
        : 0;

      const doc: TradeDocument = {
        id: docId,
        ref,
        kind: 'sale',
        saleType: parsed.data.saleType,
        printName: parsed.data.printName || undefined,
        isOpening: false,
        contactId: customer?.id ?? '',
        date: parsed.data.date,
        paymentAccountCode: payAccount.code,
        note: parsed.data.note,
        billDiscountPct: billDiscPct.toFixed(2),
        billDiscountPaisa: totals.billDiscountPaisa,
        chargesPaisa: totals.chargesPaisa,
        chargesReason: totals.chargesPaisa > 0 ? parsed.data.chargesReason?.trim() || undefined : undefined,
        grossPaisa: totals.grossTotalPaisa,
        itemDiscountPaisa: totals.itemDiscountTotalPaisa,
        netPaisa: totals.netGoodsPaisa,
        totalPaisa: totals.invoiceTotalPaisa,
        paidPaisa,
        tenderPaisa,
        changePaisa,
        previousBalancePaisa,
        costPaisa: totalCostPaisa,
        offsetPaisa: 0,
        returned: false,
        returns: [],
        lines: docLines,
        actorName: actor.displayName,
        createdAt: now,
      };

      record.docs.push(doc);

      if (customer) {
        // Canonical promotion: Supplier becomes Party when billed as Customer
        customer.isCustomer = true;
        customer.hasActivity = true;
      }

      const revCode = parsed.data.saleType === 'Wholesale' ? '4010' : '4000';
      const revenueCreditLines: JournalLine[] = [];
      if (totals.netGoodsPaisa > 0) {
        revenueCreditLines.push({ accountCode: revCode, debitPaisa: 0, creditPaisa: totals.netGoodsPaisa });
      }
      if (totals.chargesPaisa > 0) {
        revenueCreditLines.push({ accountCode: '4100', debitPaisa: 0, creditPaisa: totals.chargesPaisa });
      }

      if (totals.invoiceTotalPaisa > 0) {
        if (paidPaisa === totals.invoiceTotalPaisa) {
          // Fully settled cash sale: direct Cash/Bank Dr -> Revenue Cr (no phantom AR on walk-in)
          this.appendBalancedJournal(record, {
            ref,
            date: parsed.data.date,
            type: 'Invoice',
            desc: `Cash sale (${parsed.data.saleType}) · ${customer?.name ?? (parsed.data.printName || 'Counter Sale')}`,
            contactId: customer?.id,
            sourceId: docId,
            actorName: actor.displayName,
            lines: [
              { accountCode: payAccount.code, debitPaisa: paidPaisa, creditPaisa: 0 },
              ...revenueCreditLines,
            ],
          });
          if (customer) {
            record.settlements.push({
              id: `stl_${createRequestId().slice(0, 8)}`,
              date: parsed.data.date,
              ref,
              contactId: customer.id,
              docId,
              kind: 'Receipt',
              allocationKind: 'document',
              accountCode: payAccount.code,
              amountPaisa: paidPaisa,
              createdAt: now,
            });
          }
        } else {
          // Credit / Partial sale: Invoice Dr 1100 AR, optional partial Receipt
          this.appendBalancedJournal(record, {
            ref,
            date: parsed.data.date,
            type: 'Invoice',
            desc: `Credit sale (${parsed.data.saleType}) · ${customer!.name}`,
            contactId: customer!.id,
            sourceId: docId,
            actorName: actor.displayName,
            lines: [
              { accountCode: '1100', debitPaisa: totals.invoiceTotalPaisa, creditPaisa: 0 },
              ...revenueCreditLines,
            ],
          });
          if (paidPaisa > 0) {
            this.appendBalancedJournal(record, {
              ref,
              date: parsed.data.date,
              type: 'Receipt',
              desc: `Invoice receipt · ${customer!.name}`,
              contactId: customer!.id,
              sourceId: docId,
              actorName: actor.displayName,
              lines: [
                { accountCode: payAccount.code, debitPaisa: paidPaisa, creditPaisa: 0 },
                { accountCode: '1100', debitPaisa: 0, creditPaisa: paidPaisa },
              ],
            });
            record.settlements.push({
              id: `stl_${createRequestId().slice(0, 8)}`,
              date: parsed.data.date,
              ref,
              contactId: customer!.id,
              docId,
              kind: 'Receipt',
              allocationKind: 'document',
              accountCode: payAccount.code,
              amountPaisa: paidPaisa,
              createdAt: now,
            });
          }
        }
      }

      if (totalCostPaisa > 0) {
        this.appendBalancedJournal(record, {
          ref,
          date: parsed.data.date,
          type: 'Invoice',
          desc: `FIFO cost · ${ref}`,
          contactId: customer?.id,
          sourceId: docId,
          actorName: actor.displayName,
          lines: [
            { accountCode: '5000', debitPaisa: totalCostPaisa, creditPaisa: 0 },
            { accountCode: '1200', debitPaisa: 0, creditPaisa: totalCostPaisa },
          ],
        });
      }

      this.recordIdempotency(record, meta, { op: 'postSale', ...parsed.data }, doc);
      await writeDemoWorkspace(record);
      return { ok: true, data: doc };
    });
  }

  async postSaleReturn(
    input: PostSaleReturnInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<ReturnEvent>> {
    return this.serializeWrite(async () => {
      const parsed = postSaleReturnSchema.safeParse(input);
      if (!parsed.success) {
        return {
          ok: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'purchaseReturn.reasonRequired',
          },
        };
      }

      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      if (
        !actor ||
        (!isRouteAllowed(actor, 'returnItem22') && !isRouteAllowed(actor, 'returnInvoice22'))
      ) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
      }

      const idem = this.checkIdempotency<ReturnEvent>(record, meta, {
        op: 'postSaleReturn',
        ...parsed.data,
      });
      if (idem.conflict) {
        return { ok: false, error: { code: 'CONFLICT', message: 'Duplicate request ID conflict' } };
      }
      if (idem.duplicate && idem.cachedResult) return { ok: true, data: idem.cachedResult };

      const doc = record.docs.find(
        (d) => d.id === parsed.data.saleDocId && d.kind === 'sale' && !d.isOpening,
      );
      if (!doc) {
        return { ok: false, error: { code: 'NOT_FOUND', message: 'saleReturn.originalRequired' } };
      }
      if (doc.returned || doc.offsetPaisa > 0) {
        return { ok: false, error: { code: 'CONFLICT', message: 'purchaseReturn.notEligible' } };
      }

      const dt = record.settings.businessDate;
      const now = new Date().toISOString();
      const returnLines: ReturnLine[] = [];
      let totalGoodsReturnPaisa = 0;
      let totalChargesReturnPaisa = 0;
      let totalCostReturnPaisa = 0;

      interface PendingLayerRestore {
        productId: string;
        origLine: TradeDocumentLine;
        retBaseDec: Decimal;
        lineCostPaisa: number;
        retEntryDec: Decimal;
      }
      const restores: PendingLayerRestore[] = [];

      for (const item of parsed.data.items) {
        const origLine = doc.lines[item.lineIndex];
        if (!origLine) {
          return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'purchaseReturn.invalidLine' } };
        }
        const retEntryStr = item.returnEntryQty.trim();
        if (!retEntryStr || new Decimal(retEntryStr).lte(0)) continue;

        if (!isValidEntryQty(retEntryStr, origLine.entryUnit, false)) {
          return {
            ok: false,
            error: { code: 'VALIDATION_ERROR', message: 'validation.invalidMeasurePrecision' },
          };
        }

        const retEntryDec = new Decimal(retEntryStr);
        const prevEntryDec = getDocumentReturnedLineEntryQty(doc, item.lineIndex);
        const origTotalEntryDec = new Decimal(origLine.totalEntryQty);
        const remainingEntryDec = origTotalEntryDec.minus(prevEntryDec);

        if (retEntryDec.gt(remainingEntryDec)) {
          return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'purchaseReturn.exceedsRemaining' } };
        }

        const isFinalLineReturn = retEntryDec.eq(remainingEntryDec);
        const factorDec = new Decimal(origLine.stockFactor);
        const prevBaseQtyDec = doc.returns
          .flatMap((r) => r.lines)
          .filter((l) => l.lineIndex === item.lineIndex)
          .reduce((acc, l) => acc.plus(new Decimal(l.returnedBaseQty)), new Decimal(0));

        const retBaseDec = isFinalLineReturn
          ? qtyRound(new Decimal(origLine.baseTotalQty).minus(prevBaseQtyDec))
          : qtyRound(retEntryDec.mul(factorDec));

        const prevLineTotalPaisa = getDocumentReturnedLineTotalPaisa(doc, item.lineIndex);
        const lineReturnPaisa = isFinalLineReturn
          ? Math.max(0, origLine.totalPaisa - prevLineTotalPaisa)
          : new Decimal(origLine.totalPaisa)
              .mul(prevEntryDec.plus(retEntryDec))
              .div(origTotalEntryDec)
              .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
              .toNumber() - prevLineTotalPaisa;

        const origLineCost = origLine.costPaisa ?? 0;
        const prevCostPaisa = getDocumentReturnedLineCostPaisa(doc, item.lineIndex);
        const lineCostPaisa = isFinalLineReturn
          ? Math.max(0, origLineCost - prevCostPaisa)
          : new Decimal(origLineCost)
              .mul(prevEntryDec.plus(retEntryDec))
              .div(origTotalEntryDec)
              .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
              .toNumber() - prevCostPaisa;

        // Split lineReturnPaisa between charges portion and net goods portion cleanly
        const chargesRatioPaisa =
          origLine.totalPaisa > 0
            ? new Decimal(origLine.chargesAllocatedPaisa)
                .mul(lineReturnPaisa)
                .div(origLine.totalPaisa)
                .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
                .toNumber()
            : 0;
        const goodsPortion = Math.max(0, lineReturnPaisa - chargesRatioPaisa);

        totalChargesReturnPaisa += chargesRatioPaisa;
        totalGoodsReturnPaisa += goodsPortion;
        totalCostReturnPaisa += lineCostPaisa;

        restores.push({
          productId: origLine.productId,
          origLine,
          retBaseDec,
          lineCostPaisa,
          retEntryDec,
        });

        returnLines.push({
          lineIndex: item.lineIndex,
          productId: origLine.productId,
          productName: origLine.productName,
          entryUnit: origLine.entryUnit,
          returnedEntryQty: retEntryDec.toString(),
          returnedBaseQty: retBaseDec.toString(),
          totalPaisa: lineReturnPaisa,
          costPaisa: lineCostPaisa,
          disposition: parsed.data.disposition,
        });
      }

      if (returnLines.length === 0) {
        return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'purchaseReturn.enterQuantity' } };
      }

      const returnTotalPaisa = returnLines.reduce((acc, l) => acc + l.totalPaisa, 0);
      const openPaisa = getDocumentOpenPaisa(doc);
      const arReductionPaisa = doc.contactId ? Math.min(returnTotalPaisa, openPaisa) : 0;
      const excessPaisa = returnTotalPaisa - arReductionPaisa;

      if (!doc.contactId && parsed.data.refundMode === 'credit_only') {
        return {
          ok: false,
          error: { code: 'VALIDATION_ERROR', message: 'saleReturn.walkInMustRefund' },
        };
      }

      let refundAccountCode = '';
      if (excessPaisa > 0 && parsed.data.refundMode === 'account') {
        const chosenCode = parsed.data.refundAccountCode;
        const refundAcc = record.accounts.find(
          (a) => a.code === chosenCode && a.isCashBank && a.active,
        );
        if (!refundAcc) {
          return {
            ok: false,
            error: { code: 'VALIDATION_ERROR', message: 'purchaseReturn.selectRefundAccount' },
          };
        }
        const availCash = this.getAccountBalancePaisa(record, refundAcc.code, dt);
        if (excessPaisa > availCash) {
          return {
            ok: false,
            error: { code: 'VALIDATION_ERROR', message: 'purchase.insufficientFunds' },
          };
        }
        refundAccountCode = refundAcc.code;
      }

      const ref = this.nextDocRef(record, 'RET');

      // Apply inventory restoration (resellable) or damaged write-off
      for (const item of restores) {
        const product = record.products.find((p) => p.id === item.productId);
        if (parsed.data.disposition === 'resellable') {
          const origAllocs = item.origLine.fifoAllocations ?? [];
          const totalOrigAllocQty = origAllocs.reduce(
            (acc, a) => acc.plus(new Decimal(a.qty)),
            new Decimal(0),
          );
          if (origAllocs.length > 0 && totalOrigAllocQty.gt(0)) {
            const weights = origAllocs.map((a) => Math.max(1, a.costPaisa));
            const costSplits = distributeByLargestRemainder(item.lineCostPaisa, weights);
            let qtyLeft = item.retBaseDec;

            origAllocs.forEach((alloc, idx) => {
              const isLast = idx === origAllocs.length - 1;
              const qAdd = isLast
                ? qtyLeft
                : qtyRound(item.retBaseDec.mul(new Decimal(alloc.qty)).div(totalOrigAllocQty));
              qtyLeft = qtyRound(qtyLeft.minus(qAdd));
              const cAdd = costSplits[idx] ?? 0;
              if (qAdd.gt(0)) {
                const existingLayer = record.fifoLayers.find((l) => l.id === alloc.layerId);
                if (existingLayer) {
                  existingLayer.remainingQty = qtyRound(
                    new Decimal(existingLayer.remainingQty).plus(qAdd),
                  ).toString();
                  existingLayer.remainingValuePaisa += cAdd;
                } else {
                  record.fifoLayers.push({
                    id: `lyr_${createRequestId().slice(0, 8)}`,
                    productId: item.productId,
                    sourceRef: ref,
                    sourceDocId: doc.id,
                    businessDate: doc.date,
                    seq: this.nextLayerSeq(record),
                    originalQty: qAdd.toString(),
                    remainingQty: qAdd.toString(),
                    originalValuePaisa: cAdd,
                    remainingValuePaisa: cAdd,
                  });
                }
              }
            });
          } else {
            record.fifoLayers.push({
              id: `lyr_${createRequestId().slice(0, 8)}`,
              productId: item.productId,
              sourceRef: ref,
              sourceDocId: doc.id,
              businessDate: doc.date,
              seq: this.nextLayerSeq(record),
              originalQty: item.retBaseDec.toString(),
              remainingQty: item.retBaseDec.toString(),
              originalValuePaisa: item.lineCostPaisa,
              remainingValuePaisa: item.lineCostPaisa,
            });
          }

          record.inventoryMovements.push({
            id: `mov_${createRequestId().slice(0, 8)}`,
            date: dt,
            ref,
            productId: item.productId,
            unit: product?.unit ?? item.origLine.entryUnit,
            qtyChange: item.retBaseDec.toString(),
            costPaisa: item.lineCostPaisa,
            reason: `Sale return (resellable) · ${parsed.data.reason}`,
            kind: 'sale_return',
            actorName: actor.displayName,
            createdAt: now,
          });
        } else {
          // Damaged sale return: quarantined write-off (saleable FIFO balance unchanged)
          record.inventoryMovements.push({
            id: `mov_${createRequestId().slice(0, 8)}`,
            date: dt,
            ref,
            productId: item.productId,
            unit: product?.unit ?? item.origLine.entryUnit,
            qtyChange: '0',
            costPaisa: item.lineCostPaisa,
            reason: `Damaged return write-off · ${parsed.data.reason}`,
            kind: 'breakage',
            actorName: actor.displayName,
            createdAt: now,
          });
        }
      }

      const customer = doc.contactId
        ? record.contacts.find((c) => c.id === doc.contactId)
        : undefined;
      const previousBalancePaisa = doc.contactId
        ? this.getEligibleOpenDocs(record, doc.contactId, 'sale').reduce(
            (acc, d) => acc + getDocumentOpenPaisa(d),
            0,
          )
        : 0;

      const returnEvent: ReturnEvent = {
        id: `ret_${createRequestId().slice(0, 8)}`,
        returnRef: ref,
        returnDate: dt,
        reason: parsed.data.reason,
        disposition: parsed.data.disposition,
        totalPaisa: returnTotalPaisa,
        costPaisa: totalCostReturnPaisa,
        variancePaisa: 0,
        refundPaisa: excessPaisa > 0 && refundAccountCode ? excessPaisa : 0,
        refundMode: parsed.data.refundMode,
        refundAccountCode,
        previousBalancePaisa,
        lines: returnLines,
        createdAt: now,
      };

      doc.returns.push(returnEvent);
      doc.returned = doc.lines.every((line, idx) =>
        getDocumentReturnedLineEntryQty(doc, idx).eq(new Decimal(line.totalEntryQty)),
      );

      const revCode = doc.saleType === 'Wholesale' ? '4010' : '4000';
      const creditNoteLines: JournalLine[] = [];
      if (totalGoodsReturnPaisa > 0) {
        creditNoteLines.push({ accountCode: revCode, debitPaisa: totalGoodsReturnPaisa, creditPaisa: 0 });
      }
      if (totalChargesReturnPaisa > 0) {
        creditNoteLines.push({ accountCode: '4100', debitPaisa: totalChargesReturnPaisa, creditPaisa: 0 });
      }

      if (!doc.contactId) {
        if (refundAccountCode && returnTotalPaisa > 0) {
          creditNoteLines.push({
            accountCode: refundAccountCode,
            debitPaisa: 0,
            creditPaisa: returnTotalPaisa,
          });
          record.settlements.push({
            id: `stl_${createRequestId().slice(0, 8)}`,
            date: dt,
            ref,
            contactId: '',
            docId: doc.id,
            kind: 'Refund paid',
            allocationKind: 'document',
            accountCode: refundAccountCode,
            amountPaisa: returnTotalPaisa,
            createdAt: now,
          });
        }
      } else {
        if (arReductionPaisa > 0) {
          creditNoteLines.push({ accountCode: '1100', debitPaisa: 0, creditPaisa: arReductionPaisa });
        }
        if (excessPaisa > 0) {
          creditNoteLines.push({ accountCode: '2010', debitPaisa: 0, creditPaisa: excessPaisa });
        }
      }

      if (creditNoteLines.length > 0) {
        this.appendBalancedJournal(record, {
          ref,
          date: dt,
          type: 'Credit note',
          desc: `Sale return · ${doc.ref} · ${parsed.data.reason}`,
          contactId: doc.contactId || undefined,
          sourceId: doc.id,
          actorName: actor.displayName,
          lines: creditNoteLines,
        });
      }

      if (doc.contactId && excessPaisa > 0 && refundAccountCode) {
        this.appendBalancedJournal(record, {
          ref,
          date: dt,
          type: 'Refund',
          desc: `Customer refund · ${customer?.name ?? doc.ref}`,
          contactId: doc.contactId,
          sourceId: doc.id,
          actorName: actor.displayName,
          lines: [
            { accountCode: '2010', debitPaisa: excessPaisa, creditPaisa: 0 },
            { accountCode: refundAccountCode, debitPaisa: 0, creditPaisa: excessPaisa },
          ],
        });
        record.settlements.push({
          id: `stl_${createRequestId().slice(0, 8)}`,
          date: dt,
          ref,
          contactId: doc.contactId,
          docId: doc.id,
          kind: 'Refund paid',
          allocationKind: 'document',
          accountCode: refundAccountCode,
          amountPaisa: excessPaisa,
          createdAt: now,
        });
      }

      if (totalCostReturnPaisa > 0) {
        const debitCode = parsed.data.disposition === 'resellable' ? '1200' : '6020';
        this.appendBalancedJournal(record, {
          ref,
          date: dt,
          type: 'Credit note',
          desc:
            parsed.data.disposition === 'resellable'
              ? `Restore FIFO cost · ${doc.ref}`
              : `Damaged return write-off · ${doc.ref}`,
          contactId: doc.contactId || undefined,
          sourceId: doc.id,
          actorName: actor.displayName,
          lines: [
            { accountCode: debitCode, debitPaisa: totalCostReturnPaisa, creditPaisa: 0 },
            { accountCode: '5000', debitPaisa: 0, creditPaisa: totalCostReturnPaisa },
          ],
        });
      }

      this.recordIdempotency(record, meta, { op: 'postSaleReturn', ...parsed.data }, returnEvent);
      await writeDemoWorkspace(record);
      return { ok: true, data: returnEvent };
    });
  }

  // ==================== Batch F4: Payments, Receipts, Staff, Expenses & Set-off ====================

  async listEligibleOpenItems(
    contactId: string,
    side: 'sale' | 'purchase',
  ): Promise<ServiceResult<OpenItemPreview[]>> {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor) return { ok: false, error: { code: 'UNAUTHORIZED', message: 'common.accessDenied' } };

    const docs = this.getEligibleOpenDocs(record, contactId, side);
    return {
      ok: true,
      data: docs.map((d) => ({
        docId: d.id,
        ref: d.ref,
        date: d.date,
        openPaisa: getDocumentOpenPaisa(d),
        isOpening: d.isOpening,
      })),
    };
  }

  async listStaffBalances(): Promise<ServiceResult<StaffBalanceSummary[]>> {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor) return { ok: false, error: { code: 'UNAUTHORIZED', message: 'common.accessDenied' } };

    const list: StaffBalanceSummary[] = record.employees.map((emp) => ({
      employeeId: emp.id,
      salaryPayablePaisa: Math.max(0, -this.getContactJournalBalancePaisa(record, emp.id, '2040')),
      staffAdvancePaisa: Math.max(0, this.getContactJournalBalancePaisa(record, emp.id, '1120')),
    }));
    return { ok: true, data: list };
  }

  async listSalaryAccruals(employeeId?: string): Promise<ServiceResult<StaffSalaryAccrual[]>> {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor) return { ok: false, error: { code: 'UNAUTHORIZED', message: 'common.accessDenied' } };

    const list = employeeId
      ? record.salaryAccruals.filter((s) => s.employeeId === employeeId)
      : record.salaryAccruals;
    return { ok: true, data: list.slice().reverse() };
  }

  async postSalaryAccrual(
    input: PostSalaryAccrualInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<StaffSalaryAccrual>> {
    return this.serializeWrite(async () => {
      const parsed = postSalaryAccrualSchema.safeParse(input);
      if (!parsed.success) {
        return {
          ok: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'payments.positiveAmountRequired',
          },
        };
      }

      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      if (!actor || !isRouteAllowed(actor, 'staffPay')) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
      }

      const dateErr = this.validateBusinessDate(record, parsed.data.date);
      if (dateErr) return { ok: false, error: { code: 'VALIDATION_ERROR', message: dateErr } };

      const idem = this.checkIdempotency<StaffSalaryAccrual>(record, meta, {
        op: 'postSalaryAccrual',
        ...parsed.data,
      });
      if (idem.conflict) return { ok: false, error: { code: 'CONFLICT', message: 'Duplicate request ID conflict' } };
      if (idem.duplicate && idem.cachedResult) return { ok: true, data: idem.cachedResult };

      const emp = record.employees.find((e) => e.id === parsed.data.employeeId && e.active);
      if (!emp) {
        return { ok: false, error: { code: 'NOT_FOUND', message: 'employees.notFound' } };
      }

      const amountPaisa = toMinorUnits(parsed.data.amount);
      const ref = this.nextDocRef(record, 'SAL');
      const now = new Date().toISOString();

      const accrual: StaffSalaryAccrual = {
        id: `sal_${createRequestId().slice(0, 8)}`,
        ref,
        employeeId: emp.id,
        date: parsed.data.date,
        amountPaisa,
        paidPaisa: 0,
        note: parsed.data.note || `Salary accrued · ${emp.name}`,
        actorName: actor.displayName,
        createdAt: now,
      };
      record.salaryAccruals.push(accrual);
      emp.hasActivity = true;

      this.appendBalancedJournal(record, {
        ref,
        date: parsed.data.date,
        type: 'Adjustment',
        desc: `Salary accrued · ${emp.name}${parsed.data.note ? ` · ${parsed.data.note}` : ''}`,
        contactId: emp.id,
        sourceId: accrual.id,
        actorName: actor.displayName,
        lines: [
          { accountCode: '6010', debitPaisa: amountPaisa, creditPaisa: 0 },
          { accountCode: '2040', debitPaisa: 0, creditPaisa: amountPaisa },
        ],
      });

      this.recordIdempotency(record, meta, { op: 'postSalaryAccrual', ...parsed.data }, accrual);
      await writeDemoWorkspace(record);
      return { ok: true, data: accrual };
    });
  }

  async listExpenseRecords(): Promise<ServiceResult<ExpenseRecord[]>> {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor) return { ok: false, error: { code: 'UNAUTHORIZED', message: 'common.accessDenied' } };
    return { ok: true, data: record.expenses.slice().reverse() };
  }

  async listSettlementRecords(): Promise<ServiceResult<SettlementRecord[]>> {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor) return { ok: false, error: { code: 'UNAUTHORIZED', message: 'common.accessDenied' } };
    return { ok: true, data: record.settlements.slice().reverse() };
  }

  async listPaymentJournals(routeKind: PaymentRouteKind): Promise<ServiceResult<JournalEntry[]>> {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor) return { ok: false, error: { code: 'UNAUTHORIZED', message: 'common.accessDenied' } };

    const cashCodes = new Set(record.accounts.filter((a) => a.isCashBank).map((a) => a.code));
    const list = record.journal
      .filter((j) => {
        if ((routeKind === 'partyReceipt' || routeKind === 'partyPayment') && j.ref.startsWith('OFF-')) {
          return record.contacts.some(
            (c) => c.id === j.contactId && c.isCustomer && c.isSupplier,
          );
        }
        if (routeKind === 'staffPay' && j.ref.startsWith('OFF-')) {
          return record.employees.some((e) => e.id === j.contactId);
        }
        const hasCash = j.lines.some(
          (l) => cashCodes.has(l.accountCode) && (l.debitPaisa > 0 || l.creditPaisa > 0),
        );
        if (!hasCash) return false;
        const incoming = j.lines.some((l) => cashCodes.has(l.accountCode) && l.debitPaisa > 0);
        const outgoing = j.lines.some((l) => cashCodes.has(l.accountCode) && l.creditPaisa > 0);

        if (routeKind === 'expenses') {
          return record.expenses.some((ex) => ex.ref === j.ref);
        }
        if (routeKind === 'staffPay') {
          return record.employees.some((e) => e.id === j.contactId) && outgoing;
        }
        const contact = j.contactId ? record.contacts.find((c) => c.id === j.contactId) : undefined;
        if (!contact) return false;

        if (routeKind === 'partyReceipt') {
          return (
            contact.isCustomer &&
            contact.isSupplier &&
            incoming &&
            j.lines.some((l) => ['1100', '2010', '1110'].includes(l.accountCode) && l.creditPaisa > 0)
          );
        }
        if (routeKind === 'partyPayment') {
          return (
            contact.isCustomer &&
            contact.isSupplier &&
            outgoing &&
            j.lines.some((l) => ['2000', '1110', '2010'].includes(l.accountCode) && l.debitPaisa > 0)
          );
        }
        if (routeKind === 'cashReceipt') {
          return (
            contact.isCustomer &&
            incoming &&
            j.lines.some((l) => ['1100', '2010'].includes(l.accountCode) && l.creditPaisa > 0)
          );
        }
        if (routeKind === 'customerPay') {
          return (
            contact.isCustomer &&
            outgoing &&
            j.lines.some((l) => l.accountCode === '2010' && l.debitPaisa > 0)
          );
        }
        if (routeKind === 'cashPayment') {
          return (
            contact.isSupplier &&
            outgoing &&
            j.lines.some((l) => ['2000', '1110'].includes(l.accountCode) && l.debitPaisa > 0)
          );
        }
        if (routeKind === 'supplierRefund') {
          return (
            contact.isSupplier &&
            incoming &&
            j.lines.some((l) => l.accountCode === '1110' && l.creditPaisa > 0)
          );
        }
        return false;
      })
      .slice()
      .reverse();

    return { ok: true, data: list };
  }

  async postPaymentBatch(
    input: PostPaymentBatchInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<JournalEntry[]>> {
    return this.serializeWrite(async () => {
      const parsed = postPaymentBatchSchema.safeParse(input);
      if (!parsed.success) {
        return {
          ok: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'payments.rowsRequired',
          },
        };
      }

      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      if (!actor || !isRouteAllowed(actor, parsed.data.routeKind)) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
      }

      const dateErr = this.validateBusinessDate(record, parsed.data.date);
      if (dateErr) return { ok: false, error: { code: 'VALIDATION_ERROR', message: dateErr } };

      const idem = this.checkIdempotency<JournalEntry[]>(record, meta, {
        op: 'postPaymentBatch',
        ...parsed.data,
      });
      if (idem.conflict) return { ok: false, error: { code: 'CONFLICT', message: 'Duplicate request ID conflict' } };
      if (idem.duplicate && idem.cachedResult) return { ok: true, data: idem.cachedResult };

      const payAccount = record.accounts.find(
        (a) => a.code === parsed.data.paymentAccountCode && a.isCashBank && a.active,
      );
      if (!payAccount) {
        return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'validation.accountRequired' } };
      }

      const allowedByRoute: Record<PaymentRouteKind, Set<string>> = {
        cashReceipt: new Set(['sale', 'clientAdvance']),
        customerPay: new Set(['clientRefund']),
        expenses: new Set(['expense']),
        cashPayment: new Set(['purchase', 'supplierAdvance']),
        staffPay: new Set(['salary', 'staffAdvance', 'staffAdvanceOffset']),
        partyReceipt: new Set(['sale', 'clientAdvance', 'supplierRefund']),
        partyPayment: new Set(['purchase', 'supplierAdvance', 'clientRefund']),
        supplierRefund: new Set(['supplierRefund']),
      };

      const dt = parsed.data.date;
      const now = new Date().toISOString();
      const shadowDocs = new Map<string, number>();
      const shadowSalaries = new Map<string, number>();
      const shadowClientAdv = new Map<string, number>();
      const shadowSupAdv = new Map<string, number>();
      const shadowStaffAdv = new Map<string, number>();

      let totalCashDeltaPaisa = 0;
      const startCashBalancePaisa = this.getAccountBalancePaisa(record, payAccount.code, dt);

      // Preflight validate ALL rows atomically before applying mutations
      for (const row of parsed.data.rows) {
        if (!allowedByRoute[parsed.data.routeKind].has(row.transactionType)) {
          return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'payments.invalidTypeForScreen' } };
        }
        const amountPaisa = toMinorUnits(row.amount);

        if (row.transactionType === 'expense') {
          const expAcc = record.accounts.find(
            (a) =>
              a.code === row.targetId &&
              a.type === 'Expense' &&
              !a.isProtectedControl &&
              !PROTECTED_CONTROL_CODES.has(a.code) &&
              a.code !== '6000' &&
              a.active,
          );
          if (!expAcc) {
            return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'payments.expenseAccountRequired' } };
          }
          totalCashDeltaPaisa -= amountPaisa;
          continue;
        }

        if (
          row.transactionType === 'salary' ||
          row.transactionType === 'staffAdvance' ||
          row.transactionType === 'staffAdvanceOffset'
        ) {
          const emp = record.employees.find((e) => e.id === row.targetId && e.active);
          if (!emp) {
            return { ok: false, error: { code: 'NOT_FOUND', message: 'employees.notFound' } };
          }
          if (row.transactionType === 'salary' || row.transactionType === 'staffAdvanceOffset') {
            const accruals = record.salaryAccruals
              .filter((s) => s.employeeId === emp.id && s.date <= dt && s.amountPaisa > s.paidPaisa)
              .sort((a, b) => a.date.localeCompare(b.date) || a.ref.localeCompare(b.ref));
            const alloc = allocatePaymentOldestFirst(
              accruals.map((s) => ({
                docId: s.id,
                ref: s.ref,
                date: s.date,
                openPaisa: s.amountPaisa - s.paidPaisa,
                isOpening: false,
              })),
              amountPaisa,
              shadowSalaries,
            );
            if (alloc.unallocatedPaisa > 0) {
              return {
                ok: false,
                error: { code: 'VALIDATION_ERROR', message: 'payments.exceedsSalaryDue' },
              };
            }
            if (row.transactionType === 'staffAdvanceOffset') {
              const curAdv = this.getContactJournalBalancePaisa(record, emp.id, '1120');
              const usedAdv = shadowStaffAdv.get(emp.id) ?? 0;
              if (amountPaisa > Math.max(0, curAdv - usedAdv)) {
                return {
                  ok: false,
                  error: { code: 'VALIDATION_ERROR', message: 'payments.exceedsStaffAdvance' },
                };
              }
              shadowStaffAdv.set(emp.id, usedAdv + amountPaisa);
            } else {
              totalCashDeltaPaisa -= amountPaisa;
            }
          } else {
            shadowStaffAdv.set(emp.id, (shadowStaffAdv.get(emp.id) ?? 0) - amountPaisa);
            totalCashDeltaPaisa -= amountPaisa;
          }
          continue;
        }

        // Contact settlements / advances
        const contact = record.contacts.find((c) => c.id === row.targetId && c.active);
        if (!contact) {
          return { ok: false, error: { code: 'NOT_FOUND', message: 'contacts.notFound' } };
        }
        if (
          (parsed.data.routeKind === 'partyReceipt' || parsed.data.routeKind === 'partyPayment') &&
          !(contact.isCustomer && contact.isSupplier)
        ) {
          return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'payments.partyRequired' } };
        }
        if (
          (parsed.data.routeKind === 'cashReceipt' || parsed.data.routeKind === 'customerPay') &&
          !contact.isCustomer
        ) {
          return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'payments.customerRequired' } };
        }
        if (
          (parsed.data.routeKind === 'cashPayment' || parsed.data.routeKind === 'supplierRefund') &&
          !contact.isSupplier
        ) {
          return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'payments.supplierRequired' } };
        }

        if (row.transactionType === 'sale' || row.transactionType === 'purchase') {
          const side = row.transactionType;
          const hasFuture = record.docs.some(
            (d) =>
              d.contactId === contact.id &&
              d.kind === side &&
              (record.settlements.some((s) => s.docId === d.id && s.date > dt) ||
                d.returns.some((r) => r.returnDate > dt)),
          );
          if (hasFuture) {
            return {
              ok: false,
              error: { code: 'CONFLICT', message: 'payments.datePrecedesActivity' },
            };
          }

          const openDocs = this.getEligibleOpenDocs(record, contact.id, side, dt);
          const alloc = allocatePaymentOldestFirst(
            openDocs.map((d) => ({
              docId: d.id,
              ref: d.ref,
              date: d.date,
              openPaisa: getDocumentOpenPaisa(d),
              isOpening: d.isOpening,
            })),
            amountPaisa,
            shadowDocs,
          );
          if (alloc.unallocatedPaisa > 0) {
            return {
              ok: false,
              error: { code: 'VALIDATION_ERROR', message: 'payments.exceedsOutstanding' },
            };
          }
          totalCashDeltaPaisa += side === 'sale' ? amountPaisa : -amountPaisa;
        } else if (row.transactionType === 'clientAdvance') {
          shadowClientAdv.set(contact.id, (shadowClientAdv.get(contact.id) ?? 0) + amountPaisa);
          totalCashDeltaPaisa += amountPaisa;
        } else if (row.transactionType === 'clientRefund') {
          const baseAdv = Math.max(0, -this.getContactJournalBalancePaisa(record, contact.id, '2010', dt));
          const delta = shadowClientAdv.get(contact.id) ?? 0;
          if (amountPaisa > baseAdv + delta) {
            return {
              ok: false,
              error: { code: 'VALIDATION_ERROR', message: 'payments.exceedsRefundableAdvance' },
            };
          }
          shadowClientAdv.set(contact.id, delta - amountPaisa);
          totalCashDeltaPaisa -= amountPaisa;
        } else if (row.transactionType === 'supplierAdvance') {
          shadowSupAdv.set(contact.id, (shadowSupAdv.get(contact.id) ?? 0) + amountPaisa);
          totalCashDeltaPaisa -= amountPaisa;
        } else if (row.transactionType === 'supplierRefund') {
          const baseAdv = Math.max(0, this.getContactJournalBalancePaisa(record, contact.id, '1110', dt));
          const delta = shadowSupAdv.get(contact.id) ?? 0;
          if (amountPaisa > baseAdv + delta) {
            return {
              ok: false,
              error: { code: 'VALIDATION_ERROR', message: 'payments.exceedsRefundableAdvance' },
            };
          }
          shadowSupAdv.set(contact.id, delta - amountPaisa);
          totalCashDeltaPaisa += amountPaisa;
        }
      }

      // Verify net outgoing funds cannot drop payment account below zero
      if (startCashBalancePaisa + totalCashDeltaPaisa < 0) {
        return {
          ok: false,
          error: { code: 'VALIDATION_ERROR', message: 'purchase.insufficientFunds' },
        };
      }

      // Commit pass (all checks guaranteed valid)
      const batchId = `batch_${createRequestId().slice(0, 8)}`;
      const createdJournals: JournalEntry[] = [];

      for (const row of parsed.data.rows) {
        const amountPaisa = toMinorUnits(row.amount);
        const narrationSuffix = row.narration.trim() ? ` · ${row.narration.trim()}` : '';

        if (row.transactionType === 'expense') {
          const expAcc = record.accounts.find((a) => a.code === row.targetId)!;
          const ref = this.nextDocRef(record, 'EXP');
          const expRecord: ExpenseRecord = {
            id: `exp_${createRequestId().slice(0, 8)}`,
            ref,
            date: dt,
            accountCode: expAcc.code,
            accountName: expAcc.name,
            description: row.narration.trim() || expAcc.name,
            amountPaisa,
            paidPaisa: amountPaisa,
            paymentAccountCode: payAccount.code,
            actorName: actor.displayName,
            createdAt: now,
          };
          record.expenses.push(expRecord);
          record.settlements.push({
            id: `stl_${createRequestId().slice(0, 8)}`,
            date: dt,
            ref,
            contactId: '',
            docId: expRecord.id,
            kind: 'Payment',
            allocationKind: 'expense',
            batchId,
            accountCode: payAccount.code,
            amountPaisa,
            createdAt: now,
          });
          createdJournals.push(
            this.appendBalancedJournal(record, {
              ref,
              date: dt,
              type: 'Payment',
              desc: `${expAcc.name}${narrationSuffix}`,
              sourceId: expRecord.id,
              actorName: actor.displayName,
              lines: [
                { accountCode: expAcc.code, debitPaisa: amountPaisa, creditPaisa: 0 },
                { accountCode: payAccount.code, debitPaisa: 0, creditPaisa: amountPaisa },
              ],
            }),
          );
          continue;
        }

        if (
          row.transactionType === 'salary' ||
          row.transactionType === 'staffAdvance' ||
          row.transactionType === 'staffAdvanceOffset'
        ) {
          const emp = record.employees.find((e) => e.id === row.targetId)!;
          emp.hasActivity = true;

          if (row.transactionType === 'staffAdvance') {
            const ref = this.nextDocRef(record, 'PAY');
            record.settlements.push({
              id: `stl_${createRequestId().slice(0, 8)}`,
              date: dt,
              ref,
              contactId: emp.id,
              kind: 'Payment',
              allocationKind: 'advance',
              batchId,
              accountCode: payAccount.code,
              amountPaisa,
              createdAt: now,
            });
            createdJournals.push(
              this.appendBalancedJournal(record, {
                ref,
                date: dt,
                type: 'Payment',
                desc: `Staff advance · ${emp.name}${narrationSuffix}`,
                contactId: emp.id,
                actorName: actor.displayName,
                lines: [
                  { accountCode: '1120', debitPaisa: amountPaisa, creditPaisa: 0 },
                  { accountCode: payAccount.code, debitPaisa: 0, creditPaisa: amountPaisa },
                ],
              }),
            );
          } else {
            const isOffset = row.transactionType === 'staffAdvanceOffset';
            const ref = this.nextDocRef(record, isOffset ? 'OFF' : 'SP');
            const accruals = record.salaryAccruals
              .filter((s) => s.employeeId === emp.id && s.date <= dt && s.amountPaisa > s.paidPaisa)
              .sort((a, b) => a.date.localeCompare(b.date) || a.ref.localeCompare(b.ref));
            const alloc = allocatePaymentOldestFirst(
              accruals.map((s) => ({
                docId: s.id,
                ref: s.ref,
                date: s.date,
                openPaisa: s.amountPaisa - s.paidPaisa,
                isOpening: false,
              })),
              amountPaisa,
            );
            for (const sl of alloc.allocations) {
              const targetAccrual = record.salaryAccruals.find((s) => s.id === sl.docId);
              if (targetAccrual) targetAccrual.paidPaisa += sl.allocatedPaisa;
              if (!isOffset) {
                record.settlements.push({
                  id: `stl_${createRequestId().slice(0, 8)}`,
                  date: dt,
                  ref,
                  contactId: emp.id,
                  docId: sl.docId,
                  kind: 'Payment',
                  allocationKind: 'salary',
                  batchId,
                  accountCode: payAccount.code,
                  amountPaisa: sl.allocatedPaisa,
                  createdAt: now,
                });
              }
            }
            createdJournals.push(
              this.appendBalancedJournal(record, {
                ref,
                date: dt,
                type: isOffset ? 'Adjustment' : 'Payment',
                desc: `${isOffset ? 'Salary offset against advance' : 'Staff salary payment'} · ${emp.name}${narrationSuffix}`,
                contactId: emp.id,
                actorName: actor.displayName,
                lines: isOffset
                  ? [
                      { accountCode: '2040', debitPaisa: amountPaisa, creditPaisa: 0 },
                      { accountCode: '1120', debitPaisa: 0, creditPaisa: amountPaisa },
                    ]
                  : [
                      { accountCode: '2040', debitPaisa: amountPaisa, creditPaisa: 0 },
                      { accountCode: payAccount.code, debitPaisa: 0, creditPaisa: amountPaisa },
                    ],
              }),
            );
          }
          continue;
        }

        const contact = record.contacts.find((c) => c.id === row.targetId)!;
        contact.hasActivity = true;

        if (row.transactionType === 'sale' || row.transactionType === 'purchase') {
          const side = row.transactionType;
          const ref = this.nextDocRef(record, side === 'sale' ? 'RCV' : 'PAY');
          const openDocs = this.getEligibleOpenDocs(record, contact.id, side, dt);
          const alloc = allocatePaymentOldestFirst(
            openDocs.map((d) => ({
              docId: d.id,
              ref: d.ref,
              date: d.date,
              openPaisa: getDocumentOpenPaisa(d),
              isOpening: d.isOpening,
            })),
            amountPaisa,
          );
          for (const sl of alloc.allocations) {
            const doc = record.docs.find((d) => d.id === sl.docId);
            if (doc) doc.paidPaisa += sl.allocatedPaisa;
            record.settlements.push({
              id: `stl_${createRequestId().slice(0, 8)}`,
              date: dt,
              ref,
              contactId: contact.id,
              docId: sl.docId,
              kind: side === 'sale' ? 'Receipt' : 'Payment',
              allocationKind: sl.isOpening ? 'opening' : 'document',
              batchId,
              accountCode: payAccount.code,
              amountPaisa: sl.allocatedPaisa,
              createdAt: now,
            });
          }

          createdJournals.push(
            this.appendBalancedJournal(record, {
              ref,
              date: dt,
              type: side === 'sale' ? 'Receipt' : 'Payment',
              desc: `${side === 'sale' ? 'Customer recovery' : 'Supplier payment'} · ${contact.name}${narrationSuffix}`,
              contactId: contact.id,
              actorName: actor.displayName,
              lines:
                side === 'sale'
                  ? [
                      { accountCode: payAccount.code, debitPaisa: amountPaisa, creditPaisa: 0 },
                      { accountCode: '1100', debitPaisa: 0, creditPaisa: amountPaisa },
                    ]
                  : [
                      { accountCode: '2000', debitPaisa: amountPaisa, creditPaisa: 0 },
                      { accountCode: payAccount.code, debitPaisa: 0, creditPaisa: amountPaisa },
                    ],
            }),
          );
        } else {
          const advanceCfg: Record<
            'clientAdvance' | 'clientRefund' | 'supplierAdvance' | 'supplierRefund',
            {
              code: string;
              incoming: boolean;
              kind: SettlementRecord['kind'];
              label: string;
              prefix: string;
            }
          > = {
            clientAdvance: {
              code: '2010',
              incoming: true,
              kind: 'Receipt',
              label: 'Customer advance',
              prefix: 'RCV',
            },
            clientRefund: {
              code: '2010',
              incoming: false,
              kind: 'Refund paid',
              label: 'Customer advance refund',
              prefix: 'PAY',
            },
            supplierAdvance: {
              code: '1110',
              incoming: false,
              kind: 'Payment',
              label: 'Supplier advance',
              prefix: 'PAY',
            },
            supplierRefund: {
              code: '1110',
              incoming: true,
              kind: 'Refund received',
              label: 'Supplier advance refund',
              prefix: 'RCV',
            },
          };
          const cfg = advanceCfg[row.transactionType];
          const ref = this.nextDocRef(record, cfg.prefix);
          record.settlements.push({
            id: `stl_${createRequestId().slice(0, 8)}`,
            date: dt,
            ref,
            contactId: contact.id,
            kind: cfg.kind,
            allocationKind: 'advance',
            batchId,
            accountCode: payAccount.code,
            amountPaisa,
            createdAt: now,
          });
          createdJournals.push(
            this.appendBalancedJournal(record, {
              ref,
              date: dt,
              type: cfg.incoming ? 'Receipt' : 'Payment',
              desc: `${cfg.label} · ${contact.name}${narrationSuffix}`,
              contactId: contact.id,
              actorName: actor.displayName,
              lines: cfg.incoming
                ? [
                    { accountCode: payAccount.code, debitPaisa: amountPaisa, creditPaisa: 0 },
                    { accountCode: cfg.code, debitPaisa: 0, creditPaisa: amountPaisa },
                  ]
                : [
                    { accountCode: cfg.code, debitPaisa: amountPaisa, creditPaisa: 0 },
                    { accountCode: payAccount.code, debitPaisa: 0, creditPaisa: amountPaisa },
                  ],
            }),
          );
        }
      }

      this.recordIdempotency(record, meta, { op: 'postPaymentBatch', ...parsed.data }, createdJournals);
      await writeDemoWorkspace(record);
      return { ok: true, data: createdJournals };
    });
  }

  async postPartySetoff(
    input: PostPartySetoffInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<JournalEntry>> {
    return this.serializeWrite(async () => {
      const parsed = postPartySetoffSchema.safeParse(input);
      if (!parsed.success) {
        return {
          ok: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'payments.positiveAmountRequired',
          },
        };
      }

      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      if (!actor || (!isRouteAllowed(actor, 'partyReceipt') && !isRouteAllowed(actor, 'partyPayment'))) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
      }

      const dateErr = this.validateBusinessDate(record, parsed.data.date);
      if (dateErr) return { ok: false, error: { code: 'VALIDATION_ERROR', message: dateErr } };

      const idem = this.checkIdempotency<JournalEntry>(record, meta, {
        op: 'postPartySetoff',
        ...parsed.data,
      });
      if (idem.conflict) return { ok: false, error: { code: 'CONFLICT', message: 'Duplicate request ID conflict' } };
      if (idem.duplicate && idem.cachedResult) return { ok: true, data: idem.cachedResult };

      const party = record.contacts.find(
        (c) => c.id === parsed.data.contactId && c.active && c.isCustomer && c.isSupplier,
      );
      if (!party) {
        return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'payments.partyRequired' } };
      }

      const dt = parsed.data.date;
      const amountPaisa = toMinorUnits(parsed.data.amount);
      const arDocs = this.getEligibleOpenDocs(record, party.id, 'sale', dt);
      const apDocs = this.getEligibleOpenDocs(record, party.id, 'purchase', dt);
      const maxAr = arDocs.reduce((acc, d) => acc + getDocumentOpenPaisa(d), 0);
      const maxAp = apDocs.reduce((acc, d) => acc + getDocumentOpenPaisa(d), 0);

      if (amountPaisa > Math.min(maxAr, maxAp)) {
        return {
          ok: false,
          error: { code: 'VALIDATION_ERROR', message: 'payments.setoffExceedsOpen' },
        };
      }

      for (const sideDocs of [arDocs, apDocs]) {
        const alloc = allocatePaymentOldestFirst(
          sideDocs.map((d) => ({
            docId: d.id,
            ref: d.ref,
            date: d.date,
            openPaisa: getDocumentOpenPaisa(d),
            isOpening: d.isOpening,
          })),
          amountPaisa,
        );
        for (const sl of alloc.allocations) {
          const doc = record.docs.find((d) => d.id === sl.docId);
          if (doc) doc.offsetPaisa += sl.allocatedPaisa;
        }
      }

      const ref = this.nextDocRef(record, 'OFF');
      const journal = this.appendBalancedJournal(record, {
        ref,
        date: dt,
        type: 'JV',
        desc: `Agreed party set-off · ${party.name}${parsed.data.note ? ` · ${parsed.data.note}` : ''}`,
        contactId: party.id,
        actorName: actor.displayName,
        lines: [
          { accountCode: '2000', debitPaisa: amountPaisa, creditPaisa: 0 },
          { accountCode: '1100', debitPaisa: 0, creditPaisa: amountPaisa },
        ],
      });

      this.recordIdempotency(record, meta, { op: 'postPartySetoff', ...parsed.data }, journal);
      await writeDemoWorkspace(record);
      return { ok: true, data: journal };
    });
  }

  // ==================== Batch F5 + F6: Accounts, Vouchers, Transfers, Income & Queries ====================

  async listJournalEntries(): Promise<ServiceResult<JournalEntry[]>> {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor) return { ok: false, error: { code: 'UNAUTHORIZED', message: 'common.accessDenied' } };
    return { ok: true, data: record.journal.map((j) => ({ ...j, lines: j.lines.map((l) => ({ ...l })) })) };
  }

  async upsertAccount(
    input: UpsertCoaAccountInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<ChartAccount>> {
    return this.serializeWrite(async () => {
      const parsed = upsertCoaAccountSchema.safeParse(input);
      if (!parsed.success) {
        return {
          ok: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'accounts.nameRequired',
          },
        };
      }

      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      if (!actor || !isRouteAllowed(actor, 'coa')) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
      }

      const idem = this.checkIdempotency<ChartAccount>(record, meta, {
        op: 'upsertAccount',
        ...parsed.data,
      });
      if (idem.conflict) return { ok: false, error: { code: 'CONFLICT', message: 'Duplicate request ID conflict' } };
      if (idem.duplicate && idem.cachedResult) return { ok: true, data: idem.cachedResult };

      const validSubgroups = COA_SUBGROUPS[parsed.data.type];
      if (!validSubgroups?.includes(parsed.data.subGroup)) {
        return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'accounts.subGroupRequired' } };
      }

      const normalizedName = parsed.data.name.trim();
      const editCode = parsed.data.code?.trim();

      if (
        record.accounts.some(
          (a) => a.code !== editCode && a.name.toLowerCase() === normalizedName.toLowerCase(),
        )
      ) {
        return { ok: false, error: { code: 'CONFLICT', message: 'accounts.duplicateName' } };
      }

      const allowCashBank =
        parsed.data.type === 'Asset' && parsed.data.subGroup === 'Current Assets';

      if (editCode) {
        const existing = record.accounts.find((a) => a.code === editCode);
        if (!existing) {
          return { ok: false, error: { code: 'NOT_FOUND', message: 'accounts.notFound' } };
        }
        if (
          existing.isProtectedControl ||
          PROTECTED_CONTROL_CODES.has(existing.code) ||
          existing.code === '6000'
        ) {
          return { ok: false, error: { code: 'FORBIDDEN', message: 'accounts.protectedControl' } };
        }

        if (
          existing.type !== parsed.data.type ||
          existing.subGroup !== parsed.data.subGroup ||
          existing.isCashBank !== Boolean(parsed.data.isCashBank && allowCashBank)
        ) {
          return { ok: false, error: { code: 'CONFLICT', message: 'accounts.classificationImmutable' } };
        }
        if (!parsed.data.active && this.getAccountBalancePaisa(record, existing.code) !== 0) {
          return {
            ok: false,
            error: { code: 'CONFLICT', message: 'accounts.deactivateNonZeroBalance' },
          };
        }
        existing.name = normalizedName;
        existing.active = parsed.data.active;

        this.recordIdempotency(record, meta, { op: 'upsertAccount', ...parsed.data }, existing);
        await writeDemoWorkspace(record);
        return { ok: true, data: { ...existing } };
      }

      const code = generateNextAccountCode(record.accounts, parsed.data.type);
      const created: ChartAccount = {
        code,
        name: normalizedName,
        type: parsed.data.type,
        subGroup: parsed.data.subGroup,
        isCashBank: Boolean(parsed.data.isCashBank && allowCashBank),
        isProtectedControl: false,
        active: true,
      };
      record.accounts.push(created);

      this.recordIdempotency(record, meta, { op: 'upsertAccount', ...parsed.data }, created);
      await writeDemoWorkspace(record);
      return { ok: true, data: { ...created } };
    });
  }

  async postVoucher(
    input: PostVoucherInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<JournalEntry>> {
    return this.serializeWrite(async () => {
      const parsed = postVoucherSchema.safeParse(input);
      if (!parsed.success) {
        return {
          ok: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'accounts.narrationRequired',
          },
        };
      }

      const voucherRouteMap: Record<PostVoucherInput['voucherType'], RouteId> = {
        JV: 'jv24',
        CPV: 'cpv24',
        CRV: 'crv24',
        BPV: 'bpv24',
        BRV: 'brv24',
      };

      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      if (!actor || !isRouteAllowed(actor, voucherRouteMap[parsed.data.voucherType])) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
      }

      const dateErr = this.validateBusinessDate(record, parsed.data.date);
      if (dateErr) return { ok: false, error: { code: 'VALIDATION_ERROR', message: dateErr } };

      const idem = this.checkIdempotency<JournalEntry>(record, meta, {
        op: 'postVoucher',
        ...parsed.data,
      });
      if (idem.conflict) return { ok: false, error: { code: 'CONFLICT', message: 'Duplicate request ID conflict' } };
      if (idem.duplicate && idem.cachedResult) return { ok: true, data: idem.cachedResult };

      const { voucherType, date: dt, cashBankAccountCode, narration, rows } = parsed.data;
      const lines: JournalLine[] = [];

      for (const row of rows) {
        const target = record.accounts.find((a) => a.code === row.accountCode && a.active);
        if (!target) {
          return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'accounts.accountRequired' } };
        }
        if (
          target.isProtectedControl ||
          PROTECTED_CONTROL_CODES.has(target.code) ||
          target.code === '6000'
        ) {
          return {
            ok: false,
            error: { code: 'FORBIDDEN', message: 'accounts.protectedAccountNotAllowed' },
          };
        }
        if (voucherType !== 'JV' && target.isCashBank) {
          return {
            ok: false,
            error: { code: 'VALIDATION_ERROR', message: 'accounts.useTransferForCashBank' },
          };
        }

        let drDec: Decimal;
        let crDec: Decimal;
        try {
          drDec = new Decimal(row.debit || '0');
          crDec = new Decimal(row.credit || '0');
        } catch {
          return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'validation.invalidAmount' } };
        }
        if (
          !drDec.isFinite() ||
          !crDec.isFinite() ||
          drDec.lt(0) ||
          crDec.lt(0) ||
          drDec.decimalPlaces() > 2 ||
          crDec.decimalPlaces() > 2
        ) {
          return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'validation.invalidAmount' } };
        }

        const drPaisa = toMinorUnits(drDec);
        const crPaisa = toMinorUnits(crDec);

        if (voucherType === 'JV') {
          if ((drPaisa > 0 && crPaisa > 0) || (drPaisa === 0 && crPaisa === 0)) {
            return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'accounts.jvRowSingleSide' } };
          }
          lines.push({
            accountCode: target.code,
            debitPaisa: drPaisa,
            creditPaisa: crPaisa,
            note: row.note.trim() || undefined,
          });
        } else {
          if (drPaisa > 0 && crPaisa > 0) {
            return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'accounts.jvRowSingleSide' } };
          }
          const amtPaisa = drPaisa > 0 ? drPaisa : crPaisa;
          if (amtPaisa <= 0) {
            return {
              ok: false,
              error: { code: 'VALIDATION_ERROR', message: 'payments.positiveAmountRequired' },
            };
          }
          const isPay = voucherType.endsWith('PV');
          lines.push({
            accountCode: target.code,
            debitPaisa: isPay ? amtPaisa : 0,
            creditPaisa: isPay ? 0 : amtPaisa,
            note: row.note.trim() || undefined,
          });
        }
      }

      if (voucherType === 'JV') {
        if (lines.length < 2) {
          return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'accounts.jvMinTwoRows' } };
        }
        const totalDr = lines.reduce((acc, l) => acc + l.debitPaisa, 0);
        const totalCr = lines.reduce((acc, l) => acc + l.creditPaisa, 0);
        if (totalDr <= 0 || totalDr !== totalCr) {
          return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'accounts.jvMustBalance' } };
        }
      } else {
        const payAcc = record.accounts.find((a) => a.code === cashBankAccountCode && a.isCashBank && a.active);
        const isCashVoucher = voucherType.startsWith('C');
        if (!payAcc || (isCashVoucher ? payAcc.code !== '1000' : payAcc.code === '1000')) {
          return {
            ok: false,
            error: {
              code: 'VALIDATION_ERROR',
              message: isCashVoucher ? 'accounts.cashAccountOnly' : 'accounts.bankAccountOnly',
            },
          };
        }
        const totalPaisa = lines.reduce((acc, l) => acc + l.debitPaisa + l.creditPaisa, 0);
        const isPay = voucherType.endsWith('PV');
        const counterSummary = lines
          .map((l) => {
            const accName = record.accounts.find((a) => a.code === l.accountCode)?.name ?? l.accountCode;
            return l.note ? `${accName} — ${l.note}` : accName;
          })
          .join('; ');
        lines.push({
          accountCode: payAcc.code,
          debitPaisa: isPay ? 0 : totalPaisa,
          creditPaisa: isPay ? totalPaisa : 0,
          note: counterSummary || undefined,
        });
      }

      // Check sufficient funds on every cash/bank account having net credit (outflow)
      for (const cashAcc of record.accounts.filter((a) => a.isCashBank)) {
        const netOutflow = lines
          .filter((l) => l.accountCode === cashAcc.code)
          .reduce((acc, l) => acc + l.creditPaisa - l.debitPaisa, 0);
        if (netOutflow > 0) {
          const available = Math.min(
            this.getAccountBalancePaisa(record, cashAcc.code),
            this.getAccountBalancePaisa(record, cashAcc.code, dt),
          );
          if (netOutflow > available) {
            return {
              ok: false,
              error: { code: 'CONFLICT', message: 'payments.insufficientFunds' },
            };
          }
        }
      }

      const ref = this.nextDocRef(record, voucherType);
      const journalType: JournalEntry['type'] =
        voucherType === 'JV' ? 'JV' : voucherType.endsWith('PV') ? 'Payment' : 'Receipt';

      const entry = this.appendBalancedJournal(record, {
        ref,
        date: dt,
        type: journalType,
        desc: narration.trim(),
        actorName: actor.displayName,
        lines,
      });

      this.recordIdempotency(record, meta, { op: 'postVoucher', ...parsed.data }, entry);
      await writeDemoWorkspace(record);
      return { ok: true, data: entry };
    });
  }

  async postAccountTransfer(
    input: PostAccountTransferInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<JournalEntry>> {
    return this.serializeWrite(async () => {
      const parsed = postAccountTransferSchema.safeParse(input);
      if (!parsed.success) {
        return {
          ok: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'payments.positiveAmountRequired',
          },
        };
      }

      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      if (!actor || !isRouteAllowed(actor, 'bankAccounts24')) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
      }

      const dateErr = this.validateBusinessDate(record, parsed.data.date);
      if (dateErr) return { ok: false, error: { code: 'VALIDATION_ERROR', message: dateErr } };

      const idem = this.checkIdempotency<JournalEntry>(record, meta, {
        op: 'postAccountTransfer',
        ...parsed.data,
      });
      if (idem.conflict) return { ok: false, error: { code: 'CONFLICT', message: 'Duplicate request ID conflict' } };
      if (idem.duplicate && idem.cachedResult) return { ok: true, data: idem.cachedResult };

      const fromAcc = record.accounts.find(
        (a) => a.code === parsed.data.fromAccountCode && a.isCashBank && a.active,
      );
      const toAcc = record.accounts.find(
        (a) => a.code === parsed.data.toAccountCode && a.isCashBank && a.active,
      );
      if (!fromAcc || !toAcc) {
        return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'validation.accountRequired' } };
      }

      const amountPaisa = toMinorUnits(parsed.data.amount);
      const available = Math.min(
        this.getAccountBalancePaisa(record, fromAcc.code),
        this.getAccountBalancePaisa(record, fromAcc.code, parsed.data.date),
      );
      if (amountPaisa > available) {
        return { ok: false, error: { code: 'CONFLICT', message: 'payments.insufficientFunds' } };
      }

      const ref = this.nextDocRef(record, 'TRF');
      const notePart = parsed.data.note ? ` · ${parsed.data.note}` : '';
      const entry = this.appendBalancedJournal(record, {
        ref,
        date: parsed.data.date,
        type: 'Adjustment',
        desc: `Account transfer · ${fromAcc.name} → ${toAcc.name}${notePart}`,
        actorName: actor.displayName,
        lines: [
          { accountCode: toAcc.code, debitPaisa: amountPaisa, creditPaisa: 0 },
          { accountCode: fromAcc.code, debitPaisa: 0, creditPaisa: amountPaisa },
        ],
      });

      this.recordIdempotency(record, meta, { op: 'postAccountTransfer', ...parsed.data }, entry);
      await writeDemoWorkspace(record);
      return { ok: true, data: entry };
    });
  }

  async postOtherIncome(
    input: PostOtherIncomeInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<JournalEntry>> {
    return this.serializeWrite(async () => {
      const parsed = postOtherIncomeSchema.safeParse(input);
      if (!parsed.success) {
        return {
          ok: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'payments.positiveAmountRequired',
          },
        };
      }

      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      if (!actor || !isRouteAllowed(actor, 'otherIncome')) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
      }

      const dateErr = this.validateBusinessDate(record, parsed.data.date);
      if (dateErr) return { ok: false, error: { code: 'VALIDATION_ERROR', message: dateErr } };

      const idem = this.checkIdempotency<JournalEntry>(record, meta, {
        op: 'postOtherIncome',
        ...parsed.data,
      });
      if (idem.conflict) return { ok: false, error: { code: 'CONFLICT', message: 'Duplicate request ID conflict' } };
      if (idem.duplicate && idem.cachedResult) return { ok: true, data: idem.cachedResult };

      const incAcc = record.accounts.find(
        (a) =>
          a.code === parsed.data.incomeAccountCode &&
          a.type === 'Income' &&
          a.active &&
          !a.isProtectedControl &&
          !PROTECTED_CONTROL_CODES.has(a.code),
      );
      if (!incAcc) {
        return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'accounts.incomeAccountRequired' } };
      }

      const amountPaisa = toMinorUnits(parsed.data.amount);
      let debitCode = '';
      let contactId: string | undefined;

      if (parsed.data.receiptMode === 'cash_bank') {
        const cashAcc = record.accounts.find(
          (a) => a.code === parsed.data.cashBankAccountCode && a.isCashBank && a.active,
        );
        if (!cashAcc) {
          return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'validation.accountRequired' } };
        }
        debitCode = cashAcc.code;
      } else {
        const contact = record.contacts.find(
          (c) => c.id === parsed.data.contactId && c.active && c.isCustomer,
        );
        if (!contact) {
          return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'validation.contactRequired' } };
        }
        contact.hasActivity = true;
        contactId = contact.id;
        debitCode = '1100';
      }

      const ref = this.nextDocRef(record, 'INC');
      let sourceId: string | undefined;
      if (parsed.data.receiptMode === 'receivable' && contactId) {
        sourceId = `doc_${createRequestId().slice(0, 8)}`;
        record.docs.push({
          id: sourceId,
          ref,
          kind: 'sale',
          isOpening: false,
          isOtherIncome: true,
          contactId,
          date: parsed.data.date,
          paymentAccountCode: '1000',
          note: `${incAcc.name} · ${parsed.data.note}`,
          billDiscountPct: '0',
          billDiscountPaisa: 0,
          chargesPaisa: 0,
          grossPaisa: amountPaisa,
          itemDiscountPaisa: 0,
          netPaisa: amountPaisa,
          totalPaisa: amountPaisa,
          paidPaisa: 0,
          offsetPaisa: 0,
          returned: false,
          returns: [],
          lines: [],
          actorName: actor.displayName,
          createdAt: new Date().toISOString(),
        });
      }

      const entry = this.appendBalancedJournal(record, {
        ref,
        date: parsed.data.date,
        type: 'Receipt',
        desc: `${incAcc.name} · ${parsed.data.note}`,
        contactId,
        sourceId,
        actorName: actor.displayName,
        lines: [
          { accountCode: debitCode, debitPaisa: amountPaisa, creditPaisa: 0 },
          { accountCode: incAcc.code, debitPaisa: 0, creditPaisa: amountPaisa },
        ],
      });

      this.recordIdempotency(record, meta, { op: 'postOtherIncome', ...parsed.data }, entry);
      await writeDemoWorkspace(record);
      return { ok: true, data: entry };
    });
  }

  // ==================== Batch F7: Users, Privileges, Day End, Backup/Restore & Reset ====================

  async listUsers(): Promise<ServiceResult<DemoUser[]>> {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor || !actor.isProtectedOwner) {
      return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
    }
    return {
      ok: true,
      data: record.users.map((u) => this.toPublicUser(u)),
    };
  }

  async upsertUser(
    input: UserUpsertInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<DemoUser>> {
    return this.serializeWrite(async () => {
      const parsed = userUpsertSchema.safeParse(input);
      if (!parsed.success) {
        return {
          ok: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'utilities.userNameRequired',
          },
        };
      }

      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      if (!actor || !actor.isProtectedOwner) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
      }

      const idem = this.checkIdempotency<DemoUser>(record, meta, {
        op: 'upsertUser',
        id: parsed.data.id ?? '',
        username: parsed.data.username,
        displayName: parsed.data.displayName,
        active: parsed.data.active,
        linkedEmployeeId: parsed.data.linkedEmployeeId ?? '',
      });
      if (idem.conflict) return { ok: false, error: { code: 'CONFLICT', message: 'Duplicate request ID conflict' } };
      if (idem.duplicate && idem.cachedResult) return { ok: true, data: idem.cachedResult };

      const editId = parsed.data.id?.trim();
      if (editId === 'owner') {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'utilities.ownerProtected' } };
      }

      const dup = record.users.find(
        (u) => u.id !== editId && u.username.toLowerCase() === parsed.data.username.toLowerCase(),
      );
      if (dup) {
        return { ok: false, error: { code: 'CONFLICT', message: 'utilities.duplicateUsername' } };
      }

      const linkedEmployeeId = parsed.data.linkedEmployeeId?.trim() || undefined;
      if (linkedEmployeeId && !record.employees.some((e) => e.id === linkedEmployeeId)) {
        return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'payments.staffRequired' } };
      }

      let saved: DemoStoredUser;
      if (editId) {
        const existing = record.users.find((u) => u.id === editId);
        if (!existing) {
          return { ok: false, error: { code: 'NOT_FOUND', message: 'utilities.userNotFound' } };
        }
        if (existing.isProtectedOwner) {
          return { ok: false, error: { code: 'FORBIDDEN', message: 'utilities.ownerProtected' } };
        }
        existing.displayName = parsed.data.displayName.trim();
        existing.username = parsed.data.username.toLowerCase();
        existing.active = parsed.data.active;
        existing.linkedEmployeeId = linkedEmployeeId;
        if (parsed.data.password) {
          const salt = `${existing.id}_${createRequestId().slice(0, 8)}`;
          existing.passwordSalt = salt;
          existing.passwordHash = hashDemoPassword(parsed.data.password, salt);
          delete existing.demoPassword;
        }
        saved = existing;
      } else {
        const newId = `usr_${createRequestId().slice(0, 8)}`;
        const salt = `${newId}_${createRequestId().slice(0, 8)}`;
        saved = {
          id: newId,
          username: parsed.data.username.toLowerCase(),
          displayName: parsed.data.displayName.trim(),
          isProtectedOwner: false,
          active: parsed.data.active,
          privileges: [],
          linkedEmployeeId,
          passwordSalt: salt,
          passwordHash: hashDemoPassword(parsed.data.password, salt),
        };
        record.users.push(saved);
      }

      const pub = this.toPublicUser(saved);
      this.recordIdempotency(
        record,
        meta,
        {
          op: 'upsertUser',
          id: parsed.data.id ?? '',
          username: parsed.data.username,
          displayName: parsed.data.displayName,
          active: parsed.data.active,
          linkedEmployeeId: parsed.data.linkedEmployeeId ?? '',
        },
        pub,
      );
      await writeDemoWorkspace(record);
      return { ok: true, data: pub };
    });
  }

  async saveUserPrivileges(
    input: UserPrivilegesInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<DemoUser>> {
    return this.serializeWrite(async () => {
      const parsed = userPrivilegesSchema.safeParse(input);
      if (!parsed.success) {
        return {
          ok: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'utilities.userRequired',
          },
        };
      }

      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      if (!actor || !actor.isProtectedOwner) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
      }

      const idem = this.checkIdempotency<DemoUser>(record, meta, {
        op: 'saveUserPrivileges',
        ...parsed.data,
      });
      if (idem.conflict) return { ok: false, error: { code: 'CONFLICT', message: 'Duplicate request ID conflict' } };
      if (idem.duplicate && idem.cachedResult) return { ok: true, data: idem.cachedResult };

      const target = record.users.find((u) => u.id === parsed.data.userId);
      if (!target) {
        return { ok: false, error: { code: 'NOT_FOUND', message: 'utilities.userNotFound' } };
      }
      if (target.isProtectedOwner || target.id === 'owner') {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'utilities.ownerProtected' } };
      }

      target.privileges = [...parsed.data.privileges];
      const pub = this.toPublicUser(target);
      this.recordIdempotency(record, meta, { op: 'saveUserPrivileges', ...parsed.data }, pub);
      await writeDemoWorkspace(record);
      return { ok: true, data: pub };
    });
  }

  async getDayEndState(): Promise<
    ServiceResult<{ openDay: OpenDaySummary; history: DayClosingRecord[] }>
  > {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor || !isRouteAllowed(actor, 'dayEnd')) {
      return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
    }
    const openDay = computeOpenDaySummary(
      record.accounts,
      record.docs,
      record.journal,
      record.settings.businessDate,
    );
    return {
      ok: true,
      data: {
        openDay,
        history: record.dayClosings.slice().reverse(),
      },
    };
  }

  async closeBusinessDay(
    input: DayEndCloseInput,
    meta: CommandMeta,
  ): Promise<
    ServiceResult<{
      closedRecord: DayClosingRecord;
      nextBusinessDate: string;
      backupCreated?: DemoBackupMeta;
    }>
  > {
    return this.serializeWrite(async () => {
      const parsed = dayEndCloseSchema.safeParse(input);
      if (!parsed.success) {
        return {
          ok: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'validation.invalidDate',
          },
        };
      }

      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      if (!actor || !isRouteAllowed(actor, 'dayEnd')) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
      }

      const idem = this.checkIdempotency<{
        closedRecord: DayClosingRecord;
        nextBusinessDate: string;
        backupCreated?: DemoBackupMeta;
      }>(record, meta, { op: 'closeBusinessDay', ...parsed.data });
      if (idem.conflict) return { ok: false, error: { code: 'CONFLICT', message: 'Duplicate request ID conflict' } };
      if (idem.duplicate && idem.cachedResult) return { ok: true, data: idem.cachedResult };

      if (parsed.data.hasActiveDraft) {
        return { ok: false, error: { code: 'CONFLICT', message: 'utilities.activeDraftBeforeDayEnd' } };
      }

      const openDate = record.settings.businessDate;
      if (parsed.data.businessDate !== openDate) {
        return { ok: false, error: { code: 'CONFLICT', message: 'utilities.dayAlreadyClosedOrChanged' } };
      }

      if (record.dayClosings.some((c) => c.date >= openDate)) {
        return { ok: false, error: { code: 'CONFLICT', message: 'utilities.dayAlreadyClosedOrChanged' } };
      }

      const summary = computeOpenDaySummary(record.accounts, record.docs, record.journal, openDate);
      if (summary.hasFutureEntries) {
        return { ok: false, error: { code: 'CONFLICT', message: 'utilities.futureEntriesBeforeClose' } };
      }

      const cashAcc = summary.accounts.find((a) => a.accountCode === '1000');
      const expectedCashPaisa = cashAcc ? cashAcc.closingPaisa : 0;
      const actualCashPaisa = parsed.data.actualCashPaisa ?? expectedCashPaisa;
      const variancePaisa = actualCashPaisa - expectedCashPaisa;
      const varianceReason = parsed.data.varianceReason?.trim() ?? '';
      if (variancePaisa !== 0 && !varianceReason) {
        return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'utilities.cashVarianceReasonRequired' } };
      }

      const nextBusinessDate = getNextCalendarDate(openDate);
      const closedRecord: DayClosingRecord = {
        id: `close_${createRequestId().slice(0, 8)}`,
        date: openDate,
        salesCount: summary.salesCount,
        purchasesCount: summary.purchasesCount,
        returnsCount: summary.returnsCount,
        voucherCount: summary.voucherCount,
        expectedCashPaisa,
        actualCashPaisa,
        variancePaisa,
        ...(varianceReason ? { varianceReason } : {}),
        accounts: summary.accounts.map((a) =>
          a.accountCode === '1000'
            ? { ...a, actualPaisa: actualCashPaisa, variancePaisa }
            : a,
        ),
        closedBy: actor.displayName,
        closedAt: new Date().toISOString(),
        autoBackupStatus: parsed.data.createAutoBackup && record.autoBackupEnabled ? 'saved' : 'skipped',
      };

      record.dayClosings.push(closedRecord);
      record.settings = {
        ...record.settings,
        businessDate: nextBusinessDate,
        updatedAt: closedRecord.closedAt,
      };

      await writeDemoWorkspace(record);

      let backupCreated: DemoBackupMeta | undefined;
      if (parsed.data.createAutoBackup && record.autoBackupEnabled) {
        try {
          const bkp = await this.archiveBackupRecord(record, 'Day End');
          backupCreated = bkp.meta;
        } catch (err) {
          closedRecord.autoBackupStatus = 'failed';
          closedRecord.autoBackupError = err instanceof Error ? err.message : 'Backup archive error';
          await writeDemoWorkspace(record);
        }
      }

      const outcome = { closedRecord, nextBusinessDate, backupCreated };
      this.recordIdempotency(record, meta, { op: 'closeBusinessDay', ...parsed.data }, outcome);
      await writeDemoWorkspace(record);
      return { ok: true, data: outcome };
    });
  }

  async listBackupHistory(): Promise<ServiceResult<DemoBackupMeta[]>> {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor || !actor.isProtectedOwner) {
      return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
    }
    const list = await listBackupSnapshots();
    return { ok: true, data: list.map((b) => b.meta) };
  }

  async createBackupSnapshot(
    type: DemoBackupType,
    meta?: CommandMeta,
  ): Promise<ServiceResult<{ meta: DemoBackupMeta; jsonText: string }>> {
    return this.serializeWrite(async () => {
      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      if (!actor || !actor.isProtectedOwner) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
      }

      if (type === 'Automatic') {
        if (!record.autoBackupEnabled) {
          return { ok: false, error: { code: 'CONFLICT', message: 'utilities.autoBackupDisabled' } };
        }
        const todayStr = getLocalIsoDate(resolveTimezone(record.settings.timezone));
        const existing = await listBackupSnapshots();
        const foundToday = existing.find((b) => b.meta.type === 'Automatic' && b.meta.day === todayStr);
        if (foundToday) {
          return { ok: true, data: foundToday };
        }
      }

      const idem = meta
        ? this.checkIdempotency<{ meta: DemoBackupMeta; jsonText: string }>(record, meta, {
            op: 'createBackupSnapshot',
            type,
          })
        : { duplicate: false, conflict: false };
      if (idem.conflict) return { ok: false, error: { code: 'CONFLICT', message: 'Duplicate request ID conflict' } };
      if (idem.duplicate && idem.cachedResult) return { ok: true, data: idem.cachedResult };

      const snapshot = await this.archiveBackupRecord(record, type);
      if (meta) {
        this.recordIdempotency(record, meta, { op: 'createBackupSnapshot', type }, snapshot);
        await writeDemoWorkspace(record);
      }
      return { ok: true, data: snapshot };
    });
  }

  async getBackupSnapshotText(
    backupId: string,
  ): Promise<ServiceResult<{ meta: DemoBackupMeta; jsonText: string }>> {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor || !actor.isProtectedOwner) {
      return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
    }
    const found = await getBackupSnapshotById(backupId);
    if (!found) {
      return { ok: false, error: { code: 'NOT_FOUND', message: 'utilities.backupNotFound' } };
    }
    return { ok: true, data: found };
  }

  async getBackupPreferences(): Promise<
    ServiceResult<{ autoBackupEnabled: boolean; lastSavedAt: string }>
  > {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor || !actor.isProtectedOwner) {
      return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
    }
    return {
      ok: true,
      data: {
        autoBackupEnabled: record.autoBackupEnabled,
        lastSavedAt: record.lastSavedAt,
      },
    };
  }

  async setAutoBackupEnabled(
    enabled: boolean,
  ): Promise<ServiceResult<{ autoBackupEnabled: boolean }>> {
    return this.serializeWrite(async () => {
      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      if (!actor || !actor.isProtectedOwner) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
      }
      record.autoBackupEnabled = Boolean(enabled);
      await writeDemoWorkspace(record);
      if (enabled) {
        try {
          const todayStr = getLocalIsoDate(resolveTimezone(record.settings.timezone));
          const existing = await listBackupSnapshots();
          if (!existing.some((b) => b.meta.type === 'Automatic' && b.meta.day === todayStr)) {
            await this.archiveBackupRecord(record, 'Automatic');
          }
        } catch {
          // Non-fatal archive error during preference toggle
        }
      }
      return { ok: true, data: { autoBackupEnabled: record.autoBackupEnabled } };
    });
  }

  async restoreBackupSnapshot(
    jsonText: string,
    meta: CommandMeta,
  ): Promise<ServiceResult<{ safetyBackup: DemoBackupMeta; restoredSchemaVersion: number }>> {
    return this.serializeWrite(async () => {
      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      if (!actor || !actor.isProtectedOwner) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
      }

      const idem = this.checkIdempotency<{ safetyBackup: DemoBackupMeta; restoredSchemaVersion: number }>(
        record,
        meta,
        { op: 'restoreBackupSnapshot', digest: sha256Hex(jsonText) },
      );
      if (idem.conflict) return { ok: false, error: { code: 'CONFLICT', message: 'Duplicate request ID conflict' } };
      if (idem.duplicate && idem.cachedResult) return { ok: true, data: idem.cachedResult };

      let parsedRaw: unknown;
      try {
        parsedRaw = JSON.parse(jsonText);
      } catch {
        return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'utilities.invalidBackupFile' } };
      }

      if (!parsedRaw || typeof parsedRaw !== 'object') {
        return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'utilities.invalidBackupFile' } };
      }

      let candidateRaw: unknown = parsedRaw;
      const maybeEnv = parsedRaw as Partial<BackupEnvelope>;
      if (maybeEnv.format === 'isysware-demo-backup-v1') {
        if (!maybeEnv.workspace || typeof maybeEnv.checksum !== 'string') {
          return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'utilities.invalidBackupFile' } };
        }
        const computedChecksum = sha256Hex(JSON.stringify(maybeEnv.workspace));
        if (computedChecksum !== maybeEnv.checksum) {
          return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'utilities.backupChecksumMismatch' } };
        }
        candidateRaw = maybeEnv.workspace;
      }

      const restored = migrateWorkspaceRecord(candidateRaw);
      if (!restored) {
        return { ok: false, error: { code: 'VALIDATION_ERROR', message: 'utilities.incompatibleBackupFile' } };
      }

      // Mandatory safety copy before overwriting current workspace
      const safety = await this.archiveBackupRecord(record, 'Before Restore');

      await writeDemoWorkspace(restored);
      const outcome = {
        safetyBackup: safety.meta,
        restoredSchemaVersion: restored.schemaVersion,
      };
      this.recordIdempotency(
        restored,
        meta,
        { op: 'restoreBackupSnapshot', digest: sha256Hex(jsonText) },
        outcome,
      );
      await writeDemoWorkspace(restored);
      return { ok: true, data: outcome };
    });
  }

  async resetDemoWorkspace(
    input: ResetDemoInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<BootstrapPayload>> {
    return this.serializeWrite(async () => {
      const parsed = resetDemoSchema.safeParse(input);
      if (!parsed.success) {
        return {
          ok: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'utilities.resetConfirmationRequired',
          },
        };
      }

      const { record } = await readDemoWorkspace();
      const actor = await this.getCurrentActor(record);
      if (!actor || !actor.isProtectedOwner) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'common.accessDenied' } };
      }

      const fresh = createInitialDemoWorkspace();
      const nowIso = new Date().toISOString();

      if (parsed.data.mode === 'transactions') {
        // Preserve configured branding, language/timezone, units, custom users & masters when clearing only transactions
        fresh.settings = {
          ...record.settings,
          businessDate: fresh.settings.businessDate,
          updatedAt: nowIso,
        };
        fresh.unitSettings = { ...record.unitSettings };
        fresh.users = structuredClone(record.users);
        fresh.autoBackupEnabled = record.autoBackupEnabled;
        fresh.contacts = record.contacts.map((c) => ({ ...c, hasActivity: false }));
        fresh.employees = record.employees.map((e) => ({ ...e, hasActivity: false }));
        fresh.products = record.products.map((p) => ({ ...p, hasActivity: false, openingStock: '0' }));
        fresh.accounts = structuredClone(record.accounts);
        fresh.fifoLayers = [];
        fresh.inventoryMovements = [];
        fresh.docs = [];
        fresh.journal = [];
        fresh.settlements = [];
        fresh.salaryAccruals = [];
        fresh.expenses = [];
        fresh.dayClosings = [];
        fresh.counters = {
          contactSeq: record.counters.contactSeq,
          employeeSeq: record.counters.employeeSeq,
          skuSeq: record.counters.skuSeq,
          docSeq: 0,
          layerSeq: 0,
          supplierPurchaseSeq: {},
        };
      } else {
        // Full workspace reset ('all'): restore clean project branding (iSysware Trading ERP),
        // remove legacy/sample company details, users & sequences, keeping only locale/print preferences.
        fresh.settings = {
          ...fresh.settings,
          language: record.settings.language,
          timezone: record.settings.timezone,
          printWidthMm: record.settings.printWidthMm,
          updatedAt: nowIso,
        };
        fresh.autoBackupEnabled = record.autoBackupEnabled;
      }

      this.recordIdempotency(fresh, meta, { op: 'resetDemoWorkspace', ...parsed.data }, fresh.settings);
      const backend = await writeDemoWorkspace(fresh);
      const freshOwner = fresh.users.find((u) => u.id === actor.id) ?? fresh.users[0]!;
      const nextSession: AuthSession = {
        userId: freshOwner.id,
        username: freshOwner.username,
        displayName: freshOwner.displayName,
        isProtectedOwner: freshOwner.isProtectedOwner,
        privileges: [...freshOwner.privileges],
        loggedInAt: readDemoSession()?.loggedInAt ?? nowIso,
      };
      writeDemoSession(nextSession);

      return {
        ok: true,
        data: {
          settings: fresh.settings,
          unitSettings: fresh.unitSettings,
          session: nextSession,
          storageBackend: backend,
          requiresOwnerSetup: false,
        },
      };
    });
  }

  // ==================== Canonical Reports (Test Double) ====================

  async getDashboardReport(filters?: {
    fromDate?: string;
    toDate?: string;
  }): Promise<ServiceResult<DashboardReport>> {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor) return { ok: false, error: { code: 'UNAUTHORIZED', message: 'common.accessDenied' } };

    const scopedJournals = filters?.toDate
      ? record.journal.filter((j) => j.date <= filters.toDate!)
      : record.journal;
    const pnl = computeProfitAndLoss(record.accounts, record.journal, filters?.fromDate, filters?.toDate);
    const cashBankBalances = record.accounts
      .filter((a) => a.isCashBank)
      .map((a) => ({
        code: a.code,
        name: a.name,
        balancePaisa: sumAccountDrCr(scopedJournals, a.code).signedPaisa,
      }));
    const docs = record.docs.filter(
      (d) =>
        !d.isOpening &&
        (!filters?.fromDate || d.date >= filters.fromDate) &&
        (!filters?.toDate || d.date <= filters.toDate),
    );
    const totalInvValuePaisa = record.fifoLayers.reduce((s, l) => s + l.remainingValuePaisa, 0);
    const canSeeProfit = isRouteAllowed(actor, 'profit');
    return {
      ok: true,
      data: {
        businessDate: record.settings.businessDate,
        filters: { fromDate: filters?.fromDate ?? null, toDate: filters?.toDate ?? null },
        salesCount: docs.filter((d) => d.kind === 'sale' && !d.isOtherIncome).length,
        purchasesCount: docs.filter((d) => d.kind === 'purchase').length,
        netSalesPaisa: pnl.netSalesPaisa,
        operatingExpensesPaisa: pnl.operatingExpensesPaisa,
        ...(canSeeProfit
          ? { cogsPaisa: pnl.cogsPaisa, grossProfitPaisa: pnl.grossProfitPaisa, netProfitPaisa: pnl.netProfitPaisa }
          : {}),
        cashBankBalances,
        totalCashBankPaisa: cashBankBalances.reduce((s, a) => s + a.balancePaisa, 0),
        receivablesPaisa: sumAccountDrCr(scopedJournals, '1100').signedPaisa,
        payablesPaisa: -sumAccountDrCr(scopedJournals, '2000').signedPaisa,
        inventoryGlPaisa: sumAccountDrCr(scopedJournals, '1200').signedPaisa,
        fifoInventoryValuePaisa: totalInvValuePaisa,
        lowStockAlerts: [],
        recentDocuments: docs.slice(-10).reverse().map((d) => ({
          id: d.id,
          ref: d.ref,
          kind: d.kind,
          date: d.date,
          totalPaisa: d.totalPaisa,
          actorName: d.actorName,
        })),
      },
    };
  }

  async getTrialBalanceReport(filters?: {
    fromDate?: string;
    toDate?: string;
  }): Promise<ServiceResult<TrialBalanceReport>> {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor) return { ok: false, error: { code: 'UNAUTHORIZED', message: 'common.accessDenied' } };
    return {
      ok: true,
      data: computeTrialBalance(record.accounts, record.journal, filters?.fromDate, filters?.toDate),
    };
  }

  async getProfitAndLossReport(filters?: {
    fromDate?: string;
    toDate?: string;
  }): Promise<ServiceResult<ProfitAndLossReport>> {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor) return { ok: false, error: { code: 'UNAUTHORIZED', message: 'common.accessDenied' } };
    return {
      ok: true,
      data: computeProfitAndLoss(record.accounts, record.journal, filters?.fromDate, filters?.toDate),
    };
  }

  async getProductProfitabilityReport(filters?: {
    fromDate?: string;
    toDate?: string;
    category?: string;
    productId?: string;
  }): Promise<ServiceResult<ProductProfitabilityReport>> {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor) return { ok: false, error: { code: 'UNAUTHORIZED', message: 'common.accessDenied' } };
    const products = record.products.filter(
      (p) =>
        (!filters?.category || p.category === filters.category) &&
        (!filters?.productId || p.id === filters.productId),
    );
    const pMap = new Map(products.map((p) => [p.id, p]));
    const acc = new Map<
      string,
      { sold: number; returned: number; gross: number; ret: number; cogs: number }
    >();
    for (const d of record.docs) {
      if (d.kind !== 'sale' || d.isOpening || d.isOtherIncome) continue;
      if (!filters?.fromDate || d.date >= filters.fromDate) {
        if (!filters?.toDate || d.date <= filters.toDate) {
          for (const l of d.lines) {
            if (!pMap.has(l.productId)) continue;
            const cur = acc.get(l.productId) ?? { sold: 0, returned: 0, gross: 0, ret: 0, cogs: 0 };
            cur.sold += Number(l.baseTotalQty);
            cur.gross += l.totalPaisa;
            cur.cogs += l.costPaisa ?? 0;
            acc.set(l.productId, cur);
          }
        }
      }
      for (const r of d.returns) {
        if (filters?.fromDate && r.returnDate < filters.fromDate) continue;
        if (filters?.toDate && r.returnDate > filters.toDate) continue;
        for (const rl of r.lines) {
          if (!pMap.has(rl.productId)) continue;
          const cur = acc.get(rl.productId) ?? { sold: 0, returned: 0, gross: 0, ret: 0, cogs: 0 };
          cur.returned += Number(rl.returnedBaseQty);
          cur.ret += rl.totalPaisa;
          cur.cogs -= rl.costPaisa;
          acc.set(rl.productId, cur);
        }
      }
    }
    const rows = Array.from(acc.entries()).map(([productId, m]) => {
      const p = pMap.get(productId)!;
      const netSalesPaisa = m.gross - m.ret;
      const grossProfitPaisa = netSalesPaisa - m.cogs;
      return {
        productId,
        sku: p.sku,
        name: p.name,
        nameUr: p.nameUr,
        category: p.category,
        unit: p.unit,
        soldQty: String(m.sold),
        returnedQty: String(m.returned),
        netSoldQty: String(m.sold - m.returned),
        grossSalesPaisa: m.gross,
        returnsPaisa: m.ret,
        netSalesPaisa,
        fifoCogsPaisa: m.cogs,
        grossProfitPaisa,
        grossMarginPct:
          netSalesPaisa > 0 ? Number(((grossProfitPaisa / netSalesPaisa) * 100).toFixed(2)) : null,
      };
    });
    const totals = rows.reduce(
      (s, r) => ({
        grossSalesPaisa: s.grossSalesPaisa + r.grossSalesPaisa,
        returnsPaisa: s.returnsPaisa + r.returnsPaisa,
        netSalesPaisa: s.netSalesPaisa + r.netSalesPaisa,
        fifoCogsPaisa: s.fifoCogsPaisa + r.fifoCogsPaisa,
        grossProfitPaisa: s.grossProfitPaisa + r.grossProfitPaisa,
      }),
      { grossSalesPaisa: 0, returnsPaisa: 0, netSalesPaisa: 0, fifoCogsPaisa: 0, grossProfitPaisa: 0 },
    );
    return { ok: true, data: { rows, totals } };
  }

  async getBalanceSheetReport(filters?: {
    fromDate?: string;
    toDate?: string;
  }): Promise<ServiceResult<BalanceSheetReport>> {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor) return { ok: false, error: { code: 'UNAUTHORIZED', message: 'common.accessDenied' } };
    return {
      ok: true,
      data: computeBalanceSheet(record.accounts, record.journal, filters?.fromDate, filters?.toDate),
    };
  }

  async getGeneralLedgerReport(filters: {
    accountCode: string;
    fromDate?: string;
    toDate?: string;
  }): Promise<ServiceResult<AccountLedgerReport>> {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor) return { ok: false, error: { code: 'UNAUTHORIZED', message: 'common.accessDenied' } };
    const account = record.accounts.find((a) => a.code === filters.accountCode);
    if (!account) return { ok: false, error: { code: 'NOT_FOUND', message: 'Account not found' } };

    const asOf = filters.toDate ? record.journal.filter((j) => j.date <= filters.toDate!) : record.journal;
    const before = filters.fromDate ? asOf.filter((j) => j.date < filters.fromDate!) : [];
    const period = filters.fromDate ? asOf.filter((j) => j.date >= filters.fromDate!) : asOf;
    const openingSignedPaisa = sumAccountDrCr(before, account.code).signedPaisa;
    let running = openingSignedPaisa;
    let periodDebitPaisa = 0;
    let periodCreditPaisa = 0;
    const rows: AccountLedgerReport['rows'] = [];
    for (const j of period) {
      for (const l of j.lines) {
        if (l.accountCode !== account.code) continue;
        periodDebitPaisa += l.debitPaisa;
        periodCreditPaisa += l.creditPaisa;
        running += l.debitPaisa - l.creditPaisa;
        rows.push({
          entryId: j.id,
          ref: j.ref,
          date: j.date,
          type: j.type,
          description: composeLedgerNarration(j.desc, l.note),
          debitPaisa: l.debitPaisa,
          creditPaisa: l.creditPaisa,
          runningSignedPaisa: running,
          actorName: j.actorName,
        });
      }
    }
    return {
      ok: true,
      data: {
        account,
        cashBankAccounts: record.accounts.filter((a) => a.isCashBank),
        filters: { fromDate: filters.fromDate ?? null, toDate: filters.toDate ?? null },
        openingSignedPaisa,
        periodDebitPaisa,
        periodCreditPaisa,
        closingSignedPaisa: running,
        rows,
      },
    };
  }

  async getCashBookReport(filters?: {
    accountCode?: string;
    fromDate?: string;
    toDate?: string;
  }): Promise<ServiceResult<AccountLedgerReport>> {
    return this.getGeneralLedgerReport({
      accountCode: filters?.accountCode ?? '1000',
      fromDate: filters?.fromDate,
      toDate: filters?.toDate,
    });
  }

  async getDailyTransactionsReport(filters?: {
    fromDate?: string;
    toDate?: string;
    entryType?: string;
    search?: string;
    page?: number;
    pageSize?: number;
  }): Promise<ServiceResult<DailyTransactionsReport>> {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor) return { ok: false, error: { code: 'UNAUTHORIZED', message: 'common.accessDenied' } };
    const q = filters?.search?.trim().toLowerCase();
    const filtered = record.journal.filter(
      (j) =>
        (!filters?.fromDate || j.date >= filters.fromDate) &&
        (!filters?.toDate || j.date <= filters.toDate) &&
        (!filters?.entryType || j.type === filters.entryType) &&
        (!q || `${j.ref} ${j.type} ${j.desc} ${j.actorName}`.toLowerCase().includes(q)),
    );
    const totalDebitPaisa = filtered.reduce(
      (acc, j) => acc + j.lines.reduce((la, l) => la + l.debitPaisa, 0),
      0,
    );
    const totalCreditPaisa = filtered.reduce(
      (acc, j) => acc + j.lines.reduce((la, l) => la + l.creditPaisa, 0),
      0,
    );
    const page = Math.max(1, filters?.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, filters?.pageSize ?? 50));
    const start = (page - 1) * pageSize;
    return {
      ok: true,
      data: {
        totalCount: filtered.length,
        page,
        pageSize,
        totalDebitPaisa,
        totalCreditPaisa,
        rows: filtered.slice(start, start + pageSize),
      },
    };
  }

  async getContactLedgerReport(filters: {
    contactId: string;
    roleScope: 'client' | 'supplier' | 'party';
    fromDate?: string;
    toDate?: string;
  }): Promise<ServiceResult<ContactLedgerReport>> {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor) return { ok: false, error: { code: 'UNAUTHORIZED', message: 'common.accessDenied' } };
    const contact = record.contacts.find((c) => c.id === filters.contactId);
    if (!contact) return { ok: false, error: { code: 'NOT_FOUND', message: 'Contact not found' } };

    const prevDate = filters.fromDate
      ? new Date(new Date(`${filters.fromDate}T00:00:00Z`).getTime() - 86400_000)
          .toISOString()
          .slice(0, 10)
      : undefined;
    const opening = prevDate
      ? computeContactPositionAtDate(contact.id, record.journal, prevDate, filters.roleScope)
      : {
          receivablePaisa: 0,
          payablePaisa: 0,
          netPositionPaisa: 0,
          sides: {
            contactId: contact.id,
            receivableArPaisa: 0,
            payableApPaisa: 0,
            customerAdvancePaisa: 0,
            supplierAdvancePaisa: 0,
          },
        };
    const closing = computeContactPositionAtDate(contact.id, record.journal, filters.toDate, filters.roleScope);
    const targetCodes =
      filters.roleScope === 'client'
        ? new Set(['1100', '2010'])
        : filters.roleScope === 'supplier'
          ? new Set(['2000', '1110'])
          : new Set(['1100', '2000', '2010', '1110']);
    const reasonByRef = new Map<string, string>();
    const docRefById = new Map<string, string>();
    const retDocRefById = new Map<string, string>();
    for (const d of record.docs) {
      if (!d.isOpening) docRefById.set(d.id, d.ref);
      for (const ret of d.returns) {
        if (ret.reason) reasonByRef.set(ret.returnRef, ret.reason);
        if (!d.isOpening) retDocRefById.set(ret.id, d.ref);
      }
    }
    const rows: ContactLedgerReport['rows'] = [];
    for (const j of record.journal) {
      if (j.contactId !== contact.id) continue;
      if (filters.fromDate && j.date < filters.fromDate) continue;
      if (filters.toDate && j.date > filters.toDate) continue;
      const returnReason = reasonByRef.get(j.ref);
      const sourceRefs =
        (j.sourceId ? docRefById.get(j.sourceId) ?? retDocRefById.get(j.sourceId) : undefined) ??
        undefined;
      for (const l of j.lines) {
        if (!targetCodes.has(l.accountCode)) continue;
        rows.push({
          entryId: j.id,
          ref: j.ref,
          date: j.date,
          type: j.type,
          accountCode: l.accountCode,
          description: composeLedgerNarration(j.desc, l.note),
          ...(returnReason ? { returnReason } : {}),
          ...(sourceRefs ? { sourceRefs } : {}),
          debitPaisa: l.debitPaisa,
          creditPaisa: l.creditPaisa,
          actorName: j.actorName,
        });
      }
    }
    return {
      ok: true,
      data: {
        contact: {
          id: contact.id,
          code: contact.code,
          name: contact.name,
          nameUr: contact.nameUr,
          address: contact.address,
          phone: contact.phone,
        },
        roleScope: filters.roleScope,
        opening,
        closing,
        rows,
      },
    };
  }

  async getContactBalancesReport(filters: {
    roleScope: 'client' | 'supplier' | 'party';
    asOfDate?: string;
    search?: string;
  }): Promise<ServiceResult<ContactBalancesReport>> {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor) return { ok: false, error: { code: 'UNAUTHORIZED', message: 'common.accessDenied' } };
    const q = filters.search?.trim().toLowerCase();
    const rows = record.contacts
      .filter((c) => {
        if (filters.roleScope === 'client' && !c.isCustomer) return false;
        if (filters.roleScope === 'supplier' && !c.isSupplier) return false;
        if (filters.roleScope === 'party' && !(c.isCustomer && c.isSupplier)) return false;
        if (q && !`${c.code} ${c.name} ${c.nameUr} ${c.phone} ${c.address}`.toLowerCase().includes(q)) return false;
        return true;
      })
      .map((c) => {
        const pos = computeContactPositionAtDate(c.id, record.journal, filters.asOfDate, filters.roleScope);
        return {
          ...pos.sides,
          code: c.code,
          name: c.name,
          nameUr: c.nameUr,
          phone: c.phone,
          address: c.address,
          active: c.active,
          receivablePaisa: pos.receivablePaisa,
          payablePaisa: pos.payablePaisa,
        };
      });
    return {
      ok: true,
      data: {
        roleScope: filters.roleScope,
        asOfDate: filters.asOfDate ?? null,
        totals: {
          receivableArPaisa: rows.reduce((s, r) => s + r.receivableArPaisa, 0),
          payableApPaisa: rows.reduce((s, r) => s + r.payableApPaisa, 0),
          customerAdvancePaisa: rows.reduce((s, r) => s + r.customerAdvancePaisa, 0),
          supplierAdvancePaisa: rows.reduce((s, r) => s + r.supplierAdvancePaisa, 0),
        },
        rows,
      },
    };
  }

  async getEmployeeLedgerReport(filters?: {
    employeeId?: string;
    fromDate?: string;
    toDate?: string;
  }): Promise<ServiceResult<EmployeeLedgerReport>> {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor) return { ok: false, error: { code: 'UNAUTHORIZED', message: 'common.accessDenied' } };
    const employees = filters?.employeeId
      ? record.employees.filter((e) => e.id === filters.employeeId)
      : record.employees;
    const summaries = employees.map((emp) => {
      const pos = computeContactPositionAtDate(emp.id, record.journal, filters?.toDate, 'employee');
      return {
        employeeId: emp.id,
        code: emp.code,
        name: emp.name,
        staffAdvancePaisa: pos.sides.receivableArPaisa,
        salaryPayablePaisa: pos.sides.payableApPaisa,
      };
    });
    const empIds = new Set(employees.map((e) => e.id));
    const entries = record.journal.filter(
      (j) =>
        j.contactId &&
        empIds.has(j.contactId) &&
        (!filters?.fromDate || j.date >= filters.fromDate) &&
        (!filters?.toDate || j.date <= filters.toDate),
    );
    const accruals = record.salaryAccruals.filter(
      (a) =>
        (!filters?.employeeId || a.employeeId === filters.employeeId) &&
        (!filters?.fromDate || a.date >= filters.fromDate) &&
        (!filters?.toDate || a.date <= filters.toDate),
    );
    return {
      ok: true,
      data: {
        summaries,
        totals: {
          staffAdvancePaisa: summaries.reduce((s, x) => s + x.staffAdvancePaisa, 0),
          salaryPayablePaisa: summaries.reduce((s, x) => s + x.salaryPayablePaisa, 0),
        },
        accruals: accruals.map((a) => ({
          id: a.id,
          ref: a.ref,
          employeeId: a.employeeId,
          date: a.date,
          amountPaisa: a.amountPaisa,
          paidPaisa: a.paidPaisa,
          note: a.note,
        })),
        entries,
      },
    };
  }

  async getStockReport(filters?: {
    asOfDate?: string;
    category?: string;
    search?: string;
  }): Promise<ServiceResult<StockReport>> {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor) return { ok: false, error: { code: 'UNAUTHORIZED', message: 'common.accessDenied' } };
    const q = filters?.search?.trim().toLowerCase();
    const rows = record.products
      .filter(
        (p) =>
          (!filters?.category || p.category === filters.category) &&
          (!q || `${p.name} ${p.nameUr} ${p.sku} ${p.barcode}`.toLowerCase().includes(q)),
      )
      .map((p) => {
        const hist = computeProductStockAtDate(
          p.id,
          record.inventoryMovements,
          filters?.asOfDate ?? record.settings.businessDate,
        );
        return {
          productId: p.id,
          sku: p.sku,
          name: p.name,
          nameUr: p.nameUr,
          barcode: p.barcode,
          category: p.category,
          unit: p.unit,
          retailPrice: p.retail,
          wholesalePrice: p.wholesale,
          active: p.active,
          onHandQty: hist.qtyText,
          totalValuePaisa: hist.valuePaisa,
          avgCostPaisa: hist.costRatePaisa,
          minStockQty: p.minStock,
        };
      });
    return {
      ok: true,
      data: {
        asOfDate: filters?.asOfDate ?? null,
        totalValuePaisa: rows.reduce((s, r) => s + r.totalValuePaisa, 0),
        rows,
      },
    };
  }

  async getProductLedgerReport(filters: {
    productId: string;
    fromDate?: string;
    toDate?: string;
  }): Promise<ServiceResult<ProductLedgerReport>> {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor) return { ok: false, error: { code: 'UNAUTHORIZED', message: 'common.accessDenied' } };
    const product = record.products.find((p) => p.id === filters.productId);
    if (!product) return { ok: false, error: { code: 'NOT_FOUND', message: 'Product not found' } };
    const scoped = record.inventoryMovements
      .filter((m) => m.productId === product.id && (!filters.toDate || m.date <= filters.toDate))
      .slice()
      .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
    const prevDate = filters.fromDate
      ? new Date(new Date(`${filters.fromDate}T00:00:00Z`).getTime() - 86400_000)
          .toISOString()
          .slice(0, 10)
      : undefined;
    const opening = prevDate
      ? computeProductStockAtDate(product.id, scoped, prevDate)
      : { qtyDec: new Decimal(0), qtyText: '0', valuePaisa: 0, costRatePaisa: 0 };
    const period = filters.fromDate ? scoped.filter((m) => m.date >= filters.fromDate!) : scoped;
    let runningQty = opening.qtyDec;
    let runningVal = opening.valuePaisa;
    const rows = period.map((m) => {
      const ch = new Decimal(m.qtyChange);
      runningQty = qtyRound(runningQty.plus(ch));
      if (ch.gt(0)) runningVal += m.costPaisa;
      else if (ch.lt(0)) runningVal -= m.costPaisa;
      return {
        ...m,
        runningQty: runningQty.toString(),
        runningValuePaisa: runningVal,
      };
    });
    return {
      ok: true,
      data: {
        product: { id: product.id, sku: product.sku, name: product.name, unit: product.unit },
        openingQty: opening.qtyText,
        openingValuePaisa: opening.valuePaisa,
        closingQty: runningQty.toString(),
        closingValuePaisa: runningVal,
        rows,
      },
    };
  }

  async getSalesSummaryReport(filters?: {
    fromDate?: string;
    toDate?: string;
    saleType?: 'Retail' | 'Wholesale';
    contactId?: string;
    search?: string;
    page?: number;
    pageSize?: number;
  }): Promise<ServiceResult<SalesSummaryReport>> {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor) return { ok: false, error: { code: 'UNAUTHORIZED', message: 'common.accessDenied' } };
    const q = filters?.search?.trim().toLowerCase();
    const contactMap = new Map(record.contacts.map((c) => [c.id, c]));
    const docs = record.docs
      .filter((d) => {
        if (d.kind !== 'sale' || d.isOpening || d.isOtherIncome) return false;
        if (filters?.saleType && d.saleType !== filters.saleType) return false;
        if (filters?.contactId && d.contactId !== filters.contactId) return false;
        if (filters?.fromDate && d.date < filters.fromDate) return false;
        if (filters?.toDate && d.date > filters.toDate) return false;
        if (q) {
          const c = contactMap.get(d.contactId);
          const text = `${d.ref} ${d.printName ?? ''} ${d.actorName} ${c?.name ?? ''} ${c?.nameUr ?? ''}`.toLowerCase();
          if (!text.includes(q)) return false;
        }
        return true;
      })
      .slice()
      .reverse();
    let grossSalesPaisa = 0;
    let discountsPaisa = 0;
    let chargesPaisa = 0;
    let returnsPaisa = 0;
    let netSalesPaisa = 0;
    let retailSalesPaisa = 0;
    let wholesaleSalesPaisa = 0;
    let cogsPaisa = 0;
    let paidPaisa = 0;
    for (const d of docs) {
      const retTotal = d.returns.reduce((s, r) => s + r.totalPaisa, 0);
      const retCost = d.returns.reduce((s, r) => s + r.costPaisa, 0);
      const docNet = d.netPaisa - retTotal;
      grossSalesPaisa += d.grossPaisa;
      discountsPaisa += d.itemDiscountPaisa + d.billDiscountPaisa;
      chargesPaisa += d.chargesPaisa;
      returnsPaisa += retTotal;
      netSalesPaisa += docNet;
      if (d.saleType === 'Wholesale') wholesaleSalesPaisa += docNet;
      else retailSalesPaisa += docNet;
      cogsPaisa += (d.costPaisa ?? 0) - retCost;
      paidPaisa += d.paidPaisa;
    }
    const page = Math.max(1, filters?.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, filters?.pageSize ?? 50));
    const start = (page - 1) * pageSize;
    return {
      ok: true,
      data: {
        totalCount: docs.length,
        page,
        pageSize,
        totals: {
          grossSalesPaisa,
          discountsPaisa,
          chargesPaisa,
          returnsPaisa,
          netSalesPaisa,
          retailSalesPaisa,
          wholesaleSalesPaisa,
          cogsPaisa,
          grossProfitPaisa: netSalesPaisa - cogsPaisa,
          paidPaisa,
        },
        rows: docs.slice(start, start + pageSize).map((d) => ({
          id: d.id,
          ref: d.ref,
          date: d.date,
          saleType: d.saleType ?? null,
          contactId: d.contactId || null,
          totalPaisa: d.totalPaisa,
          paidPaisa: d.paidPaisa,
          costPaisa: d.costPaisa ?? 0,
          returnedPaisa: d.returns.reduce((s, r) => s + r.totalPaisa, 0),
          actorName: d.actorName,
        })),
      },
    };
  }

  async getPurchaseSummaryReport(filters?: {
    fromDate?: string;
    toDate?: string;
    contactId?: string;
    search?: string;
    page?: number;
    pageSize?: number;
  }): Promise<ServiceResult<PurchaseSummaryReport>> {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor) return { ok: false, error: { code: 'UNAUTHORIZED', message: 'common.accessDenied' } };
    const q = filters?.search?.trim().toLowerCase();
    const contactMap = new Map(record.contacts.map((c) => [c.id, c]));
    const docs = record.docs
      .filter((d) => {
        if (d.kind !== 'purchase' || d.isOpening) return false;
        if (filters?.contactId && d.contactId !== filters.contactId) return false;
        if (filters?.fromDate && d.date < filters.fromDate) return false;
        if (filters?.toDate && d.date > filters.toDate) return false;
        if (q) {
          const c = contactMap.get(d.contactId);
          const text = `${d.ref} ${d.supplierRef ?? ''} ${d.actorName} ${c?.name ?? ''} ${c?.nameUr ?? ''}`.toLowerCase();
          if (!text.includes(q)) return false;
        }
        return true;
      })
      .slice()
      .reverse();
    let grossPurchasesPaisa = 0;
    let discountsPaisa = 0;
    let returnsPaisa = 0;
    let netPurchasesPaisa = 0;
    let paidPaisa = 0;
    for (const d of docs) {
      const retTotal = d.returns.reduce((s, r) => s + r.totalPaisa, 0);
      grossPurchasesPaisa += d.grossPaisa;
      discountsPaisa += d.itemDiscountPaisa + d.billDiscountPaisa;
      returnsPaisa += retTotal;
      netPurchasesPaisa += d.totalPaisa - retTotal;
      paidPaisa += d.paidPaisa;
    }
    const page = Math.max(1, filters?.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, filters?.pageSize ?? 50));
    const start = (page - 1) * pageSize;
    return {
      ok: true,
      data: {
        totalCount: docs.length,
        page,
        pageSize,
        totals: {
          grossPurchasesPaisa,
          discountsPaisa,
          returnsPaisa,
          netPurchasesPaisa,
          paidPaisa,
        },
        rows: docs.slice(start, start + pageSize).map((d) => ({
          id: d.id,
          ref: d.ref,
          date: d.date,
          contactId: d.contactId || null,
          supplierRef: d.supplierRef ?? null,
          supplierPurchaseRef: d.supplierPurchaseRef ?? null,
          totalPaisa: d.totalPaisa,
          paidPaisa: d.paidPaisa,
          returnedPaisa: d.returns.reduce((s, r) => s + r.totalPaisa, 0),
          actorName: d.actorName,
        })),
      },
    };
  }

  async getRecoveryReport(filters?: {
    fromDate?: string;
    toDate?: string;
    contactId?: string;
  }): Promise<ServiceResult<RecoveryReport>> {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor) return { ok: false, error: { code: 'UNAUTHORIZED', message: 'common.accessDenied' } };
    const rows = record.settlements
      .filter(
        (s) =>
          s.kind === 'Receipt' &&
          (s.allocationKind === 'document' || s.allocationKind === 'opening') &&
          (!filters?.contactId || s.contactId === filters.contactId) &&
          (!filters?.fromDate || s.date >= filters.fromDate) &&
          (!filters?.toDate || s.date <= filters.toDate),
      )
      .map((s) => ({
        id: s.id,
        ref: s.ref,
        date: s.date,
        contactId: s.contactId,
        docId: s.docId ?? null,
        accountCode: s.accountCode,
        amountPaisa: s.amountPaisa,
      }));
    return {
      ok: true,
      data: {
        totalRecoveredPaisa: rows.reduce((sum, r) => sum + r.amountPaisa, 0),
        rows,
      },
    };
  }

  async getExpensesDetailReport(filters?: {
    fromDate?: string;
    toDate?: string;
    accountCode?: string;
  }): Promise<ServiceResult<ExpensesDetailReport>> {
    const { record } = await readDemoWorkspace();
    const actor = await this.getCurrentActor(record);
    if (!actor) return { ok: false, error: { code: 'UNAUTHORIZED', message: 'common.accessDenied' } };
    const pnl = computeProfitAndLoss(record.accounts, record.journal, filters?.fromDate, filters?.toDate);
    const expenses = record.expenses.filter(
      (e) =>
        (!filters?.accountCode || e.accountCode === filters.accountCode) &&
        (!filters?.fromDate || e.date >= filters.fromDate) &&
        (!filters?.toDate || e.date <= filters.toDate),
    );
    return {
      ok: true,
      data: {
        operatingExpensesPaisa: pnl.operatingExpensesPaisa,
        operatingExpenseLines: pnl.operatingExpenseLines,
        rows: expenses.map((e) => ({
          id: e.id,
          ref: e.ref,
          date: e.date,
          accountCode: e.accountCode,
          paymentAccountCode: e.paymentAccountCode,
          amountPaisa: e.amountPaisa,
          note: e.description,
          actorName: e.actorName,
        })),
      },
    };
  }
}
