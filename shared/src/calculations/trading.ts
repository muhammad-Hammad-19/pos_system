import Decimal from 'decimal.js';
import { qtyRound, roundMoney, toMinorUnits } from './decimal';

export interface LineCalcInput {
  id: string;
  paidQty: Decimal.Value;
  ratePerEnteredUnit: Decimal.Value;
  discountPaisa: number;
}

export interface ComputedBillLine {
  id: string;
  grossPaisa: number;
  lineDiscountPaisa: number;
  netBeforeBillPaisa: number;
  billDiscountAllocatedPaisa: number;
  chargesAllocatedPaisa: number;
  lineTotalPaisa: number;
}

export interface ComputedBillTotals {
  lines: ComputedBillLine[];
  grossTotalPaisa: number;
  itemDiscountTotalPaisa: number;
  subtotalPaisa: number;
  billDiscountPaisa: number;
  chargesPaisa: number;
  netGoodsPaisa: number;
  invoiceTotalPaisa: number;
}

/**
 * Distributes an integer paisa total across weights using Largest Remainder Method
 * with stable original index tie-breaking so allocated sums match exact totals.
 */
export function distributeByLargestRemainder(
  totalPaisa: number,
  weights: number[],
): number[] {
  if (weights.length === 0) return [];
  if (totalPaisa === 0) return weights.map(() => 0);

  const weightSum = weights.reduce((acc, w) => acc + Math.max(0, w), 0);
  if (weightSum <= 0) {
    // Equal fallback if all line nets are zero
    const base = Math.trunc(totalPaisa / weights.length);
    let rem = totalPaisa - base * weights.length;
    return weights.map(() => {
      if (rem > 0) {
        rem -= 1;
        return base + 1;
      }
      return base;
    });
  }

  const exactShares = weights.map((w, index) => {
    const exact = new Decimal(totalPaisa).mul(Math.max(0, w)).div(weightSum);
    const floorVal = exact.floor().toNumber();
    const remainder = exact.minus(floorVal);
    return { index, floorVal, remainder };
  });

  const allocated = exactShares.map((s) => s.floorVal);
  let remaining = totalPaisa - allocated.reduce((a, b) => a + b, 0);

  if (remaining > 0) {
    const ranked = [...exactShares].sort((a, b) => {
      const cmp = b.remainder.comparedTo(a.remainder);
      return cmp !== 0 ? cmp : a.index - b.index;
    });
    for (let i = 0; i < remaining; i++) {
      const target = ranked[i % ranked.length];
      if (target) {
        allocated[target.index] = (allocated[target.index] ?? 0) + 1;
      }
    }
  }

  return allocated;
}

/**
 * Computes line and bill totals in exact integer paisa (no tax).
 */
export function computeTradeBillTotals(
  lines: LineCalcInput[],
  billDiscountPct: Decimal.Value,
  charges: Decimal.Value,
): ComputedBillTotals {
  const baseLines = lines.map((line) => {
    const grossDec = new Decimal(line.paidQty).mul(new Decimal(line.ratePerEnteredUnit));
    const grossPaisa = toMinorUnits(roundMoney(grossDec));
    const lineDiscountPaisa = Math.max(0, Math.min(grossPaisa, Math.round(line.discountPaisa)));
    const netBeforeBillPaisa = grossPaisa - lineDiscountPaisa;
    return {
      id: line.id,
      grossPaisa,
      lineDiscountPaisa,
      netBeforeBillPaisa,
    };
  });

  const grossTotalPaisa = baseLines.reduce((acc, l) => acc + l.grossPaisa, 0);
  const itemDiscountTotalPaisa = baseLines.reduce((acc, l) => acc + l.lineDiscountPaisa, 0);
  const subtotalPaisa = baseLines.reduce((acc, l) => acc + l.netBeforeBillPaisa, 0);

  const discPctDec = new Decimal(billDiscountPct || 0);
  const billDiscountPaisa = toMinorUnits(
    new Decimal(subtotalPaisa).div(100).mul(discPctDec).div(100),
  );
  const chargesPaisa = toMinorUnits(charges || 0);

  const weights = baseLines.map((l) => l.netBeforeBillPaisa);
  const allocatedDiscounts = distributeByLargestRemainder(billDiscountPaisa, weights);
  const allocatedCharges = distributeByLargestRemainder(chargesPaisa, weights);

  const finalLines: ComputedBillLine[] = baseLines.map((l, idx) => {
    const bd = allocatedDiscounts[idx] ?? 0;
    const ch = allocatedCharges[idx] ?? 0;
    return {
      ...l,
      billDiscountAllocatedPaisa: bd,
      chargesAllocatedPaisa: ch,
      lineTotalPaisa: l.netBeforeBillPaisa - bd + ch,
    };
  });

  const netGoodsPaisa = subtotalPaisa - billDiscountPaisa;
  const invoiceTotalPaisa = netGoodsPaisa + chargesPaisa;

  return {
    lines: finalLines,
    grossTotalPaisa,
    itemDiscountTotalPaisa,
    subtotalPaisa,
    billDiscountPaisa,
    chargesPaisa,
    netGoodsPaisa,
    invoiceTotalPaisa,
  };
}

