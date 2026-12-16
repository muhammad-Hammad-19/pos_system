import Decimal from 'decimal.js';
import { z } from 'zod';

function isValidDateString(val: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) return false;
  const parsed = new Date(`${val}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === val;
}

function isNonNegativeMoney(val: string): boolean {
  try {
    const d = new Decimal(String(val ?? '').trim());
    return d.isFinite() && d.gte(0) && d.decimalPlaces() <= 2;
  } catch {
    return false;
  }
}

export const openingContactSchema = z
  .object({
    contactId: z.string().min(1, 'validation.contactRequired'),
    receivable: z.string().trim().default('0'),
    payable: z.string().trim().default('0'),
    date: z.string().refine(isValidDateString, { message: 'validation.invalidDate' }),
    note: z.string().trim().min(1, 'validation.noteRequired').max(240),
  })
  .refine((d) => isNonNegativeMoney(d.receivable) && isNonNegativeMoney(d.payable), {
    message: 'validation.invalidAmount',
  })
  .refine((d) => new Decimal(d.receivable).gt(0) || new Decimal(d.payable).gt(0), {
    message: 'opening.amountPositiveRequired',
  });

export type OpeningContactInput = z.infer<typeof openingContactSchema>;

export const openingStockSchema = z.object({
  productId: z.string().min(1, 'validation.productRequired'),
  qty: z.string().trim().min(1, 'validation.invalidMeasurePrecision'),
  cost: z.string().trim().refine(isNonNegativeMoney, { message: 'validation.invalidAmount' }),
  date: z.string().refine(isValidDateString, { message: 'validation.invalidDate' }),
  note: z.string().trim().min(1, 'validation.noteRequired').max(240),
});

export type OpeningStockInput = z.infer<typeof openingStockSchema>;

export const openingCashSchema = z
  .object({
    accountCode: z.string().min(1, 'validation.accountRequired'),
    amount: z.string().trim().refine(isNonNegativeMoney, { message: 'validation.invalidAmount' }),
    date: z.string().refine(isValidDateString, { message: 'validation.invalidDate' }),
    note: z.string().trim().min(1, 'validation.noteRequired').max(240),
  })
  .refine((d) => new Decimal(d.amount).gt(0), {
    message: 'opening.amountPositiveRequired',
    path: ['amount'],
  });

export type OpeningCashInput = z.infer<typeof openingCashSchema>;

export const stockEventSchema = z.object({
  productId: z.string().min(1, 'validation.productRequired'),
  eventType: z.enum(['foc_in', 'expiry', 'breakage']),
  qty: z.string().trim().min(1, 'validation.invalidMeasurePrecision'),
  date: z.string().refine(isValidDateString, { message: 'validation.invalidDate' }),
  note: z.string().trim().min(1, 'validation.noteRequired').max(240),
});

export type StockEventInput = z.infer<typeof stockEventSchema>;

export const purchaseLineInputSchema = z.object({
  productId: z.string().min(1),
  entryUnit: z.string().min(1),
  paidQty: z.string().trim().min(1),
  bonusQty: z.string().trim().default('0'),
  ratePerEnteredUnit: z.string().trim().min(1),
  discountPct: z.string().trim().default('0'),
  discountAmount: z.string().trim().default('0'),
});

export const postPurchaseSchema = z
  .object({
    contactId: z.string().min(1, 'purchase.supplierRequired'),
    supplierRef: z.string().trim().max(80).default(''),
    useAutoSupplierRef: z.boolean().optional(),
    date: z.string().refine(isValidDateString, { message: 'validation.invalidDate' }),
    paymentAccountCode: z.string().min(1, 'validation.accountRequired'),
    billDiscountPct: z.string().trim().default('0'),
    charges: z.string().trim().default('0'),
    chargesReason: z.string().trim().max(240).optional(),
    paidAmount: z.string().trim().default('0'),
    addOwnCash: z.boolean().optional(),
    ownCashAmount: z.string().trim().optional(),
    ownCashNarration: z.string().trim().max(240).optional(),
    note: z.string().trim().max(240).default(''),
    items: z.array(purchaseLineInputSchema).min(1, 'purchase.itemsRequired'),
  })
  .superRefine((data, ctx) => {
    const chargesNum = Number(data.charges || '0');
    if (Number.isFinite(chargesNum) && chargesNum > 0 && !data.chargesReason?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['chargesReason'],
        message: 'validation.chargesReasonRequired',
      });
    }
    if (data.addOwnCash) {
      let ownCashDec: Decimal;
      try {
        ownCashDec = new Decimal(data.ownCashAmount || '0');
      } catch {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'validation.invalidAmount',
          path: ['ownCashAmount'],
        });
        return;
      }
      if (!ownCashDec.isFinite() || ownCashDec.lte(0)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'validation.invalidAmount',
          path: ['ownCashAmount'],
        });
      }
    }
    if (data.useAutoSupplierRef && data.supplierRef.trim().length > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'purchase.invalidBill',
        path: ['supplierRef'],
      });
    }
    data.items.forEach((item, idx) => {
      let paidDec: Decimal;
      let bonusDec: Decimal;
      let rateDec: Decimal;
      try {
        paidDec = new Decimal(item.paidQty || '0');
        bonusDec = new Decimal(item.bonusQty || '0');
        rateDec = new Decimal(item.ratePerEnteredUnit || '0');
      } catch {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'purchase.invalidBill',
          path: ['items', idx],
        });
        return;
      }

      if (!paidDec.isFinite() || paidDec.lt(0) || !bonusDec.isFinite() || bonusDec.lt(0)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'validation.invalidMeasurePrecision',
          path: ['items', idx, 'paidQty'],
        });
        return;
      }

      if (paidDec.lte(0) && bonusDec.lte(0)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'validation.invalidMeasurePrecision',
          path: ['items', idx, 'paidQty'],
        });
        return;
      }

      if (!rateDec.isFinite() || rateDec.lt(0)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'validation.invalidAmount',
          path: ['items', idx, 'ratePerEnteredUnit'],
        });
        return;
      }

      if (paidDec.gt(0) && rateDec.lte(0)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'purchase.ratePositiveRequired',
          path: ['items', idx, 'ratePerEnteredUnit'],
        });
      }
    });
  });

export type PostPurchaseInput = z.infer<typeof postPurchaseSchema>;

export const editPurchaseSchema = z
  .object({
    editReason: z.string().trim().min(1, 'Edit reason is required').max(240),
    expectedRevision: z.number().int().positive().optional(),
    contactId: z.string().min(1, 'purchase.supplierRequired'),
    supplierRef: z.string().trim().max(60).default(''),
    date: z.string().refine(isValidDateString, { message: 'validation.invalidDate' }),
    billDiscountPct: z.string().trim().default('0'),
    charges: z.string().trim().default('0'),
    chargesReason: z.string().trim().max(240).optional(),
    note: z.string().trim().max(240).default(''),
    items: z.array(purchaseLineInputSchema).min(1, 'purchase.itemsRequired'),
  })
  .superRefine((data, ctx) => {
    const chargesNum = Number(data.charges || '0');
    if (Number.isFinite(chargesNum) && chargesNum > 0 && !data.chargesReason?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['chargesReason'],
        message: 'validation.chargesReasonRequired',
      });
    }
  });

export type EditPurchaseInput = z.infer<typeof editPurchaseSchema>;

export const purchaseReturnLineInputSchema = z.object({
  lineIndex: z.number().int().nonnegative(),
  returnEntryQty: z.string().trim(),
});

export const postPurchaseReturnSchema = z.object({
  purchaseDocId: z.string().min(1, 'purchaseReturn.originalRequired'),
  reason: z.string().trim().min(1, 'purchaseReturn.reasonRequired').max(250),
  refundMode: z.enum(['account', 'credit_only']).default('account'),
  refundAccountCode: z.string().default(''),
  items: z.array(purchaseReturnLineInputSchema).min(1),
});

export type PostPurchaseReturnInput = z.infer<typeof postPurchaseReturnSchema>;

export const postSaleSchema = z.object({
  mode: z.enum(['cash', 'credit']),
  saleType: z.enum(['Retail', 'Wholesale']),
  contactId: z.string().default(''),
  inlineCustomerName: z.string().trim().max(120).default(''),
  inlineCustomerPhone: z.string().trim().max(32).default(''),
  printName: z.string().trim().max(120).default(''),
  date: z.string().refine(isValidDateString, { message: 'validation.invalidDate' }),
  paymentAccountCode: z.string().min(1, 'validation.accountRequired'),
  billDiscountPct: z.string().trim().default('0'),
  charges: z.string().trim().default('0'),
  chargesReason: z.string().trim().max(240).optional(),
  tenderAmount: z.string().trim().default('0'),
  note: z.string().trim().max(240).default(''),
  items: z.array(purchaseLineInputSchema).min(1, 'sale.itemsRequired'),
}).superRefine((data, ctx) => {
  const chargesNum = Number(data.charges || '0');
  if (Number.isFinite(chargesNum) && chargesNum > 0 && !data.chargesReason?.trim()) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['chargesReason'],
      message: 'validation.chargesReasonRequired',
    });
  }
});

export type PostSaleInput = z.infer<typeof postSaleSchema>;

export const editSaleSchema = z
  .object({
    editReason: z.string().trim().min(1, 'Edit reason is required').max(240),
    expectedRevision: z.number().int().positive().optional(),
    saleType: z.enum(['Retail', 'Wholesale']).default('Retail'),
    contactId: z.string().default(''),
    printName: z.string().trim().max(120).default(''),
    date: z.string().refine(isValidDateString, { message: 'validation.invalidDate' }),
    billDiscountPct: z.string().trim().default('0'),
    charges: z.string().trim().default('0'),
    chargesReason: z.string().trim().max(240).optional(),
    note: z.string().trim().max(240).default(''),
    items: z.array(purchaseLineInputSchema).min(1, 'sale.itemsRequired'),
  })
  .superRefine((data, ctx) => {
    const chargesNum = Number(data.charges || '0');
    if (Number.isFinite(chargesNum) && chargesNum > 0 && !data.chargesReason?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['chargesReason'],
        message: 'validation.chargesReasonRequired',
      });
    }
  });

export type EditSaleInput = z.infer<typeof editSaleSchema>;

export const postSaleReturnSchema = z.object({
  saleDocId: z.string().min(1, 'saleReturn.originalRequired'),
  reason: z.string().trim().min(1, 'purchaseReturn.reasonRequired').max(250),
  disposition: z.enum(['resellable', 'damaged']).default('resellable'),
  refundMode: z.enum(['account', 'credit_only']).default('account'),
  refundAccountCode: z.string().default(''),
  items: z.array(purchaseReturnLineInputSchema).min(1),
});

export type PostSaleReturnInput = z.infer<typeof postSaleReturnSchema>;

export const paymentBatchRowSchema = z.object({
  targetId: z.string().min(1, 'payments.targetRequired'),
  targetDocId: z.string().min(1).optional(),
  transactionType: z.enum([
    'sale',
    'clientAdvance',
    'clientRefund',
    'purchase',
    'supplierAdvance',
    'supplierRefund',
    'salary',
    'staffAdvance',
    'staffAdvanceOffset',
    'expense',
  ]),
  narration: z.string().trim().max(240).default(''),
  amount: z
    .string()
    .trim()
    .refine(
      (val) => {
        try {
          const d = new Decimal(val);
          return d.isFinite() && d.gt(0) && d.decimalPlaces() <= 2;
        } catch {
          return false;
        }
      },
      { message: 'payments.positiveAmountRequired' },
    ),
});

export type PaymentBatchRowInput = z.infer<typeof paymentBatchRowSchema>;

export const postPaymentBatchSchema = z.object({
  routeKind: z.enum([
    'cashReceipt',
    'customerPay',
    'cashPayment',
    'supplierRefund',
    'partyReceipt',
    'partyPayment',
    'staffPay',
    'expenses',
  ]),
  date: z.string().refine(isValidDateString, { message: 'validation.invalidDate' }),
  paymentAccountCode: z.string().min(1, 'validation.accountRequired'),
  rows: z.array(paymentBatchRowSchema).min(1, 'payments.rowsRequired'),
});

export type PostPaymentBatchInput = z.infer<typeof postPaymentBatchSchema>;

export const postSalaryAccrualSchema = z.object({
  employeeId: z.string().min(1, 'payments.staffRequired'),
  date: z.string().refine(isValidDateString, { message: 'validation.invalidDate' }),
  amount: z
    .string()
    .trim()
    .refine(
      (val) => {
        try {
          const d = new Decimal(val);
          return d.isFinite() && d.gt(0) && d.decimalPlaces() <= 2;
        } catch {
          return false;
        }
      },
      { message: 'payments.positiveAmountRequired' },
    ),
  note: z.string().trim().max(240).default(''),
});

export type PostSalaryAccrualInput = z.infer<typeof postSalaryAccrualSchema>;

export const postPartySetoffSchema = z.object({
  contactId: z.string().min(1, 'validation.contactRequired'),
  date: z.string().refine(isValidDateString, { message: 'validation.invalidDate' }),
  amount: z
    .string()
    .trim()
    .refine(
      (val) => {
        try {
          const d = new Decimal(val);
          return d.isFinite() && d.gt(0) && d.decimalPlaces() <= 2;
        } catch {
          return false;
        }
      },
      { message: 'payments.positiveAmountRequired' },
    ),
  note: z.string().trim().max(240).default(''),
});

export type PostPartySetoffInput = z.infer<typeof postPartySetoffSchema>;

export const upsertCoaAccountSchema = z.object({
  code: z.string().trim().optional(),
  name: z.string().trim().min(2, 'accounts.nameRequired').max(80),
  type: z.enum(['Asset', 'Liability', 'Equity', 'Income', 'Expense']),
  subGroup: z.string().trim().min(1, 'accounts.subGroupRequired').max(60),
  isCashBank: z.boolean().default(false),
  active: z.boolean().default(true),
});

export type UpsertCoaAccountInput = z.infer<typeof upsertCoaAccountSchema>;

export const voucherRowSchema = z.object({
  accountCode: z.string().min(1, 'accounts.accountRequired'),
  note: z.string().trim().max(240).default(''),
  debit: z.string().trim().default('0'),
  credit: z.string().trim().default('0'),
});

export type VoucherRowInput = z.infer<typeof voucherRowSchema>;

export const postVoucherSchema = z.object({
  voucherType: z.enum(['JV', 'CPV', 'CRV', 'BPV', 'BRV']),
  date: z.string().refine(isValidDateString, { message: 'validation.invalidDate' }),
  cashBankAccountCode: z.string().trim().optional(),
  narration: z.string().trim().min(1, 'accounts.narrationRequired').max(240),
  rows: z.array(voucherRowSchema).min(1, 'accounts.rowsRequired'),
});

export type PostVoucherInput = z.infer<typeof postVoucherSchema>;

export const postAccountTransferSchema = z
  .object({
    date: z.string().refine(isValidDateString, { message: 'validation.invalidDate' }),
    fromAccountCode: z.string().min(1, 'accounts.fromAccountRequired'),
    toAccountCode: z.string().min(1, 'accounts.toAccountRequired'),
    amount: z
      .string()
      .trim()
      .refine(
        (val) => {
          try {
            const d = new Decimal(val);
            return d.isFinite() && d.gt(0) && d.decimalPlaces() <= 2;
          } catch {
            return false;
          }
        },
        { message: 'payments.positiveAmountRequired' },
      ),
    note: z.string().trim().max(240).default(''),
  })
  .refine((d) => d.fromAccountCode !== d.toAccountCode, {
    message: 'accounts.sameAccountTransfer',
    path: ['toAccountCode'],
  });

export type PostAccountTransferInput = z.infer<typeof postAccountTransferSchema>;

export const postOtherIncomeSchema = z.object({
  date: z.string().refine(isValidDateString, { message: 'validation.invalidDate' }),
  incomeAccountCode: z.string().min(1, 'accounts.incomeAccountRequired'),
  receiptMode: z.enum(['cash_bank', 'receivable']),
  cashBankAccountCode: z.string().trim().optional(),
  contactId: z.string().trim().optional(),
  amount: z
    .string()
    .trim()
    .refine(
      (val) => {
        try {
          const d = new Decimal(val);
          return d.isFinite() && d.gt(0) && d.decimalPlaces() <= 2;
        } catch {
          return false;
        }
      },
      { message: 'payments.positiveAmountRequired' },
    ),
  note: z.string().trim().min(1, 'accounts.narrationRequired').max(240),
});

export type PostOtherIncomeInput = z.infer<typeof postOtherIncomeSchema>;
