import Decimal from 'decimal.js';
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
} from '../../common/transactions/transactionManager';
import { prisma } from '../../lib/prisma';
import {
  openingCashSchema,
  openingContactSchema,
  openingStockSchema,
  type ContactRoleView,
  type JournalEntry,
  type JournalLine,
  type OpeningCashInput,
  type OpeningContactInput,
  type OpeningStockInput,
} from '../../shared';
import type { AuthenticatedActor } from '../../types/express';
import { recordAudit } from '../audit/audit.service';

function toJournalEntryDto(row: {
  id: string;
  ref: string;
  businessDate: string;
  entryType: string;
  sourceId: string | null;
  description: string;
  actorName: string;
  createdAt: Date;
  lines: Array<{
    accountCode: string;
    debitPaisa: bigint;
    creditPaisa: bigint;
    note: string;
  }>;
}): JournalEntry {
  return {
    id: row.id,
    ref: row.ref,
    date: row.businessDate,
    type: row.entryType as JournalEntry['type'],
    desc: row.description,
    sourceId: row.sourceId ?? undefined,
    actorName: row.actorName,
    createdAt: row.createdAt.toISOString(),
    lines: row.lines.map(
      (line): JournalLine => ({
        accountCode: line.accountCode,
        debitPaisa: fromDbPaisa(line.debitPaisa, 'JournalLine.debitPaisa'),
        creditPaisa: fromDbPaisa(line.creditPaisa, 'JournalLine.creditPaisa'),
        note: line.note || undefined,
      }),
    ),
  };
}

export async function listOpeningRegister(): Promise<{
  entries: JournalEntry[];
  documents: Array<{
    id: string;
    ref: string;
    kind: string;
    contactId: string | null;
    businessDate: string;
    totalPaisa: number;
    note: string;
  }>;
  stockMovements: Array<{
    id: string;
    ref: string;
    productId: string;
    unit: string;
    qtyChange: string;
    costPaisa: number;
    businessDate: string;
    reason: string;
  }>;
}> {
  const [journalRows, docRows, movementRows] = await Promise.all([
    prisma.journalEntry.findMany({
      where: { entryType: 'Opening', status: 'POSTED' },
      include: { lines: { orderBy: { lineIndex: 'asc' } } },
      orderBy: [{ businessDate: 'desc' }, { createdAt: 'desc' }],
    }),
    prisma.tradeDocument.findMany({
      where: { isOpening: true, status: 'POSTED' },
      orderBy: [{ businessDate: 'desc' }, { createdAt: 'desc' }],
    }),
    prisma.inventoryMovement.findMany({
      where: { kind: 'opening' },
      orderBy: [{ businessDate: 'desc' }, { createdAt: 'desc' }],
    }),
  ]);

  return {
    entries: journalRows.map(toJournalEntryDto),
    documents: docRows.map((d) => ({
      id: d.id,
      ref: d.ref,
      kind: d.kind,
      contactId: d.contactId,
      businessDate: d.businessDate,
      totalPaisa: fromDbPaisa(d.totalPaisa, 'TradeDocument.totalPaisa'),
      note: d.note,
    })),
    stockMovements: movementRows.map((m) => ({
      id: m.id,
      ref: m.ref,
      productId: m.productId,
      unit: m.unit,
      qtyChange: m.qtyChange,
      costPaisa: fromDbPaisa(m.costPaisa, 'InventoryMovement.costPaisa'),
      businessDate: m.businessDate,
      reason: m.reason,
    })),
  };
}

