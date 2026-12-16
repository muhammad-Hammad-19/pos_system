import {
  conflictError,
  forbiddenError,
  notFoundError,
  validationError,
} from '../../common/errors/AppError';
import { fromDbPaisa } from '../../common/precision/money';
import {
  executeIdempotentCommand,
  type PrismaTx,
} from '../../common/transactions/transactionManager';
import { prisma } from '../../lib/prisma';
import {
  generateNextAccountCode,
  getCoaClassification,
  upsertCoaAccountSchema,
  type ChartAccount,
  type UpsertCoaAccountInput,
} from '../../shared';
import type { AuthenticatedActor } from '../../types/express';
import { recordAudit } from '../audit/audit.service';

export interface AccountWithBalance extends ChartAccount {
  balancePaisa: number;
}

function toChartAccountDto(row: {
  code: string;
  name: string;
  type: string;
  subGroup: string;
  isCashBank: boolean;
  isProtectedControl: boolean;
  active: boolean;
}): ChartAccount {
  return {
    code: row.code,
    name: row.name,
    type: row.type as ChartAccount['type'],
    subGroup: row.subGroup,
    isCashBank: row.isCashBank,
    isProtectedControl: row.isProtectedControl,
    active: row.active,
  };
}

function getNormalBalanceForType(type: ChartAccount['type']): 'Debit' | 'Credit' {
  return type === 'Asset' || type === 'COGS' || type === 'Expense' ? 'Debit' : 'Credit';
}

function getParentCodeForType(type: ChartAccount['type']): string | null {
  return type === 'Expense' ? '6000' : null;
}

export async function getPostedAccountBalancesMap(
  db: PrismaTx | typeof prisma = prisma,
): Promise<Map<string, bigint>> {
  const lines = await db.journalLine.findMany({
    where: {
      entry: {
        status: { in: ['POSTED', 'REVERSED'] },
      },
    },
    select: {
      accountCode: true,
      debitPaisa: true,
      creditPaisa: true,
    },
  });

  const balanceMap = new Map<string, bigint>();
  for (const line of lines) {
    const prev = balanceMap.get(line.accountCode) ?? 0n;
    balanceMap.set(line.accountCode, prev + line.debitPaisa - line.creditPaisa);
  }
  return balanceMap;
}

export async function listAccounts(filters?: {
  activeOnly?: boolean;
  type?: ChartAccount['type'];
  search?: string;
}): Promise<AccountWithBalance[]> {
  const [rows, balanceMap] = await Promise.all([
    prisma.chartAccount.findMany({
      where: {
        ...(filters?.activeOnly ? { active: true } : {}),
        ...(filters?.type ? { type: filters.type } : {}),
      },
      orderBy: [{ code: 'asc' }],
    }),
    getPostedAccountBalancesMap(prisma),
  ]);

  let result: AccountWithBalance[] = rows.map((row) => ({
    ...toChartAccountDto(row),
    balancePaisa: fromDbPaisa(balanceMap.get(row.code) ?? 0n, `Account.${row.code}.balancePaisa`),
  }));

  const q = filters?.search?.trim().toLowerCase();
  if (q) {
    result = result.filter(
      (a) =>
        a.code.toLowerCase().includes(q) ||
        a.name.toLowerCase().includes(q) ||
        a.subGroup.toLowerCase().includes(q),
    );
  }

  return result;
}

export async function upsertAccount(
  rawInput: UpsertCoaAccountInput,
  actor: AuthenticatedActor,
  context: { requestId?: string; ipAddress?: string } = {},
): Promise<{ replayed: boolean; statusCode: number; data: AccountWithBalance }> {
  const input = upsertCoaAccountSchema.parse(rawInput);
  const cleanName = input.name.trim();

  return executeIdempotentCommand({
    requestId: context.requestId,
    actorUserId: actor.userId,
    operation: input.code ? 'ACCOUNTS_UPDATE' : 'ACCOUNTS_CREATE',
    payload: { ...input, name: cleanName },
    statusCode: input.code ? 200 : 201,
    handler: async (tx) => {
      const allAccounts = await tx.chartAccount.findMany({
        orderBy: [{ code: 'asc' }],
      });

      if (input.code) {
        const existing = allAccounts.find((a) => a.code === input.code);
        if (!existing) {
          throw notFoundError(`Account "${input.code}" not found`);
        }
        if (existing.isProtectedControl || existing.code === '6000') {
          throw forbiddenError(
            `Account "${existing.code} (${existing.name})" is a protected system/control account and cannot be modified`,
          );
        }
        if (
          input.type !== existing.type ||
          input.subGroup !== existing.subGroup ||
          input.isCashBank !== existing.isCashBank
        ) {
          throw conflictError(
            'Account type, subgroup, and cash/bank classification cannot be changed once created',
          );
        }

        const duplicateName = allAccounts.find(
          (a) =>
            a.code !== existing.code &&
            a.name.trim().toLowerCase() === cleanName.toLowerCase(),
        );
        if (duplicateName) {
          throw conflictError(`An account named "${cleanName}" already exists (${duplicateName.code})`);
        }

        const balanceMap = await getPostedAccountBalancesMap(tx);
        const currentBalance = balanceMap.get(existing.code) ?? 0n;
        if (!input.active && existing.active && currentBalance !== 0n) {
          throw conflictError(
            `Cannot deactivate account "${existing.code}" because it has a non-zero balance`,
          );
        }

        const updated = await tx.chartAccount.update({
          where: { code: existing.code },
          data: {
            name: cleanName,
            active: input.active,
          },
        });

        const dto: AccountWithBalance = {
          ...toChartAccountDto(updated),
          balancePaisa: fromDbPaisa(currentBalance, `Account.${updated.code}.balancePaisa`),
        };

        await recordAudit(tx, {
          actorUserId: actor.userId,
          actorUsername: actor.username,
          actorDisplayName: actor.displayName,
          action: 'COA_ACCOUNT_UPDATED',
          entityType: 'ChartAccount',
          entityId: updated.code,
          outcome: 'SUCCESS',
          before: toChartAccountDto(existing),
          after: toChartAccountDto(updated),
          ipAddress: context.ipAddress,
          requestId: context.requestId,
        });

        return dto;
      }

      if (input.isCashBank && input.type !== 'Asset') {
        throw validationError('Only Asset accounts can be marked as Cash/Bank');
      }

      const duplicateName = allAccounts.find(
        (a) => a.name.trim().toLowerCase() === cleanName.toLowerCase(),
      );
      if (duplicateName) {
        throw conflictError(`An account named "${cleanName}" already exists (${duplicateName.code})`);
      }

      getCoaClassification(input.type);
      const nextCode = generateNextAccountCode(
        allAccounts.map(toChartAccountDto),
        input.type,
      );

      const created = await tx.chartAccount.create({
        data: {
          code: nextCode,
          name: cleanName,
          nameUr: '',
          type: input.type,
          subGroup: input.subGroup,
          normalBalance: getNormalBalanceForType(input.type),
          parentCode: getParentCodeForType(input.type),
          isCashBank: input.isCashBank,
          isProtectedControl: false,
          isPostable: true,
          active: input.active,
        },
      });

      const dto: AccountWithBalance = {
        ...toChartAccountDto(created),
        balancePaisa: 0,
      };

      await recordAudit(tx, {
        actorUserId: actor.userId,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        action: 'COA_ACCOUNT_CREATED',
        entityType: 'ChartAccount',
        entityId: created.code,
        outcome: 'SUCCESS',
        after: toChartAccountDto(created),
        ipAddress: context.ipAddress,
        requestId: context.requestId,
      });

      return dto;
    },
  });
}
