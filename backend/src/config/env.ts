import dotenv from 'dotenv';
import fs from 'fs';
import Joi from 'joi';
import path from 'path';

function findBackendRoot(startDir: string): string {
  let current = path.resolve(startDir);
  for (let i = 0; i < 8; i++) {
    const hasSchema = fs.existsSync(path.join(current, 'prisma', 'schema.prisma'));
    const hasPkg = fs.existsSync(path.join(current, 'package.json'));
    if (hasSchema && hasPkg) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return process.cwd();
}

export const BACKEND_ROOT = findBackendRoot(__dirname);
export const PRISMA_DIR = path.join(BACKEND_ROOT, 'prisma');

// Never inject developer .env values over isolated automated test environments
if (process.env.NODE_ENV !== 'test') {
  dotenv.config({ path: path.join(BACKEND_ROOT, '.env'), quiet: true });
}

export interface EnvConfig {
  PORT: number;
  HOST: string;
  DATABASE_URL: string;
  RESOLVED_DATABASE_URL: string;
  JWT_SECRET: string;
  JWT_EXPIRES_IN: string;
  SESSION_MAX_AGE: string;
  LOGIN_RATE_LIMIT_WINDOW_MS: number;
  LOGIN_RATE_LIMIT_MAX: number;
  NODE_ENV: 'development' | 'production' | 'test';
  ERP_DESKTOP_TOKEN?: string;
  ERP_ALLOWED_ORIGIN?: string;
  ERP_CLOUD_UAT_MODE?: boolean;
}

const INSECURE_PLACEHOLDER_SECRETS = new Set([
  'change_me',
  'change_me_to_a_long_random_secret_at_least_32_chars',
  'secret',
  'dev_secret',
]);

export function resolveSqliteDatabaseUrl(databaseUrl: string): string {
  if (!databaseUrl.startsWith('file:')) {
    return databaseUrl;
  }
  const rawPath = databaseUrl.slice('file:'.length);
  if (rawPath === ':memory:') {
    return databaseUrl;
  }
  const queryIdx = rawPath.indexOf('?');
  const filePart = queryIdx >= 0 ? rawPath.slice(0, queryIdx) : rawPath;
  const queryPart = queryIdx >= 0 ? rawPath.slice(queryIdx) : '';

  if (path.isAbsolute(filePart)) {
    return `file:${path.normalize(filePart)}${queryPart}`;
  }

  // Match Prisma CLI behavior: relative SQLite URLs resolve relative to prisma/
  const absPath = path.resolve(PRISMA_DIR, filePart);
  return `file:${absPath}${queryPart}`;
}

export function extractSqliteFilePath(databaseUrl: string): string | null {
  const resolved = resolveSqliteDatabaseUrl(databaseUrl);
  if (!resolved.startsWith('file:')) return null;
  const rawPath = resolved.slice('file:'.length);
  if (rawPath === ':memory:') return null;
  const queryIdx = rawPath.indexOf('?');
  return queryIdx >= 0 ? rawPath.slice(0, queryIdx) : rawPath;
}

const envSchema = Joi.object({
  PORT: Joi.number().integer().min(1).max(65535).default(4000),
  ERP_CLOUD_UAT_MODE: Joi.boolean().default(false),
  HOST: Joi.string()
    .trim()
    .when('ERP_CLOUD_UAT_MODE', {
      is: true,
      then: Joi.valid('127.0.0.1', 'localhost', '::1', '0.0.0.0'),
      otherwise: Joi.valid('127.0.0.1', 'localhost', '::1'),
    })
    .default('127.0.0.1')
    .messages({
      'any.only': '"HOST" must be a local loopback address (127.0.0.1, localhost, or ::1)',
    }),
  DATABASE_URL: Joi.string()
    .pattern(/^file:.+/)
    .required()
    .messages({
      'string.pattern.base': '"DATABASE_URL" must be a valid SQLite file: URL (e.g. file:./erp.db)',
    }),
  JWT_SECRET: Joi.string()
    .min(16)
    .required()
    .custom((val: string, helpers) => {
      if (process.env.NODE_ENV === 'production' && INSECURE_PLACEHOLDER_SECRETS.has(val.trim())) {
        return helpers.error('any.invalid');
      }
      return val;
    })
    .messages({
      'string.min': '"JWT_SECRET" must be at least 16 characters',
      'any.invalid': '"JWT_SECRET" must not use a placeholder value in production',
    }),
  JWT_EXPIRES_IN: Joi.string().trim().min(2).default('7d'),
  SESSION_MAX_AGE: Joi.string().trim().min(2).default('30d'),
  LOGIN_RATE_LIMIT_WINDOW_MS: Joi.number().integer().min(1000).default(900000),
  LOGIN_RATE_LIMIT_MAX: Joi.number().integer().min(1).default(10),
  NODE_ENV: Joi.string().valid('development', 'production', 'test').default('development'),
  ERP_DESKTOP_TOKEN: Joi.string().min(16).optional().allow(''),
  ERP_ALLOWED_ORIGIN: Joi.string().trim().optional().allow(''),
}).unknown(true);

export function parseEnv(rawEnv: NodeJS.ProcessEnv): EnvConfig {
  const { error, value } = envSchema.validate(rawEnv, {
    abortEarly: false,
    convert: true,
  });

  if (error) {
    const details = error.details.map((d) => d.message).join('; ');
    throw new Error(`Environment validation failed: ${details}`);
  }

  return {
    PORT: value.PORT as number,
    HOST: value.HOST as string,
    DATABASE_URL: value.DATABASE_URL as string,
    RESOLVED_DATABASE_URL: resolveSqliteDatabaseUrl(value.DATABASE_URL as string),
    JWT_SECRET: value.JWT_SECRET as string,
    JWT_EXPIRES_IN: value.JWT_EXPIRES_IN as string,
    SESSION_MAX_AGE: value.SESSION_MAX_AGE as string,
    LOGIN_RATE_LIMIT_WINDOW_MS: value.LOGIN_RATE_LIMIT_WINDOW_MS as number,
    LOGIN_RATE_LIMIT_MAX: value.LOGIN_RATE_LIMIT_MAX as number,
    NODE_ENV: value.NODE_ENV as EnvConfig['NODE_ENV'],
    ERP_DESKTOP_TOKEN: (value.ERP_DESKTOP_TOKEN as string | undefined)?.trim() || undefined,
    ERP_ALLOWED_ORIGIN: (value.ERP_ALLOWED_ORIGIN as string | undefined)?.trim() || undefined,
  };
}

export const env: EnvConfig = parseEnv(process.env);