export interface FifoLayerLike {
  id: string;
  productId: string;
  businessDate: string;
  seq: number;
  remainingQty: string;
  remainingValuePaisa: number;
}

export interface FifoConsumptionResult {
  totalCostPaisa: number;
  allocations: Array<{
    layerId: string;
    qty: string;
    costPaisa: number;
  }>;
  updatedLayers: Array<{
    layerId: string;
    remainingQty: string;
    remainingValuePaisa: number;
  }>;
}

/**
 * Pure FIFO consumption helper matching FORMULAS_AND_CALCULATIONS.md §4:
 * Oldest layer by businessDate then seq; final depletion absorbs remaining paisa.
 */
export function calculateFifoConsumption(
  layers: FifoLayerLike[],
  requiredQty: Decimal.Value,
): { ok: true; data: FifoConsumptionResult } | { ok: false; error: string } {
  const reqDec = qtyRound(requiredQty);
  if (reqDec.lte(0)) {
    return { ok: false, error: 'Quantity must be positive' };
  }

  const ordered = [...layers]
    .filter((l) => new Decimal(l.remainingQty).gt(0))
    .sort((a, b) => a.businessDate.localeCompare(b.businessDate) || a.seq - b.seq);

  const totalAvailable = ordered.reduce(
    (acc, l) => acc.plus(new Decimal(l.remainingQty)),
    new Decimal(0),
  );
  if (qtyRound(totalAvailable).lt(reqDec)) {
    return { ok: false, error: 'Insufficient stock' };
  }

  let left = reqDec;
  let totalCostPaisa = 0;
  const allocations: FifoConsumptionResult['allocations'] = [];
  const updatedLayers: FifoConsumptionResult['updatedLayers'] = [];

  for (const layer of ordered) {
    if (left.lte(0)) break;
    const layerQty = new Decimal(layer.remainingQty);
    const take = Decimal.min(layerQty, left);
    const isFullDepletion = take.eq(layerQty);

    const costPaisa = isFullDepletion
      ? layer.remainingValuePaisa
      : new Decimal(layer.remainingValuePaisa)
          .mul(take)
          .div(layerQty)
          .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
          .toNumber();

    const nextQty = qtyRound(layerQty.minus(take));
    const nextValuePaisa = Math.max(0, layer.remainingValuePaisa - costPaisa);

    allocations.push({
      layerId: layer.id,
      qty: take.toString(),
      costPaisa,
    });
    updatedLayers.push({
      layerId: layer.id,
      remainingQty: nextQty.toString(),
      remainingValuePaisa: nextValuePaisa,
    });

    totalCostPaisa += costPaisa;
    left = qtyRound(left.minus(take));
  }

  return {
    ok: true,
    data: {
      totalCostPaisa,
      allocations,
      updatedLayers,
    },
  };
}

/**
 * Canonical outstanding amount for a trade document in integer paisa:
 * open = original total - return credits - net applied payments - set-offs.
 */
export function getDocumentOpenPaisa(doc: {
  returned: boolean;
  totalPaisa: number;
  paidPaisa: number;
  offsetPaisa: number;
  returns: Array<{ totalPaisa: number; refundPaisa: number }>;
}): number {
  if (doc.returned) return 0;
  const returnedTotalPaisa = doc.returns.reduce((acc, r) => acc + r.totalPaisa, 0);
  const refundedPaisa = doc.returns.reduce((acc, r) => acc + r.refundPaisa, 0);
  const netPaidPaisa = doc.paidPaisa - refundedPaisa;
  return Math.max(0, doc.totalPaisa - returnedTotalPaisa - netPaidPaisa - doc.offsetPaisa);
}

