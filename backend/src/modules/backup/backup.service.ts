import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { env, extractSqliteFilePath } from '../../config/env';
import {
  conflictError,
  forbiddenError,
  notFoundError,
  validationError,
} from '../../common/errors/AppError';
import { fromDbPaisa, sumBigIntPaisa } from '../../common/precision/money';
import {
  runConsistentRead,
  runExclusiveDbOp,
  setMaintenanceMode,
} from '../../common/transactions/transactionManager';
import { connectWithRetry, disconnectPrisma, ensureSystemInitialized, prisma } from '../../lib/prisma';
import type { DemoBackupMeta, DemoBackupType } from '../../shared';
import type { AuthenticatedActor } from '../../types/express';
import { recordAudit } from '../audit/audit.service';

export const CURRENT_SCHEMA_VERSION = 1;
export const ACTIVE_CLIENT_ID = process.env.ERP_CLIENT_ID?.trim() || 'client02';
const SQLITE_MAGIC_HEADER = Buffer.from('SQLite format 3\0', 'ascii');
const REQUIRED_APP_TABLES = [
  'WorkspaceConfig',
  'User',
  'UserPermission',
  'AuthSession',
  'AuditLog',
  'ChartAccount',
  'JournalEntry',
  'JournalLine',
  'DayClosing',
  'BackupHistory',
  'SystemMetadata',
  'SequenceCounter',
  '_prisma_migrations',
] as const;

export function getActiveSqliteDbPath(): string {
  const dbPath = extractSqliteFilePath(env.RESOLVED_DATABASE_URL);
  if (!dbPath) {
    throw validationError('backup.unsupportedDatabaseUrl');
  }
  return path.resolve(dbPath);
}

export function resolveBackupDir(): string {
  const override = process.env.ERP_BACKUP_DIR?.trim();
  if (override) {
    return path.resolve(override);
  }
  return path.resolve(path.dirname(getActiveSqliteDbPath()), 'backups');
}

export interface ExternalBackupCopyResult {
  attempted: boolean;
  status: 'SUCCESS' | 'FAILED' | 'SKIPPED';
  destinationDir: string | null;
  filePath?: string;
  checksumMatched?: boolean;
  error?: string;
}

export function resolveExternalBackupDir(): string | null {
  const appConfigPath = process.env.ERP_APP_CONFIG_PATH?.trim();
  if (appConfigPath && fs.existsSync(appConfigPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(appConfigPath, 'utf8'));
      if (parsed && typeof parsed === 'object' && typeof parsed.externalBackupDir === 'string') {
        const trimmed = parsed.externalBackupDir.trim();
        if (trimmed.length > 0) {
          return path.resolve(trimmed);
        }
      }
      return null;
    } catch {
      // Fall through to env override if app-config.json is unreadable
    }
  }
  const envOverride = process.env.ERP_EXTERNAL_BACKUP_DIR?.trim();
  return envOverride ? path.resolve(envOverride) : null;
}

export function mirrorBackupToExternal(
  sourceFilePath: string,
  fileName: string,
  expectedChecksumSha256: string,
): ExternalBackupCopyResult {
  const destDir = resolveExternalBackupDir();
  if (!destDir) {
    return { attempted: false, status: 'SKIPPED', destinationDir: null };
  }

  const tempDestPath = path.join(destDir, `.${fileName}.tmp`);
  const finalDestPath = path.join(destDir, fileName);

  try {
    if (!fs.existsSync(destDir)) {
      return {
        attempted: true,
        status: 'FAILED',
        destinationDir: destDir,
        error: 'External backup destination does not exist or drive is disconnected.',
      };
    }
    const stat = fs.statSync(destDir);
    if (!stat.isDirectory()) {
      return {
        attempted: true,
        status: 'FAILED',
        destinationDir: destDir,
        error: 'External backup destination is not a directory.',
      };
    }

    fs.copyFileSync(sourceFilePath, tempDestPath);
    const copiedChecksum = sha256File(tempDestPath);
    if (copiedChecksum.toLowerCase() !== expectedChecksumSha256.toLowerCase()) {
      fs.rmSync(tempDestPath, { force: true });
      return {
        attempted: true,
        status: 'FAILED',
        destinationDir: destDir,
        checksumMatched: false,
        error: 'External backup copy checksum verification failed.',
      };
    }

    fs.renameSync(tempDestPath, finalDestPath);
    return {
      attempted: true,
      status: 'SUCCESS',
      destinationDir: destDir,
      filePath: finalDestPath,
      checksumMatched: true,
    };
  } catch (err) {
    if (fs.existsSync(tempDestPath)) {
      try {
        fs.rmSync(tempDestPath, { force: true });
      } catch {
        // Ignore cleanup failure
      }
    }
    return {
      attempted: true,
      status: 'FAILED',
      destinationDir: destDir,
      error: err instanceof Error ? err.message : 'External backup copy failed.',
    };
  }
}

