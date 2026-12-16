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
  normalizePakistaniPhone,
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
  distributeByLargestRemainder,
  isRouteAllowed,
  postSaleReturnSchema,
  postSaleSchema,
  type PostSaleInput,
  type PostSaleReturnInput,
  type ReturnEvent,
  type ReturnLine,
  type TradeDocument,
  type TradeDocumentLine,
} from '../../shared';
import type { AuthenticatedActor } from '../../types/express';
import { getPostedAccountBalancesMap } from '../accounts/accounts.service';
import { recordAudit } from '../audit/audit.service';
import { consumeFifoLayers } from '../inventory/fifo.service';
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
        costPaisa:
          l.costPaisa !== null ? fromDbPaisa(l.costPaisa, 'TradeDocumentLine.costPaisa') : undefined,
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

async function computeCustomerOpenBalancePaisa(
  tx: PrismaTx | typeof prisma,
  contactId: string,
): Promise<number> {
  const docs = await tx.tradeDocument.findMany({
    where: { contactId, kind: 'sale', status: 'POSTED' },
    include: { returns: { select: { totalPaisa: true } } },
  });
  return docs.reduce((acc, d) => acc + getDocOpenPaisa(d), 0);
}

/**
 * Last entered selling rate and unit per product, taken from the most recent
 * non-returned sale invoice (openings excluded). Used to pre-fill the sale entry grid.
 */
export async function getLastSoldRates(): Promise<Record<string, { rate: string; unit: string }>> {
  const docs = await prisma.tradeDocument.findMany({
    where: { kind: 'sale', isOpening: false, returned: false },
    orderBy: [{ businessDate: 'asc' }, { createdAt: 'asc' }],
    select: {
      lines: {
        orderBy: { lineIndex: 'asc' },
        select: { productId: true, ratePerEnteredUnit: true, entryUnit: true },
      },
    },
  });
  const rates: Record<string, { rate: string; unit: string }> = {};
  for (const doc of docs) {
    for (const line of doc.lines) {
      rates[line.productId] = { rate: line.ratePerEnteredUnit, unit: line.entryUnit };
    }
  }
  return rates;
}

