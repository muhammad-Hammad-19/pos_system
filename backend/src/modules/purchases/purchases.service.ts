import Decimal from 'decimal.js';
import {
  conflictError,
  forbiddenError,
  notFoundError,
  validationError,
} from '../../common/errors/AppError';
import {
  fromDbPaisa,
  isValidEntryQty,
  qtyRound,
  roundMoney,
  toDbPaisa,
  toMinorUnits,
} from '../../common/precision/money';
import {
  allocateNextSequence,
  assertOpenBusinessDate,
  createPostedJournalEntry,
  executeIdempotentCommand,
  type PrismaTx,
} from '../../common/transactions/transactionManager';
import { prisma } from '../../lib/prisma';
import {
  computeTradeBillTotals,
  convertEntryToBaseQty,
  formatSupplierPurchaseRef,
  isRouteAllowed,
  postPurchaseReturnSchema,
  postPurchaseSchema,
  type PostPurchaseInput,
  type PostPurchaseReturnInput,
  type ReturnEvent,
  type ReturnLine,
  type SupplierPurchaseReferenceEntry,
  type SupplierPurchaseReferencesPayload,
  type TradeDocument,
  type TradeDocumentLine,
} from '../../shared';
import type { AuthenticatedActor } from '../../types/express';
import { getPostedAccountBalancesMap } from '../accounts/accounts.service';
import { recordAudit } from '../audit/audit.service';
import { consumeSpecificFifoLayer } from '../inventory/fifo.service';
import { getUnitSettings } from '../units/units.service';

function parsePackRatios(jsonStr: string): Record<string, number> {
  try {
    const parsed = JSON.parse(jsonStr);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, number>;
    }
  } catch {
    // fallback
  }
  return {};
}

function toTradeDocumentDto(row: {
  id: string;
  ref: string;
  kind: string;
  saleType: string | null;
  printName: string | null;
  isOpening: boolean;
  isOtherIncome: boolean;
  contactId: string | null;
  supplierRef: string | null;
  supplierPurchaseRef: string | null;
  businessDate: string;
  paymentAccountCode: string | null;
  note: string;
  billDiscountPct: string;
  billDiscountPaisa: bigint;
  chargesPaisa: bigint;
  chargesReason: string | null;
  currentRevision: number;
  grossPaisa: bigint;
  itemDiscountPaisa: bigint;
  netPaisa: bigint;
  totalPaisa: bigint;
  paidPaisa: bigint;
  tenderPaisa: bigint;
  changePaisa: bigint;
  previousBalancePaisa: bigint;
  costPaisa: bigint;
  offsetPaisa: bigint;
  returned: boolean;
  actorName: string;
  createdAt: Date;
  lines: Array<{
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
    grossPaisa: bigint;
    lineDiscountPct: string;
    lineDiscountPaisa: bigint;
    billDiscountAllocatedPaisa: bigint;
    chargesAllocatedPaisa: bigint;
    netPaisa: bigint;
    totalPaisa: bigint;
    costPaisa: bigint | null;
  }>;
  returns: Array<{
    id: string;
    returnRef: string;
    returnDate: string;
    reason: string;
    totalPaisa: bigint;
    costPaisa: bigint;
    variancePaisa: bigint;
    refundPaisa: bigint;
    refundMode: string;
    refundAccountCode: string | null;
    previousBalancePaisa: bigint;
    createdAt: Date;
    lines: Array<{
      lineIndex: number;
      productId: string;
      productName: string;
      entryUnit: string;
      returnedEntryQty: string;
      returnedBaseQty: string;
      totalPaisa: bigint;
      costPaisa: bigint;
      disposition: string | null;
    }>;
  }>;
}): TradeDocument {
  return {
    id: row.id,
    ref: row.ref,
    kind: row.kind as TradeDocument['kind'],
    saleType: (row.saleType as TradeDocument['saleType']) ?? undefined,
    printName: row.printName ?? undefined,
    isOpening: row.isOpening,
    isOtherIncome: row.isOtherIncome,
    contactId: row.contactId ?? '',
    supplierRef: row.supplierRef ?? undefined,
    supplierPurchaseRef: row.supplierPurchaseRef ?? undefined,
    date: row.businessDate,
    paymentAccountCode: row.paymentAccountCode ?? '',
    note: row.note,
    billDiscountPct: row.billDiscountPct,
    billDiscountPaisa: fromDbPaisa(row.billDiscountPaisa, 'TradeDocument.billDiscountPaisa'),
    chargesPaisa: fromDbPaisa(row.chargesPaisa, 'TradeDocument.chargesPaisa'),
    chargesReason: row.chargesReason ?? undefined,
    currentRevision: row.currentRevision ?? 1,
    grossPaisa: fromDbPaisa(row.grossPaisa, 'TradeDocument.grossPaisa'),
    itemDiscountPaisa: fromDbPaisa(row.itemDiscountPaisa, 'TradeDocument.itemDiscountPaisa'),
    netPaisa: fromDbPaisa(row.netPaisa, 'TradeDocument.netPaisa'),
    totalPaisa: fromDbPaisa(row.totalPaisa, 'TradeDocument.totalPaisa'),
    paidPaisa: fromDbPaisa(row.paidPaisa, 'TradeDocument.paidPaisa'),
    tenderPaisa: fromDbPaisa(row.tenderPaisa, 'TradeDocument.tenderPaisa'),
    changePaisa: fromDbPaisa(row.changePaisa, 'TradeDocument.changePaisa'),
    previousBalancePaisa: fromDbPaisa(row.previousBalancePaisa, 'TradeDocument.previousBalancePaisa'),
    costPaisa: fromDbPaisa(row.costPaisa, 'TradeDocument.costPaisa'),
    offsetPaisa: fromDbPaisa(row.offsetPaisa, 'TradeDocument.offsetPaisa'),
    returned: row.returned,
    actorName: row.actorName,
    createdAt: row.createdAt.toISOString(),
    lines: row.lines.map(
      (l): TradeDocumentLine => ({
        id: l.id,
        productId: l.productId,
        productName: l.productName,
        productNameUr: l.productNameUr,
        stockUnit: l.stockUnit,
        entryUnit: l.entryUnit,
        paidEntryQty: l.paidEntryQty,
        bonusEntryQty: l.bonusEntryQty,
        totalEntryQty: l.totalEntryQty,
        basePaidQty: l.basePaidQty,
        baseBonusQty: l.baseBonusQty,
        baseTotalQty: l.baseTotalQty,
        stockFactor: l.stockFactor,
        ratePerEnteredUnit: l.ratePerEnteredUnit,
        grossPaisa: fromDbPaisa(l.grossPaisa, 'TradeDocumentLine.grossPaisa'),
        lineDiscountPct: l.lineDiscountPct,
        lineDiscountPaisa: fromDbPaisa(l.lineDiscountPaisa, 'TradeDocumentLine.lineDiscountPaisa'),
        billDiscountAllocatedPaisa: fromDbPaisa(
          l.billDiscountAllocatedPaisa,
          'TradeDocumentLine.billDiscountAllocatedPaisa',
        ),
        chargesAllocatedPaisa: fromDbPaisa(
          l.chargesAllocatedPaisa,
          'TradeDocumentLine.chargesAllocatedPaisa',
        ),
        netPaisa: fromDbPaisa(l.netPaisa, 'TradeDocumentLine.netPaisa'),
        totalPaisa: fromDbPaisa(l.totalPaisa, 'TradeDocumentLine.totalPaisa'),
        costPaisa: l.costPaisa !== null ? fromDbPaisa(l.costPaisa, 'TradeDocumentLine.costPaisa') : undefined,
      }),
    ),
    returns: row.returns.map(
      (r): ReturnEvent => ({
        id: r.id,
        returnRef: r.returnRef,
        returnDate: r.returnDate,
        reason: r.reason,
        totalPaisa: fromDbPaisa(r.totalPaisa, 'ReturnEvent.totalPaisa'),
        costPaisa: fromDbPaisa(r.costPaisa, 'ReturnEvent.costPaisa'),
        variancePaisa: fromDbPaisa(r.variancePaisa, 'ReturnEvent.variancePaisa'),
        refundPaisa: fromDbPaisa(r.refundPaisa, 'ReturnEvent.refundPaisa'),
        refundMode: r.refundMode as ReturnEvent['refundMode'],
        refundAccountCode: r.refundAccountCode ?? undefined,
        previousBalancePaisa: fromDbPaisa(
          r.previousBalancePaisa,
          'ReturnEvent.previousBalancePaisa',
        ),
        createdAt: r.createdAt.toISOString(),
        lines: r.lines.map(
          (rl): ReturnLine => ({
            lineIndex: rl.lineIndex,
            productId: rl.productId,
            productName: rl.productName,
            entryUnit: rl.entryUnit,
            returnedEntryQty: rl.returnedEntryQty,
            returnedBaseQty: rl.returnedBaseQty,
            totalPaisa: fromDbPaisa(rl.totalPaisa, 'ReturnLine.totalPaisa'),
            costPaisa: fromDbPaisa(rl.costPaisa, 'ReturnLine.costPaisa'),
            disposition: (rl.disposition as ReturnLine['disposition']) ?? undefined,
          }),
        ),
      }),
    ),
  };
}

