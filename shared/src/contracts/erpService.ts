import type {
  AccountLedgerReport,
  AccountWithBalance,
  AuthSession,
  BackupRestoreSource,
  BalanceSheetReport,
  BulkImportResult,
  BulkImportRowInput,
  ChartAccount,
  CommandMeta,
  Contact,
  ContactBalancesReport,
  ContactLedgerReport,
  ContactRoleView,
  ContactSideBalances,
  DailyTransactionsReport,
  DashboardReport,
  DayClosingRecord,
  DemoBackupMeta,
  DemoBackupType,
  DemoUser,
  Employee,
  EmployeeLedgerReport,
  ExpenseRecord,
  ExpensesDetailReport,
  InventoryMovement,
  InvoiceRevisionRecord,
  JournalEntry,
  OpenDaySummary,
  OpenItemPreview,
  PaymentRouteKind,
  Product,
  ProductLedgerReport,
  ProductProfitabilityReport,
  ProductStockSummary,
  ProfitAndLossReport,
  PurchaseSummaryReport,
  RecoveryReport,
  ReturnEvent,
  RouteId,
  SalesSummaryReport,
  ServiceResult,
  SettlementRecord,
  StaffBalanceSummary,
  StaffSalaryAccrual,
  StockReport,
  SupplierPurchaseReferencesPayload,
  TradeDocument,
  TrialBalanceReport,
  UnitSettings,
  WorkspaceSettings,
} from '../types/domain';
import type {
  ChangePasswordInput,
  CompanyProfileInput,
  LanguageSettingsInput,
  LoginInput,
  OwnerSetupInput,
} from '../schemas/foundation';
import type {
  ContactUpsertInput,
  EmployeeUpsertInput,
  PackageSizesInput,
  ProductUpsertInput,
  UnitSettingsInput,
} from '../schemas/master';
import type {
  EditPurchaseInput,
  EditSaleInput,
  OpeningCashInput,
  OpeningContactInput,
  OpeningStockInput,
  PostAccountTransferInput,
  PostOtherIncomeInput,
  PostPartySetoffInput,
  PostPaymentBatchInput,
  PostPurchaseInput,
  PostPurchaseReturnInput,
  PostSalaryAccrualInput,
  PostSaleInput,
  PostSaleReturnInput,
  PostVoucherInput,
  StockEventInput,
  UpsertCoaAccountInput,
} from '../schemas/trading';
import type {
  DayEndCloseInput,
  ResetDemoInput,
  UserPrivilegesInput,
  UserUpsertInput,
} from '../schemas/utilities';

export interface BootstrapPayload {
  settings: WorkspaceSettings;
  unitSettings: UnitSettings;
  session: AuthSession | null;
  /** 'sqlite' = the local backend database; the other values exist only for the isolated test double. */
  storageBackend: 'sqlite' | 'indexeddb' | 'memory-fallback';
  /** True on a brand new installation until the protected Owner account has been created. */
  requiresOwnerSetup: boolean;
}

export type ContactUpsertOutcome =
  | { status: 'saved'; contact: Contact }
  | { status: 'needs_dual_role_confirmation'; existingContact: Contact };

/**
 * Canonical ERP service contract between the React renderer and the local backend
 * (HTTP adapter over the loopback API). The in-memory test double implements the same contract.
 */
