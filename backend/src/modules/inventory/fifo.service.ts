import Decimal from 'decimal.js';
import { conflictError } from '../../common/errors/AppError';
import { fromDbPaisa, qtyRound, toDbPaisa } from '../../common/precision/money';
import type { PrismaTx } from '../../common/transactions/transactionManager';
import { calculateFifoConsumption, type FifoLayer as SharedFifoLayer } from '../../shared';

export interface ConsumedLayerDetail {
  layerId: string;
  qty: string;
  costPaisa: number;
}

export async function consumeFifoLayers(
  tx: PrismaTx,
  params: {
    productId: string;
    qtyDecimal: Decimal;
    movementId: string;
  },
): Promise<{ totalCostPaisa: number; allocations: ConsumedLayerDetail[] }> {
  const dbLayers = await tx.fifoLayer.findMany({
    where: { productId: params.productId },
    orderBy: [{ businessDate: 'asc' }, { seq: 'asc' }],
  });

  const sharedLayers: SharedFifoLayer[] = dbLayers.map((l) => ({
    id: l.id,
    productId: l.productId,
    sourceRef: l.sourceRef,
    sourceDocId: l.sourceDocId ?? undefined,
    businessDate: l.businessDate,
    seq: l.seq,
    originalQty: l.originalQty,
    remainingQty: l.remainingQty,
    originalValuePaisa: fromDbPaisa(l.originalValuePaisa, 'FifoLayer.originalValuePaisa'),
    remainingValuePaisa: fromDbPaisa(l.remainingValuePaisa, 'FifoLayer.remainingValuePaisa'),
  }));

  const consumed = calculateFifoConsumption(sharedLayers, params.qtyDecimal);
  if (!consumed.ok) {
    throw conflictError('Insufficient stock available for FIFO consumption');
  }

  for (const upd of consumed.data.updatedLayers) {
    await tx.fifoLayer.update({
      where: { id: upd.layerId },
      data: {
        remainingQty: upd.remainingQty,
        remainingValuePaisa: toDbPaisa(upd.remainingValuePaisa, 'FifoLayer.remainingValuePaisa'),
      },
    });
  }

  for (const alloc of consumed.data.allocations) {
    await tx.fifoAllocation.create({
      data: {
        layerId: alloc.layerId,
        movementId: params.movementId,
        productId: params.productId,
        direction: 'out',
        qty: alloc.qty,
        costPaisa: toDbPaisa(alloc.costPaisa, 'FifoAllocation.costPaisa'),
      },
    });
  }

  return {
    totalCostPaisa: consumed.data.totalCostPaisa,
    allocations: consumed.data.allocations,
  };
}

export async function consumeSpecificFifoLayer(
  tx: PrismaTx,
  params: {
    layerId: string;
    qtyDecimal: Decimal;
    movementId: string;
  },
): Promise<{ costPaisa: number; remainingQty: string; remainingValuePaisa: number }> {
  const layer = await tx.fifoLayer.findUnique({ where: { id: params.layerId } });
  if (!layer) {
    throw conflictError('Original FIFO layer not found for purchase return');
  }

  const layerRemQty = new Decimal(layer.remainingQty);
  if (layerRemQty.lt(params.qtyDecimal)) {
    throw conflictError('Stock from this purchase layer has already been consumed');
  }

  const layerRemVal = fromDbPaisa(layer.remainingValuePaisa, 'FifoLayer.remainingValuePaisa');
  const isFull = params.qtyDecimal.eq(layerRemQty);
  const costPaisa = isFull
    ? layerRemVal
    : new Decimal(layerRemVal)
        .mul(params.qtyDecimal)
        .div(layerRemQty)
        .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
        .toNumber();

  const nextQty = qtyRound(layerRemQty.minus(params.qtyDecimal)).toString();
  const nextVal = Math.max(0, layerRemVal - costPaisa);

  await tx.fifoLayer.update({
    where: { id: layer.id },
    data: {
      remainingQty: nextQty,
      remainingValuePaisa: toDbPaisa(nextVal, 'FifoLayer.remainingValuePaisa'),
    },
  });

  await tx.fifoAllocation.create({
    data: {
      layerId: layer.id,
      movementId: params.movementId,
      productId: layer.productId,
      direction: 'out',
      qty: params.qtyDecimal.toString(),
      costPaisa: toDbPaisa(costPaisa, 'FifoAllocation.costPaisa'),
    },
  });

  return { costPaisa, remainingQty: nextQty, remainingValuePaisa: nextVal };
}
