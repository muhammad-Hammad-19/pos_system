import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(crypto.scrypt) as (
  password: string | Buffer,
  salt: string | Buffer,
  keylen: number,
  options: crypto.ScryptOptions,
) => Promise<Buffer>;

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;
const SALT_BYTES = 16;

// Precomputed constant-time dummy hash for unknown-username verification
const DUMMY_SALT = '00112233445566778899aabbccddeeff';
const DUMMY_HASH =
  'scrypt$16384$8$1$00112233445566778899aabbccddeeff$' + '00'.repeat(SCRYPT_KEYLEN);

export async function hashPassword(plain: string): Promise<string> {
  if (!plain || typeof plain !== 'string') {
    throw new Error('Password must be a non-empty string');
  }
  const salt = crypto.randomBytes(SALT_BYTES).toString('hex');
  const derived = await scryptAsync(plain, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: 64 * 1024 * 1024,
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt}$${derived.toString('hex')}`;
}

export async function verifyPassword(plain: string, storedHash: string): Promise<boolean> {
  if (!plain || !storedHash) {
    return false;
  }
  const parts = storedHash.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') {
    return false;
  }

  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const salt = parts[4];
  const expectedHex = parts[5];

  if (
    !Number.isInteger(N) ||
    N < 16384 ||
    !Number.isInteger(r) ||
    r < 1 ||
    !Number.isInteger(p) ||
    p < 1 ||
    !salt ||
    !expectedHex
  ) {
    return false;
  }

  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (expectedBuf.length !== SCRYPT_KEYLEN) {
    return false;
  }

  const derived = await scryptAsync(plain, salt, SCRYPT_KEYLEN, {
    N,
    r,
    p,
    maxmem: 64 * 1024 * 1024,
  });

  if (derived.length !== expectedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(derived, expectedBuf);
}

export async function verifyDummyPassword(plain: string): Promise<void> {
  await verifyPassword(plain || 'dummy', DUMMY_HASH.replace(DUMMY_SALT, DUMMY_SALT));
}