export async function listSales(filters?: {
  contactId?: string;
  saleType?: 'retail' | 'wholesale';
  fromDate?: string;
  toDate?: string;
  search?: string;
  includeOpening?: boolean;
}): Promise<TradeDocument[]> {
  const rows = await prisma.tradeDocument.findMany({
    where: {
      kind: 'sale',
      ...(filters?.includeOpening ? {} : { isOpening: false }),
      ...(filters?.contactId ? { contactId: filters.contactId } : {}),
      // Stored values are the domain literals 'Retail' / 'Wholesale'.
      ...(filters?.saleType
        ? { saleType: filters.saleType === 'retail' ? 'Retail' : 'Wholesale' }
        : {}),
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
        (d.printName ?? '').toLowerCase().includes(q) ||
        d.note.toLowerCase().includes(q),
    );
  }
  return dtos;
}

export async function getSaleById(id: string): Promise<TradeDocument> {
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
  if (!row || row.kind !== 'sale') {
    throw notFoundError('Sale document not found');
  }
  return toTradeDocumentDto(row);
}

export async function postSale(
  rawInput: PostSaleInput,
  actor: AuthenticatedActor,
  context: { requestId?: string; ipAddress?: string } = {},
): Promise<{ replayed: boolean; statusCode: number; data: TradeDocument }> {
  const input = postSaleSchema.parse(rawInput);
  const requiredRoute = input.mode === 'cash' ? 'cashSale' : 'creditSale';
  if (!isRouteAllowed(actor, requiredRoute)) {
    await recordAudit(prisma, {
      actorUserId: actor.userId,
      actorUsername: actor.username,
      actorDisplayName: actor.displayName,
      action: 'AUTHZ_DENIED',
      entityType: 'Route',
      entityId: requiredRoute,
      outcome: 'DENIED',
      ipAddress: context.ipAddress,
      requestId: context.requestId ?? undefined,
    });
    throw forbiddenError(`You do not have permission to access ${requiredRoute}`);
  }

  return executeIdempotentCommand({
    requestId: context.requestId,
    actorUserId: actor.userId,
    operation: 'SALE_POST',
    payload: input,
    statusCode: 201,
    handler: async (tx) => {
      await assertOpenBusinessDate(tx, input.date);

      const payAccount = await tx.chartAccount.findUnique({
        where: { code: input.paymentAccountCode },
      });
      if (!payAccount || !payAccount.isCashBank || !payAccount.active) {
        throw validationError('Valid active Cash/Bank payment account is required');
      }

      let customer = input.contactId
        ? await tx.contact.findUnique({ where: { id: input.contactId } })
        : null;
      if (input.contactId && (!customer || !customer.active)) {
        throw notFoundError('Active customer not found');
      }

      const hasInlineCustomer = Boolean(
        !customer && (input.inlineCustomerName.trim() || input.inlineCustomerPhone.trim()),
      );
      if (hasInlineCustomer) {
        const inlineName = input.inlineCustomerName.trim();
        const normPhone = normalizePakistaniPhone(input.inlineCustomerPhone);
        if (!inlineName || !/^03\d{9}$/.test(normPhone)) {
          throw validationError('Valid inline customer name and Pakistani mobile (03XXXXXXXXX) are required');
        }
        const existingByPhone = await tx.contact.findFirst({
          where: { normalizedPhone: normPhone },
        });
        if (existingByPhone) {
          throw conflictError('A contact with this phone number already exists; select it directly');
        }
      }

      const unitSettings = await getUnitSettings(tx);
      const enabledUnits = new Set(unitSettings.enabledUnits);

      const billDiscPct = new Decimal(input.billDiscountPct || '0');
      const chargesDec = new Decimal(input.charges || '0');
      const tenderDec = new Decimal(input.tenderAmount || '0');
      if (
        !billDiscPct.isFinite() ||
        billDiscPct.lt(0) ||
        billDiscPct.gt(100) ||
        !chargesDec.isFinite() ||
        chargesDec.lt(0) ||
        !tenderDec.isFinite() ||
        tenderDec.lt(0)
      ) {
        throw validationError('Invalid bill discount, charges, or tender amount');
      }

      interface PreparedSaleLine {
        productId: string;
        productName: string;
        productNameUr: string;
        stockUnit: string;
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
      const productInfoById = new Map<string, { name: string; unit: string }>();

      for (const item of input.items) {
        const product = await tx.product.findUnique({ where: { id: item.productId } });
        if (!product || !product.active) {
          throw notFoundError(`Active product "${item.productId}" not found`);
        }
        productInfoById.set(product.id, { name: product.name, unit: product.unit });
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
        const baseTotalDec = qtyRound(paidConv.baseQty.plus(baseBonusDec));

        const rateDec = new Decimal(item.ratePerEnteredUnit || '0');
        if (!rateDec.isFinite() || rateDec.lt(0)) {
          throw validationError('Invalid selling price');
        }

        const grossPaisa = toMinorUnits(roundMoney(new Decimal(item.paidQty).mul(rateDec)));
        const discPaisa = toMinorUnits(item.discountAmount || '0');
        if (discPaisa < 0 || discPaisa > grossPaisa) {
          throw validationError('Line discount cannot exceed line gross amount');
        }

        requestedByProduct.set(
          product.id,
          qtyRound((requestedByProduct.get(product.id) ?? new Decimal(0)).plus(baseTotalDec)),
        );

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
          baseTotalDec,
          factorDec: paidConv.factor,
          rateDec,
          discountPctStr: new Decimal(item.discountPct || '0').toFixed(2),
          discountPaisa: discPaisa,
        });
      }

      for (const [productId, reqQty] of requestedByProduct.entries()) {
        const layers = await tx.fifoLayer.findMany({
          where: { productId },
          select: { remainingQty: true },
        });
        const avail = layers.reduce(
          (acc, l) => acc.plus(new Decimal(l.remainingQty)),
          new Decimal(0),
        );
        const availRounded = qtyRound(avail);
        if (availRounded.lt(reqQty)) {
          const info = productInfoById.get(productId);
          const shortage = qtyRound(reqQty.minus(availRounded));
          const pName = info?.name ?? productId;
          const unitLabel = info?.unit ? ` ${info.unit}` : '';
          throw conflictError(
            `Insufficient stock for ${pName}. Available: ${availRounded.toString()}${unitLabel} | Requested: ${reqQty.toString()}${unitLabel} (Short by ${shortage.toString()}${unitLabel})`,
          );
        }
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

      const tenderPaisa = toMinorUnits(tenderDec);
      let paidPaisa: number;
      let changePaisa: number;

      if (input.mode === 'cash') {
        if (tenderPaisa < totals.invoiceTotalPaisa) {
          throw validationError('Paid sale requires full payment');
        }
        if (payAccount.code !== '1000' && tenderPaisa > totals.invoiceTotalPaisa) {
          throw validationError('Non-cash payment accounts require exact tender amount');
        }
        paidPaisa = totals.invoiceTotalPaisa;
        changePaisa = Math.max(0, tenderPaisa - paidPaisa);
      } else {
        if (!customer && !hasInlineCustomer) {
          throw validationError('Customer is required for credit sale');
        }
        if (tenderPaisa >= totals.invoiceTotalPaisa && totals.invoiceTotalPaisa > 0) {
          throw validationError('Credit sale must leave an unpaid balance due');
        }
        paidPaisa = Math.min(tenderPaisa, totals.invoiceTotalPaisa);
        changePaisa = 0;
      }

      if (!customer && hasInlineCustomer) {
        const { ref: contactCode } = await allocateNextSequence(tx, 'contact', 'C', 3);
        const normPhone = normalizePakistaniPhone(input.inlineCustomerPhone);
        customer = await tx.contact.create({
          data: {
            code: contactCode,
            name: input.inlineCustomerName.trim(),
            nameUr: '',
            phone: input.inlineCustomerPhone.trim(),
            normalizedPhone: normPhone,
            address: '',
            email: '',
            isCustomer: true,
            isSupplier: false,
            active: true,
            hasActivity: true,
            createdByUserId: actor.userId,
          },
        });
      }

      const { ref } = await allocateNextSequence(tx, 'doc', 'INV', 4);
      const previousBalancePaisa = customer
        ? await computeCustomerOpenBalancePaisa(tx, customer.id)
        : 0;

      const doc = await tx.tradeDocument.create({
        data: {
          ref,
          kind: 'sale',
          saleType: input.saleType,
          printName: input.printName.trim() || null,
          isOpening: false,
          status: 'POSTED',
          contactId: customer?.id ?? null,
          businessDate: input.date,
          paymentAccountCode: payAccount.code,
          note: input.note,
          billDiscountPct: billDiscPct.toFixed(2),
          billDiscountPaisa: toDbPaisa(totals.billDiscountPaisa, 'billDiscountPaisa'),
          chargesPaisa: toDbPaisa(totals.chargesPaisa, 'chargesPaisa'),
          chargesReason: totals.chargesPaisa > 0 ? input.chargesReason?.trim() || null : null,
          grossPaisa: toDbPaisa(totals.grossTotalPaisa, 'grossPaisa'),
          itemDiscountPaisa: toDbPaisa(totals.itemDiscountTotalPaisa, 'itemDiscountPaisa'),
          netPaisa: toDbPaisa(totals.netGoodsPaisa, 'netPaisa'),
          totalPaisa: toDbPaisa(totals.invoiceTotalPaisa, 'totalPaisa'),
          paidPaisa: toDbPaisa(paidPaisa, 'paidPaisa'),
          tenderPaisa: toDbPaisa(tenderPaisa, 'tenderPaisa'),
          changePaisa: toDbPaisa(changePaisa, 'changePaisa'),
          previousBalancePaisa: toDbPaisa(previousBalancePaisa, 'previousBalancePaisa'),
          costPaisa: 0n,
          actorUserId: actor.userId,
          actorName: actor.displayName,
        },
      });

      let totalCostPaisa = 0;

      for (let idx = 0; idx < preparedLines.length; idx += 1) {
        const pl = preparedLines[idx]!;
        const comp = totals.lines[idx]!;
        const totalEntryDec = pl.paidEntryDec.plus(pl.bonusEntryDec);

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
            baseTotalQty: pl.baseTotalDec.toString(),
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
            costPaisa: 0n,
          },
        });

        const movement = await tx.inventoryMovement.create({
          data: {
            businessDate: input.date,
            ref,
            productId: pl.productId,
            unit: pl.stockUnit,
            qtyChange: pl.baseTotalDec.neg().toString(),
            costPaisa: 0n,
            reason: pl.bonusEntryDec.gt(0)
              ? `Sale (+${pl.bonusEntryDec.toString()} ${pl.entryUnit} bonus)`
              : 'Sale',
            kind: 'sale',
            sourceDocId: doc.id,
            sourceDocLineId: docLine.id,
            actorUserId: actor.userId,
            actorName: actor.displayName,
          },
        });

        const consumed = await consumeFifoLayers(tx, {
          productId: pl.productId,
          qtyDecimal: pl.baseTotalDec,
          movementId: movement.id,
        });

        totalCostPaisa += consumed.totalCostPaisa;

        await tx.inventoryMovement.update({
          where: { id: movement.id },
          data: { costPaisa: toDbPaisa(consumed.totalCostPaisa, 'movement.costPaisa') },
        });
        await tx.tradeDocumentLine.update({
          where: { id: docLine.id },
          data: { costPaisa: toDbPaisa(consumed.totalCostPaisa, 'line.costPaisa') },
        });
        await tx.product.update({
          where: { id: pl.productId },
          data: { hasActivity: true },
        });
      }

      await tx.tradeDocument.update({
        where: { id: doc.id },
        data: { costPaisa: toDbPaisa(totalCostPaisa, 'doc.costPaisa') },
      });

      if (customer) {
        await tx.contact.update({
          where: { id: customer.id },
          data: { isCustomer: true, hasActivity: true },
        });
      }

      const revenueAccountCode = input.saleType === 'Wholesale' ? '4010' : '4000';
      const customerName = customer?.name || input.printName.trim() || 'Walk-in Customer';

      if (totals.invoiceTotalPaisa > 0) {
        const saleLines: Array<{
          accountCode: string;
          debitPaisa: number;
          creditPaisa: number;
          contactId?: string | null;
        }> = [
          {
            accountCode: '1100',
            debitPaisa: totals.invoiceTotalPaisa,
            creditPaisa: 0,
            contactId: customer?.id ?? null,
          },
        ];
        if (totals.netGoodsPaisa > 0) {
          saleLines.push({
            accountCode: revenueAccountCode,
            debitPaisa: 0,
            creditPaisa: totals.netGoodsPaisa,
          });
        }
        if (totals.chargesPaisa > 0) {
          saleLines.push({
            accountCode: '4100',
            debitPaisa: 0,
            creditPaisa: totals.chargesPaisa,
          });
        }

        await createPostedJournalEntry(tx, {
          ref,
          businessDate: input.date,
          entryType: 'Invoice',
          description: `${input.saleType === 'Wholesale' ? 'Wholesale' : 'Retail'} sale · ${customerName}`,
          contactId: customer?.id ?? null,
          sourceType: 'TradeDocument',
          sourceId: doc.id,
          actorUserId: actor.userId,
          actorName: actor.displayName,
          lines: saleLines,
        });
      }

      if (totalCostPaisa > 0) {
        await createPostedJournalEntry(tx, {
          ref: `${ref}-COGS`,
          businessDate: input.date,
          entryType: 'Invoice',
          description: `Cost of goods sold · ${ref}`,
          contactId: customer?.id ?? null,
          sourceType: 'TradeDocument',
          sourceId: doc.id,
          actorUserId: actor.userId,
          actorName: actor.displayName,
          lines: [
            { accountCode: '5000', debitPaisa: totalCostPaisa, creditPaisa: 0 },
            { accountCode: '1200', debitPaisa: 0, creditPaisa: totalCostPaisa },
          ],
        });
      }

      if (paidPaisa > 0) {
        const rcptJournal = await createPostedJournalEntry(tx, {
          ref: `${ref}-RCPT`,
          businessDate: input.date,
          entryType: 'Receipt',
          description: `Sale receipt · ${customerName}`,
          contactId: customer?.id ?? null,
          sourceType: 'TradeDocument',
          sourceId: doc.id,
          actorUserId: actor.userId,
          actorName: actor.displayName,
          lines: [
            { accountCode: payAccount.code, debitPaisa: paidPaisa, creditPaisa: 0 },
            {
              accountCode: '1100',
              debitPaisa: 0,
              creditPaisa: paidPaisa,
              contactId: customer?.id ?? null,
            },
          ],
        });

        await tx.settlementRecord.create({
          data: {
            businessDate: input.date,
            ref,
            contactId: customer?.id ?? null,
            docId: doc.id,
            journalEntryId: rcptJournal.id,
            kind: 'Receipt',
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
        action: 'SALE_POSTED',
        entityType: 'TradeDocument',
        entityId: doc.id,
        outcome: 'SUCCESS',
        metadata: {
          ref,
          saleType: input.saleType,
          mode: input.mode,
          totalPaisa: totals.invoiceTotalPaisa,
          paidPaisa,
          costPaisa: totalCostPaisa,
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

export async function postSaleReturn(
  rawInput: PostSaleReturnInput & { date?: string },
  actor: AuthenticatedActor,
  context: { requestId?: string; ipAddress?: string } = {},
): Promise<{ replayed: boolean; statusCode: number; data: ReturnEvent }> {
  const input = postSaleReturnSchema.parse(rawInput);

  return executeIdempotentCommand({
    requestId: context.requestId,
    actorUserId: actor.userId,
    operation: 'SALE_RETURN_POST',
    payload: { ...input, date: rawInput.date },
    statusCode: 201,
    handler: async (tx) => {
      const ws = await tx.workspaceConfig.findUnique({ where: { id: 'ws_default' } });
      const returnDate =
        rawInput.date?.trim() || ws?.businessDate || new Date().toISOString().slice(0, 10);
      await assertOpenBusinessDate(tx, returnDate);

      const doc = await tx.tradeDocument.findUnique({
        where: { id: input.saleDocId },
        include: {
          lines: { orderBy: { lineIndex: 'asc' } },
          returns: { include: { lines: { orderBy: { lineIndex: 'asc' } } } },
        },
      });
      if (!doc || doc.kind !== 'sale' || doc.isOpening) {
        throw notFoundError('Original sales invoice not found');
      }
      if (doc.returned || doc.offsetPaisa > 0n) {
        throw conflictError('Sales invoice is not eligible for return');
      }

      const preparedRestores: Array<{
        lineIndex: number;
        sourceDocLineId: string;
        productId: string;
        productName: string;
        stockUnit: string;
        entryUnit: string;
        returnedEntryQty: string;
        returnedBaseQty: string;
        retBaseDec: Decimal;
        lineReturnPaisa: number;
        lineCostPaisa: number;
      }> = [];

      let totalGoodsReturnPaisa = 0;
      let totalChargesReturnPaisa = 0;
      let totalCostReturnPaisa = 0;

      for (const item of input.items) {
        const origLine = doc.lines[item.lineIndex];
        if (!origLine) {
          throw validationError(`Invalid sale line index ${item.lineIndex}`);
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

        const origLineCost = origLine.costPaisa
          ? fromDbPaisa(origLine.costPaisa, 'TradeDocumentLine.costPaisa')
          : 0;
        const prevCostPaisa = prevRetLines.reduce(
          (acc, l) => acc + fromDbPaisa(l.costPaisa, 'ReturnLine.costPaisa'),
          0,
        );
        const lineCostPaisa = isFinalLineReturn
          ? Math.max(0, origLineCost - prevCostPaisa)
          : new Decimal(origLineCost)
              .mul(prevEntryDec.plus(retEntryDec))
              .div(origTotalEntryDec)
              .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
              .toNumber() - prevCostPaisa;

        const chargesAllocated = fromDbPaisa(
          origLine.chargesAllocatedPaisa,
          'TradeDocumentLine.chargesAllocatedPaisa',
        );
        const chargesRatioPaisa =
          origLineTotalPaisa > 0
            ? new Decimal(chargesAllocated)
                .mul(lineReturnPaisa)
                .div(origLineTotalPaisa)
                .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
                .toNumber()
            : 0;
        const goodsPortion = Math.max(0, lineReturnPaisa - chargesRatioPaisa);

        totalChargesReturnPaisa += chargesRatioPaisa;
        totalGoodsReturnPaisa += goodsPortion;
        totalCostReturnPaisa += lineCostPaisa;

        preparedRestores.push({
          lineIndex: item.lineIndex,
          sourceDocLineId: origLine.id,
          productId: origLine.productId,
          productName: origLine.productName,
          stockUnit: origLine.stockUnit,
          entryUnit: origLine.entryUnit,
          returnedEntryQty: retEntryDec.toString(),
          returnedBaseQty: retBaseDec.toString(),
          retBaseDec,
          lineReturnPaisa,
          lineCostPaisa,
        });
      }

      if (preparedRestores.length === 0) {
        throw validationError('Enter at least one positive return quantity');
      }

      const returnTotalPaisa = preparedRestores.reduce((acc, l) => acc + l.lineReturnPaisa, 0);
      const openPaisa = getDocOpenPaisa(doc);
      const arReductionPaisa = doc.contactId ? Math.min(returnTotalPaisa, openPaisa) : 0;
      const excessPaisa = returnTotalPaisa - arReductionPaisa;

      if (!doc.contactId && input.refundMode === 'credit_only') {
        throw validationError('Walk-in sales must use an account refund mode');
      }

      let refundAccountCode: string | null = null;
      if (excessPaisa > 0 && input.refundMode === 'account') {
        const acc = input.refundAccountCode
          ? await tx.chartAccount.findUnique({ where: { code: input.refundAccountCode } })
          : null;
        if (!acc || !acc.isCashBank || !acc.active) {
          throw validationError('Valid active Cash/Bank refund account is required');
        }
        const balances = await getPostedAccountBalancesMap(tx);
        const availCash = fromDbPaisa(balances.get(acc.code) ?? 0n, 'refundAccount.balance');
        if (excessPaisa > availCash) {
          throw validationError(`Insufficient funds in "${acc.code} (${acc.name})" for refund`);
        }
        refundAccountCode = acc.code;
      }

      const { ref } = await allocateNextSequence(tx, 'return', 'RET', 4);
      const previousBalancePaisa = doc.contactId
        ? await computeCustomerOpenBalancePaisa(tx, doc.contactId)
        : 0;

      const returnEvent = await tx.returnEvent.create({
        data: {
          sourceDocId: doc.id,
          returnKind: 'sale_return',
          returnRef: ref,
          returnDate,
          reason: input.reason,
          totalPaisa: toDbPaisa(returnTotalPaisa, 'ReturnEvent.totalPaisa'),
          costPaisa: toDbPaisa(totalCostReturnPaisa, 'ReturnEvent.costPaisa'),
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

      const finalReturnLines: ReturnLine[] = [];

      for (const rl of preparedRestores) {
        if (input.disposition === 'resellable') {
          const origAllocs = await tx.fifoAllocation.findMany({
            where: {
              movement: { sourceDocLineId: rl.sourceDocLineId },
              direction: 'out',
            },
            orderBy: [{ createdAt: 'asc' }],
          });

          const totalOrigAllocQty = origAllocs.reduce(
            (acc, a) => acc.plus(new Decimal(a.qty)),
            new Decimal(0),
          );

          if (origAllocs.length > 0 && totalOrigAllocQty.gt(0)) {
            const weights = origAllocs.map((a) =>
              Math.max(1, fromDbPaisa(a.costPaisa, 'FifoAllocation.costPaisa')),
            );
            const costSplits = distributeByLargestRemainder(rl.lineCostPaisa, weights);
            let qtyLeft = rl.retBaseDec;

            for (let idx = 0; idx < origAllocs.length; idx += 1) {
              const alloc = origAllocs[idx]!;
              const isLast = idx === origAllocs.length - 1;
              const qAdd = isLast
                ? qtyLeft
                : qtyRound(rl.retBaseDec.mul(new Decimal(alloc.qty)).div(totalOrigAllocQty));
              qtyLeft = qtyRound(qtyLeft.minus(qAdd));
              const cAdd = costSplits[idx] ?? 0;

              if (qAdd.gt(0)) {
                const existingLayer = await tx.fifoLayer.findUnique({
                  where: { id: alloc.layerId },
                });
                if (existingLayer) {
                  await tx.fifoLayer.update({
                    where: { id: existingLayer.id },
                    data: {
                      remainingQty: qtyRound(
                        new Decimal(existingLayer.remainingQty).plus(qAdd),
                      ).toString(),
                      remainingValuePaisa:
                        existingLayer.remainingValuePaisa +
                        toDbPaisa(cAdd, 'FifoLayer.restoreCost'),
                    },
                  });
                }
              }
            }
          } else {
            const maxLayer = await tx.fifoLayer.aggregate({
              where: { productId: rl.productId },
              _max: { seq: true },
            });
            await tx.fifoLayer.create({
              data: {
                productId: rl.productId,
                sourceRef: ref,
                sourceDocId: doc.id,
                businessDate: doc.businessDate,
                seq: (maxLayer._max.seq ?? 0) + 1,
                isFocZeroCost: rl.lineCostPaisa === 0,
                originalQty: rl.returnedBaseQty,
                remainingQty: rl.returnedBaseQty,
                originalValuePaisa: toDbPaisa(rl.lineCostPaisa, 'FifoLayer.originalValuePaisa'),
                remainingValuePaisa: toDbPaisa(rl.lineCostPaisa, 'FifoLayer.remainingValuePaisa'),
              },
            });
          }

          await tx.inventoryMovement.create({
            data: {
              businessDate: returnDate,
              ref,
              productId: rl.productId,
              unit: rl.stockUnit,
              qtyChange: rl.returnedBaseQty,
              costPaisa: toDbPaisa(rl.lineCostPaisa, 'InventoryMovement.costPaisa'),
              reason: `Sales return (resellable) · ${input.reason}`,
              kind: 'sale_return',
              sourceDocId: doc.id,
              returnEventId: returnEvent.id,
              actorUserId: actor.userId,
              actorName: actor.displayName,
            },
          });
        } else {
          await tx.inventoryMovement.create({
            data: {
              businessDate: returnDate,
              ref,
              productId: rl.productId,
              unit: rl.stockUnit,
              qtyChange: '0',
              costPaisa: toDbPaisa(rl.lineCostPaisa, 'InventoryMovement.costPaisa'),
              reason: `Sales return (damaged) · ${input.reason}`,
              kind: 'damaged_return',
              sourceDocId: doc.id,
              returnEventId: returnEvent.id,
              actorUserId: actor.userId,
              actorName: actor.displayName,
            },
          });
        }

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
            totalPaisa: toDbPaisa(rl.lineReturnPaisa, 'ReturnLine.totalPaisa'),
            costPaisa: toDbPaisa(rl.lineCostPaisa, 'ReturnLine.costPaisa'),
            disposition: input.disposition,
          },
        });

        finalReturnLines.push({
          lineIndex: rl.lineIndex,
          productId: rl.productId,
          productName: rl.productName,
          entryUnit: rl.entryUnit,
          returnedEntryQty: rl.returnedEntryQty,
          returnedBaseQty: rl.returnedBaseQty,
          totalPaisa: rl.lineReturnPaisa,
          costPaisa: rl.lineCostPaisa,
          disposition: input.disposition,
        });
      }

      const allReturned = doc.lines.every((line, idx) => {
        const prevQty = doc.returns
          .flatMap((r) => r.lines)
          .filter((l) => l.lineIndex === idx)
          .reduce((acc, l) => acc.plus(new Decimal(l.returnedEntryQty)), new Decimal(0));
        const curQty = preparedRestores
          .filter((l) => l.lineIndex === idx)
          .reduce((acc, l) => acc.plus(new Decimal(l.returnedEntryQty)), new Decimal(0));
        return prevQty.plus(curQty).eq(new Decimal(line.totalEntryQty));
      });
      if (allReturned) {
        await tx.tradeDocument.update({ where: { id: doc.id }, data: { returned: true } });
      }

      const revenueAccountCode = doc.saleType === 'Wholesale' ? '4010' : '4000';
      const creditNoteLines: Array<{
        accountCode: string;
        debitPaisa: number;
        creditPaisa: number;
        contactId?: string | null;
      }> = [];
      if (totalGoodsReturnPaisa > 0) {
        creditNoteLines.push({
          accountCode: revenueAccountCode,
          debitPaisa: totalGoodsReturnPaisa,
          creditPaisa: 0,
        });
      }
      if (totalChargesReturnPaisa > 0) {
        creditNoteLines.push({
          accountCode: '4100',
          debitPaisa: totalChargesReturnPaisa,
          creditPaisa: 0,
        });
      }
      if (arReductionPaisa > 0) {
        creditNoteLines.push({
          accountCode: '1100',
          debitPaisa: 0,
          creditPaisa: arReductionPaisa,
          contactId: doc.contactId,
        });
      }
      if (excessPaisa > 0) {
        creditNoteLines.push({
          accountCode: '2010',
          debitPaisa: 0,
          creditPaisa: excessPaisa,
          contactId: doc.contactId,
        });
      }

      if (creditNoteLines.length > 0) {
        await createPostedJournalEntry(tx, {
          ref,
          businessDate: returnDate,
          entryType: 'Credit note',
          description: `Sales return · ${doc.ref}`,
          contactId: doc.contactId,
          sourceType: 'ReturnEvent',
          sourceId: returnEvent.id,
          actorUserId: actor.userId,
          actorName: actor.displayName,
          lines: creditNoteLines,
        });
      }

      if (totalCostReturnPaisa > 0) {
        await createPostedJournalEntry(tx, {
          ref: `${ref}-COST`,
          businessDate: returnDate,
          entryType: 'Credit note',
          description:
            input.disposition === 'resellable'
              ? `Sales return inventory restore · ${doc.ref}`
              : `Damaged return stock loss · ${doc.ref}`,
          contactId: doc.contactId,
          sourceType: 'ReturnEvent',
          sourceId: returnEvent.id,
          actorUserId: actor.userId,
          actorName: actor.displayName,
          lines: [
            {
              accountCode: input.disposition === 'resellable' ? '1200' : '6020',
              debitPaisa: totalCostReturnPaisa,
              creditPaisa: 0,
            },
            {
              accountCode: '5000',
              debitPaisa: 0,
              creditPaisa: totalCostReturnPaisa,
            },
          ],
        });
      }

      if (excessPaisa > 0 && input.refundMode === 'account' && refundAccountCode) {
        const refundJournal = await createPostedJournalEntry(tx, {
          ref: `${ref}-RFD`,
          businessDate: returnDate,
          entryType: 'Refund',
          description: `Customer return refund · ${doc.ref}`,
          contactId: doc.contactId,
          sourceType: 'ReturnEvent',
          sourceId: returnEvent.id,
          actorUserId: actor.userId,
          actorName: actor.displayName,
          lines: [
            {
              accountCode: '2010',
              debitPaisa: excessPaisa,
              creditPaisa: 0,
              contactId: doc.contactId,
            },
            { accountCode: refundAccountCode, debitPaisa: 0, creditPaisa: excessPaisa },
          ],
        });

        await tx.settlementRecord.create({
          data: {
            businessDate: returnDate,
            ref,
            contactId: doc.contactId,
            docId: doc.id,
            journalEntryId: refundJournal.id,
            kind: 'Refund paid',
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
        action: 'SALE_RETURN_POSTED',
        entityType: 'ReturnEvent',
        entityId: returnEvent.id,
        outcome: 'SUCCESS',
        metadata: {
          ref,
          saleDocId: doc.id,
          disposition: input.disposition,
          returnTotalPaisa,
          totalCostReturnPaisa,
          arReductionPaisa,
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
        costPaisa: totalCostReturnPaisa,
        variancePaisa: 0,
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