function getDocOpenPaisa(doc: {
  totalPaisa: bigint;
  paidPaisa: bigint;
  offsetPaisa: bigint;
  returned: boolean;
  returns: Array<{ totalPaisa: bigint }>;
}): number {
  if (doc.returned) return 0;
  const returnedPaisa = doc.returns.reduce((acc, r) => acc + r.totalPaisa, 0n);
  const open = doc.totalPaisa - doc.paidPaisa - doc.offsetPaisa - returnedPaisa;
  return open > 0n ? fromDbPaisa(open, 'TradeDocument.openPaisa') : 0;
}

async function computeSupplierOpenBalancePaisa(
  tx: PrismaTx | typeof prisma,
  contactId: string,
): Promise<number> {
  const docs = await tx.tradeDocument.findMany({
    where: { contactId, kind: 'purchase', status: 'POSTED' },
    include: { returns: { select: { totalPaisa: true } } },
  });
  return docs.reduce((acc, d) => acc + getDocOpenPaisa(d), 0);
}

export async function getSupplierPurchaseReferences(
  contactId: string,
): Promise<SupplierPurchaseReferencesPayload> {
  const supplier = await prisma.contact.findUnique({ where: { id: contactId } });
  if (!supplier || !supplier.active) {
    throw notFoundError('Active supplier not found');
  }

  const counterKey = `supplier_purchase:${supplier.id}`;
  const counter = await prisma.sequenceCounter.findUnique({ where: { key: counterKey } });
  const nextSeq = (counter?.currentValue ?? 0) + 1;
  const suggestedRef = formatSupplierPurchaseRef(supplier.code, nextSeq);

  const docs = await prisma.tradeDocument.findMany({
    where: { kind: 'purchase', isOpening: false, contactId: supplier.id },
    orderBy: [{ businessDate: 'desc' }, { createdAt: 'desc' }],
  });

  const seen = new Set<string>();
  const previousRefs: SupplierPurchaseReferenceEntry[] = [];
  for (const d of docs) {
    const ext = d.supplierRef?.trim();
    if (ext && !seen.has(ext.toLowerCase())) {
      seen.add(ext.toLowerCase());
      previousRefs.push({
        docId: d.id,
        invoiceRef: d.ref,
        refValue: ext,
        refKind: 'external',
        date: d.businessDate,
        totalPaisa: fromDbPaisa(d.totalPaisa, 'TradeDocument.totalPaisa'),
      });
    }
    const sys = d.supplierPurchaseRef?.trim();
    if (sys && !seen.has(sys.toLowerCase())) {
      seen.add(sys.toLowerCase());
      previousRefs.push({
        docId: d.id,
        invoiceRef: d.ref,
        refValue: sys,
        refKind: 'system',
        date: d.businessDate,
        totalPaisa: fromDbPaisa(d.totalPaisa, 'TradeDocument.totalPaisa'),
      });
    }
  }

  return {
    contactId: supplier.id,
    supplierCode: supplier.code,
    suggestedRef,
    previousRefs,
  };
}

