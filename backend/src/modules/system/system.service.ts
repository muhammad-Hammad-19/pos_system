import {
  executeIdempotentCommand,
  type PrismaTx,
} from '../../common/transactions/transactionManager';
import { ensureSystemInitialized, prisma } from '../../lib/prisma';
import type {
  AppLanguage,
  CompanyProfileInput,
  LanguageSettingsInput,
  WorkspaceSettings,
} from '../../shared';
import type { AuthenticatedActor } from '../../types/express';
import { recordAudit } from '../audit/audit.service';

function toWorkspaceSettingsDto(row: {
  id: string;
  schemaVersion: number;
  businessName: string;
  businessNameUr: string;
  address: string;
  addressUr: string;
  phone: string;
  email: string;
  logoDataUrl: string;
  language: string;
  timezone: string;
  printWidthMm: number;
  currencyCode: string;
  businessDate: string;
  updatedAt: Date;
}): WorkspaceSettings {
  return {
    schemaVersion: row.schemaVersion,
    id: row.id,
    businessName: row.businessName,
    businessNameUr: row.businessNameUr,
    address: row.address,
    addressUr: row.addressUr,
    phone: row.phone,
    email: row.email,
    logoDataUrl: row.logoDataUrl,
    language: (row.language === 'ur' ? 'ur' : 'en') as AppLanguage,
    timezone: row.timezone,
    printWidthMm: 80,
    currencyCode: 'PKR',
    businessDate: row.businessDate,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function getPublicBootstrapState(): Promise<{
  initialized: boolean;
  requiresOwnerSetup: boolean;
  settings: WorkspaceSettings;
}> {
  await ensureSystemInitialized(prisma);
  const [config, ownerCount] = await Promise.all([
    prisma.workspaceConfig.findUniqueOrThrow({ where: { id: 'ws_default' } }),
    prisma.user.count({ where: { isProtectedOwner: true, active: true } }),
  ]);

  const initialized = ownerCount > 0 && config.isOwnerInitialized;
  return {
    initialized,
    requiresOwnerSetup: !initialized,
    settings: toWorkspaceSettingsDto(config),
  };
}

export async function getWorkspaceSettings(): Promise<WorkspaceSettings> {
  await ensureSystemInitialized(prisma);
  const config = await prisma.workspaceConfig.findUniqueOrThrow({
    where: { id: 'ws_default' },
  });
  return toWorkspaceSettingsDto(config);
}

export async function updateLanguageSettings(
  input: LanguageSettingsInput,
  actor: AuthenticatedActor,
  ctx: { ipAddress?: string | null; requestId?: string | null },
): Promise<WorkspaceSettings> {
  await ensureSystemInitialized(prisma);

  const result = await executeIdempotentCommand<WorkspaceSettings>({
    requestId: ctx.requestId ?? undefined,
    actorUserId: actor.userId,
    operation: 'system.language',
    statusCode: 200,
    payload: input,
    handler: async (tx: PrismaTx) => {
      const before = await tx.workspaceConfig.findUniqueOrThrow({
        where: { id: 'ws_default' },
      });

      const updated = await tx.workspaceConfig.update({
        where: { id: 'ws_default' },
        data: {
          language: input.language,
          timezone: input.timezone,
        },
      });

      const dto = toWorkspaceSettingsDto(updated);

      await recordAudit(tx, {
        actorUserId: actor.userId,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        action: 'SETTINGS_LANGUAGE_UPDATED',
        entityType: 'WorkspaceConfig',
        entityId: updated.id,
        outcome: 'SUCCESS',
        before: { language: before.language, timezone: before.timezone },
        after: { language: updated.language, timezone: updated.timezone },
        ipAddress: ctx.ipAddress ?? null,
        requestId: ctx.requestId ?? null,
      });

      return dto;
    },
  });

  return result.data;
}

export async function updateCompanyProfile(
  input: CompanyProfileInput,
  actor: AuthenticatedActor,
  ctx: { ipAddress?: string | null; requestId?: string | null },
): Promise<WorkspaceSettings> {
  await ensureSystemInitialized(prisma);

  const result = await executeIdempotentCommand<WorkspaceSettings>({
    requestId: ctx.requestId ?? undefined,
    actorUserId: actor.userId,
    operation: 'system.company',
    statusCode: 200,
    payload: input,
    handler: async (tx: PrismaTx) => {
      const before = await tx.workspaceConfig.findUniqueOrThrow({
        where: { id: 'ws_default' },
      });

      const updated = await tx.workspaceConfig.update({
        where: { id: 'ws_default' },
        data: {
          businessName: input.businessName,
          businessNameUr: input.businessNameUr,
          address: input.address,
          addressUr: input.addressUr,
          phone: input.phone,
          email: input.email,
          logoDataUrl: input.logoDataUrl,
        },
      });

      const dto = toWorkspaceSettingsDto(updated);

      await recordAudit(tx, {
        actorUserId: actor.userId,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        action: 'SETTINGS_COMPANY_UPDATED',
        entityType: 'WorkspaceConfig',
        entityId: updated.id,
        outcome: 'SUCCESS',
        before: {
          businessName: before.businessName,
          businessNameUr: before.businessNameUr,
          phone: before.phone,
          email: before.email,
        },
        after: {
          businessName: updated.businessName,
          businessNameUr: updated.businessNameUr,
          phone: updated.phone,
          email: updated.email,
        },
        ipAddress: ctx.ipAddress ?? null,
        requestId: ctx.requestId ?? null,
      });

      return dto;
    },
  });

  return result.data;
}