export async function postOpeningContact(
  rawInput: OpeningContactInput,
  roleView: ContactRoleView,
  actor: AuthenticatedActor,
  context: { requestId?: string; ipAddress?: string } = {},
): Promise<{
  replayed: boolean;
  statusCode: number;
  data: {
    refs: string[];
    journalIds: string[];
    documentIds: string[];
  };
}> {
  const input = openingContactSchema.parse(rawInput);
  const receivablePaisa = toMinorUnits(input.receivable);
  const payablePaisa = toMinorUnits(input.payable);

  return executeIdempotentCommand({
    requestId: context.requestId,
    actorUserId: actor.userId,
    operation: 'OPENING_CONTACT_POST',
    payload: { ...input, roleView },
    statusCode: 201,
    handler: async (tx) => {
      await assertOpenBusinessDate(tx, input.date);

      const contact = await tx.contact.findUnique({ where: { id: input.contactId } });
      if (!contact) {
        throw notFoundError('Contact not found');
      }
      if (!contact.active) {
        throw validationError('Cannot post opening balance for an inactive contact');
      }

      const [existingOpeningDoc, existingOpeningJournal, earlierDoc] = await Promise.all([
        tx.tradeDocument.findFirst({
          where: { contactId: contact.id, isOpening: true },
          select: { id: true, ref: true },
        }),
        tx.journalEntry.findFirst({
          where: {
            entryType: 'Opening',
            status: 'POSTED',
            lines: { some: { contactId: contact.id } },
          },
          select: { id: true, ref: true },
        }),
        tx.tradeDocument.findFirst({
          where: {
            contactId: contact.id,
            businessDate: { lt: input.date },
          },
          select: { id: true, ref: true, businessDate: true },
        }),
      ]);

      if (existingOpeningDoc || existingOpeningJournal) {
        throw conflictError(
          `Opening balance has already been posted for contact "${contact.name}"`,
        );
      }
      if (earlierDoc) {
        throw conflictError(
          `Cannot post opening balance on ${input.date}; earlier document ${earlierDoc.ref} exists on ${earlierDoc.businessDate}`,
        );
      }

      await tx.contact.update({
        where: { id: contact.id },
        data: {
          isCustomer: contact.isCustomer || roleView === 'customer' || roleView === 'party',
          isSupplier: contact.isSupplier || roleView === 'supplier' || roleView === 'party',
          hasActivity: true,
        },
      });

      const { ref: baseRef } = await allocateNextSequence(tx, 'doc', 'OB', 4);
      const refs: string[] = [];
      const journalIds: string[] = [];
      const documentIds: string[] = [];

      if (receivablePaisa > 0) {
        const drRef = `${baseRef}-DR`;
        refs.push(drRef);

        if (roleView === 'supplier') {
          const jv = await createPostedJournalEntry(tx, {
            ref: drRef,
            businessDate: input.date,
            entryType: 'Opening',
            sourceType: 'Contact',
            sourceId: contact.id,
            description: `Opening supplier advance: ${contact.name} (${drRef})`,
            actorUserId: actor.userId,
            actorName: actor.displayName,
            lines: [
              {
                accountCode: '1110',
                debitPaisa: receivablePaisa,
                creditPaisa: 0,
                note: input.note || `Opening supplier advance (${contact.code})`,
                contactId: contact.id,
              },
              {
                accountCode: '3000',
                debitPaisa: 0,
                creditPaisa: receivablePaisa,
                note: `Opening balance offset (${contact.name})`,
              },
            ],
          });
          journalIds.push(jv.id);
        } else {
          const doc = await tx.tradeDocument.create({
            data: {
              ref: drRef,
              kind: 'sale',
              saleType: 'credit',
              isOpening: true,
              status: 'POSTED',
              contactId: contact.id,
              businessDate: input.date,
              note: input.note || 'Opening receivable balance',
              grossPaisa: toDbPaisa(receivablePaisa, 'receivablePaisa'),
              netPaisa: toDbPaisa(receivablePaisa, 'receivablePaisa'),
              totalPaisa: toDbPaisa(receivablePaisa, 'receivablePaisa'),
              paidPaisa: 0n,
              actorUserId: actor.userId,
              actorName: actor.displayName,
            },
          });
          documentIds.push(doc.id);

          const jv = await createPostedJournalEntry(tx, {
            ref: drRef,
            businessDate: input.date,
            entryType: 'Opening',
            sourceType: 'TradeDocument',
            sourceId: doc.id,
            description: `Opening customer receivable: ${contact.name} (${drRef})`,
            actorUserId: actor.userId,
            actorName: actor.displayName,
            lines: [
              {
                accountCode: '1100',
                debitPaisa: receivablePaisa,
                creditPaisa: 0,
                note: input.note || `Opening receivable (${contact.code})`,
                contactId: contact.id,
              },
              {
                accountCode: '3000',
                debitPaisa: 0,
                creditPaisa: receivablePaisa,
                note: `Opening balance offset (${contact.name})`,
              },
            ],
          });
          journalIds.push(jv.id);
        }
      }

      if (payablePaisa > 0) {
        const crRef = `${baseRef}-CR`;
        refs.push(crRef);

        if (roleView === 'customer') {
          const jv = await createPostedJournalEntry(tx, {
            ref: crRef,
            businessDate: input.date,
            entryType: 'Opening',
            sourceType: 'Contact',
            sourceId: contact.id,
            description: `Opening client advance: ${contact.name} (${crRef})`,
            actorUserId: actor.userId,
            actorName: actor.displayName,
            lines: [
              {
                accountCode: '3000',
                debitPaisa: payablePaisa,
                creditPaisa: 0,
                note: `Opening balance offset (${contact.name})`,
              },
              {
                accountCode: '2010',
                debitPaisa: 0,
                creditPaisa: payablePaisa,
                note: input.note || `Opening client advance (${contact.code})`,
                contactId: contact.id,
              },
            ],
          });
          journalIds.push(jv.id);
        } else {
          const doc = await tx.tradeDocument.create({
            data: {
              ref: crRef,
              kind: 'purchase',
              isOpening: true,
              status: 'POSTED',
              contactId: contact.id,
              businessDate: input.date,
              note: input.note || 'Opening payable balance',
              grossPaisa: toDbPaisa(payablePaisa, 'payablePaisa'),
              netPaisa: toDbPaisa(payablePaisa, 'payablePaisa'),
              totalPaisa: toDbPaisa(payablePaisa, 'payablePaisa'),
              paidPaisa: 0n,
              actorUserId: actor.userId,
              actorName: actor.displayName,
            },
          });
          documentIds.push(doc.id);

          const jv = await createPostedJournalEntry(tx, {
            ref: crRef,
            businessDate: input.date,
            entryType: 'Opening',
            sourceType: 'TradeDocument',
            sourceId: doc.id,
            description: `Opening supplier payable: ${contact.name} (${crRef})`,
            actorUserId: actor.userId,
            actorName: actor.displayName,
            lines: [
              {
                accountCode: '3000',
                debitPaisa: payablePaisa,
                creditPaisa: 0,
                note: `Opening balance offset (${contact.name})`,
              },
              {
                accountCode: '2000',
                debitPaisa: 0,
                creditPaisa: payablePaisa,
                note: input.note || `Opening payable (${contact.code})`,
                contactId: contact.id,
              },
            ],
          });
          journalIds.push(jv.id);
        }
      }

      await recordAudit(tx, {
        actorUserId: actor.userId,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        action: 'OPENING_CONTACT_POSTED',
        entityType: 'Contact',
        entityId: contact.id,
        outcome: 'SUCCESS',
        metadata: {
          roleView,
          date: input.date,
          receivablePaisa,
          payablePaisa,
          refs,
          journalIds,
          documentIds,
        },
        ipAddress: context.ipAddress,
        requestId: context.requestId,
      });

      return { refs, journalIds, documentIds };
    },
  });
}

