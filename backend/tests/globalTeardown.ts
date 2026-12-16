import fs from 'node:fs';

export default async function globalTeardown(): Promise<void> {
  const testRunDir = process.env.ERP_TEST_RUN_DIR;
  if (testRunDir && fs.existsSync(testRunDir)) {
    try {
      fs.rmSync(testRunDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {
      // Ignore transient Windows file handle release timing in temp dir cleanup
    }
  }
}
