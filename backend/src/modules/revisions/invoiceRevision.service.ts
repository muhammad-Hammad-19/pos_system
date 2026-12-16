import Decimal from 'decimal.js';
import {
  conflictError,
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
} from '../../common/transactions/transactionManager';
import { prisma } from '../../lib/prisma';
import {
  computeTradeBillTotals,
  convertEntryToBaseQty,
  type EditPurchaseInput,
  type InvoiceRevisionRecord,
  type TradeDocument,
} from '../../shared';
import type { AuthenticatedActor } from '../../types/express';
import { recordAudit } from '../audit/audit.service';
import { consumeFifoLayers } from '../inventory/fifo.service';
import { getPurchaseById } from '../purchases/purchases.service';
import { getSaleById } from '../sales/sales.service';

export interface LegacyOrFullEditInput {
  editReason: string;
  expectedRevision?: number;
  contactId?: string;
  supplierRef?: string;
  saleType?: 'Retail' | 'Wholesale';
  printName?: string;
  date?: string;
  billDiscountPct?: string;
  charges: string;
  chargesReason?: string;
  note?: string;
  items?: EditPurchaseInput['items'];
}

export async function listInvoiceRevisions(docId: string): Promise<InvoiceRevisionRecord[]> {
  const doc = await prisma.tradeDocument.findUnique({ where: { id: docId } });
  if (!doc) throw notFoundError('Invoice not found');

  const rows = await prisma.invoiceRevision.findMany({
    where: { docId },
    orderBy: { revisionNumber: 'desc' },
  });

  return rows.map((r) => ({
    id: r.id,
    docId: r.docId,
    docRef: r.docRef,
    revisionNumber: r.revisionNumber,
    editReason: r.editReason,
    previousTotalPaisa: fromDbPaisa(r.previousTotalPaisa, 'InvoiceRevision.previousTotalPaisa'),
    revisedTotalPaisa: fromDbPaisa(r.revisedTotalPaisa, 'InvoiceRevision.revisedTotalPaisa'),
    previousSnapshotJson: r.previousSnapshotJson,
    updatedSnapshotJson: r.updatedSnapshotJson,
    adjustmentJournalId: r.adjustmentJournalId ?? undefined,
    editedByUserId: r.editedByUserId,
    editedByName: r.editedByName,
    createdAt: r.createdAt.toISOString(),
  }));
}

function buildDocSnapshot(
  doc: {
    contactId: string | null;
    supplierRef: string | null;
    saleType: string | null;
    printName: string | null;
    businessDate: string;
    billDiscountPct: string;
    chargesPaisa: bigint;
    chargesReason: string | null;
    totalPaisa: bigint;
    paidPaisa: bigint;
    costPaisa: bigint;
    note: string;
  },
  lines: Array<{
    productId: string;
    productName: string;
    entryUnit: string;
    paidEntryQty: string;
    ratePerEnteredUnit: string;
    lineDiscountPct: string;
    totalPaisa: bigint;
  }>,
) {
  return JSON.stringify({
    contactId: doc.contactId ?? '',
    supplierRef: doc.supplierRef,
    saleType: doc.saleType ?? undefined,
    printName: doc.printName ?? undefined,
    businessDate: doc.businessDate,
    billDiscountPct: doc.billDiscountPct,
    chargesPaisa: fromDbPaisa(doc.chargesPaisa, 'snapshot.chargesPaisa'),
    chargesReason: doc.chargesReason ?? '',
    totalPaisa: fromDbPaisa(doc.totalPaisa, 'snapshot.totalPaisa'),
    paidPaisa: fromDbPaisa(doc.paidPaisa, 'snapshot.paidPaisa'),
    costPaisa: fromDbPaisa(doc.costPaisa, 'snapshot.costPaisa'),
    note: doc.note,
    lines: lines.map((l) => ({
      productId: l.productId,
      productName: l.productName,
      entryUnit: l.entryUnit,
      paidEntryQty: l.paidEntryQty,
      ratePerEnteredUnit: l.ratePerEnteredUnit,
      lineDiscountPct: l.lineDiscountPct,
      totalPaisa: fromDbPaisa(l.totalPaisa, 'snapshot.line.totalPaisa'),
    })),
  });
}

