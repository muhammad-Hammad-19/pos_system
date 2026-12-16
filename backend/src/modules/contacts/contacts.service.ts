import {
  conflictError,
  notFoundError,
} from '../../common/errors/AppError';
import { normalizePakistaniPhone } from '../../common/precision/money';
import {
  allocateNextSequence,
  executeIdempotentCommand,
  type PrismaTx,
} from '../../common/transactions/transactionManager';
import { prisma } from '../../lib/prisma';
import type {
  Contact,
  ContactRoleView,
  ContactUpsertInput,
  ContactUpsertOutcome,
} from '../../shared';
import type { AuthenticatedActor } from '../../types/express';
import { recordAudit } from '../audit/audit.service';

function toContactDto(row: {
  id: string;
  code: string;
  name: string;
  nameUr: string;
  phone: string;
  normalizedPhone: string;
  address: string;
  email: string;
  accountName: string;
  accountTitle: string;
  ibanNumber: string;
  accountNo: string;
  isCustomer: boolean;
  isSupplier: boolean;
  active: boolean;
  hasActivity: boolean;
  createdAt: Date;
  updatedAt: Date;
}): Contact {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    nameUr: row.nameUr,
    phone: row.phone,
    normalizedPhone: row.normalizedPhone,
    address: row.address,
    email: row.email,
    accountName: row.accountName,
    accountTitle: row.accountTitle,
    ibanNumber: row.ibanNumber,
    accountNo: row.accountNo,
    isCustomer: row.isCustomer,
    isSupplier: row.isSupplier,
    active: row.active,
    hasActivity: row.hasActivity,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export interface ListContactsOptions {
  roleView?: ContactRoleView;
  search?: string;
  activeOnly?: boolean;
}

export async function listContacts(options: ListContactsOptions = {}): Promise<Contact[]> {
  const rows = await prisma.contact.findMany({
    where: {
      ...(options.roleView === 'customer' ? { isCustomer: true } : {}),
      ...(options.roleView === 'supplier' ? { isSupplier: true } : {}),
      ...(options.roleView === 'party' ? { isCustomer: true, isSupplier: true } : {}),
      ...(options.activeOnly ? { active: true } : {}),
    },
    orderBy: [{ code: 'asc' }],
  });

  const search = options.search?.trim().toLowerCase();
  const filtered = search
    ? rows.filter(
        (r) =>
          r.code.toLowerCase().includes(search) ||
          r.name.toLowerCase().includes(search) ||
          r.nameUr.toLowerCase().includes(search) ||
          r.phone.toLowerCase().includes(search) ||
          r.normalizedPhone.includes(normalizePakistaniPhone(search) || search),
      )
    : rows;

  return filtered.map(toContactDto);
}

export async function getContactById(id: string): Promise<Contact> {
  const row = await prisma.contact.findUnique({ where: { id } });
  if (!row) {
    throw notFoundError('contacts.notFound');
  }
  return toContactDto(row);
}

export async function upsertContact(
  input: ContactUpsertInput,
  actor: AuthenticatedActor,
  ctx: { ipAddress?: string | null; requestId?: string | null },
): Promise<{ statusCode: number; outcome: ContactUpsertOutcome }> {
  const editId = input.id?.trim() || undefined;
  const normalizedPhone = normalizePakistaniPhone(input.phone);

  const execResult = await executeIdempotentCommand<ContactUpsertOutcome>({
    requestId: ctx.requestId ?? undefined,
    actorUserId: actor.userId,
    operation: editId ? 'contacts.update' : 'contacts.upsert',
    statusCode: editId ? 200 : 201,
    payload: {
      id: editId ?? null,
      roleView: input.roleView,
      confirmDualRole: Boolean(input.confirmDualRole),
      name: input.name.trim(),
      nameUr: input.nameUr.trim(),
      phone: input.phone.trim(),
      address: input.address.trim(),
      email: input.email.trim(),
      accountName: (input.accountName ?? '').trim(),
      accountTitle: (input.accountTitle ?? '').trim(),
      ibanNumber: (input.ibanNumber ?? '').trim(),
      accountNo: (input.accountNo ?? '').trim(),
    },
    handler: async (tx: PrismaTx) => {
      const editing = editId ? await tx.contact.findUnique({ where: { id: editId } }) : null;
      if (editId && !editing) {
        throw notFoundError('contacts.notFound');
      }

      const phoneConflict = normalizedPhone
        ? await tx.contact.findFirst({
            where: {
              normalizedPhone,
              ...(editing ? { id: { not: editing.id } } : {}),
            },
          })
        : null;

      if (phoneConflict) {
        const alreadyHasRole =
          (input.roleView === 'customer' && phoneConflict.isCustomer) ||
          (input.roleView === 'supplier' && phoneConflict.isSupplier) ||
          (input.roleView === 'party' &&
            phoneConflict.isCustomer &&
            phoneConflict.isSupplier);

        if (editing || alreadyHasRole) {
          throw conflictError('contacts.phoneExistsError');
        }

        if (!input.confirmDualRole) {
          return {
            status: 'needs_dual_role_confirmation',
            existingContact: toContactDto(phoneConflict),
          };
        }

        const beforeDto = toContactDto(phoneConflict);
        const upgraded = await tx.contact.update({
          where: { id: phoneConflict.id },
          data: {
            isCustomer: true,
            isSupplier: true,
            active: true,
          },
        });
        const afterDto = toContactDto(upgraded);

        await recordAudit(tx, {
          actorUserId: actor.userId,
          actorUsername: actor.username,
          actorDisplayName: actor.displayName,
          action: 'CONTACT_DUAL_ROLE_UPGRADED',
          entityType: 'Contact',
          entityId: upgraded.id,
          outcome: 'SUCCESS',
          before: beforeDto,
          after: afterDto,
          ipAddress: ctx.ipAddress ?? null,
          requestId: ctx.requestId ?? null,
        });

        return { status: 'saved', contact: afterDto };
      }

      if (editing) {
        const beforeDto = toContactDto(editing);
        const updated = await tx.contact.update({
          where: { id: editing.id },
          data: {
            name: input.name.trim(),
            nameUr: input.nameUr.trim(),
            phone: input.phone.trim(),
            normalizedPhone,
            address: input.address.trim(),
            email: input.email.trim(),
      accountName: (input.accountName ?? '').trim(),
      accountTitle: (input.accountTitle ?? '').trim(),
      ibanNumber: (input.ibanNumber ?? '').trim(),
      accountNo: (input.accountNo ?? '').trim(),
            isCustomer:
              editing.isCustomer ||
              input.roleView === 'customer' ||
              input.roleView === 'party',
            isSupplier:
              editing.isSupplier ||
              input.roleView === 'supplier' ||
              input.roleView === 'party',
          },
        });
        const afterDto = toContactDto(updated);

        await recordAudit(tx, {
          actorUserId: actor.userId,
          actorUsername: actor.username,
          actorDisplayName: actor.displayName,
          action: 'CONTACT_UPDATED',
          entityType: 'Contact',
          entityId: updated.id,
          outcome: 'SUCCESS',
          before: beforeDto,
          after: afterDto,
          ipAddress: ctx.ipAddress ?? null,
          requestId: ctx.requestId ?? null,
        });

        return { status: 'saved', contact: afterDto };
      }

      const seq = await allocateNextSequence(tx, 'contact', 'C', 3);
      const created = await tx.contact.create({
        data: {
          code: seq.ref,
          name: input.name.trim(),
          nameUr: input.nameUr.trim(),
          phone: input.phone.trim(),
          normalizedPhone,
          address: input.address.trim(),
          email: input.email.trim(),
      accountName: (input.accountName ?? '').trim(),
      accountTitle: (input.accountTitle ?? '').trim(),
      ibanNumber: (input.ibanNumber ?? '').trim(),
      accountNo: (input.accountNo ?? '').trim(),
          isCustomer: input.roleView === 'customer' || input.roleView === 'party',
          isSupplier: input.roleView === 'supplier' || input.roleView === 'party',
          active: true,
          hasActivity: false,
          createdByUserId: actor.userId,
        },
      });
      const afterDto = toContactDto(created);

      await recordAudit(tx, {
        actorUserId: actor.userId,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        action: 'CONTACT_CREATED',
        entityType: 'Contact',
        entityId: created.id,
        outcome: 'SUCCESS',
        after: afterDto,
        ipAddress: ctx.ipAddress ?? null,
        requestId: ctx.requestId ?? null,
      });

      return { status: 'saved', contact: afterDto };
    },
  });

  const finalStatus =
    execResult.data.status === 'needs_dual_role_confirmation' ? 200 : execResult.statusCode;
  return { statusCode: finalStatus, outcome: execResult.data };
}

export async function setContactActive(
  id: string,
  active: boolean,
  actor: AuthenticatedActor,
  ctx: { ipAddress?: string | null; requestId?: string | null },
): Promise<Contact> {
  const result = await executeIdempotentCommand<Contact>({
    requestId: ctx.requestId ?? undefined,
    actorUserId: actor.userId,
    operation: 'contacts.setActive',
    statusCode: 200,
    payload: { id, active },
    handler: async (tx: PrismaTx) => {
      const existing = await tx.contact.findUnique({ where: { id } });
      if (!existing) {
        throw notFoundError('contacts.notFound');
      }
      const beforeDto = toContactDto(existing);
      const updated = await tx.contact.update({
        where: { id },
        data: { active },
      });
      const afterDto = toContactDto(updated);

      await recordAudit(tx, {
        actorUserId: actor.userId,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        action: 'CONTACT_STATUS_CHANGED',
        entityType: 'Contact',
        entityId: id,
        outcome: 'SUCCESS',
        before: { active: beforeDto.active },
        after: { active: afterDto.active },
        ipAddress: ctx.ipAddress ?? null,
        requestId: ctx.requestId ?? null,
      });

      return afterDto;
    },
  });

  return result.data;
}

export async function deleteContact(
  id: string,
  actor: AuthenticatedActor,
  ctx: { ipAddress?: string | null; requestId?: string | null },
): Promise<void> {
  await executeIdempotentCommand<{ deleted: true }>({
    requestId: ctx.requestId ?? undefined,
    actorUserId: actor.userId,
    operation: 'contacts.delete',
    statusCode: 200,
    payload: { id },
    handler: async (tx: PrismaTx) => {
      const existing = await tx.contact.findUnique({ where: { id } });
      if (!existing) {
        throw notFoundError('contacts.notFound');
      }

      const [docRefs, journalEntryRefs, journalLineRefs, settlementRefs] = await Promise.all([
        tx.tradeDocument.count({ where: { contactId: id } }),
        tx.journalEntry.count({ where: { contactId: id } }),
        tx.journalLine.count({ where: { contactId: id } }),
        tx.settlementRecord.count({ where: { contactId: id } }),
      ]);

      if (
        existing.hasActivity ||
        docRefs > 0 ||
        journalEntryRefs > 0 ||
        journalLineRefs > 0 ||
        settlementRefs > 0
      ) {
        throw conflictError('master.referencedCannotDelete');
      }

      const beforeDto = toContactDto(existing);
      await tx.contact.delete({ where: { id } });

      await recordAudit(tx, {
        actorUserId: actor.userId,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        action: 'CONTACT_DELETED',
        entityType: 'Contact',
        entityId: id,
        outcome: 'SUCCESS',
        before: beforeDto,
        ipAddress: ctx.ipAddress ?? null,
        requestId: ctx.requestId ?? null,
      });

      return { deleted: true };
    },
  });
}
