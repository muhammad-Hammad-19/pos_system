import type { z } from 'zod';
import {
  ALL_UNITS,
  changePasswordSchema,
  companyProfileSchema,
  contactUpsertSchema,
  dayEndCloseSchema,
  editPurchaseSchema,
  editSaleSchema,
  employeeUpsertSchema,
  languageSettingsSchema,
  loginSchema,
  openingCashSchema,
  openingContactSchema,
  openingStockSchema,
  ownerSetupSchema,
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
  stockEventSchema,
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
  type IErpService,
  type InventoryMovement,
  type InvoiceRevisionRecord,
  type JournalEntry,
  type LanguageSettingsInput,
  type LoginInput,
  type OpenDaySummary,
  type OpeningCashInput,
  type OpeningContactInput,
  type OpeningStockInput,
  type OpenItemPreview,
  type OwnerSetupInput,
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
  type RouteId,
  type SalesSummaryReport,
  type ServiceError,
  type ServiceResult,
  type SettlementRecord,
  type StaffBalanceSummary,
  type StaffSalaryAccrual,
  type StockEventInput,
  type StockReport,
  type SupplierPurchaseReferencesPayload,
  type TradeDocument,
  type TrialBalanceReport,
  type UnitSettings,
  type UnitSettingsInput,
  type UpsertCoaAccountInput,
  type UserPrivilegesInput,
  type UserUpsertInput,
  type WorkspaceSettings,
} from '@shared/index';
import {
  apiDownload,
  apiRequest,
  getSessionToken,
  setSessionToken,
} from '@/services/apiClient';

const LOGGED_IN_AT_KEY = 'isysware.erp.loggedInAt';
/** Restore replaces the live database; allow it far longer than an ordinary request. */
const RESTORE_TIMEOUT_MS = 10 * 60_000;
const BACKUP_TIMEOUT_MS = 5 * 60_000;

type Failure = { ok: false; error: ServiceError };

function failure(result: Failure): Failure {
  return { ok: false, error: result.error };
}

/** Validate a command with the shared schema before it leaves the renderer. */
function validateInput<TSchema extends z.ZodTypeAny>(
  schema: TSchema,
  input: unknown,
): { ok: true; data: z.output<TSchema> } | Failure {
  const parsed = schema.safeParse(input);
  if (parsed.success) {
    return { ok: true, data: parsed.data as z.output<TSchema> };
  }
  const fieldErrors: Record<string, string> = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path.length > 0 ? issue.path.join('.') : '_root';
    if (!fieldErrors[key]) fieldErrors[key] = issue.message;
  }
  return {
    ok: false,
    error: {
      code: 'VALIDATION_ERROR',
      message: parsed.error.issues[0]?.message ?? 'validation.invalidInput',
      fieldErrors,
    },
  };
}

function readLoggedInAt(): string {
  try {
    return (
      window.localStorage.getItem(LOGGED_IN_AT_KEY) ??
      window.sessionStorage.getItem(LOGGED_IN_AT_KEY) ??
      new Date().toISOString()
    );
  } catch {
    return new Date().toISOString();
  }
}

function writeLoggedInAt(value: string | null): void {
  try {
    if (value) {
      window.localStorage.setItem(LOGGED_IN_AT_KEY, value);
      window.sessionStorage.removeItem(LOGGED_IN_AT_KEY);
    } else {
      window.localStorage.removeItem(LOGGED_IN_AT_KEY);
      window.sessionStorage.removeItem(LOGGED_IN_AT_KEY);
    }
  } catch {
    // Non-authoritative display value only.
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('read failed'));
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      const comma = text.indexOf(',');
      resolve(comma >= 0 ? text.slice(comma + 1) : '');
    };
    reader.readAsDataURL(blob);
  });
}

/** Sale returns carry their disposition per line; pages also read it on the event. */
function withReturnDisposition(event: ReturnEvent): ReturnEvent {
  if (event.disposition) return event;
  const fromLine = event.lines.find((line) => line.disposition)?.disposition;
  return fromLine ? { ...event, disposition: fromLine } : event;
}

function normalizeTradeDocument(doc: TradeDocument): TradeDocument {
  return { ...doc, returns: (doc.returns ?? []).map(withReturnDisposition) };
}

/**
 * Production implementation of the ERP service contract: every method is a call to the local
 * backend, which owns all calculations, stock availability and posting. There is no fallback data
 * source — if the backend cannot be reached the call fails and the screen says so.
 */
export class HttpErpService implements IErpService {
  // ==================== Foundation, authentication and settings ====================

  async getBootstrapState(): Promise<ServiceResult<BootstrapPayload>> {
    const boot = await apiRequest<{
      initialized: boolean;
      requiresOwnerSetup: boolean;
      settings: WorkspaceSettings;
    }>('/api/system/bootstrap', { anonymous: true });
    if (!boot.ok) return failure(boot);

    let session: AuthSession | null = null;
    if (getSessionToken() && !boot.data.requiresOwnerSetup) {
      const me = await apiRequest<{ user: Omit<AuthSession, 'loggedInAt'> }>('/api/auth/me');
      if (me.ok) {
        session = { ...me.data.user, loggedInAt: readLoggedInAt() };
      } else if (me.error.code === 'UNAUTHORIZED' || me.error.code === 'FORBIDDEN') {
        setSessionToken(null);
        writeLoggedInAt(null);
      } else {
        return failure(me);
      }
    } else if (boot.data.requiresOwnerSetup) {
      setSessionToken(null);
      writeLoggedInAt(null);
    }

    let unitSettings: UnitSettings = { mode: 'all', enabledUnits: [...ALL_UNITS], updatedAt: '' };
    if (session) {
      const units = await apiRequest<{ settings: UnitSettings }>('/api/units');
      if (!units.ok) return failure(units);
      unitSettings = units.data.settings;
    }

    return {
      ok: true,
      data: {
        settings: boot.data.settings,
        unitSettings,
        session,
        storageBackend: 'sqlite',
        requiresOwnerSetup: boot.data.requiresOwnerSetup,
      },
    };
  }