export async function editInvoice(
  kind: 'purchase' | 'sale',
  docId: string,
  input: LegacyOrFullEditInput,
  actor: AuthenticatedActor,
  meta?: { requestId?: string; ipAddress?: string },
): Promise<TradeDocument> {
  const editReason = input.editReason?.trim();
  if (!editReason) {
    throw validationError('Edit reason is required');
  }

  const commandName = kind === 'purchase' ? 'EDIT_PURCHASE' : 'EDIT_SALE';
  const result = await executeIdempotentCommand<string>({
    requestId: meta?.requestId,
    actorUserId: actor.userId,
    operation: commandName,
    payload: { docId, ...input },
    statusCode: 200,
    handler: async (tx) => {
      const doc = await tx.tradeDocument.findUnique({
        where: { id: docId },
        include: {
          lines: { orderBy: { lineIndex: 'asc' } },
          returns: { select: { id: true } },
          fifoLayers: {
            select: {
              id: true,
              productId: true,
              businessDate: true,
              seq: true,
              originalQty: true,
              remainingQty: true,
            },
            orderBy: [{ businessDate: 'asc' }, { seq: 'asc' }],
          },
          settlements: { select: { id: true, amountPaisa: true, kind: true } },
        },
      });

      if (!doc || doc.kind !== kind) {
        throw notFoundError(`${kind === 'purchase' ? 'Purchase' : 'Sale'} invoice not found`);
      }
      if (doc.isOpening) {
        throw conflictError('Opening balance documents cannot be edited through invoice edit');
      }
      if (doc.status.toUpperCase() !== 'POSTED') {
        throw conflictError('Only posted invoices can be edited');
      }
      if (doc.returns.length > 0) {
        throw conflictError('Cannot edit an invoice that has linked returns');
      }
      if (
        typeof input.expectedRevision === 'number' &&
        doc.currentRevision !== input.expectedRevision
      ) {
        throw conflictError('Invoice was modified by another user; please reload and try again');
      }

      const targetDate = input.date ?? doc.businessDate;
      await assertOpenBusinessDate(tx, doc.businessDate);
      if (targetDate !== doc.businessDate) {
        await assertOpenBusinessDate(tx, targetDate);
      }

      const paidPaisa = fromDbPaisa(doc.paidPaisa, 'TradeDocument.paidPaisa');
      const offsetPaisa = fromDbPaisa(doc.offsetPaisa, 'TradeDocument.offsetPaisa');
      const alreadySettledPaisa = paidPaisa + offsetPaisa;

      const targetContactId =
        input.contactId !== undefined ? input.contactId.trim() || null : doc.contactId;
      if (targetContactId !== doc.contactId && (paidPaisa > 0 || doc.settlements.length > 0)) {
        throw conflictError(
          'Cannot change customer or supplier on an invoice with existing payments or settlements',
        );
      }

      if (kind === 'purchase') {
        if (!targetContactId) {
          throw validationError('purchase.supplierRequired');
        }
        const supplier = await tx.contact.findUnique({ where: { id: targetContactId } });
        if (!supplier) throw notFoundError('Supplier not found');

        const nextSupplierRefNorm = (input.supplierRef !== undefined ? input.supplierRef : doc.supplierRef ?? '')
          .trim()
          .toLowerCase();
        if (nextSupplierRefNorm) {
          const otherDocs = await tx.tradeDocument.findMany({
            where: {
              id: { not: doc.id },
              contactId: targetContactId,
              kind: 'purchase',
              isOpening: false,
            },
            select: { supplierRef: true, supplierPurchaseRef: true },
          });
          const dupRef = otherDocs.some(
            (d) =>
              d.supplierRef?.trim().toLowerCase() === nextSupplierRefNorm ||
              d.supplierPurchaseRef?.trim().toLowerCase() === nextSupplierRefNorm,
          );
          if (dupRef) {
            throw conflictError(
              `Duplicate supplier invoice reference "${(input.supplierRef ?? doc.supplierRef ?? '').trim()}"`,
            );
          }
        }

        const hasConsumedFifo = doc.fifoLayers.some((l) =>
          new Decimal(l.remainingQty).lt(new Decimal(l.originalQty)),
        );
        if (hasConsumedFifo) {
          throw conflictError(
            'Cannot edit a purchase invoice after any of its stock has been sold or consumed by FIFO',
          );
        }
        const layerIds = doc.fifoLayers.map((l) => l.id);
        if (layerIds.length > 0) {
          const allocCount = await tx.fifoAllocation.count({
            where: { layerId: { in: layerIds } },
          });
          if (allocCount > 0) {
            throw conflictError(
              'Cannot edit a purchase invoice with downstream FIFO allocations',
            );
          }
        }
      }

      const rawItems =
        input.items && input.items.length > 0
          ? input.items
          : doc.lines.map((l) => ({
              productId: l.productId,
              entryUnit: l.entryUnit,
              paidQty: l.paidEntryQty,
              bonusQty: kind === 'sale' ? l.bonusEntryQty || '0' : '0',
              ratePerEnteredUnit: l.ratePerEnteredUnit,
              discountPct: l.lineDiscountPct,
              discountAmount: new Decimal(
                fromDbPaisa(l.lineDiscountPaisa, 'line.lineDiscountPaisa'),
              )
                .div(100)
                .toFixed(2),
            }));

      const preparedLines: Array<{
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
      }> = [];

      for (const item of rawItems) {
        const prod = await tx.product.findUnique({ where: { id: item.productId } });
        if (!prod) throw notFoundError('Product not found');

        if (kind === 'purchase') {
          if (new Decimal(item.bonusQty || '0').gt(0)) {
            throw validationError('Bonus quantity is not supported on simplified purchase invoices');
          }
          if (
            new Decimal(item.discountPct || '0').gt(0) ||
            new Decimal(item.discountAmount || '0').gt(0)
          ) {
            throw validationError('Item-wise discounts are not supported on simplified purchase invoices');
          }
        }

        if (!isValidEntryQty(item.paidQty, item.entryUnit, false)) {
          throw validationError('validation.invalidMeasurePrecision');
        }

        const bonusEntryStr = kind === 'sale' ? item.bonusQty || '0' : '0';
        if (kind === 'sale' && !isValidEntryQty(bonusEntryStr, item.entryUnit, true)) {
          throw validationError('validation.invalidMeasurePrecision');
        }

        const paidEntryDec = new Decimal(item.paidQty);
        const bonusEntryDec = new Decimal(bonusEntryStr);
        const rateDec = new Decimal(item.ratePerEnteredUnit || '0');
        if (!rateDec.isFinite() || rateDec.lt(0) || (paidEntryDec.gt(0) && rateDec.lte(0))) {
          throw validationError(
            kind === 'purchase' ? 'purchase.ratePositiveRequired' : 'validation.invalidAmount',
          );
        }

        const conv = convertEntryToBaseQty(
          prod.unit,
          item.paidQty,
          item.entryUnit,
          JSON.parse(prod.packRatiosJson || '{}') as Record<string, number>,
        );
        if (!conv.ok) {
          throw validationError(conv.error);
        }

        const basePaidDec = qtyRound(conv.baseQty);
        const baseBonusDec = qtyRound(bonusEntryDec.mul(conv.factor));
        const baseTotalDec = qtyRound(basePaidDec.plus(baseBonusDec));

        const lineGrossDec = roundMoney(paidEntryDec.mul(rateDec));
        let lineDiscountPaisa = 0;
        let discountPctStr = '0.00';
        if (kind === 'sale') {
          const pctDec = new Decimal(item.discountPct || '0');
          if (!pctDec.isFinite() || pctDec.lt(0) || pctDec.gt(100)) {
            throw validationError('validation.invalidDiscount');
          }
          if (pctDec.gt(0)) {
            lineDiscountPaisa = toMinorUnits(roundMoney(lineGrossDec.mul(pctDec).div(100)));
            discountPctStr = pctDec.toFixed(2);
          } else if (new Decimal(item.discountAmount || '0').gt(0)) {
            lineDiscountPaisa = toMinorUnits(roundMoney(new Decimal(item.discountAmount || '0')));
          }
        }

        preparedLines.push({
          productId: prod.id,
          productName: prod.name,
          productNameUr: prod.nameUr,
          stockUnit: prod.unit,
          entryUnit: item.entryUnit,
          paidEntryDec,
          bonusEntryDec,
          basePaidDec,
          baseBonusDec,
          baseTotalDec,
          factorDec: conv.factor,
          rateDec,
          discountPctStr,
          discountPaisa: lineDiscountPaisa,
        });
      }

      const billDiscPct = new Decimal(input.billDiscountPct ?? doc.billDiscountPct ?? '0');
      if (!billDiscPct.isFinite() || billDiscPct.lt(0) || billDiscPct.gt(100)) {
        throw validationError('validation.invalidDiscount');
      }

      const chargesDec = new Decimal(input.charges || '0');
      if (!chargesDec.isFinite() || chargesDec.lt(0) || chargesDec.decimalPlaces() > 2) {
        throw validationError('validation.invalidAmount');
      }
      const newChargesPaisa = toMinorUnits(roundMoney(chargesDec));
      const newChargesReason = newChargesPaisa > 0 ? input.chargesReason?.trim() || '' : '';
      if (newChargesPaisa > 0 && !newChargesReason) {
        throw validationError('validation.chargesReasonRequired');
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

      if (totals.invoiceTotalPaisa < alreadySettledPaisa) {
        throw conflictError(
          'Revised invoice total cannot be less than already-paid/settled amount; process an explicit refund/credit instead',
        );
      }

      if (kind === 'sale' && !targetContactId && totals.invoiceTotalPaisa > alreadySettledPaisa) {
        throw validationError('Customer is required when edited sale invoice leaves a due balance');
      }

      const previousSnapshotJson = buildDocSnapshot(doc, doc.lines);
      const prevTotalPaisa = fromDbPaisa(doc.totalPaisa, 'TradeDocument.totalPaisa');
      const prevNetGoodsPaisa = fromDbPaisa(doc.netPaisa, 'TradeDocument.netPaisa');
      const prevChargesPaisa = fromDbPaisa(doc.chargesPaisa, 'TradeDocument.chargesPaisa');
      const prevCostPaisa = fromDbPaisa(doc.costPaisa, 'TradeDocument.costPaisa');

      const nextSupplierRef =
        kind === 'purchase' ? (input.supplierRef ?? doc.supplierRef ?? '').trim() : (doc.supplierRef ?? '');
      const nextSaleType = kind === 'sale' ? (input.saleType ?? doc.saleType) : doc.saleType;
      const nextPrintName =
        kind === 'sale' && input.printName !== undefined
          ? input.printName.trim() || null
          : doc.printName;
      const nextNote = input.note !== undefined ? input.note.trim() : doc.note;
      const nextChargesReasonDb = newChargesPaisa > 0 ? newChargesReason : null;

      const contactChanged = (targetContactId ?? null) !== (doc.contactId ?? null);
      const dateChanged = targetDate !== doc.businessDate;
      const billDiscChanged = !billDiscPct.eq(new Decimal(doc.billDiscountPct || '0'));
      const chargesChanged = newChargesPaisa !== prevChargesPaisa;
      const chargesReasonChanged = (nextChargesReasonDb ?? '') !== (doc.chargesReason ?? '');
      const noteChanged = nextNote !== doc.note;
      const supplierRefChanged = kind === 'purchase' && nextSupplierRef !== (doc.supplierRef ?? '');
      const saleMetaChanged =
        kind === 'sale' && (nextSaleType !== doc.saleType || nextPrintName !== doc.printName);

      const linesDiffer =
        preparedLines.length !== doc.lines.length ||
        preparedLines.some((pl, idx) => {
          const old = doc.lines[idx]!;
          const comp = totals.lines[idx]!;
          return (
            pl.productId !== old.productId ||
            pl.entryUnit !== old.entryUnit ||
            !pl.paidEntryDec.eq(new Decimal(old.paidEntryQty)) ||
            !pl.bonusEntryDec.eq(new Decimal(old.bonusEntryQty || '0')) ||
            !pl.rateDec.eq(new Decimal(old.ratePerEnteredUnit)) ||
            pl.discountPctStr !== old.lineDiscountPct ||
            pl.discountPaisa !== fromDbPaisa(old.lineDiscountPaisa, 'oldLine.lineDiscountPaisa') ||
            comp.lineTotalPaisa !== fromDbPaisa(old.totalPaisa, 'oldLine.totalPaisa')
          );
        });

      const hasAnyChange =
        contactChanged ||
        dateChanged ||
        billDiscChanged ||
        chargesChanged ||
        chargesReasonChanged ||
        noteChanged ||
        supplierRefChanged ||
        saleMetaChanged ||
        linesDiffer;

      if (!hasAnyChange) {
        throw validationError('trade.noChangesDetected');
      }

      let newCostPaisa = prevCostPaisa;

      if (kind === 'purchase') {
        const purchaseStockOrCostChanged =
          dateChanged ||
          preparedLines.length !== doc.lines.length ||
          preparedLines.some((pl, idx) => {
            const old = doc.lines[idx]!;
            const comp = totals.lines[idx]!;
            return (
              pl.productId !== old.productId ||
              !pl.baseTotalDec.eq(new Decimal(old.baseTotalQty)) ||
              comp.lineTotalPaisa !== fromDbPaisa(old.totalPaisa, 'oldLine.totalPaisa')
            );
          });

        if (purchaseStockOrCostChanged) {
          // Record offsetting negative-qty stock movements with positive cost magnitude
          for (const oldLine of doc.lines) {
            await tx.inventoryMovement.create({
              data: {
                businessDate: targetDate,
                ref: doc.ref,
                productId: oldLine.productId,
                unit: oldLine.stockUnit,
                qtyChange: new Decimal(oldLine.baseTotalQty).neg().toString(),
                costPaisa: oldLine.totalPaisa,
                reason: `Invoice Edit Reversal · ${doc.ref}: ${editReason}`,
                kind: 'adjustment',
                sourceDocId: doc.id,
                actorUserId: actor.userId,
                actorName: actor.displayName,
              },
            });
          }

          const oldSeqsByProduct = new Map<string, number[]>();
          if (!dateChanged) {
            for (const layer of doc.fifoLayers) {
              const list = oldSeqsByProduct.get(layer.productId) ?? [];
              list.push(layer.seq);
              oldSeqsByProduct.set(layer.productId, list);
            }
          }

          await tx.fifoLayer.deleteMany({ where: { sourceDocId: doc.id } });
          await tx.inventoryMovement.updateMany({
            where: { sourceDocId: doc.id },
            data: { sourceDocLineId: null },
          });
          await tx.tradeDocumentLine.deleteMany({ where: { docId: doc.id } });

          for (let idx = 0; idx < preparedLines.length; idx += 1) {
            const pl = preparedLines[idx]!;
            const comp = totals.lines[idx]!;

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
                bonusEntryQty: '0',
                totalEntryQty: pl.paidEntryDec.toString(),
                basePaidQty: pl.basePaidDec.toString(),
                baseBonusQty: '0',
                baseTotalQty: pl.basePaidDec.toString(),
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

            const reusedSeq = oldSeqsByProduct.get(pl.productId)?.shift();
            let seq = reusedSeq;
            if (seq === undefined) {
              const maxLayer = await tx.fifoLayer.aggregate({
                where: { productId: pl.productId },
                _max: { seq: true },
              });
              seq = (maxLayer._max.seq ?? 0) + 1;
            }
            await tx.fifoLayer.create({
              data: {
                productId: pl.productId,
                sourceRef: doc.ref,
                sourceDocId: doc.id,
                sourceDocLineId: docLine.id,
                businessDate: targetDate,
                seq,
                isFocZeroCost: comp.lineTotalPaisa === 0,
                originalQty: pl.basePaidDec.toString(),
                remainingQty: pl.basePaidDec.toString(),
                originalValuePaisa: toDbPaisa(comp.lineTotalPaisa, 'layer.originalValuePaisa'),
                remainingValuePaisa: toDbPaisa(comp.lineTotalPaisa, 'layer.remainingValuePaisa'),
              },
            });

            await tx.inventoryMovement.create({
              data: {
                businessDate: targetDate,
                ref: doc.ref,
                productId: pl.productId,
                unit: pl.stockUnit,
                qtyChange: pl.basePaidDec.toString(),
                costPaisa: toDbPaisa(comp.lineTotalPaisa, 'movement.costPaisa'),
                reason: `Invoice Edit Revised · ${doc.ref}: ${editReason}`,
                kind: 'adjustment',
                sourceDocId: doc.id,
                sourceDocLineId: docLine.id,
                actorUserId: actor.userId,
                actorName: actor.displayName,
              },
            });
          }
        } else if (linesDiffer) {
          for (let idx = 0; idx < preparedLines.length; idx += 1) {
            const pl = preparedLines[idx]!;
            const comp = totals.lines[idx]!;
            const existingLine = doc.lines[idx]!;
            await tx.tradeDocumentLine.update({
              where: { id: existingLine.id },
              data: {
                entryUnit: pl.entryUnit,
                paidEntryQty: pl.paidEntryDec.toString(),
                totalEntryQty: pl.paidEntryDec.toString(),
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
          }
        }
      } else {
        const saleStockChanged =
          dateChanged ||
          preparedLines.length !== doc.lines.length ||
          preparedLines.some((pl, idx) => {
            const old = doc.lines[idx]!;
            return (
              pl.productId !== old.productId ||
              !pl.baseTotalDec.eq(new Decimal(old.baseTotalQty))
            );
          });

        if (saleStockChanged) {
          newCostPaisa = 0;
          // Sale Edit: release previous FIFO allocations back to layers, post positive reversal movement,
          // then re-consume FIFO atomically for the revised lines.
          const oldMovements = await tx.inventoryMovement.findMany({
            where: { sourceDocId: doc.id },
            select: { id: true },
          });
          const oldMovementIds = oldMovements.map((m) => m.id);
          if (oldMovementIds.length > 0) {
            const oldAllocs = await tx.fifoAllocation.findMany({
              where: { movementId: { in: oldMovementIds }, direction: 'out' },
            });
            for (const alloc of oldAllocs) {
              const layer = await tx.fifoLayer.findUniqueOrThrow({ where: { id: alloc.layerId } });
              const restoredQty = qtyRound(new Decimal(layer.remainingQty).plus(new Decimal(alloc.qty)));
              const restoredVal =
                fromDbPaisa(layer.remainingValuePaisa, 'layer.remainingValuePaisa') +
                fromDbPaisa(alloc.costPaisa, 'alloc.costPaisa');
              await tx.fifoLayer.update({
                where: { id: layer.id },
                data: {
                  remainingQty: restoredQty.toString(),
                  remainingValuePaisa: toDbPaisa(restoredVal, 'layer.remainingValuePaisa'),
                },
              });
            }
            await tx.fifoAllocation.deleteMany({
              where: { movementId: { in: oldMovementIds }, direction: 'out' },
            });
          }

          for (const oldLine of doc.lines) {
            await tx.inventoryMovement.create({
              data: {
                businessDate: targetDate,
                ref: doc.ref,
                productId: oldLine.productId,
                unit: oldLine.stockUnit,
                qtyChange: oldLine.baseTotalQty,
                costPaisa: oldLine.costPaisa,
                reason: `Invoice Edit Reversal · ${doc.ref}: ${editReason}`,
                kind: 'adjustment',
                sourceDocId: doc.id,
                actorUserId: actor.userId,
                actorName: actor.displayName,
              },
            });
          }

          const oldLineIds = doc.lines.map((l) => l.id);
          if (oldLineIds.length > 0) {
            await tx.fifoAllocation.updateMany({
              where: { docLineId: { in: oldLineIds } },
              data: { docLineId: null },
            });
          }
          await tx.inventoryMovement.updateMany({
            where: { sourceDocId: doc.id },
            data: { sourceDocLineId: null },
          });
          await tx.tradeDocumentLine.deleteMany({ where: { docId: doc.id } });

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
                businessDate: targetDate,
                ref: doc.ref,
                productId: pl.productId,
                unit: pl.stockUnit,
                qtyChange: pl.baseTotalDec.neg().toString(),
                costPaisa: 0n,
                reason: `Invoice Edit Revised · ${doc.ref}: ${editReason}`,
                kind: 'adjustment',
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
            newCostPaisa += consumed.totalCostPaisa;

            await tx.inventoryMovement.update({
              where: { id: movement.id },
              data: { costPaisa: toDbPaisa(consumed.totalCostPaisa, 'movement.costPaisa') },
            });
            await tx.tradeDocumentLine.update({
              where: { id: docLine.id },
              data: { costPaisa: toDbPaisa(consumed.totalCostPaisa, 'line.costPaisa') },
            });
          }
        } else if (linesDiffer) {
          for (let idx = 0; idx < preparedLines.length; idx += 1) {
            const pl = preparedLines[idx]!;
            const comp = totals.lines[idx]!;
            const existingLine = doc.lines[idx]!;
            const totalEntryDec = pl.paidEntryDec.plus(pl.bonusEntryDec);
            await tx.tradeDocumentLine.update({
              where: { id: existingLine.id },
              data: {
                entryUnit: pl.entryUnit,
                paidEntryQty: pl.paidEntryDec.toString(),
                bonusEntryQty: pl.bonusEntryDec.toString(),
                totalEntryQty: totalEntryDec.toString(),
                basePaidQty: pl.basePaidDec.toString(),
                baseBonusQty: pl.baseBonusDec.toString(),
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
          }
        }
      }

      // Build balanced adjustment journal entry when totals, costs, or contacts changed.
      // When the contact did not change, emit net AR/AP/Inventory/Revenue/COGS lines so
      // Contact Ledger running balances never show temporary mid-edit opposite-side swings.
      const adjLines: Array<{
        accountCode: string;
        debitPaisa: number;
        creditPaisa: number;
        contactId?: string | null;
        note?: string;
      }> = [];

      if (kind === 'purchase') {
        if (doc.contactId === targetContactId) {
          const diffPaisa = totals.invoiceTotalPaisa - prevTotalPaisa;
          if (diffPaisa > 0) {
            adjLines.push(
              { accountCode: '1200', debitPaisa: diffPaisa, creditPaisa: 0, note: editReason },
              {
                accountCode: '2000',
                debitPaisa: 0,
                creditPaisa: diffPaisa,
                contactId: targetContactId,
                note: editReason,
              },
            );
          } else if (diffPaisa < 0) {
            adjLines.push(
              {
                accountCode: '2000',
                debitPaisa: -diffPaisa,
                creditPaisa: 0,
                contactId: targetContactId,
                note: editReason,
              },
              { accountCode: '1200', debitPaisa: 0, creditPaisa: -diffPaisa, note: editReason },
            );
          }
        } else {
          if (prevTotalPaisa > 0) {
            adjLines.push(
              {
                accountCode: '2000',
                debitPaisa: prevTotalPaisa,
                creditPaisa: 0,
                contactId: doc.contactId,
                note: `Reverse ${doc.ref}`,
              },
              { accountCode: '1200', debitPaisa: 0, creditPaisa: prevTotalPaisa, note: `Reverse ${doc.ref}` },
            );
          }
          if (totals.invoiceTotalPaisa > 0) {
            adjLines.push(
              { accountCode: '1200', debitPaisa: totals.invoiceTotalPaisa, creditPaisa: 0, note: editReason },
              {
                accountCode: '2000',
                debitPaisa: 0,
                creditPaisa: totals.invoiceTotalPaisa,
                contactId: targetContactId,
                note: editReason,
              },
            );
          }
        }
      } else {
        const oldRevAcct = doc.saleType === 'Wholesale' ? '4010' : '4000';
        const targetSaleType = nextSaleType as 'Retail' | 'Wholesale' | null;
        const newRevAcct = targetSaleType === 'Wholesale' ? '4010' : '4000';

        if (doc.contactId === targetContactId) {
          const totalDiff = totals.invoiceTotalPaisa - prevTotalPaisa;
          const goodsDiff = totals.netGoodsPaisa - prevNetGoodsPaisa;
          const chargesDiff = totals.chargesPaisa - prevChargesPaisa;

          if (totalDiff > 0) {
            adjLines.push({
              accountCode: '1100',
              debitPaisa: totalDiff,
              creditPaisa: 0,
              contactId: targetContactId,
              note: editReason,
            });
          } else if (totalDiff < 0) {
            adjLines.push({
              accountCode: '1100',
              debitPaisa: 0,
              creditPaisa: -totalDiff,
              contactId: targetContactId,
              note: editReason,
            });
          }

          if (oldRevAcct === newRevAcct) {
            if (goodsDiff > 0) {
              adjLines.push({
                accountCode: newRevAcct,
                debitPaisa: 0,
                creditPaisa: goodsDiff,
                note: editReason,
              });
            } else if (goodsDiff < 0) {
              adjLines.push({
                accountCode: newRevAcct,
                debitPaisa: -goodsDiff,
                creditPaisa: 0,
                note: editReason,
              });
            }
          } else {
            if (prevNetGoodsPaisa > 0) {
              adjLines.push({
                accountCode: oldRevAcct,
                debitPaisa: prevNetGoodsPaisa,
                creditPaisa: 0,
                note: `Reverse ${doc.ref}`,
              });
            }
            if (totals.netGoodsPaisa > 0) {
              adjLines.push({
                accountCode: newRevAcct,
                debitPaisa: 0,
                creditPaisa: totals.netGoodsPaisa,
                note: editReason,
              });
            }
          }

          if (chargesDiff > 0) {
            adjLines.push({
              accountCode: '4100',
              debitPaisa: 0,
              creditPaisa: chargesDiff,
              note: editReason,
            });
          } else if (chargesDiff < 0) {
            adjLines.push({
              accountCode: '4100',
              debitPaisa: -chargesDiff,
              creditPaisa: 0,
              note: editReason,
            });
          }
        } else {
          if (prevTotalPaisa > 0) {
            adjLines.push({
              accountCode: '1100',
              debitPaisa: 0,
              creditPaisa: prevTotalPaisa,
              contactId: doc.contactId,
              note: `Reverse ${doc.ref}`,
            });
            if (prevNetGoodsPaisa > 0) {
              adjLines.push({
                accountCode: oldRevAcct,
                debitPaisa: prevNetGoodsPaisa,
                creditPaisa: 0,
                note: `Reverse ${doc.ref}`,
              });
            }
            if (prevChargesPaisa > 0) {
              adjLines.push({
                accountCode: '4100',
                debitPaisa: prevChargesPaisa,
                creditPaisa: 0,
                note: `Reverse ${doc.ref}`,
              });
            }
          }
          if (totals.invoiceTotalPaisa > 0) {
            adjLines.push({
              accountCode: '1100',
              debitPaisa: totals.invoiceTotalPaisa,
              creditPaisa: 0,
              contactId: targetContactId,
              note: editReason,
            });
            if (totals.netGoodsPaisa > 0) {
              adjLines.push({
                accountCode: newRevAcct,
                debitPaisa: 0,
                creditPaisa: totals.netGoodsPaisa,
                note: editReason,
              });
            }
            if (totals.chargesPaisa > 0) {
              adjLines.push({
                accountCode: '4100',
                debitPaisa: 0,
                creditPaisa: totals.chargesPaisa,
                note: editReason,
              });
            }
          }
        }

        const cogsDiff = newCostPaisa - prevCostPaisa;
        if (cogsDiff > 0) {
          adjLines.push(
            { accountCode: '5000', debitPaisa: cogsDiff, creditPaisa: 0, note: editReason },
            { accountCode: '1200', debitPaisa: 0, creditPaisa: cogsDiff, note: editReason },
          );
        } else if (cogsDiff < 0) {
          adjLines.push(
            { accountCode: '1200', debitPaisa: -cogsDiff, creditPaisa: 0, note: editReason },
            { accountCode: '5000', debitPaisa: 0, creditPaisa: -cogsDiff, note: editReason },
          );
        }
      }

      let adjustmentJournalId: string | null = null;
      if (adjLines.length > 0) {
        const { ref: adjRef } = await allocateNextSequence(tx, 'journal', 'ADJ', 4);
        const journal = await createPostedJournalEntry(tx, {
          ref: adjRef,
          businessDate: targetDate,
          entryType: 'adjustment',
          description: `Invoice Edit ${doc.ref}: ${editReason}`,
          contactId: targetContactId,
          sourceType: 'TradeDocument',
          sourceId: doc.id,
          actorUserId: actor.userId,
          actorName: actor.displayName,
          lines: adjLines,
        });
        adjustmentJournalId = journal.id;
      }

      const nextRevision = doc.currentRevision + 1;
      const updatedDoc = await tx.tradeDocument.update({
        where: { id: doc.id },
        data: {
          contactId: targetContactId,
          supplierRef: kind === 'purchase' ? (input.supplierRef ?? doc.supplierRef ?? '').trim() : doc.supplierRef,
          saleType: kind === 'sale' ? input.saleType ?? doc.saleType : doc.saleType,
          printName: kind === 'sale' && input.printName !== undefined ? input.printName.trim() || null : doc.printName,
          businessDate: targetDate,
          billDiscountPct: billDiscPct.toFixed(2),
          billDiscountPaisa: toDbPaisa(totals.billDiscountPaisa, 'billDiscountPaisa'),
          chargesPaisa: toDbPaisa(totals.chargesPaisa, 'chargesPaisa'),
          chargesReason: newChargesPaisa > 0 ? newChargesReason : null,
          grossPaisa: toDbPaisa(totals.grossTotalPaisa, 'grossTotalPaisa'),
          itemDiscountPaisa: toDbPaisa(totals.itemDiscountTotalPaisa, 'itemDiscountTotalPaisa'),
          netPaisa: toDbPaisa(totals.netGoodsPaisa, 'netPaisa'),
          totalPaisa: toDbPaisa(totals.invoiceTotalPaisa, 'totalPaisa'),
          costPaisa: kind === 'sale' ? toDbPaisa(newCostPaisa, 'costPaisa') : doc.costPaisa,
          note: input.note !== undefined ? input.note.trim() : doc.note,
          currentRevision: nextRevision,
        },
        include: { lines: { orderBy: { lineIndex: 'asc' } } },
      });

      const updatedSnapshotJson = buildDocSnapshot(updatedDoc, updatedDoc.lines);
      await tx.invoiceRevision.create({
        data: {
          docId: doc.id,
          docRef: doc.ref,
          revisionNumber: nextRevision,
          editReason,
          previousSnapshotJson,
          updatedSnapshotJson,
          previousTotalPaisa: doc.totalPaisa,
          revisedTotalPaisa: updatedDoc.totalPaisa,
          adjustmentJournalId,
          editedByUserId: actor.userId,
          editedByName: actor.displayName,
        },
      });

      await recordAudit(tx, {
        actorUserId: actor.userId,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        action: commandName,
        entityType: 'TradeDocument',
        entityId: doc.id,
        outcome: 'SUCCESS',
        metadata: {
          ref: doc.ref,
          revision: nextRevision,
          editReason,
        },
        ipAddress: meta?.ipAddress,
        requestId: meta?.requestId,
      });

      return updatedDoc.id;
    },
  });

  return kind === 'purchase' ? getPurchaseById(result.data) : getSaleById(result.data);
}
