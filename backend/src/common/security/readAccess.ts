import type { RouteId } from '../../shared';

/**
 * Read-access catalogue for shared lookup datasets.
 *
 * The renderer derives its screens and reports from a small set of list endpoints, so a user who is
 * individually granted a page must be able to read the datasets that page renders. Each list below is
 * the exact set of approved pages that display the dataset (I1 contract audit); nothing is granted to
 * a user who holds none of them, and write endpoints keep their own stricter checks.
 */

const OPENING_ROUTES: RouteId[] = ['openCustomer', 'openSupplier', 'openParty', 'openStock', 'openCash'];

const PAYMENT_ROUTES: RouteId[] = [
  'cashReceipt',
  'customerPay',
  'cashPayment',
  'supplierRefund',
  'partyReceipt',
  'partyPayment',
  'staffPay',
  'expenses',
];

const VOUCHER_ROUTES: RouteId[] = ['jv24', 'cpv24', 'crv24', 'bpv24', 'brv24'];

const LEDGER_REPORT_ROUTES: RouteId[] = [
  'clientLedger',
  'supplierLedger',
  'partyLedger',
  'employeeLedger24',
];

const BALANCE_REPORT_ROUTES: RouteId[] = [
  'customerBalances24',
  'supplierBalances24',
  'partyBalances24',
];

const TRADING_REPORT_ROUTES: RouteId[] = [
  'profit',
  'salesReport24',
  'purchaseReport24',
  'recovery24',
  'expenseDetail24',
  'customerList24',
];

const INVENTORY_REPORT_ROUTES: RouteId[] = ['stockReport', 'productLedger24', 'productList24'];

const SALE_ENTRY_ROUTES: RouteId[] = ['cashSale', 'creditSale'];
const SALE_RETURN_ROUTES: RouteId[] = ['returnItem22', 'returnInvoice22'];

function unique(...groups: ReadonlyArray<ReadonlyArray<RouteId>>): RouteId[] {
  return Array.from(new Set(groups.flat()));
}

export const READ_ACCESS = {
  accounts: unique(
    ['coa', 'bankAccounts24', 'daily24', 'tb', 'bs', 'gl', 'cashbook', 'otherIncome'],
    VOUCHER_ROUTES,
    OPENING_ROUTES,
    PAYMENT_ROUTES,
    ['purchase', 'purchaseHistory', 'purchaseReturns'],
    SALE_ENTRY_ROUTES,
    ['saleHistory'],
    SALE_RETURN_ROUTES,
    LEDGER_REPORT_ROUTES,
    TRADING_REPORT_ROUTES,
    ['invoicePrint24'],
  ),
  journals: unique(
    VOUCHER_ROUTES,
    ['gl', 'cashbook', 'daily24', 'tb', 'bs', 'bankAccounts24', 'otherIncome'],
    BALANCE_REPORT_ROUTES,
    LEDGER_REPORT_ROUTES,
    TRADING_REPORT_ROUTES,
  ),
  employees: unique(
    ['employees', 'users', 'daily24', 'gl', 'cashbook'],
    PAYMENT_ROUTES,
    LEDGER_REPORT_ROUTES,
  ),
  products: unique(
    ['products', 'stockEvents', 'purchase'],
    OPENING_ROUTES,
    SALE_ENTRY_ROUTES,
    INVENTORY_REPORT_ROUTES,
  ),
  inventorySummary: unique(
    ['products', 'stockEvents', 'stockReport', 'purchase'],
    OPENING_ROUTES,
    SALE_ENTRY_ROUTES,
  ),
  inventoryMovements: unique(['stockEvents'], INVENTORY_REPORT_ROUTES),
  purchases: unique(
    ['purchase', 'purchaseHistory', 'purchaseReturns', 'invoicePrint24'],
    PAYMENT_ROUTES,
    LEDGER_REPORT_ROUTES,
    TRADING_REPORT_ROUTES,
  ),
  sales: unique(
    SALE_ENTRY_ROUTES,
    ['saleHistory', 'invoicePrint24'],
    SALE_RETURN_ROUTES,
    PAYMENT_ROUTES,
    LEDGER_REPORT_ROUTES,
    TRADING_REPORT_ROUTES,
  ),
  lastSoldRates: unique(SALE_ENTRY_ROUTES),
  /** Business overview figures (cash, receivables, payables, stock value). */
  dashboard: unique(
    ['tb', 'bs', 'cashbook', 'daily24', 'stockReport'],
    BALANCE_REPORT_ROUTES,
    TRADING_REPORT_ROUTES,
  ),
  settlements: unique(PAYMENT_ROUTES, LEDGER_REPORT_ROUTES, TRADING_REPORT_ROUTES),
  salaryAccruals: unique(PAYMENT_ROUTES, LEDGER_REPORT_ROUTES),
  staffBalances: unique(PAYMENT_ROUTES),
  contactBalances: unique(PAYMENT_ROUTES, SALE_ENTRY_ROUTES, ['purchase', 'purchaseReturns']),
} as const satisfies Record<string, ReadonlyArray<RouteId>>;