  async setupOwner(input: OwnerSetupInput, meta?: CommandMeta): Promise<ServiceResult<void>> {
    const valid = validateInput(ownerSetupSchema, input);
    if (!valid.ok) return valid;
    const result = await apiRequest<unknown>('/api/auth/setup-owner', {
      method: 'POST',
      body: valid.data,
      requestId: meta?.requestId,
      anonymous: true,
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: undefined };
  }

  async login(input: LoginInput, meta?: CommandMeta): Promise<ServiceResult<AuthSession>> {
    const valid = validateInput(loginSchema, input);
    if (!valid.ok) return valid;
    const result = await apiRequest<{ token: string; user: AuthSession }>('/api/auth/login', {
      method: 'POST',
      body: valid.data,
      requestId: meta?.requestId,
      anonymous: true,
    });
    if (!result.ok) return failure(result);
    setSessionToken(result.data.token);
    writeLoggedInAt(result.data.user.loggedInAt);
    return { ok: true, data: result.data.user };
  }

  async changePassword(
    input: ChangePasswordInput,
    meta?: CommandMeta,
  ): Promise<ServiceResult<AuthSession>> {
    const valid = validateInput(changePasswordSchema, input);
    if (!valid.ok) return valid;
    const result = await apiRequest<{ token: string; user: AuthSession }>('/api/auth/change-password', {
      method: 'POST',
      body: valid.data,
      requestId: meta?.requestId,
    });
    if (!result.ok) return failure(result);
    setSessionToken(result.data.token);
    writeLoggedInAt(result.data.user.loggedInAt);
    return { ok: true, data: result.data.user };
  }

  async logout(meta?: CommandMeta): Promise<ServiceResult<void>> {
    if (getSessionToken()) {
      // Server-side revocation is best effort; the local token is always discarded.
      await apiRequest<unknown>('/api/auth/logout', {
        method: 'POST',
        requestId: meta?.requestId,
        silentAuthFailure: true,
      });
    }
    setSessionToken(null);
    writeLoggedInAt(null);
    return { ok: true, data: undefined };
  }

  async getSettings(): Promise<ServiceResult<WorkspaceSettings>> {
    const result = getSessionToken()
      ? await apiRequest<{ settings: WorkspaceSettings }>('/api/system/settings')
      : await apiRequest<{ settings: WorkspaceSettings }>('/api/system/bootstrap', {
          anonymous: true,
        });
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.settings };
  }

