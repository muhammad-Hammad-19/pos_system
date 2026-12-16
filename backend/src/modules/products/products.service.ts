import Decimal from 'decimal.js';
import { z } from 'zod';
import {
  conflictError,
  notFoundError,
  validationError,
} from '../../common/errors/AppError';
import {
  fromDbPaisa,
  fromMinorUnits,
  isValidEntryQty,
  qtyRound,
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
  ALL_UNITS,
  isSingleCountUnit,
  packageSizesSchema,
  productUpsertSchema,
  UOM_GROUPS,
  type BulkImportResult,
  type BulkImportRowInput,
  type Product,
  type ProductUpsertInput,
} from '../../shared';
import type { AuthenticatedActor } from '../../types/express';
import { recordAudit } from '../audit/audit.service';
import { getUnitSettings } from '../units/units.service';

export const bulkImportRowSchema = z.object({
  rowNumber: z.number().int().positive().optional().default(1),
  name: z.string().trim().min(1, 'Product name is required').max(140),
  nameUr: z.string().trim().max(140).default(''),
  category: z.string().trim().min(1, 'Category is required').max(80),
  unit: z.string().trim().min(1, 'Unit is required'),
  openingQty: z.string().trim().default('0'),
  minStock: z.string().trim().default('0'),
  cost: z.string().trim().default('0'),
  wholesale: z.string().trim().default('0'),
  retail: z.string().trim().default('0'),
});

const IMAGE_DATA_URL_RE = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;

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

function findMeasureCategoryForUnit(unit: string): string | null {
  const group = UOM_GROUPS.find((g) => g.units.some((u) => u.name === unit));
  return group ? group.category : null;
}

function assertValidPictureDataUrl(pictureDataUrl: string | undefined): string {
  const trimmed = (pictureDataUrl ?? '').trim();
  if (!trimmed) {
    return '';
  }
  if (!IMAGE_DATA_URL_RE.test(trimmed)) {
    throw validationError('Product picture must be a valid base64 PNG, JPG, WEBP, or GIF data URL');
  }
  return trimmed;
}

function formatPaisaToRupeeString(paisa: bigint): string {
  return new Decimal(fromDbPaisa(paisa)).div(100).toFixed(2);
}

