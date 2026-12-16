import Decimal from 'decimal.js';
import { notFoundError, validationError } from '../../common/errors/AppError';
import { fromDbPaisa, isValidEntryQty, toDbPaisa } from '../../common/precision/money';
import {
  allocateNextSequence,
  assertOpenBusinessDate,
  createPostedJournalEntry,
  executeIdempotentCommand,
} from '../../common/transactions/transactionManager';
import { prisma } from '../../lib/prisma';
import {
  stockEventSchema,
  type FifoLayer,
  type InventoryMovement,
  type StockEventInput,
} from '../../shared';
import type { AuthenticatedActor } from '../../types/express';
import { recordAudit } from '../audit/audit.service';
import { consumeFifoLayers } from './fifo.service';

export function toInventoryMovementDto(row: {
  id: string;
  businessDate: string;
  ref: string;
  productId: string;
  unit: string;
  qtyChange: string;
  costPaisa: bigint;
  reason: string;
  kind: string;
  actorName: string;
  createdAt: Date;
}): InventoryMovement {
  return {
    id: row.id,
    date: row.businessDate,
    ref: row.ref,
    productId: row.productId,
    unit: row.unit,
    qtyChange: row.qtyChange,
    costPaisa: fromDbPaisa(row.costPaisa, 'InventoryMovement.costPaisa'),
    reason: row.reason,
    kind: row.kind as InventoryMovement['kind'],
    actorName: row.actorName,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toFifoLayerDto(row: {
  id: string;
  productId: string;
  sourceRef: string;
  sourceDocId: string | null;
  businessDate: string;
  seq: number;
  originalQty: string;
  remainingQty: string;
  originalValuePaisa: bigint;
  remainingValuePaisa: bigint;
}): FifoLayer {
  return {
    id: row.id,
    productId: row.productId,
    sourceRef: row.sourceRef,
    sourceDocId: row.sourceDocId ?? undefined,
    businessDate: row.businessDate,
    seq: row.seq,
    originalQty: row.originalQty,
    remainingQty: row.remainingQty,
    originalValuePaisa: fromDbPaisa(row.originalValuePaisa, 'FifoLayer.originalValuePaisa'),
    remainingValuePaisa: fromDbPaisa(row.remainingValuePaisa, 'FifoLayer.remainingValuePaisa'),
  };
}

export async function listInventoryMovements(filters?: {
  productId?: string;
  kind?: string;
  fromDate?: string;
  toDate?: string;
}): Promise<InventoryMovement[]> {
  const rows = await prisma.inventoryMovement.findMany({
    where: {
      ...(filters?.productId ? { productId: filters.productId } : {}),
      ...(filters?.kind ? { kind: filters.kind } : {}),
      ...(filters?.fromDate || filters?.toDate
        ? {
            businessDate: {
              ...(filters.fromDate ? { gte: filters.fromDate } : {}),
              ...(filters.toDate ? { lte: filters.toDate } : {}),
            },
          }
        : {}),
    },
    orderBy: [{ businessDate: 'desc' }, { createdAt: 'desc' }],
  });
  return rows.map(toInventoryMovementDto);
}

export async function listFifoLayers(filters?: {
  productId?: string;
  onlyRemaining?: boolean;
}): Promise<FifoLayer[]> {
  const rows = await prisma.fifoLayer.findMany({
    where: filters?.productId ? { productId: filters.productId } : undefined,
    orderBy: [{ businessDate: 'asc' }, { seq: 'asc' }],
  });
  const dtos = rows.map(toFifoLayerDto);
  return filters?.onlyRemaining
    ? dtos.filter((l) => new Decimal(l.remainingQty).gt(0))
    : dtos;
}

export async function getInventorySummary() {
  const [products, layers, purchaseDocs] = await Promise.all([
    prisma.product.findMany({ orderBy: [{ sku: 'asc' }] }),
    prisma.fifoLayer.findMany(),
    prisma.tradeDocument.findMany({
      where: { kind: 'purchase', isOpening: false, returned: false },
      orderBy: [{ businessDate: 'asc' }, { createdAt: 'asc' }],
      select: {
        lines: {
          orderBy: { lineIndex: 'asc' },
          select: { productId: true, ratePerEnteredUnit: true },
        },
      },
    }),
  ]);

  // Most recent non-returned purchase line per product (later documents overwrite earlier ones).
  const lastPurchaseRateByProduct = new Map<string, string>();
  for (const doc of purchaseDocs) {
    for (const line of doc.lines) {
      lastPurchaseRateByProduct.set(line.productId, line.ratePerEnteredUnit);
    }
  }

  const byProduct = new Map<string, { qty: Decimal; valuePaisa: number }>();
  for (const l of layers) {
    const cur = byProduct.get(l.productId) ?? { qty: new Decimal(0), valuePaisa: 0 };
    cur.qty = cur.qty.plus(new Decimal(l.remainingQty));
    cur.valuePaisa += fromDbPaisa(l.remainingValuePaisa, 'FifoLayer.remainingValuePaisa');
    byProduct.set(l.productId, cur);
  }

  return products.map((p) => {
    const agg = byProduct.get(p.id) ?? { qty: new Decimal(0), valuePaisa: 0 };
    return {
      productId: p.id,
      sku: p.sku,
      name: p.name,
      unit: p.unit,
      onHandQty: agg.qty.toString(),
      totalValuePaisa: agg.valuePaisa,
      lastPurchaseRate: lastPurchaseRateByProduct.get(p.id) ?? null,
    };
  });
}

export async function postStockEvent(
  rawInput: StockEventInput,
  actor: AuthenticatedActor,
  context: { requestId?: string; ipAddress?: string } = {},
): Promise<{ replayed: boolean; statusCode: number; data: InventoryMovement }> {
  const input = stockEventSchema.parse(rawInput);

  return executeIdempotentCommand({
    requestId: context.requestId,
    actorUserId: actor.userId,
    operation: 'INVENTORY_STOCK_EVENT',
    payload: input,
    statusCode: 201,
    handler: async (tx) => {
      await assertOpenBusinessDate(tx, input.date);

      const product = await tx.product.findUnique({ where: { id: input.productId } });
      if (!product) {
        throw notFoundError('Product not found');
      }
      if (!product.active) {
        throw validationError('Cannot post stock event for an inactive product');
      }
      if (!isValidEntryQty(input.qty, product.unit, false)) {
        throw validationError(`Invalid quantity precision for unit "${product.unit}"`);
      }

      const qtyDec = new Decimal(input.qty);
      const { ref } = await allocateNextSequence(tx, 'doc', 'STK', 4);

      if (input.eventType === 'foc_in') {
        const maxLayer = await tx.fifoLayer.aggregate({
          where: { productId: product.id },
          _max: { seq: true },
        });
        await tx.fifoLayer.create({
          data: {
            productId: product.id,
            sourceRef: ref,
            businessDate: input.date,
            seq: (maxLayer._max.seq ?? 0) + 1,
            isFocZeroCost: true,
            originalQty: qtyDec.toString(),
            remainingQty: qtyDec.toString(),
            originalValuePaisa: 0n,
            remainingValuePaisa: 0n,
          },
        });

        const movement = await tx.inventoryMovement.create({
          data: {
            businessDate: input.date,
            ref,
            productId: product.id,
            unit: product.unit,
            qtyChange: qtyDec.toString(),
            costPaisa: 0n,
            reason: `FOC · ${input.note}`,
            kind: 'foc_in',
            actorUserId: actor.userId,
            actorName: actor.displayName,
          },
        });

        await tx.product.update({
          where: { id: product.id },
          data: { hasActivity: true },
        });

        await recordAudit(tx, {
          actorUserId: actor.userId,
          actorUsername: actor.username,
          actorDisplayName: actor.displayName,
          action: 'STOCK_EVENT_POSTED',
          entityType: 'InventoryMovement',
          entityId: movement.id,
          outcome: 'SUCCESS',
          metadata: { eventType: 'foc_in', ref, productId: product.id, qty: qtyDec.toString() },
          ipAddress: context.ipAddress,
          requestId: context.requestId,
        });

        return toInventoryMovementDto(movement);
      }

      const label = input.eventType === 'expiry' ? 'Expiry' : 'Breakage / Damage';
      const movement = await tx.inventoryMovement.create({
        data: {
          businessDate: input.date,
          ref,
          productId: product.id,
          unit: product.unit,
          qtyChange: qtyDec.neg().toString(),
          costPaisa: 0n,
          reason: `${label} · ${input.note}`,
          kind: input.eventType,
          actorUserId: actor.userId,
          actorName: actor.displayName,
        },
      });

      const consumed = await consumeFifoLayers(tx, {
        productId: product.id,
        qtyDecimal: qtyDec,
        movementId: movement.id,
      });

      const updatedMovement = await tx.inventoryMovement.update({
        where: { id: movement.id },
        data: { costPaisa: toDbPaisa(consumed.totalCostPaisa, 'InventoryMovement.costPaisa') },
      });

      await tx.product.update({
        where: { id: product.id },
        data: { hasActivity: true },
      });

      if (consumed.totalCostPaisa > 0) {
        await createPostedJournalEntry(tx, {
          ref,
          businessDate: input.date,
          entryType: 'Adjustment',
          sourceType: 'InventoryMovement',
          sourceId: movement.id,
          description: `${label} · ${product.name} · ${input.note}`,
          actorUserId: actor.userId,
          actorName: actor.displayName,
          lines: [
            { accountCode: '6020', debitPaisa: consumed.totalCostPaisa, creditPaisa: 0 },
            { accountCode: '1200', debitPaisa: 0, creditPaisa: consumed.totalCostPaisa },
          ],
        });
      }

      await recordAudit(tx, {
        actorUserId: actor.userId,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        action: 'STOCK_EVENT_POSTED',
        entityType: 'InventoryMovement',
        entityId: movement.id,
        outcome: 'SUCCESS',
        metadata: {
          eventType: input.eventType,
          ref,
          productId: product.id,
          qty: qtyDec.toString(),
          costPaisa: consumed.totalCostPaisa,
        },
        ipAddress: context.ipAddress,
        requestId: context.requestId,
      });

      return toInventoryMovementDto(updatedMovement);
    },
  });
}