export async function postOpeningStock(
  rawInput: OpeningStockInput,
  actor: AuthenticatedActor,
  context: { requestId?: string; ipAddress?: string } = {},
): Promise<{
  replayed: boolean;
  statusCode: number;
  data: {
    ref: string;
    layerId: string;
    movementId: string;
    journalId: string;
    totalValuePaisa: number;
  };
}> {
  const input = openingStockSchema.parse(rawInput);
  const unitCostPaisa = toMinorUnits(input.cost);

  return executeIdempotentCommand({
    requestId: context.requestId,
    actorUserId: actor.userId,
    operation: 'OPENING_STOCK_POST',
    payload: input,
    statusCode: 201,
    handler: async (tx) => {
      await assertOpenBusinessDate(tx, input.date);

      const product = await tx.product.findUnique({ where: { id: input.productId } });
      if (!product) {
        throw notFoundError('Product not found');
      }
      if (!product.active) {
        throw validationError('Cannot post opening stock for an inactive product');
      }

      const unit = product.unit;
      if (!isValidEntryQty(input.qty, unit, false)) {
        throw validationError(`Invalid opening stock quantity for unit "${unit}"`);
      }

      const existingMovement = await tx.inventoryMovement.findFirst({
        where: { productId: product.id },
        select: { id: true, ref: true },
      });
      if (existingMovement) {
        throw conflictError(
          `Opening stock cannot be posted for ${product.sku} because inventory movements already exist (${existingMovement.ref})`,
        );
      }

      const cleanQty = qtyRound(input.qty);
      const totalValuePaisa = toMinorUnits(
        new Decimal(cleanQty).mul(new Decimal(fromMinorUnits(unitCostPaisa))),
      );
      if (totalValuePaisa <= 0) {
        throw validationError('Opening stock total value must be greater than zero');
      }

      const { ref } = await allocateNextSequence(tx, 'doc', 'OB', 4);
      const maxLayer = await tx.fifoLayer.aggregate({
        where: { productId: product.id },
        _max: { seq: true },
      });
      const nextSeq = (maxLayer._max.seq ?? 0) + 1;

      const layer = await tx.fifoLayer.create({
        data: {
          productId: product.id,
          sourceRef: ref,
          businessDate: input.date,
          seq: nextSeq,
          isFocZeroCost: false,
          originalQty: String(cleanQty),
          remainingQty: String(cleanQty),
          originalValuePaisa: toDbPaisa(totalValuePaisa, 'originalValuePaisa'),
          remainingValuePaisa: toDbPaisa(totalValuePaisa, 'remainingValuePaisa'),
        },
      });

      const movement = await tx.inventoryMovement.create({
        data: {
          businessDate: input.date,
          ref,
          productId: product.id,
          unit,
          qtyChange: String(cleanQty),
          costPaisa: toDbPaisa(unitCostPaisa, 'unitCostPaisa'),
          reason: input.note || 'Opening stock',
          kind: 'opening',
          actorUserId: actor.userId,
          actorName: actor.displayName,
        },
      });

      await tx.product.update({
        where: { id: product.id },
        data: { hasActivity: true },
      });

      const journal = await createPostedJournalEntry(tx, {
        ref,
        businessDate: input.date,
        entryType: 'Opening',
        sourceType: 'InventoryMovement',
        sourceId: movement.id,
        description: `Opening stock: ${product.sku} ${product.name} (${ref})`,
        actorUserId: actor.userId,
        actorName: actor.displayName,
        lines: [
          {
            accountCode: '1200',
            debitPaisa: totalValuePaisa,
            creditPaisa: 0,
            note: `${product.sku} ${product.name} (${cleanQty} ${unit})`,
          },
          {
            accountCode: '3000',
            debitPaisa: 0,
            creditPaisa: totalValuePaisa,
            note: `Opening stock offset (${product.sku})`,
          },
        ],
      });

      await recordAudit(tx, {
        actorUserId: actor.userId,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        action: 'OPENING_STOCK_POSTED',
        entityType: 'Product',
        entityId: product.id,
        outcome: 'SUCCESS',
        metadata: {
          ref,
          date: input.date,
          qty: cleanQty,
          unitCostPaisa,
          totalValuePaisa,
          layerId: layer.id,
          movementId: movement.id,
          journalId: journal.id,
        },
        ipAddress: context.ipAddress,
        requestId: context.requestId,
      });

      return {
        ref,
        layerId: layer.id,
        movementId: movement.id,
        journalId: journal.id,
        totalValuePaisa,
      };
    },
  });
}