export interface IErpService {
  getBootstrapState(): Promise<ServiceResult<BootstrapPayload>>;
  /** One-time creation of the protected Owner on a new installation. Rejected once an owner exists. */
  setupOwner(input: OwnerSetupInput, meta?: CommandMeta): Promise<ServiceResult<void>>;
  login(input: LoginInput, meta?: CommandMeta): Promise<ServiceResult<AuthSession>>;
  changePassword(input: ChangePasswordInput, meta?: CommandMeta): Promise<ServiceResult<AuthSession>>;
  logout(meta?: CommandMeta): Promise<ServiceResult<void>>;
  getSettings(): Promise<ServiceResult<WorkspaceSettings>>;
  updateLanguageSettings(
    input: LanguageSettingsInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<WorkspaceSettings>>;
  updateCompanyProfile(
    input: CompanyProfileInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<WorkspaceSettings>>;
  checkRouteAccess(routeId: RouteId): Promise<ServiceResult<{ allowed: boolean; reason?: string }>>;

  // Batch F1 — Master Accounts
  listContacts(roleView?: ContactRoleView): Promise<ServiceResult<Contact[]>>;
  upsertContact(
    input: ContactUpsertInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<ContactUpsertOutcome>>;
  setContactActive(
    id: string,
    active: boolean,
    meta: CommandMeta,
  ): Promise<ServiceResult<Contact>>;
  deleteContact(id: string, meta: CommandMeta): Promise<ServiceResult<void>>;

  listEmployees(): Promise<ServiceResult<Employee[]>>;
  upsertEmployee(
    input: EmployeeUpsertInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<Employee>>;
  setEmployeeActive(
    id: string,
    active: boolean,
    meta: CommandMeta,
  ): Promise<ServiceResult<Employee>>;
  deleteEmployee(id: string, meta: CommandMeta): Promise<ServiceResult<void>>;

  getUnitSettings(): Promise<ServiceResult<UnitSettings>>;
  updateUnitSettings(
    input: UnitSettingsInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<UnitSettings>>;

  listProducts(): Promise<ServiceResult<Product[]>>;
  upsertProduct(
    input: ProductUpsertInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<Product>>;
  updateProductPackageSizes(
    input: PackageSizesInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<Product>>;
  setProductActive(
    id: string,
    active: boolean,
    meta: CommandMeta,
  ): Promise<ServiceResult<Product>>;
  deleteProduct(id: string, meta: CommandMeta): Promise<ServiceResult<void>>;
  bulkImportProducts(
    rows: BulkImportRowInput[],
    meta: CommandMeta,
  ): Promise<ServiceResult<BulkImportResult>>;

  // Batch F2 — Opening Balances & Purchase Management
  listAccounts(): Promise<ServiceResult<AccountWithBalance[]>>;
  listOpeningRegister(): Promise<ServiceResult<JournalEntry[]>>;
  postOpeningContact(
    input: OpeningContactInput,
    roleView: ContactRoleView,
    meta: CommandMeta,
  ): Promise<ServiceResult<JournalEntry[]>>;
  postOpeningStock(
    input: OpeningStockInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<JournalEntry>>;
  postOpeningCash(
    input: OpeningCashInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<JournalEntry>>;

  listProductStockSummaries(): Promise<ServiceResult<ProductStockSummary[]>>;
  listInventoryMovements(
    kinds?: InventoryMovement['kind'][],
  ): Promise<ServiceResult<InventoryMovement[]>>;
  postStockEvent(
    input: StockEventInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<InventoryMovement>>;

  listTradeDocuments(
    kind: 'purchase' | 'sale',
    options?: { includeOpening?: boolean },
  ): Promise<ServiceResult<TradeDocument[]>>;
  getSupplierPurchaseReferences(
    contactId: string,
  ): Promise<ServiceResult<SupplierPurchaseReferencesPayload>>;
  postPurchase(
    input: PostPurchaseInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<TradeDocument>>;
  editPurchaseInvoice(
    id: string,
    input: EditPurchaseInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<TradeDocument>>;
  listInvoiceRevisions(
    kind: 'purchase' | 'sale',
    id: string,
  ): Promise<ServiceResult<InvoiceRevisionRecord[]>>;
  postPurchaseReturn(
    input: PostPurchaseReturnInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<ReturnEvent>>;

  // Batch F3 — Sales & Sales Returns
  getLastSoldRates(): Promise<ServiceResult<Record<string, { rate: string; unit: string }>>>;
  getContactSideBalances(contactId?: string): Promise<ServiceResult<ContactSideBalances[]>>;
  postSale(input: PostSaleInput, meta: CommandMeta): Promise<ServiceResult<TradeDocument>>;
  editSaleInvoice(
    id: string,
    input: EditSaleInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<TradeDocument>>;
  postSaleReturn(
    input: PostSaleReturnInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<ReturnEvent>>;

  // Batch F4 — Payments, Receipts, Expenses, Staff & Party Set-off
  listEligibleOpenItems(
    contactId: string,
    side: 'sale' | 'purchase',
  ): Promise<ServiceResult<OpenItemPreview[]>>;
  listStaffBalances(): Promise<ServiceResult<StaffBalanceSummary[]>>;
  listSalaryAccruals(employeeId?: string): Promise<ServiceResult<StaffSalaryAccrual[]>>;
  postSalaryAccrual(
    input: PostSalaryAccrualInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<StaffSalaryAccrual>>;
  listExpenseRecords(): Promise<ServiceResult<ExpenseRecord[]>>;
  listSettlementRecords(): Promise<ServiceResult<SettlementRecord[]>>;
  listPaymentJournals(routeKind: PaymentRouteKind): Promise<ServiceResult<JournalEntry[]>>;
  postPaymentBatch(
    input: PostPaymentBatchInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<JournalEntry[]>>;
  postPartySetoff(
    input: PostPartySetoffInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<JournalEntry>>;

  // Batch F5 + F6 — Accounts, Vouchers, Transfers, Other Income & Read-only Journals
  upsertAccount(
    input: UpsertCoaAccountInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<ChartAccount>>;
  postVoucher(
    input: PostVoucherInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<JournalEntry>>;
  postAccountTransfer(
    input: PostAccountTransferInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<JournalEntry>>;
  postOtherIncome(
    input: PostOtherIncomeInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<JournalEntry>>;
  listJournalEntries(): Promise<ServiceResult<JournalEntry[]>>;

  // Batch F7 — Users, Privileges, Day End, Demo Backup/Restore & Reset
  listUsers(): Promise<ServiceResult<DemoUser[]>>;
  upsertUser(
    input: UserUpsertInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<DemoUser>>;
  saveUserPrivileges(
    input: UserPrivilegesInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<DemoUser>>;
  getDayEndState(): Promise<
    ServiceResult<{ openDay: OpenDaySummary; history: DayClosingRecord[] }>
  >;
  closeBusinessDay(
    input: DayEndCloseInput,
    meta: CommandMeta,
  ): Promise<
    ServiceResult<{
      closedRecord: DayClosingRecord;
      nextBusinessDate: string;
      backupCreated?: DemoBackupMeta;
    }>
  >;
  listBackupHistory(): Promise<ServiceResult<DemoBackupMeta[]>>;
  createBackupSnapshot(
    type: DemoBackupType,
    meta?: CommandMeta,
  ): Promise<ServiceResult<{ meta: DemoBackupMeta | null }>>;
  /** Verified backup file content for saving to a user-chosen location. */
  downloadBackupFile(
    backupId: string,
  ): Promise<ServiceResult<{ fileName: string; blob: Blob }>>;
  getBackupPreferences(): Promise<
    ServiceResult<{
      autoBackupEnabled: boolean;
      lastSavedAt: string;
      /** Real local storage locations, reported by the backend to the owner. */
      databasePath?: string;
      backupDirectory?: string;
    }>
  >;
  setAutoBackupEnabled(
    enabled: boolean,
  ): Promise<ServiceResult<{ autoBackupEnabled: boolean }>>;
  restoreBackup(
    source: BackupRestoreSource,
    meta: CommandMeta,
  ): Promise<
    ServiceResult<{
      safetyBackup: DemoBackupMeta;
      restoredSchemaVersion: number;
      /** All sessions are revoked by a successful restore; the user must sign in again. */
      requiresReauth: boolean;
    }>
  >;
  resetDemoWorkspace(
    input: ResetDemoInput,
    meta: CommandMeta,
  ): Promise<ServiceResult<BootstrapPayload>>;

  // Canonical Reports (/api/reports/*)
  getDashboardReport(filters?: { fromDate?: string; toDate?: string }): Promise<ServiceResult<DashboardReport>>;
  getTrialBalanceReport(filters?: { fromDate?: string; toDate?: string }): Promise<ServiceResult<TrialBalanceReport>>;
  getProfitAndLossReport(filters?: { fromDate?: string; toDate?: string }): Promise<ServiceResult<ProfitAndLossReport>>;
  getProductProfitabilityReport(filters?: {
    fromDate?: string;
    toDate?: string;
    category?: string;
    productId?: string;
  }): Promise<ServiceResult<ProductProfitabilityReport>>;
  getBalanceSheetReport(filters?: { fromDate?: string; toDate?: string }): Promise<ServiceResult<BalanceSheetReport>>;
  getGeneralLedgerReport(filters: {
    accountCode: string;
    fromDate?: string;
    toDate?: string;
  }): Promise<ServiceResult<AccountLedgerReport>>;
  getCashBookReport(filters?: {
    accountCode?: string;
    fromDate?: string;
    toDate?: string;
  }): Promise<ServiceResult<AccountLedgerReport>>;
  getDailyTransactionsReport(filters?: {
    fromDate?: string;
    toDate?: string;
    entryType?: string;
    search?: string;
    page?: number;
    pageSize?: number;
  }): Promise<ServiceResult<DailyTransactionsReport>>;
  getContactLedgerReport(filters: {
    contactId: string;
    roleScope: 'client' | 'supplier' | 'party';
    fromDate?: string;
    toDate?: string;
  }): Promise<ServiceResult<ContactLedgerReport>>;
  getContactBalancesReport(filters: {
    roleScope: 'client' | 'supplier' | 'party';
    asOfDate?: string;
    search?: string;
  }): Promise<ServiceResult<ContactBalancesReport>>;
  getEmployeeLedgerReport(filters?: {
    employeeId?: string;
    fromDate?: string;
    toDate?: string;
  }): Promise<ServiceResult<EmployeeLedgerReport>>;
  getStockReport(filters?: {
    asOfDate?: string;
    category?: string;
    search?: string;
  }): Promise<ServiceResult<StockReport>>;
  getProductLedgerReport(filters: {
    productId: string;
    fromDate?: string;
    toDate?: string;
  }): Promise<ServiceResult<ProductLedgerReport>>;
  getSalesSummaryReport(filters?: {
    fromDate?: string;
    toDate?: string;
    saleType?: 'Retail' | 'Wholesale';
    contactId?: string;
    search?: string;
    page?: number;
    pageSize?: number;
  }): Promise<ServiceResult<SalesSummaryReport>>;
  getPurchaseSummaryReport(filters?: {
    fromDate?: string;
    toDate?: string;
    contactId?: string;
    search?: string;
    page?: number;
    pageSize?: number;
  }): Promise<ServiceResult<PurchaseSummaryReport>>;
  getRecoveryReport(filters?: {
    fromDate?: string;
    toDate?: string;
    contactId?: string;
  }): Promise<ServiceResult<RecoveryReport>>;
  getExpensesDetailReport(filters?: {
    fromDate?: string;
    toDate?: string;
    accountCode?: string;
  }): Promise<ServiceResult<ExpensesDetailReport>>;
}