  async updateLanguageSettings(
    input: LanguageSettingsInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<WorkspaceSettings>> {
    const valid = validateInput(languageSettingsSchema, input);
    if (!valid.ok) return valid;
    const result = await apiRequest<{ settings: WorkspaceSettings }>('/api/system/language', {
      method: 'PUT',
      body: valid.data,
      requestId: meta.requestId,
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.settings };
  }

  async updateCompanyProfile(
    input: CompanyProfileInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<WorkspaceSettings>> {
    const valid = validateInput(companyProfileSchema, input);
    if (!valid.ok) return valid;
    const result = await apiRequest<{ settings: WorkspaceSettings }>('/api/system/company', {
      method: 'PUT',
      body: valid.data,
      requestId: meta.requestId,
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.settings };
  }

  async checkRouteAccess(
    routeId: RouteId,
  ): Promise<ServiceResult<{ allowed: boolean; reason?: string }>> {
    if (!getSessionToken()) {
      return { ok: true, data: { allowed: false, reason: 'UNAUTHORIZED' } };
    }
    const result = await apiRequest<{ allowed: boolean; reason?: string }>(
      '/api/auth/check-route',
      { method: 'POST', body: { routeId } },
    );
    if (!result.ok) {
      if (result.error.code === 'UNAUTHORIZED') {
        return { ok: true, data: { allowed: false, reason: 'UNAUTHORIZED' } };
      }
      return failure(result);
    }
    return { ok: true, data: result.data };
  }

  // ==================== Master accounts ====================

  async listContacts(roleView?: ContactRoleView): Promise<ServiceResult<Contact[]>> {
    const result = await apiRequest<{ contacts: Contact[] }>('/api/contacts', {
      query: { roleView },
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.contacts };
  }

  async upsertContact(
    input: ContactUpsertInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<ContactUpsertOutcome>> {
    const valid = validateInput(contactUpsertSchema, input);
    if (!valid.ok) return valid;
    const { id, ...body } = valid.data;
    const result = id
      ? await apiRequest<ContactUpsertOutcome>(`/api/contacts/${encodeURIComponent(id)}`, {
          method: 'PUT',
          body,
          requestId: meta.requestId,
        })
      : await apiRequest<ContactUpsertOutcome>('/api/contacts', {
          method: 'POST',
          body,
          requestId: meta.requestId,
        });
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data };
  }

  async setContactActive(
    id: string,
    active: boolean,
    meta: CommandMeta,
  ): Promise<ServiceResult<Contact>> {
    const result = await apiRequest<{ contact: Contact }>(
      `/api/contacts/${encodeURIComponent(id)}/active`,
      { method: 'PATCH', body: { active }, requestId: meta.requestId },
    );
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.contact };
  }

  async deleteContact(id: string, meta: CommandMeta): Promise<ServiceResult<void>> {
    const result = await apiRequest<unknown>(`/api/contacts/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      requestId: meta.requestId,
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: undefined };
  }

  async listEmployees(): Promise<ServiceResult<Employee[]>> {
    const result = await apiRequest<{ employees: Employee[] }>('/api/employees');
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.employees };
  }

  async upsertEmployee(
    input: EmployeeUpsertInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<Employee>> {
    const valid = validateInput(employeeUpsertSchema, input);
    if (!valid.ok) return valid;
    const { id, ...body } = valid.data;
    const result = id
      ? await apiRequest<{ employee: Employee }>(`/api/employees/${encodeURIComponent(id)}`, {
          method: 'PUT',
          body,
          requestId: meta.requestId,
        })
      : await apiRequest<{ employee: Employee }>('/api/employees', {
          method: 'POST',
          body,
          requestId: meta.requestId,
        });
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.employee };
  }

  async setEmployeeActive(
    id: string,
    active: boolean,
    meta: CommandMeta,
  ): Promise<ServiceResult<Employee>> {
    const result = await apiRequest<{ employee: Employee }>(
      `/api/employees/${encodeURIComponent(id)}/active`,
      { method: 'PATCH', body: { active }, requestId: meta.requestId },
    );
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.employee };
  }

  async deleteEmployee(id: string, meta: CommandMeta): Promise<ServiceResult<void>> {
    const result = await apiRequest<unknown>(`/api/employees/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      requestId: meta.requestId,
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: undefined };
  }

  async getUnitSettings(): Promise<ServiceResult<UnitSettings>> {
    const result = await apiRequest<{ settings: UnitSettings }>('/api/units');
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.settings };
  }

  async updateUnitSettings(
    input: UnitSettingsInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<UnitSettings>> {
    const valid = validateInput(unitSettingsSchema, input);
    if (!valid.ok) return valid;
    const result = await apiRequest<{ settings: UnitSettings }>('/api/units', {
      method: 'PUT',
      body: valid.data,
      requestId: meta.requestId,
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.settings };
  }

  async listProducts(): Promise<ServiceResult<Product[]>> {
    const result = await apiRequest<{ products: Product[] }>('/api/products');
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.products };
  }

  async upsertProduct(
    input: ProductUpsertInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<Product>> {
    const valid = validateInput(productUpsertSchema, input);
    if (!valid.ok) return valid;
    const { id, ...body } = valid.data;
    const result = id
      ? await apiRequest<{ product: Product }>(`/api/products/${encodeURIComponent(id)}`, {
          method: 'PUT',
          body,
          requestId: meta.requestId,
        })
      : await apiRequest<{ product: Product }>('/api/products', {
          method: 'POST',
          body,
          requestId: meta.requestId,
        });
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.product };
  }

  async updateProductPackageSizes(
    input: PackageSizesInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<Product>> {
    const valid = validateInput(packageSizesSchema, input);
    if (!valid.ok) return valid;
    const result = await apiRequest<{ product: Product }>(
      `/api/products/${encodeURIComponent(valid.data.productId)}/package-sizes`,
      { method: 'PATCH', body: { packRatios: valid.data.packRatios }, requestId: meta.requestId },
    );
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.product };
  }

  async setProductActive(
    id: string,
    active: boolean,
    meta: CommandMeta,
  ): Promise<ServiceResult<Product>> {
    const result = await apiRequest<{ product: Product }>(
      `/api/products/${encodeURIComponent(id)}/active`,
      { method: 'PATCH', body: { active }, requestId: meta.requestId },
    );
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.product };
  }

  async deleteProduct(id: string, meta: CommandMeta): Promise<ServiceResult<void>> {
    const result = await apiRequest<unknown>(`/api/products/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      requestId: meta.requestId,
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: undefined };
  }

  async bulkImportProducts(
    rows: BulkImportRowInput[],
    meta: CommandMeta,
  ): Promise<ServiceResult<BulkImportResult>> {
    // Opening stock from an import is dated on the open business date, never on a wall-clock guess.
    const settings = await this.getSettings();
    if (!settings.ok) return failure(settings);
    const result = await apiRequest<BulkImportResult>('/api/products/bulk-import', {
      method: 'POST',
      body: { rows, openingDate: settings.data.businessDate },
      requestId: meta.requestId,
    });
    if (!result.ok) return failure(result);
    return {
      ok: true,
      data: { importedCount: result.data.importedCount, products: result.data.products },
    };
  }

  // ==================== Chart of accounts and opening balances ====================

  async listAccounts(): Promise<ServiceResult<AccountWithBalance[]>> {
    const result = await apiRequest<{ accounts: AccountWithBalance[] }>('/api/accounts');
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.accounts };
  }

  async upsertAccount(
    input: UpsertCoaAccountInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<ChartAccount>> {
    const valid = validateInput(upsertCoaAccountSchema, input);
    if (!valid.ok) return valid;
    const code = valid.data.code?.trim();
    const result = code
      ? await apiRequest<{ account: ChartAccount }>(`/api/accounts/${encodeURIComponent(code)}`, {
          method: 'PUT',
          body: valid.data,
          requestId: meta.requestId,
        })
      : await apiRequest<{ account: ChartAccount }>('/api/accounts', {
          method: 'POST',
          body: valid.data,
          requestId: meta.requestId,
        });
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.account };
  }

  async listOpeningRegister(): Promise<ServiceResult<JournalEntry[]>> {
    const result = await apiRequest<{ entries: JournalEntry[] }>('/api/opening-balances');
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.entries };
  }

  /** The posting endpoints return ids; the committed journals are then read back from the register. */
  private async readPostedOpeningJournals(journalIds: string[]): Promise<ServiceResult<JournalEntry[]>> {
    const register = await this.listOpeningRegister();
    if (!register.ok) return failure(register);
    const wanted = new Set(journalIds);
    return { ok: true, data: register.data.filter((entry) => wanted.has(entry.id)) };
  }

  async postOpeningContact(
    input: OpeningContactInput,
    roleView: ContactRoleView,
    meta: CommandMeta,
  ): Promise<ServiceResult<JournalEntry[]>> {
    const valid = validateInput(openingContactSchema, input);
    if (!valid.ok) return valid;
    const result = await apiRequest<{ journalIds: string[] }>('/api/opening-balances/contact', {
      method: 'POST',
      body: { ...valid.data, roleView },
      requestId: meta.requestId,
    });
    if (!result.ok) return failure(result);
    return this.readPostedOpeningJournals(result.data.journalIds ?? []);
  }

  async postOpeningStock(
    input: OpeningStockInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<JournalEntry>> {
    const valid = validateInput(openingStockSchema, input);
    if (!valid.ok) return valid;
    const result = await apiRequest<{ journalId: string }>('/api/opening-balances/stock', {
      method: 'POST',
      body: valid.data,
      requestId: meta.requestId,
    });
    if (!result.ok) return failure(result);
    return this.singlePostedOpening(result.data.journalId);
  }

  async postOpeningCash(
    input: OpeningCashInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<JournalEntry>> {
    const valid = validateInput(openingCashSchema, input);
    if (!valid.ok) return valid;
    const result = await apiRequest<{ journalId: string }>('/api/opening-balances/cash', {
      method: 'POST',
      body: valid.data,
      requestId: meta.requestId,
    });
    if (!result.ok) return failure(result);
    return this.singlePostedOpening(result.data.journalId);
  }

  private async singlePostedOpening(journalId: string): Promise<ServiceResult<JournalEntry>> {
    const posted = await this.readPostedOpeningJournals([journalId]);
    if (!posted.ok) return failure(posted);
    const entry = posted.data[0];
    if (!entry) {
      return { ok: false, error: { code: 'INTERNAL_ERROR', message: 'api.invalidResponse' } };
    }
    return { ok: true, data: entry };
  }

  // ==================== Inventory and purchases ====================

  async listProductStockSummaries(): Promise<ServiceResult<ProductStockSummary[]>> {
    const result = await apiRequest<{
      summary: Array<{
        productId: string;
        onHandQty: string;
        totalValuePaisa: number;
        lastPurchaseRate: string | null;
      }>;
    }>('/api/inventory/summary');
    if (!result.ok) return failure(result);
    return {
      ok: true,
      data: result.data.summary.map((row) => ({
        productId: row.productId,
        onHandQty: row.onHandQty,
        stockValuePaisa: row.totalValuePaisa,
        lastPurchaseRate: row.lastPurchaseRate ?? null,
      })),
    };
  }

  async listInventoryMovements(
    kinds?: InventoryMovement['kind'][],
  ): Promise<ServiceResult<InventoryMovement[]>> {
    const result = await apiRequest<{ movements: InventoryMovement[] }>(
      '/api/inventory/movements',
    );
    if (!result.ok) return failure(result);
    const movements = kinds?.length
      ? result.data.movements.filter((movement) => kinds.includes(movement.kind))
      : result.data.movements;
    return { ok: true, data: movements };
  }

  async postStockEvent(
    input: StockEventInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<InventoryMovement>> {
    const valid = validateInput(stockEventSchema, input);
    if (!valid.ok) return valid;
    const result = await apiRequest<{ movement: InventoryMovement }>('/api/inventory/events', {
      method: 'POST',
      body: valid.data,
      requestId: meta.requestId,
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.movement };
  }

  async listTradeDocuments(
    kind: 'purchase' | 'sale',
    options?: { includeOpening?: boolean },
  ): Promise<ServiceResult<TradeDocument[]>> {
    const query = options?.includeOpening ? { includeOpening: 'true' } : undefined;
    if (kind === 'purchase') {
      const result = await apiRequest<{ purchases: TradeDocument[] }>('/api/purchases', { query });
      if (!result.ok) return failure(result);
      return { ok: true, data: result.data.purchases.map(normalizeTradeDocument) };
    }
    const result = await apiRequest<{ sales: TradeDocument[] }>('/api/sales', { query });
    if (!result.ok) return failure(result);
    // Receivable "other income" entries are accounting documents, not sale invoices.
    return {
      ok: true,
      data: result.data.sales.filter((doc) => !doc.isOtherIncome).map(normalizeTradeDocument),
    };
  }

  async getSupplierPurchaseReferences(
    contactId: string,
  ): Promise<ServiceResult<SupplierPurchaseReferencesPayload>> {
    const result = await apiRequest<SupplierPurchaseReferencesPayload>(
      `/api/purchases/supplier-refs/${encodeURIComponent(contactId)}`,
    );
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data };
  }

  async postPurchase(
    input: PostPurchaseInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<TradeDocument>> {
    const valid = validateInput(postPurchaseSchema, input);
    if (!valid.ok) return valid;
    const result = await apiRequest<{ purchase: TradeDocument }>('/api/purchases', {
      method: 'POST',
      body: valid.data,
      requestId: meta.requestId,
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: normalizeTradeDocument(result.data.purchase) };
  }

  async editPurchaseInvoice(
    id: string,
    input: EditPurchaseInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<TradeDocument>> {
    const valid = validateInput(editPurchaseSchema, input);
    if (!valid.ok) return valid;
    const result = await apiRequest<{ purchase: TradeDocument }>(
      `/api/purchases/${encodeURIComponent(id)}`,
      {
        method: 'PUT',
        body: valid.data,
        requestId: meta.requestId,
      },
    );
    if (!result.ok) return failure(result);
    return { ok: true, data: normalizeTradeDocument(result.data.purchase) };
  }

  async listInvoiceRevisions(
    kind: 'purchase' | 'sale',
    id: string,
  ): Promise<ServiceResult<InvoiceRevisionRecord[]>> {
    const base = kind === 'purchase' ? '/api/purchases' : '/api/sales';
    const result = await apiRequest<{ revisions: InvoiceRevisionRecord[] }>(
      `${base}/${encodeURIComponent(id)}/revisions`,
    );
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.revisions };
  }

  async postPurchaseReturn(
    input: PostPurchaseReturnInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<ReturnEvent>> {
    const valid = validateInput(postPurchaseReturnSchema, input);
    if (!valid.ok) return valid;
    const result = await apiRequest<{ returnEvent: ReturnEvent }>('/api/purchases/returns', {
      method: 'POST',
      body: valid.data,
      requestId: meta.requestId,
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.returnEvent };
  }

  // ==================== Sales and sales returns ====================

  async getLastSoldRates(): Promise<ServiceResult<Record<string, { rate: string; unit: string }>>> {
    const result = await apiRequest<{ rates: Record<string, { rate: string; unit: string }> }>(
      '/api/sales/last-rates',
    );
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.rates };
  }

  async getContactSideBalances(contactId?: string): Promise<ServiceResult<ContactSideBalances[]>> {
    const result = await apiRequest<{ balances: ContactSideBalances[] }>(
      '/api/payments/contact-balances',
      { query: { contactId } },
    );
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.balances };
  }

  async postSale(input: PostSaleInput, meta: CommandMeta): Promise<ServiceResult<TradeDocument>> {
    const valid = validateInput(postSaleSchema, input);
    if (!valid.ok) return valid;
    const result = await apiRequest<{ sale: TradeDocument }>('/api/sales', {
      method: 'POST',
      body: valid.data,
      requestId: meta.requestId,
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: normalizeTradeDocument(result.data.sale) };
  }

  async editSaleInvoice(
    id: string,
    input: EditSaleInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<TradeDocument>> {
    const valid = validateInput(editSaleSchema, input);
    if (!valid.ok) return valid;
    const result = await apiRequest<{ sale: TradeDocument }>(
      `/api/sales/${encodeURIComponent(id)}`,
      {
        method: 'PUT',
        body: valid.data,
        requestId: meta.requestId,
      },
    );
    if (!result.ok) return failure(result);
    return { ok: true, data: normalizeTradeDocument(result.data.sale) };
  }

  async postSaleReturn(
    input: PostSaleReturnInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<ReturnEvent>> {
    const valid = validateInput(postSaleReturnSchema, input);
    if (!valid.ok) return valid;
    const result = await apiRequest<{ returnEvent: ReturnEvent }>('/api/sales/returns', {
      method: 'POST',
      body: valid.data,
      requestId: meta.requestId,
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: withReturnDisposition(result.data.returnEvent) };
  }

  // ==================== Payments, receipts, expenses and staff ====================

  async listEligibleOpenItems(
    contactId: string,
    side: 'sale' | 'purchase',
  ): Promise<ServiceResult<OpenItemPreview[]>> {
    const result = await apiRequest<{ items: OpenItemPreview[] }>('/api/payments/open-items', {
      query: { contactId, side },
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.items };
  }

  async listStaffBalances(): Promise<ServiceResult<StaffBalanceSummary[]>> {
    const result = await apiRequest<{ balances: StaffBalanceSummary[] }>(
      '/api/payments/staff-balances',
    );
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.balances };
  }

  async listSalaryAccruals(employeeId?: string): Promise<ServiceResult<StaffSalaryAccrual[]>> {
    const result = await apiRequest<{ accruals: StaffSalaryAccrual[] }>(
      '/api/payments/salary-accruals',
      { query: { employeeId } },
    );
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.accruals };
  }

  async postSalaryAccrual(
    input: PostSalaryAccrualInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<StaffSalaryAccrual>> {
    const valid = validateInput(postSalaryAccrualSchema, input);
    if (!valid.ok) return valid;
    const result = await apiRequest<{ accrual: StaffSalaryAccrual }>(
      '/api/payments/salary-accruals',
      { method: 'POST', body: valid.data, requestId: meta.requestId },
    );
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.accrual };
  }

  async listExpenseRecords(): Promise<ServiceResult<ExpenseRecord[]>> {
    const result = await apiRequest<{ expenses: ExpenseRecord[] }>('/api/payments/expenses');
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.expenses };
  }

  async listSettlementRecords(): Promise<ServiceResult<SettlementRecord[]>> {
    const result = await apiRequest<{ settlements: SettlementRecord[] }>(
      '/api/payments/settlements',
    );
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.settlements };
  }

  async listPaymentJournals(routeKind: PaymentRouteKind): Promise<ServiceResult<JournalEntry[]>> {
    const result = await apiRequest<{ journals: JournalEntry[] }>('/api/payments/journals', {
      query: { routeKind },
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.journals };
  }

  async postPaymentBatch(
    input: PostPaymentBatchInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<JournalEntry[]>> {
    const valid = validateInput(postPaymentBatchSchema, input);
    if (!valid.ok) return valid;
    const result = await apiRequest<{ journals: JournalEntry[] }>('/api/payments/batch', {
      method: 'POST',
      body: valid.data,
      requestId: meta.requestId,
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.journals };
  }

  async postPartySetoff(
    input: PostPartySetoffInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<JournalEntry>> {
    const valid = validateInput(postPartySetoffSchema, input);
    if (!valid.ok) return valid;
    const result = await apiRequest<{ journal: JournalEntry }>('/api/payments/party-setoff', {
      method: 'POST',
      body: valid.data,
      requestId: meta.requestId,
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.journal };
  }

  // ==================== Vouchers, transfers, other income and journals ====================

  async postVoucher(
    input: PostVoucherInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<JournalEntry>> {
    const valid = validateInput(postVoucherSchema, input);
    if (!valid.ok) return valid;
    const result = await apiRequest<{ journal: JournalEntry }>('/api/vouchers', {
      method: 'POST',
      body: valid.data,
      requestId: meta.requestId,
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.journal };
  }

  async postAccountTransfer(
    input: PostAccountTransferInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<JournalEntry>> {
    const valid = validateInput(postAccountTransferSchema, input);
    if (!valid.ok) return valid;
    const result = await apiRequest<{ journal: JournalEntry }>('/api/vouchers/transfer', {
      method: 'POST',
      body: valid.data,
      requestId: meta.requestId,
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.journal };
  }

  async postOtherIncome(
    input: PostOtherIncomeInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<JournalEntry>> {
    const valid = validateInput(postOtherIncomeSchema, input);
    if (!valid.ok) return valid;
    const result = await apiRequest<{ journal: JournalEntry }>('/api/vouchers/other-income', {
      method: 'POST',
      body: valid.data,
      requestId: meta.requestId,
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.journal };
  }

  async listJournalEntries(): Promise<ServiceResult<JournalEntry[]>> {
    const result = await apiRequest<{ journals: JournalEntry[] }>('/api/vouchers');
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.journals };
  }

  // ==================== Users, privileges, day end and backup ====================

  async listUsers(): Promise<ServiceResult<DemoUser[]>> {
    const result = await apiRequest<{ users: DemoUser[] }>('/api/users');
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.users };
  }

  async upsertUser(input: UserUpsertInput, meta: CommandMeta): Promise<ServiceResult<DemoUser>> {
    const valid = validateInput(userUpsertSchema, input);
    if (!valid.ok) return valid;
    const { id, ...body } = valid.data;
    const result = id
      ? await apiRequest<{ user: DemoUser }>(`/api/users/${encodeURIComponent(id)}`, {
          method: 'PUT',
          body: { ...body, id },
          requestId: meta.requestId,
        })
      : await apiRequest<{ user: DemoUser }>('/api/users', {
          method: 'POST',
          body,
          requestId: meta.requestId,
        });
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.user };
  }

  async saveUserPrivileges(
    input: UserPrivilegesInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<DemoUser>> {
    const valid = validateInput(userPrivilegesSchema, input);
    if (!valid.ok) return valid;
    const result = await apiRequest<{ user: DemoUser }>(
      `/api/users/${encodeURIComponent(valid.data.userId)}/privileges`,
      { method: 'PUT', body: { privileges: valid.data.privileges }, requestId: meta.requestId },
    );
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.user };
  }

  async getDayEndState(): Promise<
    ServiceResult<{ openDay: OpenDaySummary; history: DayClosingRecord[] }>
  > {
    const result = await apiRequest<{ openDay: OpenDaySummary; history: DayClosingRecord[] }>(
      '/api/day-end',
    );
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data };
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
    const valid = validateInput(dayEndCloseSchema, input);
    if (!valid.ok) return valid;
    const result = await apiRequest<{
      closedRecord: DayClosingRecord;
      nextBusinessDate: string;
      backupCreated?: DemoBackupMeta;
    }>('/api/day-end/close', {
      method: 'POST',
      body: valid.data,
      requestId: meta.requestId,
      timeoutMs: BACKUP_TIMEOUT_MS,
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data };
  }

  async listBackupHistory(): Promise<ServiceResult<DemoBackupMeta[]>> {
    const result = await apiRequest<{ history: DemoBackupMeta[] }>('/api/backups/history');
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data.history };
  }

  async createBackupSnapshot(
    type: DemoBackupType,
    meta?: CommandMeta,
  ): Promise<ServiceResult<{ meta: DemoBackupMeta | null }>> {
    const result = await apiRequest<{ meta: DemoBackupMeta | null }>('/api/backups', {
      method: 'POST',
      body: { type },
      requestId: meta?.requestId,
      timeoutMs: BACKUP_TIMEOUT_MS,
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: { meta: result.data.meta ?? null } };
  }

  async downloadBackupFile(
    backupId: string,
  ): Promise<ServiceResult<{ fileName: string; blob: Blob }>> {
    const result = await apiDownload(`/api/backups/${encodeURIComponent(backupId)}/download`, {
      timeoutMs: BACKUP_TIMEOUT_MS,
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: { fileName: result.data.fileName, blob: result.data.blob } };
  }

  async getBackupPreferences(): Promise<
    ServiceResult<{
      autoBackupEnabled: boolean;
      lastSavedAt: string;
      databasePath?: string;
      backupDirectory?: string;
    }>
  > {
    const result = await apiRequest<{
      autoBackupEnabled: boolean;
      lastSavedAt: string;
      databasePath?: string;
      backupDirectory?: string;
    }>(
      '/api/backups/preferences',
    );
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data };
  }

  async setAutoBackupEnabled(
    enabled: boolean,
  ): Promise<ServiceResult<{ autoBackupEnabled: boolean }>> {
    const result = await apiRequest<{ autoBackupEnabled: boolean }>('/api/backups/preferences', {
      method: 'PUT',
      body: { autoBackupEnabled: enabled },
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: { autoBackupEnabled: result.data.autoBackupEnabled } };
  }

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
    let candidate: { backupId: string } | { base64Db: string };
    if (source.kind === 'history') {
      candidate = { backupId: source.backupId };
    } else {
      try {
        candidate = { base64Db: await blobToBase64(source.blob) };
      } catch {
        return {
          ok: false,
          error: { code: 'VALIDATION_ERROR', message: 'utilities.backupFileUnreadable' },
        };
      }
    }
    // Explicit confirmation is collected by the screen before this command is issued.
    const result = await apiRequest<{
      safetyBackup: DemoBackupMeta;
      restoredSchemaVersion: number;
      requiresReauth?: boolean;
    }>('/api/backups/restore', {
      method: 'POST',
      body: { ...candidate, confirmation: 'RESTORE' },
      requestId: meta.requestId,
      timeoutMs: RESTORE_TIMEOUT_MS,
    });
    if (!result.ok) return failure(result);
    // A successful restore revokes every session, including this one.
    setSessionToken(null);
    writeLoggedInAt(null);
    return {
      ok: true,
      data: {
        safetyBackup: result.data.safetyBackup,
        restoredSchemaVersion: result.data.restoredSchemaVersion,
        requiresReauth: result.data.requiresReauth ?? true,
      },
    };
  }

  async resetDemoWorkspace(
    _input: ResetDemoInput,
    _meta: CommandMeta,
  ): Promise<ServiceResult<BootstrapPayload>> {
    // Posted records are never bulk-deleted from the real database; there is deliberately
    // no backend operation behind this demo-era command.
    return {
      ok: false,
      error: { code: 'FORBIDDEN', message: 'utilities.resetNotAvailable' },
    };
  }

  // ==================== Canonical Reports (/api/reports/*) ====================

  async getDashboardReport(filters?: {
    fromDate?: string;
    toDate?: string;
  }): Promise<ServiceResult<DashboardReport>> {
    const result = await apiRequest<DashboardReport>('/api/reports/dashboard', {
      query: { fromDate: filters?.fromDate, toDate: filters?.toDate },
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data };
  }

  async getTrialBalanceReport(filters?: {
    fromDate?: string;
    toDate?: string;
  }): Promise<ServiceResult<TrialBalanceReport>> {
    const result = await apiRequest<TrialBalanceReport>('/api/reports/trial-balance', {
      query: { fromDate: filters?.fromDate, toDate: filters?.toDate },
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data };
  }

  async getProfitAndLossReport(filters?: {
    fromDate?: string;
    toDate?: string;
  }): Promise<ServiceResult<ProfitAndLossReport>> {
    const result = await apiRequest<ProfitAndLossReport>('/api/reports/profit-loss', {
      query: { fromDate: filters?.fromDate, toDate: filters?.toDate },
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data };
  }

  async getProductProfitabilityReport(filters?: {
    fromDate?: string;
    toDate?: string;
    category?: string;
    productId?: string;
  }): Promise<ServiceResult<ProductProfitabilityReport>> {
    const result = await apiRequest<ProductProfitabilityReport>('/api/reports/product-profitability', {
      query: {
        fromDate: filters?.fromDate,
        toDate: filters?.toDate,
        category: filters?.category,
        productId: filters?.productId,
      },
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data };
  }

  async getBalanceSheetReport(filters?: {
    fromDate?: string;
    toDate?: string;
  }): Promise<ServiceResult<BalanceSheetReport>> {
    const result = await apiRequest<BalanceSheetReport>('/api/reports/balance-sheet', {
      query: { fromDate: filters?.fromDate, toDate: filters?.toDate },
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data };
  }

  async getGeneralLedgerReport(filters: {
    accountCode: string;
    fromDate?: string;
    toDate?: string;
  }): Promise<ServiceResult<AccountLedgerReport>> {
    const result = await apiRequest<AccountLedgerReport>('/api/reports/general-ledger', {
      query: {
        accountCode: filters.accountCode,
        fromDate: filters.fromDate,
        toDate: filters.toDate,
      },
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data };
  }

  async getCashBookReport(filters?: {
    accountCode?: string;
    fromDate?: string;
    toDate?: string;
  }): Promise<ServiceResult<AccountLedgerReport>> {
    const result = await apiRequest<AccountLedgerReport>('/api/reports/cash-book', {
      query: {
        accountCode: filters?.accountCode ?? '1000',
        fromDate: filters?.fromDate,
        toDate: filters?.toDate,
      },
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data };
  }

  async getDailyTransactionsReport(filters?: {
    fromDate?: string;
    toDate?: string;
    entryType?: string;
    search?: string;
    page?: number;
    pageSize?: number;
  }): Promise<ServiceResult<DailyTransactionsReport>> {
    const result = await apiRequest<DailyTransactionsReport>('/api/reports/daily-transactions', {
      query: {
        fromDate: filters?.fromDate,
        toDate: filters?.toDate,
        entryType: filters?.entryType,
        search: filters?.search,
        page: filters?.page,
        pageSize: filters?.pageSize,
      },
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data };
  }

  async getContactLedgerReport(filters: {
    contactId: string;
    roleScope: 'client' | 'supplier' | 'party';
    fromDate?: string;
    toDate?: string;
  }): Promise<ServiceResult<ContactLedgerReport>> {
    const result = await apiRequest<ContactLedgerReport>('/api/reports/contact-ledger', {
      query: {
        contactId: filters.contactId,
        roleScope: filters.roleScope,
        fromDate: filters.fromDate,
        toDate: filters.toDate,
      },
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data };
  }

  async getContactBalancesReport(filters: {
    roleScope: 'client' | 'supplier' | 'party';
    asOfDate?: string;
    search?: string;
  }): Promise<ServiceResult<ContactBalancesReport>> {
    const result = await apiRequest<ContactBalancesReport>('/api/reports/contact-balances', {
      query: {
        roleScope: filters.roleScope,
        asOfDate: filters.asOfDate,
        search: filters.search,
      },
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data };
  }

  async getEmployeeLedgerReport(filters?: {
    employeeId?: string;
    fromDate?: string;
    toDate?: string;
  }): Promise<ServiceResult<EmployeeLedgerReport>> {
    const result = await apiRequest<EmployeeLedgerReport>('/api/reports/employee-ledger', {
      query: {
        employeeId: filters?.employeeId,
        fromDate: filters?.fromDate,
        toDate: filters?.toDate,
      },
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data };
  }

  async getStockReport(filters?: {
    asOfDate?: string;
    category?: string;
    search?: string;
  }): Promise<ServiceResult<StockReport>> {
    const result = await apiRequest<StockReport>('/api/reports/stock', {
      query: {
        asOfDate: filters?.asOfDate,
        category: filters?.category,
        search: filters?.search,
      },
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data };
  }

  async getProductLedgerReport(filters: {
    productId: string;
    fromDate?: string;
    toDate?: string;
  }): Promise<ServiceResult<ProductLedgerReport>> {
    const result = await apiRequest<ProductLedgerReport>('/api/reports/product-ledger', {
      query: {
        productId: filters.productId,
        fromDate: filters.fromDate,
        toDate: filters.toDate,
      },
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data };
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
    const result = await apiRequest<SalesSummaryReport>('/api/reports/sales-summary', {
      query: {
        fromDate: filters?.fromDate,
        toDate: filters?.toDate,
        saleType: filters?.saleType,
        contactId: filters?.contactId,
        search: filters?.search,
        page: filters?.page,
        pageSize: filters?.pageSize,
      },
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data };
  }

  async getPurchaseSummaryReport(filters?: {
    fromDate?: string;
    toDate?: string;
    contactId?: string;
    search?: string;
    page?: number;
    pageSize?: number;
  }): Promise<ServiceResult<PurchaseSummaryReport>> {
    const result = await apiRequest<PurchaseSummaryReport>('/api/reports/purchase-summary', {
      query: {
        fromDate: filters?.fromDate,
        toDate: filters?.toDate,
        contactId: filters?.contactId,
        search: filters?.search,
        page: filters?.page,
        pageSize: filters?.pageSize,
      },
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data };
  }

  async getRecoveryReport(filters?: {
    fromDate?: string;
    toDate?: string;
    contactId?: string;
  }): Promise<ServiceResult<RecoveryReport>> {
    const result = await apiRequest<RecoveryReport>('/api/reports/recovery', {
      query: {
        fromDate: filters?.fromDate,
        toDate: filters?.toDate,
        contactId: filters?.contactId,
      },
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data };
  }

  async getExpensesDetailReport(filters?: {
    fromDate?: string;
    toDate?: string;
    accountCode?: string;
  }): Promise<ServiceResult<ExpensesDetailReport>> {
    const result = await apiRequest<ExpensesDetailReport>('/api/reports/expenses-detail', {
      query: {
        fromDate: filters?.fromDate,
        toDate: filters?.toDate,
        accountCode: filters?.accountCode,
      },
    });
    if (!result.ok) return failure(result);
    return { ok: true, data: result.data };
  }
}
