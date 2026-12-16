import fs from 'node:fs';
import path from 'node:path';

const testRunDir = process.env.ERP_TEST_RUN_DIR;
const templateDbPath = process.env.ERP_TEST_TEMPLATE_DB;

if (!testRunDir || !templateDbPath || !fs.existsSync(templateDbPath)) {
  throw new Error('Isolated test template database was not initialized in globalSetup');
}

const workerId = process.env.JEST_WORKER_ID ?? '1';
const workerDbPath = path.join(testRunDir, `worker_${workerId}.db`);

if (!fs.existsSync(workerDbPath)) {
  fs.copyFileSync(templateDbPath, workerDbPath);
}

process.env.NODE_ENV = 'test';
process.env.HOST = '127.0.0.1';
process.env.DATABASE_URL = `file:${workerDbPath}`;
process.env.JWT_SECRET = 'test_only_ephemeral_jwt_secret_key_for_isolated_suite_verification';
process.env.JWT_EXPIRES_IN = '8h';
process.env.LOGIN_RATE_LIMIT_WINDOW_MS = '900000';
process.env.LOGIN_RATE_LIMIT_MAX = '500';
process.env.ERP_TEST_WORKER_DB = workerDbPath;