export async function listPurchases(filters?: {
  contactId?: string;
  fromDate?: string;
  toDate?: string;
  search?: string;
  includeOpening?: boolean;
}): Promise<TradeDocument[]> {
  const rows = await prisma.tradeDocument.findMany({
    where: {
      kind: 'purchase',
      ...(filters?.includeOpening ? {} : { isOpening: false }),
      ...(filters?.contactId ? { contactId: filters.contactId } : {}),
      ...(filters?.fromDate || filters?.toDate
        ? {
          businessDate: {
            ...(filters.fromDate ? { gte: filters.fromDate } : {}),
            ...(filters.toDate ? { lte: filters.toDate } : {}),
          },
        }
        : {}),
    },
    include: {
      lines: { orderBy: { lineIndex: 'asc' } },
      returns: {
        include: { lines: { orderBy: { lineIndex: 'asc' } } },
        orderBy: { createdAt: 'desc' },
      },
    },
    orderBy: [{ businessDate: 'desc' }, { createdAt: 'desc' }],
  });

  let dtos = rows.map(toTradeDocumentDto);
  const q = filters?.search?.trim().toLowerCase();
  if (q) {
    dtos = dtos.filter(
      (d) =>
        d.ref.toLowerCase().includes(q) ||
        (d.supplierRef ?? '').toLowerCase().includes(q) ||
        (d.supplierPurchaseRef ?? '').toLowerCase().includes(q) ||
        d.note.toLowerCase().includes(q),
    );
  }
  return dtos;
}

export async function getPurchaseById(id: string): Promise<TradeDocument> {
  const row = await prisma.tradeDocument.findUnique({
    where: { id },
    include: {
      lines: { orderBy: { lineIndex: 'asc' } },
      returns: {
        include: { lines: { orderBy: { lineIndex: 'asc' } } },
        orderBy: { createdAt: 'desc' },
      },
    },
  });
  if (!row || row.kind !== 'purchase') {
    throw notFoundError('Purchase document not found');
  }
  return toTradeDocumentDto(row);
}

