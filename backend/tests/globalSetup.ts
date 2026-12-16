import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export default async function globalSetup(): Promise<void> {
  const testRunDir = fs.mkdtempSync(path.join(os.tmpdir(), 'isysware_erp_b1_jest_'));
  const templateDbPath = path.join(testRunDir, 'template_migrated.db');
  const templateDbUrl = `file:${templateDbPath}`;

  const backendRoot = path.resolve(__dirname, '..');
  const prismaCli = path.join(backendRoot, 'node_modules', 'prisma', 'build', 'index.js');

  execFileSync(process.execPath, [prismaCli, 'migrate', 'deploy'], {
    cwd: backendRoot,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      DATABASE_URL: templateDbUrl,
    },
    stdio: 'pipe',
  });

  process.env.ERP_TEST_RUN_DIR = testRunDir;
  process.env.ERP_TEST_TEMPLATE_DB = templateDbPath;
}
