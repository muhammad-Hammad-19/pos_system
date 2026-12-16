export type AppLanguage = 'en' | 'ur';
export type AppLocale = 'en-PK' | 'ur-PK';
export type BatchId = 'F0' | 'F1' | 'F2' | 'F3' | 'F4' | 'F5' | 'F6' | 'F7';
export type ContactRoleView = 'customer' | 'supplier' | 'party';
export type UnitSelectionMode = 'all' | 'selected';

export type NavGroupId =
  | 'master'
  | 'purchase'
  | 'sale'
  | 'payments'
  | 'accounts'
  | 'reports'
  | 'utilities'
  | 'opening';

export type RouteId =
  | 'home'
  | 'company'
  | 'suppliers'
  | 'customers'
  | 'parties'
  | 'products'
  | 'employees'
  | 'language'
  | 'units'
  | 'purchase'
  | 'purchaseAddOwnCash'
  | 'editPurchaseInvoice'
  | 'editSalesInvoice'
  | 'viewInvoiceRevisionHistory'
  | 'purchaseReturns'
  | 'stockEvents'
  | 'purchaseHistory'
  | 'cashSale'
  | 'creditSale'
  | 'returnItem22'
  | 'returnInvoice22'
  | 'saleHistory'
  | 'cashReceipt'
  | 'customerPay'
  | 'cashPayment'
  | 'supplierRefund'
  | 'partyReceipt'
  | 'partyPayment'
  | 'staffPay'
  | 'expenses'
  | 'coa'
  | 'jv24'
  | 'cpv24'
  | 'crv24'
  | 'bpv24'
  | 'brv24'
  | 'gl'
  | 'cashbook'
  | 'daily24'
  | 'tb'
  | 'bs'
  | 'bankAccounts24'
  | 'otherIncome'
  | 'clientLedger'
  | 'supplierLedger'
  | 'partyLedger'
  | 'employeeLedger24'
  | 'stockReport'
  | 'recovery24'
  | 'profit'
  | 'salesReport24'
  | 'purchaseReport24'
  | 'productLedger24'
  | 'customerBalances24'
  | 'supplierBalances24'
  | 'partyBalances24'
  | 'productList24'
  | 'customerList24'
  | 'expenseDetail24'
  | 'invoicePrint24'
  | 'backup'
  | 'users'
  | 'privileges'
  | 'dayEnd'
  | 'about'
  | 'reset27'
  | 'openCustomer'
  | 'openSupplier'
  | 'openParty'
  | 'openStock'
  | 'openCash';

export interface RouteDefinition {
  id: RouteId;
  path: string;
  groupId: NavGroupId | 'home';
  labelKey: string;
  batch: BatchId;
  implementedInF0: boolean;
  protectedAdminOnly?: boolean;
  sidebarVisible: boolean;
  summaryKey: string;
}

export interface NavigationGroup {
  id: NavGroupId;
  labelKey: string;
  iconName: string;
  items: RouteId[];
}

export interface HomeShortcut {
  id: string;
  routeId: RouteId;
  path: string;
  labelKey: string;
  iconName: string;
}

export interface WorkspaceSettings {
  schemaVersion: number;
  id: string;
  businessName: string;
  businessNameUr: string;
  address: string;
  addressUr: string;
  phone: string;
  email: string;
  logoDataUrl: string;
  language: AppLanguage;
  timezone: string;
  printWidthMm: 80;
  currencyCode: 'PKR';
  businessDate: string; // YYYY-MM-DD
  updatedAt: string; // ISO UTC timestamp
}

export interface DemoUser {
  id: string;
  username: string;
  displayName: string;
  isProtectedOwner: boolean;
  active: boolean;
  privileges: RouteId[];
  linkedEmployeeId?: string;
}

export interface AuthSession {
  userId: string;
  username: string;
  displayName: string;
  isProtectedOwner: boolean;
  privileges: RouteId[];
  loggedInAt: string;
}

