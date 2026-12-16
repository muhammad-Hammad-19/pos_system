export type AccountType = 'Asset' | 'Liability' | 'Equity' | 'Income' | 'COGS' | 'Expense';

export interface ChartAccountSeed {
  code: string;
  name: string;
  type: AccountType;
  subGroup: string;
  isCashBank: boolean;
  isProtectedControl: boolean;
}

/**
 * Canonical tax-free Chart of Accounts from V34 / PRD / FORMULAS_AND_CALCULATIONS.md.
 * Tax codes (1130, 2020, 6200) are permanently excluded.
 */
export const DEFAULT_COA: ChartAccountSeed[] = [
  { code: '1000', name: 'Cash in Hand', type: 'Asset', subGroup: 'Current Assets', isCashBank: true, isProtectedControl: false },
  { code: '1010', name: 'Bank Account', type: 'Asset', subGroup: 'Current Assets', isCashBank: true, isProtectedControl: false },
  { code: '1020', name: 'JazzCash', type: 'Asset', subGroup: 'Current Assets', isCashBank: true, isProtectedControl: false },
  { code: '1030', name: 'Easypaisa', type: 'Asset', subGroup: 'Current Assets', isCashBank: true, isProtectedControl: false },
  { code: '1100', name: 'Trade Receivables', type: 'Asset', subGroup: 'Current Assets', isCashBank: false, isProtectedControl: true },
  { code: '1110', name: 'Supplier Advances', type: 'Asset', subGroup: 'Current Assets', isCashBank: false, isProtectedControl: true },
  { code: '1120', name: 'Staff Advances', type: 'Asset', subGroup: 'Current Assets', isCashBank: false, isProtectedControl: true },
  { code: '1200', name: 'Inventory', type: 'Asset', subGroup: 'Current Assets', isCashBank: false, isProtectedControl: true },
  { code: '1300', name: 'Fixed Assets', type: 'Asset', subGroup: 'Fixed Assets', isCashBank: false, isProtectedControl: false },
  { code: '2000', name: 'Trade Payables', type: 'Liability', subGroup: 'Current Liabilities', isCashBank: false, isProtectedControl: true },
  { code: '2010', name: 'Client Advances', type: 'Liability', subGroup: 'Current Liabilities', isCashBank: false, isProtectedControl: true },
  { code: '2030', name: 'Expense Payables', type: 'Liability', subGroup: 'Current Liabilities', isCashBank: false, isProtectedControl: true },
  { code: '2040', name: 'Salary Payables', type: 'Liability', subGroup: 'Current Liabilities', isCashBank: false, isProtectedControl: true },
  { code: '3000', name: 'Owner Capital', type: 'Equity', subGroup: 'Owner Equity', isCashBank: false, isProtectedControl: true },
  { code: '3010', name: 'Owner Drawings', type: 'Equity', subGroup: 'Owner Equity', isCashBank: false, isProtectedControl: false },
  { code: '4000', name: 'Retail Sales', type: 'Income', subGroup: 'Operating Revenue', isCashBank: false, isProtectedControl: true },
  { code: '4010', name: 'Wholesale Sales', type: 'Income', subGroup: 'Operating Revenue', isCashBank: false, isProtectedControl: true },
  { code: '4100', name: 'Other Operating Income', type: 'Income', subGroup: 'Operating Revenue', isCashBank: false, isProtectedControl: false },
  { code: '4200', name: 'Non-operating Income', type: 'Income', subGroup: 'Non-operating Income', isCashBank: false, isProtectedControl: false },
  { code: '5000', name: 'Cost of Goods Sold', type: 'COGS', subGroup: 'Cost of Goods Sold', isCashBank: false, isProtectedControl: true },
  { code: '6000', name: 'Operating Expenses', type: 'Expense', subGroup: 'Operating Expenses', isCashBank: false, isProtectedControl: false },
  { code: '6-001', name: 'Shop Rent', type: 'Expense', subGroup: 'Operating Expenses', isCashBank: false, isProtectedControl: false },
  { code: '6-002', name: 'Utilities', type: 'Expense', subGroup: 'Operating Expenses', isCashBank: false, isProtectedControl: false },
  { code: '6-003', name: 'Transport', type: 'Expense', subGroup: 'Operating Expenses', isCashBank: false, isProtectedControl: false },
  { code: '6-004', name: 'Maintenance', type: 'Expense', subGroup: 'Operating Expenses', isCashBank: false, isProtectedControl: false },
  { code: '6-005', name: 'Marketing', type: 'Expense', subGroup: 'Operating Expenses', isCashBank: false, isProtectedControl: false },
  { code: '6-006', name: 'Office Expenses', type: 'Expense', subGroup: 'Operating Expenses', isCashBank: false, isProtectedControl: false },
  { code: '6-007', name: 'Miscellaneous', type: 'Expense', subGroup: 'Operating Expenses', isCashBank: false, isProtectedControl: false },
  { code: '6010', name: 'Staff Salaries', type: 'Expense', subGroup: 'Operating Expenses', isCashBank: false, isProtectedControl: true },
  { code: '6020', name: 'Stock Loss', type: 'Expense', subGroup: 'Operating Expenses', isCashBank: false, isProtectedControl: true },
  { code: '6100', name: 'Finance Costs', type: 'Expense', subGroup: 'Finance Costs', isCashBank: false, isProtectedControl: false },
];

export const PROTECTED_CONTROL_CODES = new Set(
  DEFAULT_COA.filter((a) => a.isProtectedControl).map((a) => a.code),
);
