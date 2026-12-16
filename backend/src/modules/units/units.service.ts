import { conflictError } from '../../common/errors/AppError';
import {
  executeIdempotentCommand,
  type PrismaTx,
} from '../../common/transactions/transactionManager';
import { prisma } from '../../lib/prisma';
import {
  ALL_UNITS,
  type UnitSettings,
  unitSettingsSchema,
} from '../../shared';
import type { AuthenticatedActor } from '../../types/express';
import { recordAudit } from '../audit/audit.service';

const DEFAULT_UNIT_SETTINGS_ID = 'unit_settings_default';

function parseEnabledUnits(jsonStr: string): string[] {
  try {
    const parsed = JSON.parse(jsonStr);
    if (Array.isArray(parsed)) {
      return parsed.filter((u): u is string => ALL_UNITS.includes(String(u)));
    }
  } catch {
    // Fallback to all units if corrupted
  }
  return [...ALL_UNITS];
}

function toUnitSettingsDto(row: {
  mode: string;
  enabledUnitsJson: string;
  updatedAt: Date;
}): UnitSettings {
  return {
    mode: row.mode === 'selected' ? 'selected' : 'all',
    enabledUnits: parseEnabledUnits(row.enabledUnitsJson),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function getUnitSettings(db: PrismaTx | typeof prisma = prisma): Promise<UnitSettings> {
  const row = await db.unitSetting.findUnique({
    where: { id: DEFAULT_UNIT_SETTINGS_ID },
  });
  if (!row) {
    return {
      mode: 'all',
      enabledUnits: [...ALL_UNITS],
      updatedAt: new Date(0).toISOString(),
    };
  }
  return toUnitSettingsDto(row);
}

export async function updateUnitSettings(
  rawInput: { mode: 'all' | 'selected'; enabledUnits: string[] },
  actor: AuthenticatedActor,
  context: { requestId?: string; ipAddress?: string } = {},
): Promise<{ replayed: boolean; statusCode: number; data: UnitSettings }> {
  const parsed = unitSettingsSchema.parse(rawInput);
  const uniqueUnits = Array.from(new Set(parsed.enabledUnits));
  const normalizedUnits: string[] =
    parsed.mode === 'all' ? [...ALL_UNITS] : uniqueUnits;

  return executeIdempotentCommand({
    requestId: context.requestId,
    actorUserId: actor.userId,
    operation: 'UNITS_UPDATE',
    payload: { mode: parsed.mode, enabledUnits: normalizedUnits },
    statusCode: 200,
    handler: async (tx) => {
      const activeProducts = await tx.product.findMany({
        where: { active: true },
        select: { unit: true },
      });

      const enabledSet = new Set<string>(normalizedUnits);
      const blockedUnit = activeProducts.find((p) => !enabledSet.has(p.unit))?.unit;
      if (blockedUnit) {
        throw conflictError(
          `Cannot disable unit "${blockedUnit}" because active products still use it`,
        );
      }

      const previous = await getUnitSettings(tx);
      const updated = await tx.unitSetting.upsert({
        where: { id: DEFAULT_UNIT_SETTINGS_ID },
        create: {
          id: DEFAULT_UNIT_SETTINGS_ID,
          mode: parsed.mode,
          enabledUnitsJson: JSON.stringify(normalizedUnits),
        },
        update: {
          mode: parsed.mode,
          enabledUnitsJson: JSON.stringify(normalizedUnits),
        },
      });

      const dto = toUnitSettingsDto(updated);
      await recordAudit(tx, {
        actorUserId: actor.userId,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        action: 'UNITS_UPDATED',
        entityType: 'UnitSetting',
        entityId: DEFAULT_UNIT_SETTINGS_ID,
        outcome: 'SUCCESS',
        before: previous,
        after: dto,
        ipAddress: context.ipAddress,
        requestId: context.requestId,
      });

      return dto;
    },
  });
}