export async function postOpeningCash(
  rawInput: OpeningCashInput,
  actor: AuthenticatedActor,
  context: { requestId?: string; ipAddress?: string } = {},
): Promise<{
  replayed: boolean;
  statusCode: number;
  data: {
    ref: string;
    journalId: string;
    accountCode: string;
    amountPaisa: number;
  };
}> {
  const input = openingCashSchema.parse(rawInput);
  const amountPaisa = toMinorUnits(input.amount);

  return executeIdempotentCommand({
    requestId: context.requestId,
    actorUserId: actor.userId,
    operation: 'OPENING_CASH_POST',
    payload: input,
    statusCode: 201,
    handler: async (tx) => {
      await assertOpenBusinessDate(tx, input.date);

      const account = await tx.chartAccount.findUnique({
        where: { code: input.accountCode },
      });
      if (!account) {
        throw notFoundError(`Account "${input.accountCode}" not found`);
      }
      if (!account.active || !account.isCashBank) {
        throw validationError(
          `Account "${account.code} (${account.name})" must be an active Cash/Bank account`,
        );
      }

      const existingLine = await tx.journalLine.findFirst({
        where: { accountCode: account.code },
        select: { id: true },
      });
      if (existingLine) {
        throw conflictError(
          `Opening cash balance cannot be posted to "${account.code} (${account.name})" because ledger entries already exist`,
        );
      }

      const { ref } = await allocateNextSequence(tx, 'doc', 'OB', 4);
      const journal = await createPostedJournalEntry(tx, {
        ref,
        businessDate: input.date,
        entryType: 'Opening',
        sourceType: 'ChartAccount',
        sourceId: account.code,
        description: `Opening cash/bank balance: ${account.code} ${account.name} (${ref})`,
        actorUserId: actor.userId,
        actorName: actor.displayName,
        lines: [
          {
            accountCode: account.code,
            debitPaisa: amountPaisa,
            creditPaisa: 0,
            note: input.note || `Opening balance (${account.name})`,
          },
          {
            accountCode: '3000',
            debitPaisa: 0,
            creditPaisa: amountPaisa,
            note: `Opening cash/bank offset (${account.code})`,
          },
        ],
      });

      await recordAudit(tx, {
        actorUserId: actor.userId,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        action: 'OPENING_CASH_POSTED',
        entityType: 'ChartAccount',
        entityId: account.code,
        outcome: 'SUCCESS',
        metadata: {
          ref,
          date: input.date,
          accountCode: account.code,
          amountPaisa,
          journalId: journal.id,
        },
        ipAddress: context.ipAddress,
        requestId: context.requestId,
      });

      return {
        ref,
        journalId: journal.id,
        accountCode: account.code,
        amountPaisa,
      };
    },
  });
}