export async function postPurchase(
  rawInput: PostPurchaseInput,
  actor: AuthenticatedActor,
  context: { requestId?: string; ipAddress?: string } = {},
): Promise<{ replayed: boolean; statusCode: number; data: TradeDocument }> {
  const input = postPurchaseSchema.parse(rawInput);

  if (input.addOwnCash && !isRouteAllowed(actor, 'purchaseAddOwnCash')) {
    await recordAudit(prisma, {
      actorUserId: actor.userId,
      actorUsername: actor.username,
      actorDisplayName: actor.displayName,
      action: 'AUTHZ_DENIED',
      entityType: 'Route',
      entityId: 'purchaseAddOwnCash',
      outcome: 'DENIED',
      metadata: { reason: 'ADD_OWN_CASH_FORBIDDEN' },
      ipAddress: context.ipAddress ?? null,
      requestId: context.requestId ?? null,
    });
    throw forbiddenError('purchase.ownCashForbidden');
  }

  return executeIdempotentCommand({
    requestId: context.requestId,
    actorUserId: actor.userId,
    operation: 'PURCHASE_POST',
    payload: input,
    statusCode: 201,
    handler: async (tx) => {
      await assertOpenBusinessDate(tx, input.date);

      const supplier = await tx.contact.findUnique({ where: { id: input.contactId } });
      if (!supplier || !supplier.active) {
        throw validationError('Active supplier is required');
      }

      const normalizedSupplierRef = input.supplierRef.trim().toLowerCase();
      if (!input.useAutoSupplierRef && normalizedSupplierRef) {
        const existingDocs = await tx.tradeDocument.findMany({
          where: { contactId: supplier.id, kind: 'purchase', isOpening: false },
          select: { supplierRef: true, supplierPurchaseRef: true },
        });
        const conflict = existingDocs.some(
          (d) =>
            d.supplierRef?.trim().toLowerCase() === normalizedSupplierRef ||
            d.supplierPurchaseRef?.trim().toLowerCase() === normalizedSupplierRef,
        );
        if (conflict) {
          throw conflictError(`Duplicate supplier invoice reference "${input.supplierRef.trim()}"`);
        }
      }

      const payAccount = await tx.chartAccount.findUnique({
        where: { code: input.paymentAccountCode },
      });
      if (!payAccount || !payAccount.isCashBank || !payAccount.active) {
        throw validationError('Valid active Cash/Bank payment account is required');
      }

      const unitSettings = await getUnitSettings(tx);
      const enabledUnits = new Set(unitSettings.enabledUnits);

      const billDiscPct = new Decimal(input.billDiscountPct || '0');
      const chargesDec = new Decimal(input.charges || '0');
      const paidDec = new Decimal(input.paidAmount || '0');
      if (
        !billDiscPct.isFinite() ||
        billDiscPct.lt(0) ||
        billDiscPct.gt(100) ||
        !chargesDec.isFinite() ||
        chargesDec.lt(0) ||
        !paidDec.isFinite() ||
        paidDec.lt(0)
      ) {
        throw validationError('Invalid bill discount, charges, or paid amount');
      }

      interface PreparedLine {
        productId: string;
        productName: string;
        productNameUr: string;
        stockUnit: string;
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
      for (const item of input.items) {
        const product = await tx.product.findUnique({ where: { id: item.productId } });
        if (!product || !product.active) {
          throw notFoundError(`Active product "${item.productId}" not found`);
        }
        if (!enabledUnits.has(item.entryUnit) && item.entryUnit !== product.unit) {
          throw validationError(`Unit "${item.entryUnit}" is not enabled for "${product.name}"`);
        }

        const paidConv = convertEntryToBaseQty(
          product.unit,
          item.paidQty,
          item.entryUnit,
          parsePackRatios(product.packRatiosJson),
        );
        if (!paidConv.ok) {
          throw validationError(paidConv.error);
        }

        const bonusEntryStr = item.bonusQty || '0';
        if (!isValidEntryQty(bonusEntryStr, item.entryUnit, true)) {
          throw validationError(`Invalid bonus quantity precision for "${item.entryUnit}"`);
        }
        const bonusDec = new Decimal(bonusEntryStr);
        const baseBonusDec = qtyRound(bonusDec.mul(paidConv.factor));

        const rateDec = new Decimal(item.ratePerEnteredUnit || '0');
        if (!rateDec.isFinite() || rateDec.lt(0)) {
          throw validationError('Invalid purchase rate');
        }
        if (paidConv.baseQty.gt(0) && rateDec.lte(0)) {
          throw validationError('Purchase rate must be greater than zero for paid quantities');
        }

        const grossPaisa = toMinorUnits(roundMoney(new Decimal(item.paidQty).mul(rateDec)));
        const discPaisa = toMinorUnits(item.discountAmount || '0');
        if (discPaisa < 0 || discPaisa > grossPaisa) {
          throw validationError('Line discount cannot exceed line gross amount');
        }

        preparedLines.push({
          productId: product.id,
          productName: product.name,
          productNameUr: product.nameUr,
          stockUnit: product.unit,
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
        preparedLines.map((l, idx) => ({
          id: `line_${idx}`,
          paidQty: l.paidEntryDec,
          ratePerEnteredUnit: l.rateDec,
          discountPaisa: l.discountPaisa,
        })),
        billDiscPct,
        chargesDec,
      );

      const paidPaisa = toMinorUnits(paidDec);
      if (paidPaisa > totals.invoiceTotalPaisa) {
        throw validationError('Paid amount cannot exceed invoice total');
      }

        const ownCashDec = input.addOwnCash ? new Decimal(input.ownCashAmount || '0') : new Decimal(0);
        if (input.addOwnCash && (!ownCashDec.isFinite() || ownCashDec.lte(0))) {
          throw validationError('Own cash amount must be greater than zero');
        }
        const ownCashPaisa = toMinorUnits(ownCashDec);

        if (paidPaisa > 0 && payAccount.code !== '1000') {
          const balances = await getPostedAccountBalancesMap(tx);
            const bankBal = fromDbPaisa(balances.get(payAccount.code) ?? 0n, 'payAccount.balance');
            if (paidPaisa > bankBal) {
              throw validationError(`Insufficient funds in "${payAccount.code} (${payAccount.name})"`);
            }
          }

          const { ref } = await allocateNextSequence(tx, 'doc', 'PUR', 4);
          let reservedSupplierPurchaseRef: string | null = null;
          if (input.useAutoSupplierRef) {
            const counterKey = `supplier_purchase:${supplier.id}`;
            const existingCounter = await tx.sequenceCounter.findUnique({ where: { key: counterKey } });
            const nextVal = (existingCounter?.currentValue ?? 0) + 1;
            await tx.sequenceCounter.upsert({
              where: { key: counterKey },
              create: { key: counterKey, currentValue: nextVal },
              update: { currentValue: nextVal },
            });
            reservedSupplierPurchaseRef = formatSupplierPurchaseRef(supplier.code, nextVal);
          }

          const previousBalancePaisa = await computeSupplierOpenBalancePaisa(tx, supplier.id);

          const doc = await tx.tradeDocument.create({
            data: {
              ref,
              kind: 'purchase',
              isOpening: false,
              status: 'POSTED',
              contactId: supplier.id,
              supplierRef: input.useAutoSupplierRef ? '' : input.supplierRef.trim(),
              supplierPurchaseRef: reservedSupplierPurchaseRef,
              businessDate: input.date,
              paymentAccountCode: payAccount.code,
              note: input.note,
              billDiscountPct: billDiscPct.toFixed(2),
              billDiscountPaisa: toDbPaisa(totals.billDiscountPaisa, 'billDiscountPaisa'),
              chargesPaisa: toDbPaisa(totals.chargesPaisa, 'chargesPaisa'),
              chargesReason: totals.chargesPaisa > 0 ? input.chargesReason?.trim() || null : null,
              grossPaisa: toDbPaisa(totals.grossTotalPaisa, 'grossTotalPaisa'),
              itemDiscountPaisa: toDbPaisa(totals.itemDiscountTotalPaisa, 'itemDiscountTotalPaisa'),
              netPaisa: toDbPaisa(totals.netGoodsPaisa, 'netGoodsPaisa'),
              totalPaisa: toDbPaisa(totals.invoiceTotalPaisa, 'invoiceTotalPaisa'),
              paidPaisa: toDbPaisa(paidPaisa, 'paidPaisa'),
              previousBalancePaisa: toDbPaisa(previousBalancePaisa, 'previousBalancePaisa'),
              actorUserId: actor.userId,
              actorName: actor.displayName,
            },
          });

          for (let idx = 0; idx < preparedLines.length; idx += 1) {
            const pl = preparedLines[idx]!;
            const comp = totals.lines[idx]!;
            const totalEntryDec = pl.paidEntryDec.plus(pl.bonusEntryDec);
            const baseTotalDec = qtyRound(pl.basePaidDec.plus(pl.baseBonusDec));

            const docLine = await tx.tradeDocumentLine.create({
              data: {
                docId: doc.id,
                lineIndex: idx,
                productId: pl.productId,
                productName: pl.productName,
                productNameUr: pl.productNameUr,
                stockUnit: pl.stockUnit,
                entryUnit: pl.entryUnit,
                paidEntryQty: pl.paidEntryDec.toString(),
                bonusEntryQty: pl.bonusEntryDec.toString(),
                totalEntryQty: totalEntryDec.toString(),
                basePaidQty: pl.basePaidDec.toString(),
                baseBonusQty: pl.baseBonusDec.toString(),
                baseTotalQty: baseTotalDec.toString(),
                stockFactor: pl.factorDec.toString(),
                ratePerEnteredUnit: pl.rateDec.toString(),
                grossPaisa: toDbPaisa(comp.grossPaisa, 'line.grossPaisa'),
                lineDiscountPct: pl.discountPctStr,
                lineDiscountPaisa: toDbPaisa(comp.lineDiscountPaisa, 'line.lineDiscountPaisa'),
                billDiscountAllocatedPaisa: toDbPaisa(
                  comp.billDiscountAllocatedPaisa,
                  'line.billDiscountAllocatedPaisa',
                ),
                chargesAllocatedPaisa: toDbPaisa(
                  comp.chargesAllocatedPaisa,
                  'line.chargesAllocatedPaisa',
                ),
                netPaisa: toDbPaisa(
                  comp.netBeforeBillPaisa - comp.billDiscountAllocatedPaisa,
                  'line.netPaisa',
                ),
                totalPaisa: toDbPaisa(comp.lineTotalPaisa, 'line.totalPaisa'),
              },
            });

            const maxLayer = await tx.fifoLayer.aggregate({
              where: { productId: pl.productId },
              _max: { seq: true },
            });
            await tx.fifoLayer.create({
              data: {
                productId: pl.productId,
                sourceRef: ref,
                sourceDocId: doc.id,
                sourceDocLineId: docLine.id,
                businessDate: input.date,
                seq: (maxLayer._max.seq ?? 0) + 1,
                isFocZeroCost: comp.lineTotalPaisa === 0,
                originalQty: baseTotalDec.toString(),
                remainingQty: baseTotalDec.toString(),
                originalValuePaisa: toDbPaisa(comp.lineTotalPaisa, 'layer.originalValuePaisa'),
                remainingValuePaisa: toDbPaisa(comp.lineTotalPaisa, 'layer.remainingValuePaisa'),
              },
            });

            await tx.inventoryMovement.create({
              data: {
                businessDate: input.date,
                ref,
                productId: pl.productId,
                unit: pl.stockUnit,
                qtyChange: baseTotalDec.toString(),
                costPaisa: toDbPaisa(comp.lineTotalPaisa, 'movement.costPaisa'),
                reason: pl.bonusEntryDec.gt(0)
                  ? `Purchase (+${pl.bonusEntryDec.toString()} ${pl.entryUnit} bonus)`
                  : 'Purchase',
                kind: 'purchase',
                sourceDocId: doc.id,
                sourceDocLineId: docLine.id,
                actorUserId: actor.userId,
                actorName: actor.displayName,
              },
            });

            await tx.product.update({
              where: { id: pl.productId },
              data: { hasActivity: true },
            });
          }

          await tx.contact.update({
            where: { id: supplier.id },
            data: { isSupplier: true, hasActivity: true },
          });

          if (totals.invoiceTotalPaisa > 0) {
            await createPostedJournalEntry(tx, {
              ref,
              businessDate: input.date,
              entryType: 'Purchase',
              description: `Purchase invoice · ${supplier.name}`,
              contactId: supplier.id,
              sourceType: 'TradeDocument',
              sourceId: doc.id,
              actorUserId: actor.userId,
              actorName: actor.displayName,
              lines: [
                {
                  accountCode: '1200',
                  debitPaisa: totals.invoiceTotalPaisa,
                  creditPaisa: 0,
                },
                {
                  accountCode: '2000',
                  debitPaisa: 0,
                  creditPaisa: totals.invoiceTotalPaisa,
                  contactId: supplier.id,
                },
              ],
            });
          }

          if (ownCashPaisa > 0) {
            await createPostedJournalEntry(tx, {
              ref: `${ref}-CAP`,
              businessDate: input.date,
              entryType: 'Capital',
              description: input.ownCashNarration?.trim() || `Owner cash added · ${ref}`,
              contactId: supplier.id,
              sourceType: 'TradeDocument',
              sourceId: doc.id,
              actorUserId: actor.userId,
              actorName: actor.displayName,
              lines: [
                {
                  accountCode: '1000',
                  debitPaisa: ownCashPaisa,
                  creditPaisa: 0,
                },
                {
                  accountCode: '3000',
                  debitPaisa: 0,
                  creditPaisa: ownCashPaisa,
                },
              ],
            });
          }

          if (paidPaisa > 0) {
            const payJournal = await createPostedJournalEntry(tx, {
              ref: `${ref}-PAY`,
              businessDate: input.date,
              entryType: 'Payment',
              description: `Invoice payment · ${supplier.name}`,
              contactId: supplier.id,
              sourceType: 'TradeDocument',
              sourceId: doc.id,
              actorUserId: actor.userId,
              actorName: actor.displayName,
              lines: [
                {
                  accountCode: '2000',
                  debitPaisa: paidPaisa,
                  creditPaisa: 0,
                  contactId: supplier.id,
                },
                {
                  accountCode: payAccount.code,
                  debitPaisa: 0,
                  creditPaisa: paidPaisa,
                },
              ],
            });

            await tx.settlementRecord.create({
              data: {
                businessDate: input.date,
                ref,
                contactId: supplier.id,
                docId: doc.id,
                journalEntryId: payJournal.id,
                kind: 'Payment',
                allocationKind: 'document',
                accountCode: payAccount.code,
                amountPaisa: toDbPaisa(paidPaisa, 'settlement.amountPaisa'),
                actorUserId: actor.userId,
              },
            });
          }

          await recordAudit(tx, {
            actorUserId: actor.userId,
            actorUsername: actor.username,
            actorDisplayName: actor.displayName,
            action: 'PURCHASE_POSTED',
            entityType: 'TradeDocument',
            entityId: doc.id,
            outcome: 'SUCCESS',
            metadata: {
              ref,
              supplierId: supplier.id,
              totalPaisa: totals.invoiceTotalPaisa,
              paidPaisa,
            },
            ipAddress: context.ipAddress,
            requestId: context.requestId,
          });

          const full = await tx.tradeDocument.findUniqueOrThrow({
            where: { id: doc.id },
            include: {
              lines: { orderBy: { lineIndex: 'asc' } },
              returns: {
                include: { lines: { orderBy: { lineIndex: 'asc' } } },
                orderBy: { createdAt: 'desc' },
              },
            },
          });
          return toTradeDocumentDto(full);
        },
      });
}

export async function postPurchaseReturn(
  rawInput: PostPurchaseReturnInput & { date?: string },
  actor: AuthenticatedActor,
  context: { requestId?: string; ipAddress?: string } = {},
): Promise<{ replayed: boolean; statusCode: number; data: ReturnEvent }> {
  const input = postPurchaseReturnSchema.parse(rawInput);

  return executeIdempotentCommand({
    requestId: context.requestId,
    actorUserId: actor.userId,
    operation: 'PURCHASE_RETURN_POST',
    payload: { ...input, date: rawInput.date },
    statusCode: 201,
    handler: async (tx) => {
      const ws = await tx.workspaceConfig.findUnique({ where: { id: 'ws_default' } });
      const returnDate = rawInput.date?.trim() || ws?.businessDate || new Date().toISOString().slice(0, 10);
      await assertOpenBusinessDate(tx, returnDate);

      const doc = await tx.tradeDocument.findUnique({
        where: { id: input.purchaseDocId },
        include: {
          lines: { orderBy: { lineIndex: 'asc' } },
          returns: { include: { lines: { orderBy: { lineIndex: 'asc' } } } },
        },
      });
      if (!doc || doc.kind !== 'purchase' || doc.isOpening) {
        throw notFoundError('Original purchase document not found');
      }
      if (doc.returned || doc.offsetPaisa > 0n) {
        throw conflictError('Purchase document is not eligible for return');
      }

      const preparedReturnLines: Array<{
        lineIndex: number;
        sourceDocLineId: string;
        productId: string;
        productName: string;
        stockUnit: string;
        entryUnit: string;
        returnedEntryQty: string;
        returnedBaseQty: string;
        totalPaisa: number;
        layerId: string;
      }> = [];

      for (const item of input.items) {
        const origLine = doc.lines[item.lineIndex];
        if (!origLine) {
          throw validationError(`Invalid purchase line index ${item.lineIndex}`);
        }
        const retEntryStr = item.returnEntryQty.trim();
        if (!retEntryStr || new Decimal(retEntryStr).lte(0)) continue;

        if (!isValidEntryQty(retEntryStr, origLine.entryUnit, false)) {
          throw validationError(`Invalid return quantity precision for "${origLine.entryUnit}"`);
        }

        const retEntryDec = new Decimal(retEntryStr);
        const prevRetLines = doc.returns.flatMap((r) =>
          r.lines.filter((l) => l.lineIndex === item.lineIndex),
        );
        const prevEntryDec = prevRetLines.reduce(
          (acc, l) => acc.plus(new Decimal(l.returnedEntryQty)),
          new Decimal(0),
        );
        const origTotalEntryDec = new Decimal(origLine.totalEntryQty);
        const remainingEntryDec = origTotalEntryDec.minus(prevEntryDec);

        if (retEntryDec.gt(remainingEntryDec)) {
          throw validationError('Return quantity exceeds remaining returnable quantity');
        }

        const isFinalLineReturn = retEntryDec.eq(remainingEntryDec);
        const factorDec = new Decimal(origLine.stockFactor);
        const retBaseDec = isFinalLineReturn
          ? qtyRound(
            new Decimal(origLine.baseTotalQty).minus(
              prevRetLines.reduce(
                (acc, l) => acc.plus(new Decimal(l.returnedBaseQty)),
                new Decimal(0),
              ),
            ),
          )
          : qtyRound(retEntryDec.mul(factorDec));

        const targetLayer = await tx.fifoLayer.findFirst({
          where: {
            sourceDocId: doc.id,
            sourceDocLineId: origLine.id,
            productId: origLine.productId,
          },
        });

        if (!targetLayer || new Decimal(targetLayer.remainingQty).lt(retBaseDec)) {
          throw conflictError('Stock from this purchase has already been consumed');
        }

        const prevLineTotalPaisa = prevRetLines.reduce(
          (acc, l) => acc + fromDbPaisa(l.totalPaisa, 'ReturnLine.totalPaisa'),
          0,
        );
        const origLineTotalPaisa = fromDbPaisa(origLine.totalPaisa, 'TradeDocumentLine.totalPaisa');
        const lineReturnPaisa = isFinalLineReturn
          ? Math.max(0, origLineTotalPaisa - prevLineTotalPaisa)
          : new Decimal(origLineTotalPaisa)
            .mul(prevEntryDec.plus(retEntryDec))
            .div(origTotalEntryDec)
            .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
            .toNumber() - prevLineTotalPaisa;

        preparedReturnLines.push({
          lineIndex: item.lineIndex,
          sourceDocLineId: origLine.id,
          productId: origLine.productId,
          productName: origLine.productName,
          stockUnit: origLine.stockUnit,
          entryUnit: origLine.entryUnit,
          returnedEntryQty: retEntryDec.toString(),
          returnedBaseQty: retBaseDec.toString(),
          totalPaisa: lineReturnPaisa,
          layerId: targetLayer.id,
        });
      }

      if (preparedReturnLines.length === 0) {
        throw validationError('Enter at least one positive return quantity');
      }

      const returnTotalPaisa = preparedReturnLines.reduce((acc, l) => acc + l.totalPaisa, 0);
      const openBeforePaisa = getDocOpenPaisa(doc);
      const payableReductionPaisa = Math.min(returnTotalPaisa, openBeforePaisa);
      const excessPaisa = Math.max(0, returnTotalPaisa - payableReductionPaisa);

      let refundAccountCode: string | null = null;
      if (excessPaisa > 0 && input.refundMode === 'account') {
        const acc = input.refundAccountCode
          ? await tx.chartAccount.findUnique({ where: { code: input.refundAccountCode } })
          : null;
        if (!acc || !acc.isCashBank || !acc.active) {
          throw validationError('Valid active Cash/Bank refund account is required');
        }
        refundAccountCode = acc.code;
      }

      const { ref } = await allocateNextSequence(tx, 'return', 'RET', 4);
      const previousBalancePaisa = doc.contactId
        ? await computeSupplierOpenBalancePaisa(tx, doc.contactId)
        : 0;

      const returnEvent = await tx.returnEvent.create({
        data: {
          sourceDocId: doc.id,
          returnKind: 'purchase_return',
          returnRef: ref,
          returnDate,
          reason: input.reason,
          totalPaisa: toDbPaisa(returnTotalPaisa, 'ReturnEvent.totalPaisa'),
          costPaisa: 0n,
          variancePaisa: 0n,
          refundPaisa: toDbPaisa(
            excessPaisa > 0 && input.refundMode === 'account' ? excessPaisa : 0,
            'ReturnEvent.refundPaisa',
          ),
          refundMode: input.refundMode,
          refundAccountCode,
          previousBalancePaisa: toDbPaisa(previousBalancePaisa, 'ReturnEvent.previousBalancePaisa'),
          actorUserId: actor.userId,
          actorName: actor.displayName,
        },
      });

      let totalCostPaisa = 0;
      const finalReturnLines: ReturnLine[] = [];

      for (const rl of preparedReturnLines) {
        const movement = await tx.inventoryMovement.create({
          data: {
            businessDate: returnDate,
            ref,
            productId: rl.productId,
            unit: rl.stockUnit,
            qtyChange: new Decimal(rl.returnedBaseQty).neg().toString(),
            costPaisa: 0n,
            reason: `Purchase return · ${input.reason}`,
            kind: 'purchase_return',
            sourceDocId: doc.id,
            returnEventId: returnEvent.id,
            actorUserId: actor.userId,
            actorName: actor.displayName,
          },
        });

        const consumed = await consumeSpecificFifoLayer(tx, {
          layerId: rl.layerId,
          qtyDecimal: new Decimal(rl.returnedBaseQty),
          movementId: movement.id,
        });

        await tx.inventoryMovement.update({
          where: { id: movement.id },
          data: { costPaisa: toDbPaisa(consumed.costPaisa, 'InventoryMovement.costPaisa') },
        });

        totalCostPaisa += consumed.costPaisa;

        await tx.returnLine.create({
          data: {
            returnEventId: returnEvent.id,
            sourceDocLineId: rl.sourceDocLineId,
            lineIndex: rl.lineIndex,
            productId: rl.productId,
            productName: rl.productName,
            entryUnit: rl.entryUnit,
            returnedEntryQty: rl.returnedEntryQty,
            returnedBaseQty: rl.returnedBaseQty,
            totalPaisa: toDbPaisa(rl.totalPaisa, 'ReturnLine.totalPaisa'),
            costPaisa: toDbPaisa(consumed.costPaisa, 'ReturnLine.costPaisa'),
          },
        });

        finalReturnLines.push({
          lineIndex: rl.lineIndex,
          productId: rl.productId,
          productName: rl.productName,
          entryUnit: rl.entryUnit,
          returnedEntryQty: rl.returnedEntryQty,
          returnedBaseQty: rl.returnedBaseQty,
          totalPaisa: rl.totalPaisa,
          costPaisa: consumed.costPaisa,
        });
      }

      const variancePaisa = totalCostPaisa - returnTotalPaisa;
      await tx.returnEvent.update({
        where: { id: returnEvent.id },
        data: {
          costPaisa: toDbPaisa(totalCostPaisa, 'ReturnEvent.costPaisa'),
          variancePaisa: toDbPaisa(variancePaisa, 'ReturnEvent.variancePaisa'),
        },
      });

      const allReturned = doc.lines.every((line, idx) => {
        const prevQty = doc.returns
          .flatMap((r) => r.lines)
          .filter((l) => l.lineIndex === idx)
          .reduce((acc, l) => acc.plus(new Decimal(l.returnedEntryQty)), new Decimal(0));
        const curQty = preparedReturnLines
          .filter((l) => l.lineIndex === idx)
          .reduce((acc, l) => acc.plus(new Decimal(l.returnedEntryQty)), new Decimal(0));
        return prevQty.plus(curQty).eq(new Decimal(line.totalEntryQty));
      });

      if (allReturned) {
        await tx.tradeDocument.update({
          where: { id: doc.id },
          data: { returned: true },
        });
      }

      const debitNoteLines: Array<{
        accountCode: string;
        debitPaisa: number;
        creditPaisa: number;
        contactId?: string | null;
      }> = [];
      if (payableReductionPaisa > 0) {
        debitNoteLines.push({
          accountCode: '2000',
          debitPaisa: payableReductionPaisa,
          creditPaisa: 0,
          contactId: doc.contactId,
        });
      }
      if (excessPaisa > 0) {
        debitNoteLines.push({
          accountCode: '1110',
          debitPaisa: excessPaisa,
          creditPaisa: 0,
          contactId: doc.contactId,
        });
      }
      if (totalCostPaisa > 0) {
        debitNoteLines.push({
          accountCode: '1200',
          debitPaisa: 0,
          creditPaisa: totalCostPaisa,
        });
      }
      if (variancePaisa > 0) {
        debitNoteLines.push({ accountCode: '6020', debitPaisa: variancePaisa, creditPaisa: 0 });
      } else if (variancePaisa < 0) {
        debitNoteLines.push({ accountCode: '6020', debitPaisa: 0, creditPaisa: -variancePaisa });
      }

      if (debitNoteLines.length > 0) {
        await createPostedJournalEntry(tx, {
          ref,
          businessDate: returnDate,
          entryType: 'Debit note',
          description: `Purchase return · ${doc.ref}`,
          contactId: doc.contactId,
          sourceType: 'ReturnEvent',
          sourceId: returnEvent.id,
          actorUserId: actor.userId,
          actorName: actor.displayName,
          lines: debitNoteLines,
        });
      }

      if (excessPaisa > 0 && input.refundMode === 'account' && refundAccountCode) {
        const refundJournal = await createPostedJournalEntry(tx, {
          ref: `${ref}-RFD`,
          businessDate: returnDate,
          entryType: 'Refund',
          description: `Supplier return refund · ${doc.ref}`,
          contactId: doc.contactId,
          sourceType: 'ReturnEvent',
          sourceId: returnEvent.id,
          actorUserId: actor.userId,
          actorName: actor.displayName,
          lines: [
            { accountCode: refundAccountCode, debitPaisa: excessPaisa, creditPaisa: 0 },
            {
              accountCode: '1110',
              debitPaisa: 0,
              creditPaisa: excessPaisa,
              contactId: doc.contactId,
            },
          ],
        });

        await tx.settlementRecord.create({
          data: {
            businessDate: returnDate,
            ref,
            contactId: doc.contactId,
            docId: doc.id,
            journalEntryId: refundJournal.id,
            kind: 'Refund received',
            allocationKind: 'document',
            accountCode: refundAccountCode,
            amountPaisa: toDbPaisa(excessPaisa, 'settlement.amountPaisa'),
            actorUserId: actor.userId,
          },
        });
      }

      await recordAudit(tx, {
        actorUserId: actor.userId,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        action: 'PURCHASE_RETURN_POSTED',
        entityType: 'ReturnEvent',
        entityId: returnEvent.id,
        outcome: 'SUCCESS',
        metadata: {
          ref,
          purchaseDocId: doc.id,
          returnTotalPaisa,
          totalCostPaisa,
          payableReductionPaisa,
          excessPaisa,
        },
        ipAddress: context.ipAddress,
        requestId: context.requestId,
      });

      return {
        id: returnEvent.id,
        returnRef: returnEvent.returnRef,
        returnDate: returnEvent.returnDate,
        reason: returnEvent.reason,
        totalPaisa: returnTotalPaisa,
        costPaisa: totalCostPaisa,
        variancePaisa,
        refundPaisa: excessPaisa > 0 && input.refundMode === 'account' ? excessPaisa : 0,
        refundMode: returnEvent.refundMode as ReturnEvent['refundMode'],
        refundAccountCode: refundAccountCode ?? undefined,
        previousBalancePaisa,
        lines: finalReturnLines,
        createdAt: returnEvent.createdAt.toISOString(),
      };
    },
  });
}
