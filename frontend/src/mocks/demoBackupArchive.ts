import type { DemoBackupMeta, DemoBackupType } from '@shared/index';
import type { DemoWorkspaceRecord } from './demoDb';

export const DEMO_BACKUP_DB_NAME = 'isysware_erp_demo_backups_v1';
export const DEMO_BACKUP_STORE = 'snapshots';

export interface StoredBackupSnapshot {
  meta: DemoBackupMeta;
  jsonText: string;
}

/**
 * Pure TypeScript SHA-256 digest (hex) for offline deterministic password hashing and backup checksums
 * across Chromium and JSdom test environments without relying on async WebCrypto availability.
 */
export function sha256Hex(message: string): string {
  const bytes = new TextEncoder().encode(message);
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);

  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const W = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let t = 0; t < 16; t++) {
      W[t] = view.getUint32(offset + t * 4, false);
    }
    for (let t = 16; t < 64; t++) {
      const s0 = rotr(W[t - 15]!, 7) ^ rotr(W[t - 15]!, 18) ^ (W[t - 15]! >>> 3);
      const s1 = rotr(W[t - 2]!, 17) ^ rotr(W[t - 2]!, 19) ^ (W[t - 2]! >>> 10);
      W[t] = (W[t - 16]! + s0 + W[t - 7]! + s1) >>> 0;
    }

    let [a, b, c, d, e, f, g, h] = H;
    for (let t = 0; t < 64; t++) {
      const S1 = rotr(e!, 6) ^ rotr(e!, 11) ^ rotr(e!, 25);
      const ch = (e! & f!) ^ (~e! & g!);
      const temp1 = (h! + S1 + ch + K[t]! + W[t]!) >>> 0;
      const S0 = rotr(a!, 2) ^ rotr(a!, 13) ^ rotr(a!, 22);
      const maj = (a! & b!) ^ (a! & c!) ^ (b! & c!);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d! + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    H[0] = (H[0]! + a!) >>> 0;
    H[1] = (H[1]! + b!) >>> 0;
    H[2] = (H[2]! + c!) >>> 0;
    H[3] = (H[3]! + d!) >>> 0;
    H[4] = (H[4]! + e!) >>> 0;
    H[5] = (H[5]! + f!) >>> 0;
    H[6] = (H[6]! + g!) >>> 0;
    H[7] = (H[7]! + h!) >>> 0;
  }

  return Array.from(H)
    .map((x) => x.toString(16).padStart(8, '0'))
    .join('');
}

export function hashDemoPassword(password: string, salt: string): string {
  return sha256Hex(`${salt}:${password}:isysware-demo-v1`);
}

let memoryBackups: StoredBackupSnapshot[] = [];

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openBackupDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DEMO_BACKUP_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(DEMO_BACKUP_STORE)) {
        db.createObjectStore(DEMO_BACKUP_STORE, { keyPath: 'meta.id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Backup archive IndexedDB unavailable'));
  });
}

export async function listBackupSnapshots(): Promise<StoredBackupSnapshot[]> {
  if (!hasIndexedDb()) {
    return structuredClone(memoryBackups).sort((a, b) => b.meta.at.localeCompare(a.meta.at));
  }
  try {
    const db = await openBackupDb();
    const list = await new Promise<StoredBackupSnapshot[]>((resolve, reject) => {
      const tx = db.transaction(DEMO_BACKUP_STORE, 'readonly');
      const req = tx.objectStore(DEMO_BACKUP_STORE).getAll();
      req.onsuccess = () => resolve((req.result as StoredBackupSnapshot[]) ?? []);
      req.onerror = () => reject(req.error ?? new Error('Failed to read backup archive'));
    });
    return list.sort((a, b) => b.meta.at.localeCompare(a.meta.at));
  } catch {
    return structuredClone(memoryBackups).sort((a, b) => b.meta.at.localeCompare(a.meta.at));
  }
}

export async function saveBackupSnapshot(snapshot: StoredBackupSnapshot): Promise<void> {
  const existing = await listBackupSnapshots();
  const cutoffMs = Date.now() - 30 * 86_400_000;
  const expiredIds = existing
    .filter((b) => (b.meta.type === 'Automatic' || b.meta.type === 'Day End') && Date.parse(b.meta.at) < cutoffMs)
    .map((b) => b.meta.id);

  if (!hasIndexedDb()) {
    memoryBackups = [snapshot, ...memoryBackups.filter((b) => !expiredIds.includes(b.meta.id))];
    return;
  }

  try {
    const db = await openBackupDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(DEMO_BACKUP_STORE, 'readwrite');
      const store = tx.objectStore(DEMO_BACKUP_STORE);
      store.put(snapshot);
      for (const id of expiredIds) store.delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to save backup snapshot'));
    });
  } catch {
    memoryBackups = [snapshot, ...memoryBackups.filter((b) => !expiredIds.includes(b.meta.id))];
  }
}

export async function getBackupSnapshotById(id: string): Promise<StoredBackupSnapshot | null> {
  const all = await listBackupSnapshots();
  return all.find((b) => b.meta.id === id) ?? null;
}

export interface BackupEnvelope {
  format: 'isysware-demo-backup-v1';
  backupType: DemoBackupType;
  exportedAt: string;
  schemaVersion: number;
  checksum: string;
  workspace: DemoWorkspaceRecord;
}

export function clearMemoryBackupArchive(): void {
  memoryBackups = [];
}
