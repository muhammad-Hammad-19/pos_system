// Global setup for `npm run test:integration` (frontend): starts the real compiled backend against a
// brand-new SQLite database in the OS temp folder, and removes both afterwards.
// The developer database (backend/prisma/erp.db) is never opened.
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(here, '../../backend');
const serverEntry = path.join(backendDir, 'dist/backend/src/server.js');
export const INTEGRATION_PORT = 4031;

let child = null;
let runDir = '';

async function waitForBackend(baseUrl, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastError = 'no response';
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/system/bootstrap`);
      if (res.ok) return;
      lastError = `HTTP ${res.status}`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`Integration backend did not start: ${lastError}`);
}

export async function setup() {
  if (!fs.existsSync(serverEntry)) {
    throw new Error('Backend is not built. Run `npm run build` in backend/ first.');
  }
  runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-itest-'));
  const dbUrl = `file:${path.join(runDir, 'erp-itest.db').replace(/\\/g, '/')}`;
  const prismaCli = path.join(backendDir, 'node_modules/prisma/build/index.js');
  execFileSync(process.execPath, [prismaCli, 'migrate', 'deploy'], {
    cwd: backendDir,
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: 'pipe',
  });

  const logStream = fs.createWriteStream(path.join(runDir, 'backend.log'));
  child = spawn(process.execPath, [serverEntry], {
    cwd: backendDir,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: String(INTEGRATION_PORT),
      DATABASE_URL: dbUrl,
      ERP_BACKUP_DIR: path.join(runDir, 'backups'),
      JWT_SECRET: randomBytes(48).toString('hex'),
      LOGIN_RATE_LIMIT_MAX: '200',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.pipe(logStream);
  child.stderr.pipe(logStream);
  await waitForBackend(`http://127.0.0.1:${INTEGRATION_PORT}`, 60_000);
}

export async function teardown() {
  if (child && !child.killed) {
    child.kill();
    await new Promise((resolve) => {
      child.once('exit', resolve);
      setTimeout(resolve, 5000);
    });
  }
  if (runDir) {
    try {
      fs.rmSync(runDir, { recursive: true, force: true });
    } catch {
      // A lingering file handle on Windows must not fail the run; the folder is in the OS temp dir.
    }
  }
}