export function getDocumentReturnedLineEntryQty(
  doc: { returns: Array<{ lines: Array<{ lineIndex: number; returnedEntryQty: string }> }> },
  lineIndex: number,
): Decimal {
  return doc.returns
    .flatMap((r) => r.lines)
    .filter((l) => l.lineIndex === lineIndex)
    .reduce((acc, l) => acc.plus(new Decimal(l.returnedEntryQty)), new Decimal(0));
}

export function getDocumentReturnedLineTotalPaisa(
  doc: { returns: Array<{ lines: Array<{ lineIndex: number; totalPaisa: number }> }> },
  lineIndex: number,
): number {
  return doc.returns
    .flatMap((r) => r.lines)
    .filter((l) => l.lineIndex === lineIndex)
    .reduce((acc, l) => acc + l.totalPaisa, 0);
}

export function getDocumentReturnedLineCostPaisa(
  doc: { returns: Array<{ lines: Array<{ lineIndex: number; costPaisa: number }> }> },
  lineIndex: number,
): number {
  return doc.returns
    .flatMap((r) => r.lines)
    .filter((l) => l.lineIndex === lineIndex)
    .reduce((acc, l) => acc + l.costPaisa, 0);
}

export interface AllocatableOpenItem {
  docId: string;
  ref: string;
  date: string;
  openPaisa: number;
  isOpening: boolean;
}

export interface PaymentAllocationSlice {
  docId: string;
  ref: string;
  openBeforePaisa: number;
  allocatedPaisa: number;
  openAfterPaisa: number;
  isOpening: boolean;
}

export interface PaymentAllocationResult {
  allocations: PaymentAllocationSlice[];
  totalAllocatedPaisa: number;
  unallocatedPaisa: number;
}

/**
 * Pure oldest-first FIFO payment allocation across open invoices or salary accruals.
 * Accepts optional shadow map of already consumed amounts in the same multi-row batch.
 */
export function allocatePaymentOldestFirst(
  items: AllocatableOpenItem[],
  amountPaisa: number,
  shadowConsumedPaisa?: Map<string, number>,
): PaymentAllocationResult {
  let remaining = Math.max(0, Math.round(amountPaisa));
  const allocations: PaymentAllocationSlice[] = [];
  let totalAllocatedPaisa = 0;

  for (const item of items) {
    if (remaining <= 0) break;
    const alreadyUsed = shadowConsumedPaisa?.get(item.docId) ?? 0;
    const available = Math.max(0, item.openPaisa - alreadyUsed);
    if (available <= 0) continue;

    const take = Math.min(remaining, available);
    const after = available - take;
    allocations.push({
      docId: item.docId,
      ref: item.ref,
      openBeforePaisa: available,
      allocatedPaisa: take,
      openAfterPaisa: after,
      isOpening: item.isOpening,
    });
    if (shadowConsumedPaisa) {
      shadowConsumedPaisa.set(item.docId, alreadyUsed + take);
    }
    remaining -= take;
    totalAllocatedPaisa += take;
  }

  return {
    allocations,
    totalAllocatedPaisa,
    unallocatedPaisa: remaining,
  };
}

import type {
  Contact,
  InvoiceDocumentType,
  InvoicePrintData,
  InvoicePrintFormat,
  ReturnEvent,
  TradeDocument,
  WorkspaceSettings,
} from '../types/domain';

export interface PrepareInvoicePrintOptions {
  paymentAccountName?: string;
  previousBalancePaisa?: number;
  returnEvent?: ReturnEvent;
  accounts?: Array<{ code: string; name: string }>;
}

function groupUnitQuantities(
  lines: Array<{ unit: string; paidQty: string; bonusQty: string }>,
): Array<{ unit: string; qty: string }> {
  const map = new Map<string, Decimal>();
  for (const line of lines) {
    const unitKey = (line.unit || '').trim() || 'Unit';
    const qty = new Decimal(line.paidQty || 0).plus(new Decimal(line.bonusQty || 0));
    if (qty.lte(0)) continue;
    map.set(unitKey, (map.get(unitKey) ?? new Decimal(0)).plus(qty));
  }
  return Array.from(map.entries()).map(([unit, qty]) => ({
    unit,
    qty: qtyRound(qty).toString(),
  }));
}