export function toProductDto(row: {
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
  minStockQty: string;
  costPaisa: bigint;
  wholesalePaisa: bigint;
  retailPaisa: bigint;
  packRatiosJson: string;
  active: boolean;
  hasActivity: boolean;
  createdAt: Date;
  updatedAt: Date;
}): Product {
  return {
    id: row.id,
    sku: row.sku,
    name: row.name,
    nameUr: row.nameUr,
    category: row.category,
    measureCategory: row.measureCategory,
    unit: row.unit,
    packing: row.packing,
    barcode: row.barcode,
    pictureDataUrl: row.pictureDataUrl,
    minStock: row.minStockQty,
    cost: formatPaisaToRupeeString(row.costPaisa),
    wholesale: formatPaisaToRupeeString(row.wholesalePaisa),
    retail: formatPaisaToRupeeString(row.retailPaisa),
    packRatios: parsePackRatios(row.packRatiosJson),
    openingStock: '0',
    active: row.active,
    hasActivity: row.hasActivity,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function assertUniqueBarcodeAndSku(
  tx: PrismaTx,
  barcode: string,
  excludeProductId?: string,
): Promise<void> {
  const normalized = barcode.trim().toLowerCase();
  const candidates = await tx.product.findMany({
    where: excludeProductId ? { id: { not: excludeProductId } } : undefined,
    select: { id: true, sku: true, barcode: true, name: true },
  });

  const duplicate = candidates.find(
    (p) =>
      p.barcode.trim().toLowerCase() === normalized ||
      p.sku.trim().toLowerCase() === normalized,
  );
  if (duplicate) {
    throw conflictError(
      `Barcode "${barcode}" is already assigned to ${duplicate.sku} (${duplicate.name})`,
    );
  }
}

export async function listProducts(filters?: {
  search?: string;
  category?: string;
  activeOnly?: boolean;
}): Promise<Product[]> {
  const rows = await prisma.product.findMany({
    where: {
      ...(filters?.activeOnly ? { active: true } : {}),
      ...(filters?.category ? { category: filters.category } : {}),
    },
    orderBy: [{ sku: 'asc' }],
  });

  let dtos = rows.map(toProductDto);
  const q = filters?.search?.trim().toLowerCase();
  if (q) {
    dtos = dtos.filter(
      (p) =>
        p.sku.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        p.nameUr.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q),
    );
  }
  return dtos;
}

export async function getProductById(id: string): Promise<Product> {
  const row = await prisma.product.findUnique({ where: { id } });
  if (!row) {
    throw notFoundError('Product not found');
  }
  return toProductDto(row);
}

export async function upsertProduct(
  rawInput: ProductUpsertInput & { sku?: string; active?: boolean },
  actor: AuthenticatedActor,
  context: { requestId?: string; ipAddress?: string } = {},
): Promise<{ replayed: boolean; statusCode: number; data: Product }> {
  const input = productUpsertSchema.parse(rawInput);
  const pictureDataUrl = assertValidPictureDataUrl(input.pictureDataUrl);
  const packRatios = input.packRatios ?? {};

  return executeIdempotentCommand({
    requestId: context.requestId,
    actorUserId: actor.userId,
    operation: input.id ? 'PRODUCTS_UPDATE' : 'PRODUCTS_CREATE',
    payload: { ...input, pictureDataUrl, packRatios, sku: rawInput.sku, active: rawInput.active },
    statusCode: input.id ? 200 : 201,
    handler: async (tx) => {
      const costPaisa = toMinorUnits(input.cost);
      const wholesalePaisa = toMinorUnits(input.wholesale);
      const retailPaisa = toMinorUnits(input.retail);

      if (input.id) {
        const existing = await tx.product.findUnique({ where: { id: input.id } });
        if (!existing) {
          throw notFoundError('Product not found');
        }

        if (rawInput.sku && rawInput.sku.trim() && rawInput.sku.trim() !== existing.sku) {
          throw conflictError('Product SKU cannot be changed once created');
        }
        if (
          input.measureCategory !== existing.measureCategory ||
          input.unit !== existing.unit
        ) {
          throw conflictError(
            'Product base unit and measure category are immutable once created',
          );
        }

        const effectiveUnit = existing.unit;
        if (!isValidEntryQty(input.minStock, effectiveUnit, true)) {
          throw validationError(`Invalid minimum stock quantity for unit "${effectiveUnit}"`);
        }

        if (Object.keys(packRatios).length > 0 && !isSingleCountUnit(effectiveUnit)) {
          throw validationError(
            'Package sizes are only supported for Piece, Unit, or Quantity products',
          );
        }

        const barcode = (input.barcode ?? '').trim() || existing.sku;
        await assertUniqueBarcodeAndSku(tx, barcode, existing.id);

        const updated = await tx.product.update({
          where: { id: existing.id },
          data: {
            name: input.name.trim(),
            nameUr: (input.nameUr ?? '').trim(),
            category: input.category.trim(),
            packing: (input.packing ?? '').trim(),
            barcode,
            pictureDataUrl,
            minStockQty: String(qtyRound(input.minStock)),
            costPaisa: toDbPaisa(costPaisa, 'costPaisa'),
            wholesalePaisa: toDbPaisa(wholesalePaisa, 'wholesalePaisa'),
            retailPaisa: toDbPaisa(retailPaisa, 'retailPaisa'),
            packRatiosJson: JSON.stringify(
              isSingleCountUnit(effectiveUnit) ? packRatios : {},
            ),
            active: rawInput.active ?? existing.active,
          },
        });

        const dto = toProductDto(updated);
        await recordAudit(tx, {
          actorUserId: actor.userId,
          actorUsername: actor.username,
          actorDisplayName: actor.displayName,
          action: 'PRODUCT_UPDATED',
          entityType: 'Product',
          entityId: dto.id,
          outcome: 'SUCCESS',
          before: toProductDto(existing),
          after: dto,
          ipAddress: context.ipAddress,
          requestId: context.requestId,
        });
        return dto;
      }

      const group = UOM_GROUPS.find((g) => g.category === input.measureCategory);
      if (!group || !group.units.some((u) => u.name === input.unit)) {
        throw validationError(
          `Unit "${input.unit}" does not belong to measure category "${input.measureCategory}"`,
        );
      }

      const unitSettings = await getUnitSettings(tx);
      if (!unitSettings.enabledUnits.includes(input.unit)) {
        throw validationError(`Unit "${input.unit}" is currently disabled in Unit Settings`);
      }

      if (!isValidEntryQty(input.minStock, input.unit, true)) {
        throw validationError(`Invalid minimum stock quantity for unit "${input.unit}"`);
      }

      if (Object.keys(packRatios).length > 0 && !isSingleCountUnit(input.unit)) {
        throw validationError(
          'Package sizes are only supported for Piece, Unit, or Quantity products',
        );
      }

      const { ref: sku } = await allocateNextSequence(tx, 'product_sku', 'BT', 3);
      const barcode = (input.barcode ?? '').trim() || sku;
      await assertUniqueBarcodeAndSku(tx, barcode);

      const created = await tx.product.create({
        data: {
          sku,
          name: input.name.trim(),
          nameUr: (input.nameUr ?? '').trim(),
          category: input.category.trim(),
          measureCategory: input.measureCategory,
          unit: input.unit,
          packing: (input.packing ?? '').trim(),
          barcode,
          pictureDataUrl,
          minStockQty: String(qtyRound(input.minStock)),
          costPaisa: toDbPaisa(costPaisa, 'costPaisa'),
          wholesalePaisa: toDbPaisa(wholesalePaisa, 'wholesalePaisa'),
          retailPaisa: toDbPaisa(retailPaisa, 'retailPaisa'),
          packRatiosJson: JSON.stringify(
            isSingleCountUnit(input.unit) ? packRatios : {},
          ),
          active: rawInput.active ?? true,
          hasActivity: false,
          createdByUserId: actor.userId,
        },
      });

      const dto = toProductDto(created);
      await recordAudit(tx, {
        actorUserId: actor.userId,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        action: 'PRODUCT_CREATED',
        entityType: 'Product',
        entityId: dto.id,
        outcome: 'SUCCESS',
        after: dto,
        ipAddress: context.ipAddress,
        requestId: context.requestId,
      });
      return dto;
    },
  });
}

export async function updateProductPackageSizes(
  id: string,
  rawPackRatios: Record<string, number>,
  actor: AuthenticatedActor,
  context: { requestId?: string; ipAddress?: string } = {},
): Promise<{ replayed: boolean; statusCode: number; data: Product }> {
  const parsed = packageSizesSchema.parse({ productId: id, packRatios: rawPackRatios });

  return executeIdempotentCommand({
    requestId: context.requestId,
    actorUserId: actor.userId,
    operation: 'PRODUCTS_UPDATE_PACK_SIZES',
    payload: parsed,
    statusCode: 200,
    handler: async (tx) => {
      const existing = await tx.product.findUnique({ where: { id } });
      if (!existing) {
        throw notFoundError('Product not found');
      }
      if (!isSingleCountUnit(existing.unit)) {
        throw validationError(
          'Package sizes are only supported for Piece, Unit, or Quantity products',
        );
      }

      const updated = await tx.product.update({
        where: { id },
        data: { packRatiosJson: JSON.stringify(parsed.packRatios) },
      });

      const dto = toProductDto(updated);
      await recordAudit(tx, {
        actorUserId: actor.userId,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        action: 'PRODUCT_PACK_SIZES_UPDATED',
        entityType: 'Product',
        entityId: id,
        outcome: 'SUCCESS',
        before: parsePackRatios(existing.packRatiosJson),
        after: parsed.packRatios,
        ipAddress: context.ipAddress,
        requestId: context.requestId,
      });
      return dto;
    },
  });
}

export async function setProductActive(
  id: string,
  active: boolean,
  actor: AuthenticatedActor,
  context: { requestId?: string; ipAddress?: string } = {},
): Promise<{ replayed: boolean; statusCode: number; data: Product }> {
  return executeIdempotentCommand({
    requestId: context.requestId,
    actorUserId: actor.userId,
    operation: 'PRODUCTS_SET_ACTIVE',
    payload: { id, active },
    statusCode: 200,
    handler: async (tx) => {
      const existing = await tx.product.findUnique({ where: { id } });
      if (!existing) {
        throw notFoundError('Product not found');
      }

      const updated = await tx.product.update({
        where: { id },
        data: { active },
      });
      const dto = toProductDto(updated);

      await recordAudit(tx, {
        actorUserId: actor.userId,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        action: 'PRODUCT_STATUS_CHANGED',
        entityType: 'Product',
        entityId: id,
        outcome: 'SUCCESS',
        before: { active: existing.active },
        after: { active },
        ipAddress: context.ipAddress,
        requestId: context.requestId,
      });
      return dto;
    },
  });
}

export async function deleteProduct(
  id: string,
  actor: AuthenticatedActor,
  context: { requestId?: string; ipAddress?: string } = {},
): Promise<{ replayed: boolean; statusCode: number; data: { deletedId: string } }> {
  return executeIdempotentCommand({
    requestId: context.requestId,
    actorUserId: actor.userId,
    operation: 'PRODUCTS_DELETE',
    payload: { id },
    statusCode: 200,
    handler: async (tx) => {
      const existing = await tx.product.findUnique({ where: { id } });
      if (!existing) {
        throw notFoundError('Product not found');
      }

      const [docLines, returnLines, fifoLayers, movements] = await Promise.all([
        tx.tradeDocumentLine.count({ where: { productId: id } }),
        tx.returnLine.count({ where: { productId: id } }),
        tx.fifoLayer.count({ where: { productId: id } }),
        tx.inventoryMovement.count({ where: { productId: id } }),
      ]);

      if (
        existing.hasActivity ||
        docLines > 0 ||
        returnLines > 0 ||
        fifoLayers > 0 ||
        movements > 0
      ) {
        throw conflictError(
          'Cannot delete product with inventory or transaction activity; deactivate it instead',
        );
      }

      await tx.product.delete({ where: { id } });
      await recordAudit(tx, {
        actorUserId: actor.userId,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        action: 'PRODUCT_DELETED',
        entityType: 'Product',
        entityId: id,
        outcome: 'SUCCESS',
        before: toProductDto(existing),
        ipAddress: context.ipAddress,
        requestId: context.requestId,
      });

      return { deletedId: id };
    },
  });
}

export async function bulkImportProducts(
  rowsInput: BulkImportRowInput[],
  openingDateInput: string | undefined,
  actor: AuthenticatedActor,
  context: { requestId?: string; ipAddress?: string } = {},
): Promise<{ replayed: boolean; statusCode: number; data: BulkImportResult }> {
  if (!Array.isArray(rowsInput) || rowsInput.length === 0) {
    throw validationError('At least one product row is required for bulk import');
  }
  if (rowsInput.length > 1000) {
    throw validationError('Bulk import is limited to 1000 rows per batch');
  }

  const parsedRows = rowsInput.map((row, idx) => {
    const parsed = bulkImportRowSchema.safeParse(row);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      throw validationError(
        `Row ${idx + 1} (${firstIssue?.path.join('.') || 'row'}): ${firstIssue?.message ?? 'Invalid row'}`,
      );
    }
    return parsed.data;
  });

  const openingDate = openingDateInput?.trim() || new Date().toISOString().slice(0, 10);

  return executeIdempotentCommand({
    requestId: context.requestId,
    actorUserId: actor.userId,
    operation: 'PRODUCTS_BULK_IMPORT',
    payload: { rows: parsedRows, openingDate },
    statusCode: 201,
    handler: async (tx) => {
      const hasOpeningQty = parsedRows.some((r) => {
        try {
          return new Decimal(r.openingQty || '0').gt(0);
        } catch {
          return false;
        }
      });
      if (hasOpeningQty) {
        await assertOpenBusinessDate(tx, openingDate);
      }

      const unitSettings = await getUnitSettings(tx);
      const enabledUnits = new Set<string>(unitSettings.enabledUnits);

      const existingProducts = await tx.product.findMany({
        select: { name: true, unit: true, sku: true, barcode: true },
      });

      const existingNameUnitKeys = new Set(
        existingProducts.map((p) => `${p.name.trim().toLowerCase()}|${p.unit}`),
      );
      const existingBarcodes = new Set(
        existingProducts.flatMap((p) => [
          p.barcode.trim().toLowerCase(),
          p.sku.trim().toLowerCase(),
        ]),
      );

      const createdProducts: Product[] = [];
      let openingCount = 0;

      for (let i = 0; i < parsedRows.length; i += 1) {
        const row = parsedRows[i]!;
        const rowNum = i + 1;
        const unit = row.unit;

        if (!ALL_UNITS.includes(unit)) {
          throw validationError(`Row ${rowNum}: Unsupported unit "${unit}"`);
        }
        if (!enabledUnits.has(unit)) {
          throw validationError(`Row ${rowNum}: Unit "${unit}" is disabled in Unit Settings`);
        }

        const measureCategory = findMeasureCategoryForUnit(unit);
        if (!measureCategory) {
          throw validationError(`Row ${rowNum}: Unsupported unit "${unit}"`);
        }

        const nameUnitKey = `${row.name.trim().toLowerCase()}|${unit}`;
        if (existingNameUnitKeys.has(nameUnitKey)) {
          throw conflictError(
            `Row ${rowNum}: Duplicate product "${row.name.trim()}" with unit "${unit}"`,
          );
        }
        existingNameUnitKeys.add(nameUnitKey);

        if (!isValidEntryQty(row.openingQty, unit, true)) {
          throw validationError(`Row ${rowNum}: Invalid opening quantity for unit "${unit}"`);
        }
        if (!isValidEntryQty(row.minStock, unit, true)) {
          throw validationError(`Row ${rowNum}: Invalid min stock quantity for unit "${unit}"`);
        }

        let costPaisa: number;
        let wholesalePaisa: number;
        let retailPaisa: number;
        try {
          costPaisa = toMinorUnits(row.cost);
          wholesalePaisa = toMinorUnits(row.wholesale);
          retailPaisa = toMinorUnits(row.retail);
        } catch {
          throw validationError(`Row ${rowNum}: Invalid monetary amount`);
        }
        if (costPaisa < 0 || wholesalePaisa < 0 || retailPaisa < 0) {
          throw validationError(`Row ${rowNum}: Prices cannot be negative`);
        }

        const { ref: sku } = await allocateNextSequence(tx, 'product_sku', 'BT', 3);
        const barcode = sku;
        const normalizedBarcode = barcode.toLowerCase();

        if (existingBarcodes.has(normalizedBarcode)) {
          throw conflictError(`Row ${rowNum}: Duplicate barcode "${barcode}"`);
        }
        existingBarcodes.add(normalizedBarcode);

        const openingDec = new Decimal(row.openingQty || '0');
        const hasOpening = openingDec.gt(0);

        const created = await tx.product.create({
          data: {
            sku,
            name: row.name.trim(),
            nameUr: (row.nameUr ?? '').trim(),
            category: row.category.trim(),
            measureCategory,
            unit,
            packing: '',
            barcode,
            pictureDataUrl: '',
            minStockQty: String(qtyRound(row.minStock)),
            costPaisa: toDbPaisa(costPaisa, 'costPaisa'),
            wholesalePaisa: toDbPaisa(wholesalePaisa, 'wholesalePaisa'),
            retailPaisa: toDbPaisa(retailPaisa, 'retailPaisa'),
            packRatiosJson: '{}',
            active: true,
            hasActivity: hasOpening,
            createdByUserId: actor.userId,
          },
        });

        if (hasOpening) {
          openingCount += 1;
          const cleanQty = qtyRound(row.openingQty);
          const totalValuePaisa = toMinorUnits(
            new Decimal(cleanQty).mul(new Decimal(fromMinorUnits(costPaisa))),
          );
          const { ref: stkRef } = await allocateNextSequence(tx, 'doc', 'STK', 4);

          await tx.fifoLayer.create({
            data: {
              productId: created.id,
              sourceRef: stkRef,
              businessDate: openingDate,
              seq: 1,
              isFocZeroCost: false,
              originalQty: String(cleanQty),
              remainingQty: String(cleanQty),
              originalValuePaisa: toDbPaisa(totalValuePaisa, 'originalValuePaisa'),
              remainingValuePaisa: toDbPaisa(totalValuePaisa, 'remainingValuePaisa'),
            },
          });

          const movement = await tx.inventoryMovement.create({
            data: {
              businessDate: openingDate,
              ref: stkRef,
              productId: created.id,
              unit,
              qtyChange: String(cleanQty),
              costPaisa: toDbPaisa(costPaisa, 'costPaisa'),
              reason: 'Bulk import opening stock',
              kind: 'opening',
              actorUserId: actor.userId,
              actorName: actor.displayName,
            },
          });

          if (totalValuePaisa > 0) {
            await createPostedJournalEntry(tx, {
              ref: stkRef,
              businessDate: openingDate,
              entryType: 'Opening',
              sourceType: 'InventoryMovement',
              sourceId: movement.id,
              description: `Bulk import opening stock: ${created.sku} ${created.name}`,
              actorUserId: actor.userId,
              actorName: actor.displayName,
              lines: [
                {
                  accountCode: '1200',
                  debitPaisa: totalValuePaisa,
                  creditPaisa: 0,
                  note: `${created.sku} ${created.name}`,
                },
                {
                  accountCode: '3000',
                  debitPaisa: 0,
                  creditPaisa: totalValuePaisa,
                  note: `Bulk import opening stock: ${created.sku}`,
                },
              ],
            });
          }
        }

        createdProducts.push(toProductDto(created));
      }

      await recordAudit(tx, {
        actorUserId: actor.userId,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        action: 'PRODUCTS_BULK_IMPORTED',
        entityType: 'Product',
        entityId: `batch_${createdProducts.length}`,
        outcome: 'SUCCESS',
        metadata: {
          importedCount: createdProducts.length,
          openingCount,
          openingDate,
        },
        ipAddress: context.ipAddress,
        requestId: context.requestId,
      });

      return {
        importedCount: createdProducts.length,
        products: createdProducts,
      };
    },
  });
}
