import fs from 'node:fs';
import path from 'node:path';

const MAX_LOG_BYTES = 5 * 1024 * 1024;
const MAX_ROTATED_FILES = 3;

const SECRET_KEYS = new Set([
  'password',
  'passwordhash',
  'passwordsalt',
  'token',
  'jwt',
  'jwt_secret',
  'secret',
  'authorization',
  'x-desktop-token',
  'erp_desktop_token',
  'base64db',
  'base64data',
]);

export function redactValue(input: unknown, depth = 0): unknown {
  if (depth > 5 || input === null || input === undefined) {
    return input;
  }
  if (typeof input === 'string') {
    if (/Bearer\s+[A-Za-z0-9\-._~+/]+=*/i.test(input)) {
      return input.replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]');
    }
    return input;
  }
  if (Array.isArray(input)) {
    return input.map((item) => redactValue(item, depth + 1));
  }
  if (typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(input as Record<string, unknown>)) {
      if (SECRET_KEYS.has(key.toLowerCase())) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = redactValue(val, depth + 1);
      }
    }
    return out;
  }
  return input;
}

function rotateIfNeeded(logFilePath: string): void {
  try {
    if (!fs.existsSync(logFilePath)) return;
    const stat = fs.statSync(logFilePath);
    if (stat.size < MAX_LOG_BYTES) return;

    for (let i = MAX_ROTATED_FILES; i >= 1; i--) {
      const src = i === 1 ? logFilePath : `${logFilePath}.${i - 1}`;
      const dst = `${logFilePath}.${i}`;
      if (fs.existsSync(src)) {
        if (fs.existsSync(dst)) fs.rmSync(dst, { force: true });
        fs.renameSync(src, dst);
      }
    }
  } catch {
    // Ignore rotation errors so logging never crashes the app.
  }
}

export interface DesktopLogger {
  logFilePath: string;
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

export function createDesktopLogger(logsDir: string): DesktopLogger {
  fs.mkdirSync(logsDir, { recursive: true });
  const logFilePath = path.join(logsDir, 'desktop.log');

  const write = (level: 'INFO' | 'WARN' | 'ERROR', message: string, meta?: Record<string, unknown>) => {
    rotateIfNeeded(logFilePath);
    const entry = {
      ts: new Date().toISOString(),
      level,
      message,
      ...(meta ? { meta: redactValue(meta) } : {}),
    };
    try {
      fs.appendFileSync(logFilePath, `${JSON.stringify(entry)}\n`, 'utf8');
    } catch {
      // Best-effort file logging.
    }
  };

  return {
    logFilePath,
    info: (message, meta) => write('INFO', message, meta),
    warn: (message, meta) => write('WARN', message, meta),
    error: (message, meta) => write('ERROR', message, meta),
  };
}
