const SENSITIVE_KEY_PATTERN =
  /^(password|confirmpassword|newpassword|oldpassword|passwordhash|token|accesstoken|refreshtoken|jwt|jwtsecret|secret|salt|authorization|cookie|database_url)$/i;

export function sanitizeForAudit(value: unknown, depth = 0): unknown {
  if (depth > 8) {
    return '[TRUNCATED]';
  }
  if (value === null || value === undefined) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeForAudit(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = sanitizeForAudit(val, depth + 1);
      }
    }
    return out;
  }
  return value;
}

export function safeJsonStringify(value: unknown): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  return JSON.stringify(sanitizeForAudit(value));
}