export type ServiceErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'STORAGE_ERROR'
  | 'INTERNAL_ERROR';

export interface ServiceError {
  code: ServiceErrorCode;
  message: string;
  fieldErrors?: Record<string, string>;
}

export type ServiceResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: ServiceError };

export interface CommandMeta {
  requestId: string;
}

export interface Contact {
  id: string;
  code: string;
  name: string;
  nameUr: string;
  phone: string;
  normalizedPhone: string;
  address: string;
  email: string;
  accountName?: string;
  accountTitle?: string;
  ibanNumber?: string;
  accountNo?: string;
  isCustomer: boolean;
  isSupplier: boolean;
  active: boolean;
  hasActivity: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Employee {
  id: string;
  code: string;
  name: string;
  designation: string;
  phone: string;
  normalizedPhone: string;
  email: string;
  address: string;
  salary: string; // Decimal string, 2 decimals
  pictureDataUrl: string;
  active: boolean;
  hasActivity: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UnitSettings {
  mode: UnitSelectionMode;
  enabledUnits: string[];
  updatedAt: string;
}

export interface Product {
  id: string;
  sku: string;
  name: string;
  nameUr: string;
  category: string;
  measureCategory: string;
  unit: string;
  packing: string;
  barcode: string;
  pictureDataUrl: string;
  minStock: string; // Decimal string
  cost: string; // Purchase reference cost, 2 decimals
  wholesale: string; // 2 decimals
  retail: string; // 2 decimals
  packRatios: Record<string, number>;
  openingStock: string; // Temporary F1 bulk-import opening qty until F2 FIFO layers
  active: boolean;
  hasActivity: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BulkImportRowInput {
  rowNumber: number;
  name: string;
  nameUr: string;
  category: string;
  unit: string;
  openingQty: string;
  minStock: string;
  cost: string;
  wholesale: string;
  retail: string;
}

export interface BulkImportResult {
  importedCount: number;
  products: Product[];
}

export interface ChartAccount {
  code: string;
  name: string;
  type: 'Asset' | 'Liability' | 'Equity' | 'Income' | 'COGS' | 'Expense';
  subGroup: string;
  isCashBank: boolean;
  isProtectedControl: boolean;
  active: boolean;
}

export interface JournalLine {
  accountCode: string;
  debitPaisa: number;
  creditPaisa: number;
  note?: string;
}

export interface JournalEntry {
  id: string;
  ref: string;
  date: string; // YYYY-MM-DD
  type:
    | 'Opening'
    | 'Purchase'
    | 'Invoice'
    | 'Credit note'
    | 'Debit note'
    | 'Payment'
    | 'Receipt'
    | 'Refund'
    | 'Adjustment'
    | 'JV';
  desc: string;
  contactId?: string;
  sourceId?: string;
  actorName: string;
  createdAt: string;
  lines: JournalLine[];
}

export interface FifoLayer {
  id: string;
  productId: string;
  sourceRef: string;
  sourceDocId?: string;
  businessDate: string;
  seq: number;
  originalQty: string;
  remainingQty: string;
  originalValuePaisa: number;
  remainingValuePaisa: number;
}

export type InventoryMovementKind =
  | 'opening'
  | 'purchase'
  | 'purchase_return'
  | 'foc_in'
  | 'expiry'
  | 'breakage'
  | 'sale'
  | 'sale_return'
  /** Damaged sales return: recorded for traceability with zero stock change (cost goes to stock loss). */
  | 'damaged_return'
  | 'adjustment';

export interface InventoryMovement {
  id: string;
  date: string;
  ref: string;
  productId: string;
  unit: string;
  qtyChange: string; // Signed decimal string in base unit
  costPaisa: number;
  reason: string;
  kind: InventoryMovementKind;
  actorName: string;
  createdAt: string;
}

export interface TradeDocumentLine {
  id: string;
  productId: string;
  productName: string;
  productNameUr: string;
  stockUnit: string;
  entryUnit: string;
  paidEntryQty: string;
  bonusEntryQty: string;
  totalEntryQty: string;
  basePaidQty: string;
  baseBonusQty: string;
  baseTotalQty: string;
  stockFactor: string;
  ratePerEnteredUnit: string;
  grossPaisa: number;
  lineDiscountPct: string;
  lineDiscountPaisa: number;
  billDiscountAllocatedPaisa: number;
  chargesAllocatedPaisa: number;
  netPaisa: number;
  totalPaisa: number;
  layerId?: string;
  fifoAllocations?: Array<{ layerId: string; qty: string; costPaisa: number }>;
  costPaisa?: number;
}

export interface ReturnLine {
  lineIndex: number;
  productId: string;
  productName: string;
  entryUnit: string;
  returnedEntryQty: string;
  returnedBaseQty: string;
  totalPaisa: number;
  costPaisa: number;
  disposition?: 'resellable' | 'damaged';
}

export interface ReturnEvent {
  id: string;
  returnRef: string;
  returnDate: string;
  reason: string;
  disposition?: 'resellable' | 'damaged';
  totalPaisa: number;
  costPaisa: number;
  variancePaisa: number;
  refundPaisa: number;
  refundMode: 'account' | 'credit_only';
  refundAccountCode?: string;
  previousBalancePaisa?: number;
  lines: ReturnLine[];
  createdAt: string;
}

export interface TradeDocument {
  id: string;
  ref: string;
  kind: 'purchase' | 'sale';
  saleType?: 'Retail' | 'Wholesale';
  printName?: string;
  isOpening: boolean;
  isOtherIncome?: boolean;
  contactId: string;
  /** External supplier-issued invoice number (manual entry / historical). Never populated with auto refs. */
  supplierRef?: string;
  /** System-generated supplier-wise internal purchase reference (e.g. C-003-0001). */
  supplierPurchaseRef?: string;
  date: string;
  paymentAccountCode: string;
  note: string;
  billDiscountPct: string;
  billDiscountPaisa: number;
  chargesPaisa: number;
  chargesReason?: string;
  currentRevision?: number;
  grossPaisa: number;
  itemDiscountPaisa: number;
  netPaisa: number;
  totalPaisa: number;
  paidPaisa: number;
  tenderPaisa?: number;
  changePaisa?: number;
  previousBalancePaisa?: number;
  costPaisa?: number;
  offsetPaisa: number;
  returned: boolean;
  returns: ReturnEvent[];
  lines: TradeDocumentLine[];
  actorName: string;
  createdAt: string;
}

export interface SettlementRecord {
  id: string;
  date: string;
  ref: string;
  contactId: string;
  docId?: string;
  kind: 'Payment' | 'Receipt' | 'Refund received' | 'Refund paid';
  allocationKind?: 'document' | 'opening' | 'advance' | 'salary' | 'expense';
  batchId?: string;
  accountCode: string;
  amountPaisa: number;
  createdAt: string;
}

export interface StaffSalaryAccrual {
  id: string;
  ref: string;
  employeeId: string;
  date: string;
  amountPaisa: number;
  paidPaisa: number;
  note: string;
  actorName: string;
  createdAt: string;
}

export interface ExpenseRecord {
  id: string;
  ref: string;
  date: string;
  accountCode: string;
  accountName: string;
  description: string;
  amountPaisa: number;
  paidPaisa: number;
  paymentAccountCode: string;
  actorName: string;
  createdAt: string;
}

export type PaymentRouteKind =
  | 'cashReceipt'
  | 'customerPay'
  | 'cashPayment'
  | 'supplierRefund'
  | 'partyReceipt'
  | 'partyPayment'
  | 'staffPay'
  | 'expenses';

export type PaymentTransactionType =
  | 'sale'
  | 'clientAdvance'
  | 'clientRefund'
  | 'purchase'
  | 'supplierAdvance'
  | 'supplierRefund'
  | 'salary'
  | 'staffAdvance'
  | 'staffAdvanceOffset'
  | 'expense';

export interface OpenItemPreview {
  docId: string;
  ref: string;
  date: string;
  openPaisa: number;
  isOpening: boolean;
}

export interface ContactSideBalances {
  contactId: string;
  receivableArPaisa: number;
  payableApPaisa: number;
  customerAdvancePaisa: number;
  supplierAdvancePaisa: number;
}

export interface StaffBalanceSummary {
  employeeId: string;
  salaryPayablePaisa: number;
  staffAdvancePaisa: number;
}

export type InvoicePrintFormat = '80mm' | 'A5' | 'A4';

export type InvoiceDocumentType =
  | 'paid_sale'
  | 'credit_sale'
  | 'purchase'
  | 'sale_return'
  | 'purchase_return';

export interface InvoiceRevisionRecord {
  id: string;
  docId: string;
  docRef: string;
  revisionNumber: number;
  editReason: string;
  previousTotalPaisa: number;
  revisedTotalPaisa: number;
  previousSnapshotJson?: string;
  updatedSnapshotJson?: string;
  adjustmentJournalId?: string;
  editedByUserId: string;
  editedByName: string;
  createdAt: string;
}

export interface InvoicePrintData {
  format: InvoicePrintFormat;
  docType: InvoiceDocumentType;
  docId: string;
  ref: string;
  originalRef?: string;
  returnReason?: string;
  returnDisposition?: 'resellable' | 'damaged';
  kind: 'purchase' | 'sale';
  saleType?: 'Retail' | 'Wholesale';
  date: string;
  businessName: string;
  businessAddress: string;
  businessPhone: string;
  businessEmail: string;
  logoDataUrl: string;
  partyTitle: string;
  partyName: string;
  partyPhone: string;
  partyAddress: string;
  supplierRef?: string;
  supplierPurchaseRef?: string;
  statusLabel: string;
  paymentAccountCode: string;
  paymentAccountName: string;
  lines: Array<{
    name: string;
    unit: string;
    paidQty: string;
    bonusQty: string;
    rate: string;
    lineDiscountPct: string;
    discountPaisa: number;
    billDiscountAllocatedPaisa: number;
    chargesAllocatedPaisa: number;
    totalPaisa: number;
  }>;
  itemCount: number;
  unitSummaries: Array<{ unit: string; qty: string }>;
  grossPaisa: number;
  itemDiscountPaisa: number;
  billDiscountPct: string;
  billDiscountPaisa: number;
  totalDiscountPaisa: number;
  chargesPaisa: number;
  chargesReason?: string;
  totalPaisa: number;
  paidPaisa: number;
  tenderPaisa: number;
  changePaisa: number;
  previousBalancePaisa: number;
  outstandingBalancePaisa: number;
  returnCreditPaisa: number;
  refundedPaisa: number;
  returnCreditAdjustedPaisa: number;
  offsetPaisa: number;
  openPaisa: number;
  note: string;
}

export interface ProductStockSummary {
  productId: string;
  onHandQty: string;
  stockValuePaisa: number;
  lastPurchaseRate: string | null;
}

export interface AccountWithBalance extends ChartAccount {
  balancePaisa: number;
}

export type VoucherType = 'JV' | 'CPV' | 'CRV' | 'BPV' | 'BRV';

export interface TrialBalanceRow {
  code: string;
  name: string;
  type: ChartAccount['type'];
  subGroup: string;
  openingDrPaisa: number;
  openingCrPaisa: number;
  periodDrPaisa: number;
  periodCrPaisa: number;
  closingDrPaisa: number;
  closingCrPaisa: number;
  closingSignedPaisa: number;
}

export interface TrialBalanceReport {
  rows: TrialBalanceRow[];
  totals: {
    openingDrPaisa: number;
    openingCrPaisa: number;
    periodDrPaisa: number;
    periodCrPaisa: number;
    closingDrPaisa: number;
    closingCrPaisa: number;
  };
  isBalanced: boolean;
}

export interface ProfitAndLossReport {
  retailSalesPaisa: number;
  wholesaleSalesPaisa: number;
  netSalesPaisa: number;
  cogsPaisa: number;
  grossProfitPaisa: number;
  otherOperatingIncomePaisa: number;
  otherOperatingIncomeLines: Array<{ code: string; name: string; amountPaisa: number }>;
  operatingExpensesPaisa: number;
  operatingExpenseLines: Array<{ code: string; name: string; amountPaisa: number }>;
  operatingProfitPaisa: number;
  nonOperatingIncomePaisa: number;
  nonOperatingIncomeLines: Array<{ code: string; name: string; amountPaisa: number }>;
  financeCostsPaisa: number;
  financeCostLines: Array<{ code: string; name: string; amountPaisa: number }>;
  netProfitPaisa: number;
}

export interface ProductProfitabilityRow {
  productId: string;
  sku: string;
  name: string;
  nameUr: string;
  category: string;
  unit: string;
  soldQty: string;
  returnedQty: string;
  netSoldQty: string;
  grossSalesPaisa: number;
  returnsPaisa: number;
  netSalesPaisa: number;
  fifoCogsPaisa: number;
  grossProfitPaisa: number;
  grossMarginPct: number | null;
}

export interface ProductProfitabilityReport {
  rows: ProductProfitabilityRow[];
  totals: {
    grossSalesPaisa: number;
    returnsPaisa: number;
    netSalesPaisa: number;
    fifoCogsPaisa: number;
    grossProfitPaisa: number;
  };
}

export interface BalanceSheetItemRow {
  code: string;
  name: string;
  subGroup: string;
  previousDrPaisa: number;
  previousCrPaisa: number;
  currentDrPaisa: number;
  currentCrPaisa: number;
  currentBalancePaisa: number;
  netBalancePaisa: number;
}

export interface BalanceSheetSection {
  type: 'Asset' | 'Liability' | 'Equity';
  groups: Array<{
    subGroup: string;
    rows: BalanceSheetItemRow[];
    currentSubtotalPaisa: number;
    netSubtotalPaisa: number;
  }>;
  totalPaisa: number;
}

export interface BalanceSheetReport {
  assets: BalanceSheetSection;
  liabilities: BalanceSheetSection;
  equity: BalanceSheetSection;
  priorProfitPaisa: number;
  periodProfitPaisa: number;
  netProfitPaisa: number;
  totalAssetsPaisa: number;
  totalLiabilitiesPaisa: number;
  totalEquityIncludingProfitPaisa: number;
  totalLiabilitiesAndEquityPaisa: number;
  balanceDifferencePaisa: number;
  isBalanced: boolean;
}

export interface DayClosingAccountSummary {
  accountCode: string;
  accountName: string;
  openingPaisa: number;
  receivedPaisa: number;
  paidPaisa: number;
  closingPaisa: number;
  actualPaisa?: number;
  variancePaisa?: number;
}

export interface DayClosingRecord {
  id: string;
  date: string;
  salesCount: number;
  purchasesCount: number;
  returnsCount: number;
  voucherCount: number;
  expectedCashPaisa?: number;
  actualCashPaisa?: number;
  variancePaisa?: number;
  varianceReason?: string;
  accounts: DayClosingAccountSummary[];
  closedBy: string;
  closedAt: string;
  autoBackupStatus: 'saved' | 'skipped' | 'failed';
  autoBackupError?: string;
}

export interface OpenDaySummary {
  businessDate: string;
  nextBusinessDate: string;
  salesCount: number;
  purchasesCount: number;
  returnsCount: number;
  voucherCount: number;
  accounts: DayClosingAccountSummary[];
  hasFutureEntries: boolean;
}

export type DemoBackupType = 'Manual' | 'Automatic' | 'Day End' | 'Before Restore';

export interface ExternalBackupCopyResult {
  attempted: boolean;
  status: 'SUCCESS' | 'FAILED' | 'SKIPPED';
  destinationDir: string | null;
  filePath?: string;
  checksumMatched?: boolean;
  error?: string;
}

export interface DemoBackupMeta {
  id: string;
  at: string;
  day: string;
  type: DemoBackupType;
  fileName: string;
  byteSize: number;
  checksum: string;
  schemaVersion: number;
  /** Absent for the test double; the backend reports failed attempts so they are never shown as usable. */
  status?: 'SUCCESS' | 'FAILED';
  errorMessage?: string;
  externalCopy?: ExternalBackupCopyResult;
}

export type BackupRestoreSource =
  | { kind: 'history'; backupId: string }
  | { kind: 'file'; fileName: string; blob: Blob };

export interface SupplierPurchaseReferenceEntry {
  docId: string;
  invoiceRef: string;
  refValue: string;
  refKind: 'system' | 'external';
  date: string;
  totalPaisa: number;
}

export interface SupplierPurchaseReferencesPayload {
  contactId: string;
  supplierCode: string;
  suggestedRef: string;
  previousRefs: SupplierPurchaseReferenceEntry[];
}

export type ResetDemoMode = 'all' | 'transactions';

export interface DashboardReport {
  businessDate: string;
  filters: { fromDate: string | null; toDate: string | null };
  salesCount: number;
  purchasesCount: number;
  netSalesPaisa: number;
  operatingExpensesPaisa: number;
  cogsPaisa?: number;
  grossProfitPaisa?: number;
  netProfitPaisa?: number;
  cashBankBalances: Array<{ code: string; name: string; balancePaisa: number }>;
  totalCashBankPaisa: number;
  receivablesPaisa: number;
  payablesPaisa: number;
  inventoryGlPaisa: number;
  fifoInventoryValuePaisa: number;
  lowStockAlerts: Array<{
    productId: string;
    sku: string;
    name: string;
    onHandQty: string;
    minStockQty: string;
  }>;
  recentDocuments: Array<{
    id: string;
    ref: string;
    kind: string;
    date: string;
    totalPaisa: number;
    actorName: string;
  }>;
}

export interface AccountLedgerReportRow {
  entryId: string;
  ref: string;
  date: string;
  type: string;
  description: string;
  debitPaisa: number;
  creditPaisa: number;
  runningSignedPaisa: number;
  actorName: string;
}

export interface AccountLedgerReport {
  account: ChartAccount;
  cashBankAccounts: ChartAccount[];
  filters: { fromDate: string | null; toDate: string | null };
  openingSignedPaisa: number;
  periodDebitPaisa: number;
  periodCreditPaisa: number;
  closingSignedPaisa: number;
  rows: AccountLedgerReportRow[];
}

export interface DailyTransactionsReport {
  totalCount: number;
  page: number;
  pageSize: number;
  totalDebitPaisa: number;
  totalCreditPaisa: number;
  rows: JournalEntry[];
}

export interface ContactLedgerReportRow {
  entryId: string;
  ref: string;
  date: string;
  type: string;
  accountCode: string;
  description: string;
  returnReason?: string;
  sourceRefs?: string;
  debitPaisa: number;
  creditPaisa: number;
  actorName: string;
}

export interface ContactPositionSnapshot {
  receivablePaisa: number;
  payablePaisa: number;
  netPositionPaisa: number;
  sides: ContactSideBalances;
}

export interface ContactLedgerReport {
  contact: { id: string; code: string; name: string; nameUr?: string; address?: string; phone?: string };
  roleScope: 'client' | 'supplier' | 'party';
  opening: ContactPositionSnapshot;
  closing: ContactPositionSnapshot;
  rows: ContactLedgerReportRow[];
}

export interface ContactBalancesReportRow extends ContactSideBalances {
  code: string;
  name: string;
  nameUr?: string;
  phone: string;
  address?: string;
  active?: boolean;
  receivablePaisa: number;
  payablePaisa: number;
}

export interface ContactBalancesReport {
  roleScope: 'client' | 'supplier' | 'party';
  asOfDate: string | null;
  totals: {
    receivableArPaisa: number;
    payableApPaisa: number;
    customerAdvancePaisa: number;
    supplierAdvancePaisa: number;
  };
  rows: ContactBalancesReportRow[];
}

export interface EmployeeLedgerReport {
  summaries: Array<{
    employeeId: string;
    code: string;
    name: string;
    staffAdvancePaisa: number;
    salaryPayablePaisa: number;
  }>;
  totals: {
    staffAdvancePaisa: number;
    salaryPayablePaisa: number;
  };
  accruals: Array<{
    id: string;
    ref: string;
    employeeId: string;
    date: string;
    amountPaisa: number;
    paidPaisa: number;
    note: string;
  }>;
  entries: JournalEntry[];
}

export interface StockReportRow {
  productId: string;
  sku: string;
  name: string;
  nameUr?: string;
  barcode?: string;
  category: string;
  unit: string;
  retailPrice?: string;
  wholesalePrice?: string;
  active?: boolean;
  onHandQty: string;
  totalValuePaisa: number;
  avgCostPaisa: number;
  minStockQty: string;
}

export interface StockReport {
  asOfDate: string | null;
  totalValuePaisa: number;
  rows: StockReportRow[];
}

export interface ProductLedgerReportRow extends InventoryMovement {
  runningQty: string;
  runningValuePaisa: number;
}

export interface ProductLedgerReport {
  product: { id: string; sku: string; name: string; unit: string };
  openingQty: string;
  openingValuePaisa: number;
  closingQty: string;
  closingValuePaisa: number;
  rows: ProductLedgerReportRow[];
}

export interface SalesSummaryReportRow {
  id: string;
  ref: string;
  date: string;
  saleType: string | null;
  contactId: string | null;
  totalPaisa: number;
  paidPaisa: number;
  costPaisa?: number;
  returnedPaisa: number;
  actorName: string;
}

export interface SalesSummaryReport {
  totalCount: number;
  page: number;
  pageSize: number;
  totals: {
    grossSalesPaisa: number;
    discountsPaisa: number;
    chargesPaisa: number;
    returnsPaisa: number;
    netSalesPaisa: number;
    retailSalesPaisa: number;
    wholesaleSalesPaisa: number;
    cogsPaisa?: number;
    grossProfitPaisa?: number;
    paidPaisa: number;
  };
  rows: SalesSummaryReportRow[];
}

export interface PurchaseSummaryReportRow {
  id: string;
  ref: string;
  date: string;
  contactId: string | null;
  supplierRef: string | null;
  supplierPurchaseRef: string | null;
  totalPaisa: number;
  paidPaisa: number;
  returnedPaisa: number;
  actorName: string;
}

export interface PurchaseSummaryReport {
  totalCount: number;
  page: number;
  pageSize: number;
  totals: {
    grossPurchasesPaisa: number;
    discountsPaisa: number;
    returnsPaisa: number;
    netPurchasesPaisa: number;
    paidPaisa: number;
  };
  rows: PurchaseSummaryReportRow[];
}

export interface RecoveryReportRow {
  id: string;
  ref: string;
  date: string;
  contactId: string;
  docId: string | null;
  accountCode: string;
  amountPaisa: number;
}

export interface RecoveryReport {
  totalRecoveredPaisa: number;
  rows: RecoveryReportRow[];
}

export interface ExpensesDetailReportRow {
  id: string;
  ref: string;
  date: string;
  accountCode: string;
  paymentAccountCode: string;
  amountPaisa: number;
  note: string;
  actorName: string;
}

export interface ExpensesDetailReport {
  operatingExpensesPaisa: number;
  operatingExpenseLines: Array<{ code: string; name: string; amountPaisa: number }>;
  rows: ExpensesDetailReportRow[];
}