let backupCreationInFlight = false;

export function safeResolveBackupFilePath(fileName: string): string {
  const clean = fileName.trim();
  if (
    !clean ||
    clean !== path.basename(clean) ||
    clean.includes('..') ||
    clean.includes('/') ||
    clean.includes('\\') ||
    clean.includes('\0') ||
    !/^[a-zA-Z0-9._-]+\.db$/.test(clean)
  ) {
    throw validationError('backup.invalidFileName');
  }

  const backupDir = resolveBackupDir();
  const candidate = path.resolve(backupDir, clean);
  if (!candidate.startsWith(backupDir + path.sep)) {
    throw validationError('backup.invalidPath');
  }

  if (fs.existsSync(candidate)) {
    const stat = fs.lstatSync(candidate);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw validationError('backup.invalidFileType');
    }
  }

  const activeDb = getActiveSqliteDbPath();
  if (path.resolve(candidate).toLowerCase() === path.resolve(activeDb).toLowerCase()) {
    throw validationError('backup.cannotOverwriteLiveDatabase');
  }

  return candidate;
}

function sha256File(filePath: string): string {
  const hash = crypto.createHash('sha256');
  const buf = fs.readFileSync(filePath);
  hash.update(buf);
  return hash.digest('hex');
}

function escapeSqlLiteral(val: string): string {
  return val.replace(/'/g, "''");
}

function toBackupMetaDto(row: {
  id: string;
  backupType: string;
  businessDate: string;
  fileName: string;
  byteSize: bigint;
  checksumSha256: string;
  schemaVersion: number;
  status: string;
  errorMessage: string | null;
  restoredAt: Date | null;
  createdAt: Date;
}): DemoBackupMeta & { status: 'SUCCESS' | 'FAILED'; restoredAt?: string } {
  return {
    id: row.id,
    at: row.createdAt.toISOString(),
    day: row.businessDate,
    type: row.backupType as DemoBackupType,
    fileName: row.fileName,
    byteSize: Number(row.byteSize),
    checksum: row.checksumSha256,
    schemaVersion: row.schemaVersion,
    status: row.status === 'FAILED' ? 'FAILED' : 'SUCCESS',
    ...(row.errorMessage ? { errorMessage: row.errorMessage } : {}),
    ...(row.restoredAt ? { restoredAt: row.restoredAt.toISOString() } : {}),
  };
}

export interface ValidatedBackupInspection {
  schemaVersion: number;
  checksumSha256: string;
  byteSize: number;
  businessDate: string;
  isOwnerInitialized: boolean;
  activeOwnerCount: number;
  tableCount: number;
}

export async function inspectAndValidateSqliteBackupFile(
  filePath: string,
  expectedChecksum?: string,
): Promise<ValidatedBackupInspection> {
  if (!fs.existsSync(filePath)) {
    throw validationError('backup.fileNotFound');
  }
  const stat = fs.lstatSync(filePath);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 100) {
    throw validationError('backup.invalidOrTruncatedFile');
  }

  const fd = fs.openSync(filePath, 'r');
  try {
    const header = Buffer.alloc(16);
    const bytesRead = fs.readSync(fd, header, 0, 16, 0);
    if (bytesRead < 16 || !header.equals(SQLITE_MAGIC_HEADER)) {
      throw validationError('backup.invalidSqliteFormat');
    }
  } finally {
    fs.closeSync(fd);
  }

  const checksumSha256 = sha256File(filePath);
  if (expectedChecksum && checksumSha256.toLowerCase() !== expectedChecksum.trim().toLowerCase()) {
    throw validationError('backup.checksumMismatch');
  }

  const inspector = new PrismaClient({
    datasources: { db: { url: `file:${filePath}` } },
  });

  try {
    await inspector.$connect();

    const integrity = await inspector.$queryRawUnsafe<Array<{ integrity_check: string }>>(
      'PRAGMA integrity_check;',
    );
    if (integrity[0]?.integrity_check !== 'ok') {
      throw validationError('backup.corruptedIntegrityCheck');
    }

    const fkErrors = await inspector.$queryRawUnsafe<Array<unknown>>('PRAGMA foreign_key_check;');
    if (fkErrors.length > 0) {
      throw validationError('backup.foreignKeyCheckFailed');
    }

    const tables = await inspector.$queryRawUnsafe<Array<{ name: string }>>(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",
    );
    const tableSet = new Set(tables.map((t) => t.name));
    for (const reqTable of REQUIRED_APP_TABLES) {
      if (!tableSet.has(reqTable)) {
        throw validationError(`backup.missingRequiredTable:${reqTable}`);
      }
    }

    const failedMigrations = await inspector.$queryRawUnsafe<Array<{ migration_name: string }>>(
      'SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NULL OR rolled_back_at IS NOT NULL',
    );
    if (failedMigrations.length > 0) {
      throw validationError('backup.incompleteMigrationHistory');
    }

    const wsRows = await inspector.$queryRawUnsafe<
      Array<{ schemaVersion: number; businessDate: string; isOwnerInitialized: number | boolean }>
    >('SELECT schemaVersion, businessDate, isOwnerInitialized FROM "WorkspaceConfig" WHERE id = \'ws_default\' LIMIT 1');
    const ws = wsRows[0];
    if (!ws) {
      throw validationError('backup.missingWorkspaceConfig');
    }
    const schemaVersion = Number(ws.schemaVersion);
    if (!Number.isInteger(schemaVersion) || schemaVersion < 1 || schemaVersion > CURRENT_SCHEMA_VERSION) {
      throw validationError('backup.unsupportedSchemaVersion');
    }

    const isOwnerInitialized = Boolean(ws.isOwnerInitialized);
    const ownerRows = await inspector.$queryRawUnsafe<Array<{ c: number | bigint }>>(
      'SELECT count(*) AS c FROM "User" WHERE isProtectedOwner = 1 AND active = 1',
    );
    const activeOwnerCount = Number(ownerRows[0]?.c ?? 0);
    if (isOwnerInitialized && activeOwnerCount < 1) {
      throw validationError('backup.noActiveProtectedOwner');
    }

    const clientRows = await inspector.$queryRawUnsafe<Array<{ value: string }>>(
      "SELECT value FROM \"SystemMetadata\" WHERE key = 'clientId' LIMIT 1",
    );
    const backupClientId = clientRows[0]?.value?.trim();
    if (!backupClientId) {
      throw validationError('backup.unidentifiedClientBackup');
    }
    if (backupClientId !== ACTIVE_CLIENT_ID) {
      throw validationError('backup.crossClientMismatch');
    }

    return {
      schemaVersion,
      checksumSha256,
      byteSize: stat.size,
      businessDate: String(ws.businessDate),
      isOwnerInitialized,
      activeOwnerCount,
      tableCount: tableSet.size,
    };
  } catch (err) {
    if (err instanceof Error && err.name === 'AppError') {
      throw err;
    }
    throw validationError('backup.invalidOrCorruptedDatabase');
  } finally {
    await inspector.$disconnect().catch(() => undefined);
  }
}