/**
 * Prepares a clean, immutable structured invoice snapshot for 80mm thermal, A5, and A4 formats.
 */
export function formatSupplierPurchaseRef(supplierCode: string, seq: number): string {
  const safeCode = supplierCode.trim().toUpperCase() || 'SUP';
  const safeSeq = Math.max(1, Math.trunc(seq));
  return `${safeCode}-${String(safeSeq).padStart(4, '0')}`;
}

export function prepareInvoicePrintData(
  doc: TradeDocument,
  settings: Pick<
    WorkspaceSettings,
    'businessName' | 'businessNameUr' | 'address' | 'addressUr' | 'phone' | 'email' | 'logoDataUrl'
  >,
  contact: Contact | null | undefined,
  format: InvoicePrintFormat,
  language: 'en' | 'ur' = 'en',
  options?: PrepareInvoicePrintOptions,
): InvoicePrintData {
  const isUrdu = language === 'ur';
  const ret = options?.returnEvent;
  const openPaisa = getDocumentOpenPaisa(doc);
  const returnCreditPaisa = doc.returns.reduce((acc, r) => acc + r.totalPaisa, 0);
  const refundedPaisa = doc.returns.reduce((acc, r) => acc + r.refundPaisa, 0);

  const partyName = contact
    ? isUrdu && contact.nameUr
      ? contact.nameUr
      : contact.name
    : doc.printName || (isUrdu ? 'کاؤنٹر فروخت' : 'Counter Sale');

  const partyAddress = contact?.address ?? '';

  const resolveAccountName = (code: string): string => {
    if (!code) return '';
    if (options?.paymentAccountName) return options.paymentAccountName;
    const found = options?.accounts?.find((a) => a.code === code);
    return found ? found.name : code;
  };

  if (ret) {
    const docType: InvoiceDocumentType =
      doc.kind === 'sale' ? 'sale_return' : 'purchase_return';
    const returnLines = ret.lines.map((rl) => {
      const origLine = doc.lines[rl.lineIndex] ?? doc.lines.find((l) => l.productId === rl.productId);
      return {
        name:
          isUrdu && origLine?.productNameUr
            ? origLine.productNameUr
            : origLine?.productName ?? rl.productName,
        unit: rl.entryUnit,
        paidQty: rl.returnedEntryQty,
        bonusQty: '0',
        rate: origLine?.ratePerEnteredUnit ?? '0',
        lineDiscountPct: origLine?.lineDiscountPct ?? '0',
        discountPaisa: 0,
        billDiscountAllocatedPaisa: 0,
        chargesAllocatedPaisa: 0,
        totalPaisa: rl.totalPaisa,
      };
    });

    const prevBal = options?.previousBalancePaisa ?? ret.previousBalancePaisa ?? 0;
    const creditAdj = Math.max(0, ret.totalPaisa - ret.refundPaisa);
    const outBal = Math.max(0, prevBal - creditAdj);
    const acctCode =
      ret.refundMode === 'account' && ret.refundPaisa > 0
        ? ret.refundAccountCode ?? doc.paymentAccountCode
        : '';

    return {
      format,
      docType,
      docId: doc.id,
      ref: ret.returnRef,
      originalRef: doc.ref,
      returnReason: ret.reason,
      returnDisposition: ret.disposition,
      kind: doc.kind,
      saleType: doc.saleType,
      date: ret.returnDate,
      businessName: isUrdu && settings.businessNameUr ? settings.businessNameUr : settings.businessName,
      businessAddress: isUrdu && settings.addressUr ? settings.addressUr : settings.address,
      businessPhone: settings.phone,
      businessEmail: settings.email,
      logoDataUrl: settings.logoDataUrl,
      partyTitle: doc.kind === 'sale' ? 'Bill To' : 'Supplier',
      partyName,
      partyPhone: contact?.phone ?? '',
      partyAddress,
      supplierRef: doc.supplierRef,
      supplierPurchaseRef: doc.supplierPurchaseRef,
      statusLabel: 'Returned',
      paymentAccountCode: acctCode,
      paymentAccountName: resolveAccountName(acctCode),
      lines: returnLines,
      itemCount: returnLines.length,
      unitSummaries: groupUnitQuantities(returnLines),
      grossPaisa: ret.totalPaisa,
      itemDiscountPaisa: 0,
      billDiscountPct: '0.00',
      billDiscountPaisa: 0,
      totalDiscountPaisa: 0,
      chargesPaisa: 0,
      totalPaisa: ret.totalPaisa,
      paidPaisa: ret.refundPaisa,
      tenderPaisa: ret.refundPaisa,
      changePaisa: 0,
      previousBalancePaisa: prevBal,
      outstandingBalancePaisa: outBal,
      returnCreditPaisa: ret.totalPaisa,
      refundedPaisa: ret.refundPaisa,
      returnCreditAdjustedPaisa: creditAdj,
      offsetPaisa: 0,
      openPaisa: outBal,
      note: ret.reason || doc.note,
    };
  }

  const docType: InvoiceDocumentType =
    doc.kind === 'purchase'
      ? 'purchase'
      : doc.paidPaisa >= doc.totalPaisa && openPaisa <= 0
        ? 'paid_sale'
        : 'credit_sale';

  const statusLabel = doc.returned
    ? 'Returned'
    : openPaisa <= 0
      ? 'Paid'
      : doc.paidPaisa > 0 || doc.offsetPaisa > 0
        ? 'Partial'
        : 'Credit';

  const lines = doc.lines.map((l) => ({
    name: isUrdu && l.productNameUr ? l.productNameUr : l.productName,
    unit: l.entryUnit,
    paidQty: l.paidEntryQty,
    bonusQty: l.bonusEntryQty,
    rate: l.ratePerEnteredUnit,
    lineDiscountPct: l.lineDiscountPct ?? '0',
    discountPaisa: l.lineDiscountPaisa,
    billDiscountAllocatedPaisa: l.billDiscountAllocatedPaisa,
    chargesAllocatedPaisa: l.chargesAllocatedPaisa,
    totalPaisa: l.totalPaisa,
  }));

  const tenderPaisa = doc.tenderPaisa ?? doc.paidPaisa;
  // Never classify an unpaid amount as change returned: change applies only when tendered > total and bill is settled.
  const changePaisa =
    doc.kind === 'sale' && doc.paidPaisa >= doc.totalPaisa && tenderPaisa > doc.totalPaisa
      ? doc.changePaisa ?? Math.max(0, tenderPaisa - doc.totalPaisa)
      : 0;

  const prevBal = options?.previousBalancePaisa ?? doc.previousBalancePaisa ?? 0;
  const historicalDocDue = Math.max(0, doc.totalPaisa - doc.paidPaisa - doc.offsetPaisa - returnCreditPaisa);
  const outBal = Math.max(0, prevBal + historicalDocDue);
  const acctCode = doc.paidPaisa > 0 ? doc.paymentAccountCode : '';

  return {
    format,
    docType,
    docId: doc.id,
    ref: doc.ref,
    kind: doc.kind,
    saleType: doc.saleType,
    date: doc.date,
    businessName: isUrdu && settings.businessNameUr ? settings.businessNameUr : settings.businessName,
    businessAddress: isUrdu && settings.addressUr ? settings.addressUr : settings.address,
    businessPhone: settings.phone,
    businessEmail: settings.email,
    logoDataUrl: settings.logoDataUrl,
    partyTitle: doc.kind === 'sale' ? 'Bill To' : 'Supplier',
    partyName,
    partyPhone: contact?.phone ?? '',
    partyAddress,
    supplierRef: doc.supplierRef,
    supplierPurchaseRef: doc.supplierPurchaseRef,
    statusLabel,
    paymentAccountCode: acctCode,
    paymentAccountName: resolveAccountName(acctCode),
    lines,
    itemCount: lines.length,
    unitSummaries: groupUnitQuantities(lines),
    grossPaisa: doc.grossPaisa,
    itemDiscountPaisa: doc.itemDiscountPaisa,
    billDiscountPct: doc.billDiscountPct,
    billDiscountPaisa: doc.billDiscountPaisa,
    totalDiscountPaisa: doc.itemDiscountPaisa + doc.billDiscountPaisa,
    chargesPaisa: doc.chargesPaisa,
    chargesReason: doc.chargesReason,
    totalPaisa: doc.totalPaisa,
    paidPaisa: doc.paidPaisa,
    tenderPaisa,
    changePaisa,
    previousBalancePaisa: prevBal,
    outstandingBalancePaisa: outBal,
    returnCreditPaisa,
    refundedPaisa,
    returnCreditAdjustedPaisa: 0,
    offsetPaisa: doc.offsetPaisa,
    openPaisa,
    note: doc.note,
  };
}
