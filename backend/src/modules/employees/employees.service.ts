import { conflictError, notFoundError } from '../../common/errors/AppError';
import {
  fromDbPaisa,
  fromMinorUnits,
  normalizePakistaniPhone,
  toDbPaisa,
  toMinorUnits,
} from '../../common/precision/money';
import {
  allocateNextSequence,
  executeIdempotentCommand,
  type PrismaTx,
} from '../../common/transactions/transactionManager';
import { prisma } from '../../lib/prisma';
import type { Employee, EmployeeUpsertInput } from '../../shared';
import type { AuthenticatedActor } from '../../types/express';
import { recordAudit } from '../audit/audit.service';

function toEmployeeDto(row: {
  id: string;
  code: string;
  name: string;
  designation: string;
  phone: string;
  normalizedPhone: string;
  email: string;
  address: string;
  salaryPaisa: bigint;
  pictureDataUrl: string;
  active: boolean;
  hasActivity: boolean;
  createdAt: Date;
  updatedAt: Date;
}): Employee {
  const salaryNum = fromMinorUnits(fromDbPaisa(row.salaryPaisa, 'employee.salaryPaisa')).toFixed(2);
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    designation: row.designation,
    phone: row.phone,
    normalizedPhone: row.normalizedPhone,
    email: row.email,
    address: row.address,
    salary: salaryNum,
    pictureDataUrl: row.pictureDataUrl,
    active: row.active,
    hasActivity: row.hasActivity,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listEmployees(options: { search?: string; activeOnly?: boolean } = {}): Promise<Employee[]> {
  const rows = await prisma.employee.findMany({
    where: options.activeOnly ? { active: true } : undefined,
    orderBy: [{ code: 'asc' }],
  });

  const search = options.search?.trim().toLowerCase();
  const filtered = search
    ? rows.filter(
        (r) =>
          r.code.toLowerCase().includes(search) ||
          r.name.toLowerCase().includes(search) ||
          r.designation.toLowerCase().includes(search) ||
          r.phone.toLowerCase().includes(search),
      )
    : rows;

  return filtered.map(toEmployeeDto);
}

export async function getEmployeeById(id: string): Promise<Employee> {
  const row = await prisma.employee.findUnique({ where: { id } });
  if (!row) {
    throw notFoundError('employees.notFound');
  }
  return toEmployeeDto(row);
}

export async function upsertEmployee(
  input: EmployeeUpsertInput,
  actor: AuthenticatedActor,
  ctx: { ipAddress?: string | null; requestId?: string | null },
): Promise<{ statusCode: number; employee: Employee }> {
  const editId = input.id?.trim() || undefined;
  const normalizedPhone = normalizePakistaniPhone(input.phone);
  const salaryPaisa = toDbPaisa(toMinorUnits(input.salary), 'employee.salary');

  const execResult = await executeIdempotentCommand<Employee>({
    requestId: ctx.requestId ?? undefined,
    actorUserId: actor.userId,
    operation: editId ? 'employees.update' : 'employees.create',
    statusCode: editId ? 200 : 201,
    payload: {
      id: editId ?? null,
      name: input.name.trim(),
      designation: input.designation.trim(),
      phone: input.phone.trim(),
      email: input.email.trim(),
      address: input.address.trim(),
      salary: salaryPaisa.toString(),
      pictureDataUrl: input.pictureDataUrl,
    },
    handler: async (tx: PrismaTx) => {
      const editing = editId ? await tx.employee.findUnique({ where: { id: editId } }) : null;
      if (editId && !editing) {
        throw notFoundError('employees.notFound');
      }

      if (normalizedPhone) {
        const dup = await tx.employee.findFirst({
          where: {
            normalizedPhone,
            ...(editing ? { id: { not: editing.id } } : {}),
          },
        });
        if (dup) {
          throw conflictError('contacts.phoneExistsError');
        }
      }

      if (editing) {
        const beforeDto = toEmployeeDto(editing);
        const updated = await tx.employee.update({
          where: { id: editing.id },
          data: {
            name: input.name.trim(),
            designation: input.designation.trim(),
            phone: input.phone.trim(),
            normalizedPhone,
            email: input.email.trim(),
            address: input.address.trim(),
            salaryPaisa,
            pictureDataUrl: input.pictureDataUrl,
          },
        });
        const afterDto = toEmployeeDto(updated);

        await recordAudit(tx, {
          actorUserId: actor.userId,
          actorUsername: actor.username,
          actorDisplayName: actor.displayName,
          action: 'EMPLOYEE_UPDATED',
          entityType: 'Employee',
          entityId: updated.id,
          outcome: 'SUCCESS',
          before: beforeDto,
          after: afterDto,
          ipAddress: ctx.ipAddress ?? null,
          requestId: ctx.requestId ?? null,
        });

        return afterDto;
      }

      const seq = await allocateNextSequence(tx, 'employee', 'EMP', 3);
      const created = await tx.employee.create({
        data: {
          code: seq.ref,
          name: input.name.trim(),
          designation: input.designation.trim(),
          phone: input.phone.trim(),
          normalizedPhone,
          email: input.email.trim(),
          address: input.address.trim(),
          salaryPaisa,
          pictureDataUrl: input.pictureDataUrl,
          active: true,
          hasActivity: false,
          createdByUserId: actor.userId,
        },
      });
      const afterDto = toEmployeeDto(created);

      await recordAudit(tx, {
        actorUserId: actor.userId,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        action: 'EMPLOYEE_CREATED',
        entityType: 'Employee',
        entityId: created.id,
        outcome: 'SUCCESS',
        after: afterDto,
        ipAddress: ctx.ipAddress ?? null,
        requestId: ctx.requestId ?? null,
      });

      return afterDto;
    },
  });

  return { statusCode: execResult.statusCode, employee: execResult.data };
}

export async function setEmployeeActive(
  id: string,
  active: boolean,
  actor: AuthenticatedActor,
  ctx: { ipAddress?: string | null; requestId?: string | null },
): Promise<Employee> {
  const result = await executeIdempotentCommand<Employee>({
    requestId: ctx.requestId ?? undefined,
    actorUserId: actor.userId,
    operation: 'employees.setActive',
    statusCode: 200,
    payload: { id, active },
    handler: async (tx: PrismaTx) => {
      const existing = await tx.employee.findUnique({ where: { id } });
      if (!existing) {
        throw notFoundError('employees.notFound');
      }
      const updated = await tx.employee.update({
        where: { id },
        data: { active },
      });
      const afterDto = toEmployeeDto(updated);

      await recordAudit(tx, {
        actorUserId: actor.userId,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        action: 'EMPLOYEE_STATUS_CHANGED',
        entityType: 'Employee',
        entityId: id,
        outcome: 'SUCCESS',
        before: { active: existing.active },
        after: { active: updated.active },
        ipAddress: ctx.ipAddress ?? null,
        requestId: ctx.requestId ?? null,
      });

      return afterDto;
    },
  });

  return result.data;
}

export async function deleteEmployee(
  id: string,
  actor: AuthenticatedActor,
  ctx: { ipAddress?: string | null; requestId?: string | null },
): Promise<void> {
  await executeIdempotentCommand<{ deleted: true }>({
    requestId: ctx.requestId ?? undefined,
    actorUserId: actor.userId,
    operation: 'employees.delete',
    statusCode: 200,
    payload: { id },
    handler: async (tx: PrismaTx) => {
      const existing = await tx.employee.findUnique({ where: { id } });
      if (!existing) {
        throw notFoundError('employees.notFound');
      }

      const [userRefs, accrualRefs, settlementRefs, journalEntryRefs, journalLineRefs] =
        await Promise.all([
          tx.user.count({ where: { linkedEmployeeId: id } }),
          tx.staffSalaryAccrual.count({ where: { employeeId: id } }),
          tx.settlementRecord.count({ where: { employeeId: id } }),
          tx.journalEntry.count({ where: { employeeId: id } }),
          tx.journalLine.count({ where: { employeeId: id } }),
        ]);

      if (
        existing.hasActivity ||
        userRefs > 0 ||
        accrualRefs > 0 ||
        settlementRefs > 0 ||
        journalEntryRefs > 0 ||
        journalLineRefs > 0
      ) {
        throw conflictError('master.referencedCannotDelete');
      }

      const beforeDto = toEmployeeDto(existing);
      await tx.employee.delete({ where: { id } });

      await recordAudit(tx, {
        actorUserId: actor.userId,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        action: 'EMPLOYEE_DELETED',
        entityType: 'Employee',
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