export async function createBackupSnapshot(options: {
  backupType: DemoBackupType;
  actor: AuthenticatedActor;
  businessDate?: string;
  ipAddress?: string | null;
  requestId?: string | null;
}): Promise<DemoBackupMeta & { status: string; externalCopy?: ExternalBackupCopyResult }> {
  if (backupCreationInFlight) {
    throw conflictError('backup.alreadyInProgress');
  }
  backupCreationInFlight = true;
  try {
  await ensureSystemInitialized(prisma);
  await prisma.systemMetadata.upsert({
    where: { key: 'clientId' },
    update: { value: ACTIVE_CLIENT_ID },
    create: { key: 'clientId', value: ACTIVE_CLIENT_ID },
  });
  const backupDir = resolveBackupDir();
  fs.mkdirSync(backupDir, { recursive: true });

  const ws = await prisma.workspaceConfig.findUniqueOrThrow({ where: { id: 'ws_default' } });
  const businessDate = options.businessDate ?? ws.businessDate;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const shortId = crypto.randomBytes(4).toString('hex');
  const fileName = `isysware-erp-${businessDate}-${stamp}-${shortId}.db`;
  const finalPath = safeResolveBackupFilePath(fileName);
  const tempPath = path.join(backupDir, `.${fileName}.tmp`);

  try {
      // Snapshot under exclusive lock so VACUUM INTO never contends with concurrent SQLite reads on Windows
      await runExclusiveDbOp(async () => {
        await prisma.$executeRawUnsafe(`VACUUM INTO '${escapeSqlLiteral(tempPath)}'`);
      });

      const inspection = await inspectAndValidateSqliteBackupFile(tempPath);
      fs.renameSync(tempPath, finalPath);

      const record = await prisma.backupHistory.create({
        data: {
          backupType: options.backupType,
          businessDate,
          fileName,
          filePath: finalPath,
          byteSize: BigInt(inspection.byteSize),
          checksumSha256: inspection.checksumSha256,
          schemaVersion: inspection.schemaVersion,
          status: 'SUCCESS',
          createdByUserId: options.actor.userId,
        },
      });

      await prisma.systemMetadata.upsert({
        where: { key: 'last_backup_at' },
        update: { value: record.createdAt.toISOString() },
        create: { key: 'last_backup_at', value: record.createdAt.toISOString() },
      });

      await recordAudit(prisma, {
        actorUserId: options.actor.userId,
        actorUsername: options.actor.username,
        actorDisplayName: options.actor.displayName,
        action: 'BACKUP_CREATED',
        entityType: 'BackupHistory',
        entityId: record.id,
        outcome: 'SUCCESS',
        after: {
          backupType: options.backupType,
          fileName,
          byteSize: inspection.byteSize,
          checksumSha256: inspection.checksumSha256,
        },
        ipAddress: options.ipAddress ?? null,
        requestId: options.requestId ?? null,
      });

      const externalCopy = mirrorBackupToExternal(finalPath, fileName, inspection.checksumSha256);

      return { ...toBackupMetaDto(record), externalCopy };
    } catch (err) {
      if (fs.existsSync(tempPath)) {
        fs.rmSync(tempPath, { force: true });
      }
      const errMsg = err instanceof Error ? err.message : 'Backup creation failed';
      const failedRow = await prisma.backupHistory
        .create({
          data: {
            backupType: options.backupType,
            businessDate,
            fileName,
            filePath: null,
            byteSize: BigInt(0),
            checksumSha256: '',
            schemaVersion: ws.schemaVersion,
            status: 'FAILED',
            errorMessage: errMsg,
            createdByUserId: options.actor.userId,
          },
        })
        .catch(() => null);

      await recordAudit(prisma, {
        actorUserId: options.actor.userId,
        actorUsername: options.actor.username,
        actorDisplayName: options.actor.displayName,
        action: 'BACKUP_FAILED',
        entityType: 'BackupHistory',
        entityId: failedRow?.id ?? null,
        outcome: 'FAILURE',
        metadata: { errorMessage: errMsg, backupType: options.backupType },
        ipAddress: options.ipAddress ?? null,
        requestId: options.requestId ?? null,
      }).catch(() => undefined);

      throw err;
    }
  } finally {
    backupCreationInFlight = false;
  }
}

export async function listBackupHistory(): Promise<
    Array<DemoBackupMeta & { status: string; errorMessage?: string; restoredAt?: string }>
  > {
    await ensureSystemInitialized(prisma);
      return runConsistentRead(async () => {
        const rows = await prisma.backupHistory.findMany({
          orderBy: [{ createdAt: 'desc' }],
        });
        return rows.map(toBackupMetaDto);
      });
    }

export async function getBackupDownloadFile(backupId: string): Promise<{
      fileName: string;
      absPath: string;
      checksumSha256: string;
      byteSize: number;
    }> {
      const row = await prisma.backupHistory.findUnique({ where: { id: backupId } });
      if (!row) {
        throw notFoundError('backup.notFound');
      }
      if (row.status !== 'SUCCESS') {
        throw conflictError('backup.failedBackupCannotBeDownloaded');
      }
      const absPath = safeResolveBackupFilePath(row.fileName);
      if (!fs.existsSync(absPath)) {
        throw notFoundError('backup.fileMissingOnDisk');
      }
      const actualChecksum = sha256File(absPath);
      if (actualChecksum !== row.checksumSha256) {
        throw conflictError('backup.checksumMismatch');
      }
      return {
        fileName: row.fileName,
        absPath,
        checksumSha256: actualChecksum,
        byteSize: Number(row.byteSize),
      };
    }

    export async function getBackupPreferences(): Promise<{
      autoBackupEnabled: boolean;
      lastSavedAt: string;
      databasePath: string;
      backupDirectory: string;
    }> {
      await ensureSystemInitialized(prisma);
      const [pref, lastRow] = await runConsistentRead(() =>
        Promise.all([
          prisma.systemMetadata.findUnique({ where: { key: 'auto_backup_enabled' } }),
          prisma.backupHistory.findFirst({
            where: { status: 'SUCCESS' },
            orderBy: [{ createdAt: 'desc' }],
          }),
        ]),
      );
      return {
        autoBackupEnabled: pref ? pref.value === 'true' : true,
        lastSavedAt: lastRow ? lastRow.createdAt.toISOString() : '',
        // Shown on the owner-only Data Backup page so the owner knows where the data physically lives.
        databasePath: getActiveSqliteDbPath(),
        backupDirectory: resolveBackupDir(),
      };
    }

    export async function setAutoBackupEnabled(
      enabled: boolean,
      actor: AuthenticatedActor,
      ctx: { ipAddress?: string | null; requestId?: string | null },
    ): Promise<{ autoBackupEnabled: boolean }> {
      await ensureSystemInitialized(prisma);
      await prisma.systemMetadata.upsert({
        where: { key: 'auto_backup_enabled' },
        update: { value: enabled ? 'true' : 'false' },
        create: { key: 'auto_backup_enabled', value: enabled ? 'true' : 'false' },
      });
      await recordAudit(prisma, {
        actorUserId: actor.userId,
        actorUsername: actor.username,
        actorDisplayName: actor.displayName,
        action: 'BACKUP_PREFERENCE_UPDATED',
        entityType: 'SystemMetadata',
        entityId: 'auto_backup_enabled',
        outcome: 'SUCCESS',
        after: { autoBackupEnabled: enabled },
        ipAddress: ctx.ipAddress ?? null,
        requestId: ctx.requestId ?? null,
      });
      return { autoBackupEnabled: enabled };
    }

    export interface RestoreCandidateInput {
      backupId?: string;
      base64Db?: string;
      expectedChecksum?: string;
      confirmation?: string;
      simulateFailureStage?: 'activation' | 'post_validation';
    }

    async function resolveCandidateToTempOrFile(input: RestoreCandidateInput): Promise<{
      candidatePath: string;
      cleanupTemp: boolean;
      expectedChecksum?: string;
    }> {
      if (input.backupId) {
        const dl = await getBackupDownloadFile(input.backupId);
        return {
          candidatePath: dl.absPath,
          cleanupTemp: false,
          expectedChecksum: input.expectedChecksum ?? dl.checksumSha256,
        };
      }
      if (input.base64Db) {
        const backupDir = resolveBackupDir();
        fs.mkdirSync(backupDir, { recursive: true });
        const tempCandidate = path.join(backupDir, `.restore-candidate-${crypto.randomBytes(6).toString('hex')}.db.tmp`);
        const buf = Buffer.from(input.base64Db, 'base64');
        fs.writeFileSync(tempCandidate, buf);
        return {
          candidatePath: tempCandidate,
          cleanupTemp: true,
          expectedChecksum: input.expectedChecksum,
        };
      }
      throw validationError('backup.candidateRequired');
    }

    export async function validateRestoreCandidate(
      input: RestoreCandidateInput,
      actor: AuthenticatedActor,
      ctx: { ipAddress?: string | null; requestId?: string | null },
    ): Promise<ValidatedBackupInspection> {
      if (!actor.isProtectedOwner) {
        throw forbiddenError('backup.protectedOwnerRequired');
      }
      const { candidatePath, cleanupTemp, expectedChecksum } = await resolveCandidateToTempOrFile(input);
      try {
        const inspection = await inspectAndValidateSqliteBackupFile(candidatePath, expectedChecksum);
        await recordAudit(prisma, {
          actorUserId: actor.userId,
          actorUsername: actor.username,
          actorDisplayName: actor.displayName,
          action: 'RESTORE_VALIDATED',
          entityType: 'BackupHistory',
          entityId: input.backupId ?? null,
          outcome: 'SUCCESS',
          after: {
            checksumSha256: inspection.checksumSha256,
            schemaVersion: inspection.schemaVersion,
            businessDate: inspection.businessDate,
          },
          ipAddress: ctx.ipAddress ?? null,
          requestId: ctx.requestId ?? null,
        });
        return inspection;
      } finally {
        if (cleanupTemp && fs.existsSync(candidatePath)) {
          fs.rmSync(candidatePath, { force: true });
        }
      }
    }

    async function swapDatabaseFileSafely(sourcePath: string, targetLiveDbPath: string): Promise<void> {
      await disconnectPrisma(prisma);
      for (const suffix of ['-wal', '-shm']) {
        const sidecar = `${targetLiveDbPath}${suffix}`;
        if (fs.existsSync(sidecar)) {
          fs.rmSync(sidecar, { force: true });
        }
      }
      fs.copyFileSync(sourcePath, targetLiveDbPath);
      await connectWithRetry(3, 50, prisma);
    }

    export async function restoreFromBackup(
      input: RestoreCandidateInput,
      actor: AuthenticatedActor,
      ctx: { ipAddress?: string | null; requestId?: string | null },
    ): Promise<{
      safetyBackup: DemoBackupMeta;
      restoredSchemaVersion: number;
      restoredBusinessDate: string;
      restoredChecksum: string;
      requiresReauth: boolean;
    }> {
      if (!actor.isProtectedOwner) {
        throw forbiddenError('backup.protectedOwnerRequired');
      }
      if (input.confirmation !== 'RESTORE') {
        throw validationError('backup.restoreConfirmationRequired');
      }

      const { candidatePath, cleanupTemp, expectedChecksum } = await resolveCandidateToTempOrFile(input);
      const liveDbPath = getActiveSqliteDbPath();

      try {
        // 1. Validate candidate backup before touching live DB
        const inspection = await inspectAndValidateSqliteBackupFile(candidatePath, expectedChecksum);

        // 2. Create and verify pre-restore safety backup
        const safetyBackup = await createBackupSnapshot({
          backupType: 'Before Restore',
          actor,
          ipAddress: ctx.ipAddress,
          requestId: ctx.requestId,
        });
        const safetyBackupPath = safeResolveBackupFilePath(safetyBackup.fileName);

        // 3. Enter maintenance mode & stage validated candidate
        setMaintenanceMode(true);
        try {
          if (input.simulateFailureStage === 'activation') {
            throw new Error('Simulated activation failure');
          }

          // The backup history is stored inside the database being replaced. Remember it so that backups
          // taken after the restored one (above all the safety backup just created) stay listed and
          // restorable afterwards.
          const historyBeforeRestore = await prisma.backupHistory.findMany();

          await swapDatabaseFileSafely(candidatePath, liveDbPath);

          if (input.simulateFailureStage === 'post_validation') {
            throw new Error('Simulated post-restore validation failure');
          }

          // 4. Verify restored DB integrity & Trial Balance
          const integrity = await prisma.$queryRawUnsafe<Array<{ integrity_check: string }>>(
            'PRAGMA integrity_check;',
          );
          if (integrity[0]?.integrity_check !== 'ok') {
            throw new Error('Post-restore PRAGMA integrity_check failed');
          }
          const fk = await prisma.$queryRawUnsafe<Array<unknown>>('PRAGMA foreign_key_check;');
          if (fk.length > 0) {
            throw new Error('Post-restore PRAGMA foreign_key_check failed');
          }

          const journalLines = await prisma.journalLine.findMany({
            where: { entry: { status: { in: ['POSTED', 'REVERSED'] } } },
            select: { debitPaisa: true, creditPaisa: true },
          });
          const totalDr = fromDbPaisa(sumBigIntPaisa(journalLines.map((l) => l.debitPaisa)), 'restore.dr');
          const totalCr = fromDbPaisa(sumBigIntPaisa(journalLines.map((l) => l.creditPaisa)), 'restore.cr');
          if (totalDr !== totalCr) {
            throw new Error(`Post-restore trial balance mismatch: Dr=${totalDr}, Cr=${totalCr}`);
          }

          // 5. Security: Revoke all sessions & bump tokenVersion in restored DB so stale tokens cannot replay
          await prisma.authSession.updateMany({
            where: { revokedAt: null },
            data: { revokedAt: new Date(), revokeReason: 'RESTORE_REAUTH_REQUIRED' },
          });
          await prisma.user.updateMany({
            data: { tokenVersion: { increment: 1 } },
          });

          // 5b. Carry forward backup-history rows the restored database does not know about.
          const [knownHistory, knownUsers] = await Promise.all([
            prisma.backupHistory.findMany({ select: { id: true } }),
            prisma.user.findMany({ select: { id: true } }),
          ]);
          const knownHistoryIds = new Set(knownHistory.map((row) => row.id));
          const knownUserIds = new Set(knownUsers.map((row) => row.id));
          for (const row of historyBeforeRestore) {
            if (knownHistoryIds.has(row.id)) continue;
            await prisma.backupHistory.create({
              data: {
                ...row,
                createdByUserId:
                  row.createdByUserId && knownUserIds.has(row.createdByUserId)
                    ? row.createdByUserId
                    : null,
              },
            });
          }

          // 6. Record auditable post-restore evidence in restored DB (only if actor exists in restored DB, else null actorUserId)
          const restoredActor = await prisma.user.findUnique({ where: { id: actor.userId } });
          await recordAudit(prisma, {
            actorUserId: restoredActor ? restoredActor.id : null,
            actorUsername: actor.username,
            actorDisplayName: actor.displayName,
            action: 'RESTORE_COMPLETED',
            entityType: 'WorkspaceConfig',
            entityId: 'ws_default',
            outcome: 'SUCCESS',
            metadata: {
              safetyBackupId: safetyBackup.id,
              safetyBackupFileName: safetyBackup.fileName,
              restoredChecksum: inspection.checksumSha256,
              restoredSchemaVersion: inspection.schemaVersion,
              restoredBusinessDate: inspection.businessDate,
            },
            ipAddress: ctx.ipAddress ?? null,
            requestId: ctx.requestId ?? null,
          });

          return {
            safetyBackup,
            restoredSchemaVersion: inspection.schemaVersion,
            restoredBusinessDate: inspection.businessDate,
            restoredChecksum: inspection.checksumSha256,
            requiresReauth: true,
          };
        } catch (activationErr) {
          // Deterministic recovery: restore pre-restore safety backup
          await swapDatabaseFileSafely(safetyBackupPath, liveDbPath).catch(() => undefined);
          await recordAudit(prisma, {
            actorUserId: actor.userId,
            actorUsername: actor.username,
            actorDisplayName: actor.displayName,
            action: 'RESTORE_FAILED_RECOVERED',
            entityType: 'WorkspaceConfig',
            entityId: 'ws_default',
            outcome: 'FAILURE',
            metadata: {
              error: activationErr instanceof Error ? activationErr.message : 'Restore failed',
              recoveredFromBackupId: safetyBackup.id,
            },
            ipAddress: ctx.ipAddress ?? null,
            requestId: ctx.requestId ?? null,
          }).catch(() => undefined);
          throw conflictError('backup.restoreFailedRecoveredToSafetyBackup');
        } finally {
          setMaintenanceMode(false);
        }
      } finally {
        if (cleanupTemp && fs.existsSync(candidatePath)) {
          fs.rmSync(candidatePath, { force: true });
        }
      }
    }

    /**
     * Automatic backups are taken at most once per open business date and only while the
     * owner-controlled auto-backup preference is enabled. Repeated triggers (login, reload)
     * return the existing snapshot instead of writing another database copy to disk.
     */
    export async function ensureDailyAutomaticBackup(options: {
      actor: AuthenticatedActor;
      ipAddress?: string | null;
      requestId?: string | null;
    }): Promise<{
      created: boolean;
      skippedReason?: 'disabled' | 'already_saved_for_business_date';
      meta: (DemoBackupMeta & { status: string }) | null;
    }> {
      const prefs = await getBackupPreferences();
      if (!prefs.autoBackupEnabled) {
        return { created: false, skippedReason: 'disabled', meta: null };
      }
      const ws = await prisma.workspaceConfig.findUniqueOrThrow({ where: { id: 'ws_default' } });
      const existing = await prisma.backupHistory.findFirst({
        where: { backupType: 'Automatic', status: 'SUCCESS', businessDate: ws.businessDate },
        orderBy: [{ createdAt: 'desc' }],
      });
      if (existing) {
        return {
          created: false,
          skippedReason: 'already_saved_for_business_date',
          meta: toBackupMetaDto(existing),
        };
      }
      const meta = await createBackupSnapshot({
        backupType: 'Automatic',
        actor: options.actor,
        ipAddress: options.ipAddress ?? null,
        requestId: options.requestId ?? null,
      });
      return { created: true, meta };
    }
