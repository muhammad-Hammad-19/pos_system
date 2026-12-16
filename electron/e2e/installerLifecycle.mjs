// R1 installer lifecycle check: upgrade over a running installation, data preservation,
// uninstall (data kept) and reinstall. Uses the data folder left by desktopSmoke.mjs
// (ERP_SMOKE_DATA_DIR) — never the real %APPDATA% workspace.
//
//   ERP_SETUP_NEXT   path of the newer Setup EXE (controlled test version)
//   ERP_INSTALL_DIR  folder where the first version is already installed
//   ERP_DATA_DIR     isolated data folder that already holds the smoke-test books
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..');
const { _electron: electron } = createRequire(path.join(REPO_ROOT, 'frontend', 'package.json'))('playwright-core');

const SETUP_NEXT = path.resolve(process.env.ERP_SETUP_NEXT || '');
const INSTALL_DIR = path.resolve(process.env.ERP_INSTALL_DIR || '');
const DATA_DIR = path.resolve(process.env.ERP_DATA_DIR || '');
const NEXT_VERSION = process.env.ERP_NEXT_VERSION || '1.0.1';
const EXE = path.join(INSTALL_DIR, 'iSysware Trading ERP.exe');
const UNINSTALLER = path.join(INSTALL_DIR, 'Uninstall iSysware Trading ERP.exe');
const DB = path.join(DATA_DIR, 'Database', 'trading_erp.sqlite');
const evidenceDir = path.join(REPO_ROOT, 'qa-evidence', 'R1');
fs.mkdirSync(evidenceDir, { recursive: true });
for (const [label, p] of [['setup', SETUP_NEXT], ['installed exe', EXE], ['database', DB]]) {
  if (!fs.existsSync(p)) throw new Error(`Missing ${label}: ${p}`);
}

const report = { startedAt: new Date().toISOString(), checks: [], pass: false };
function record(name, ok, detail = '') {
  report.checks.push({ name, ok, detail });
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) throw new Error(`Check failed: ${name} (${detail})`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function ps(command) {
  return execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', command], { encoding: 'utf8' }).trim();
}
function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}
function shortcuts() {
  const desktop = ps("[Environment]::GetFolderPath('Desktop')");
  const programs = ps("[Environment]::GetFolderPath('Programs')");
  const find = (dir) =>
    fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => /isysware trading erp.*\.lnk$/i.test(n)).map((n) => path.join(dir, n)) : [];
  return { desktop: find(desktop), startMenu: find(programs) };
}
function uninstallEntries() {
  const out = ps(
    "Get-ChildItem 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall' -ErrorAction SilentlyContinue | ForEach-Object { Get-ItemProperty $_.PSPath } | Where-Object { $_.DisplayName -like 'iSysware Trading ERP*' } | ForEach-Object { $_.DisplayName + '|' + $_.DisplayVersion + '|' + $_.InstallLocation } ",
  );
  return out ? out.split(/\r?\n/).filter(Boolean) : [];
}
function runningProcesses() {
  const out = execFileSync('tasklist', ['/FI', 'IMAGENAME eq iSysware Trading ERP.exe', '/FO', 'CSV', '/NH'], { encoding: 'utf8' });
  return out.split(/\r?\n/).filter((l) => /iSysware Trading ERP\.exe/i.test(l)).length;
}
function portIsOpen(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    socket.setTimeout(1500);
    socket.once('connect', () => (socket.destroy(), resolve(true)));
    socket.once('error', () => resolve(false));
    socket.once('timeout', () => (socket.destroy(), resolve(false)));
  });
}
async function waitFor(fn, timeoutMs, stepMs = 500) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await fn()) return true;
    await sleep(stepMs);
  }
  return false;
}
function runInstaller(setup) {
  return new Promise((resolve, reject) => {
    const child = spawn(setup, ['/S', `/D=${INSTALL_DIR}`], { stdio: 'ignore', windowsVerbatimArguments: true });
    child.once('error', reject);
    child.once('exit', (code) => resolve(code));
  });
}
function appEnv() {
  const env = { ...process.env, ERP_DATA_DIR: DATA_DIR };
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}
async function launchAndRead(label) {
  const app = await electron.launch({ executablePath: EXE, args: [], env: appEnv(), timeout: 60_000 });
  try {
    const win = await app.firstWindow();
    await win.waitForFunction(
      () => window.location.protocol === 'app:' && document.querySelector('#root')?.children.length > 0,
      null,
      { timeout: 60_000 },
    );
    const external = [];
    await win.context().route('**/*', (route) => {
      const url = route.request().url();
      if (/^(app:|http:\/\/127\.0\.0\.1:|data:|blob:)/.test(url)) return route.continue();
      external.push(url);
      return route.abort();
    });
    const runtime = await app.evaluate(({ app: a }) => ({ version: a.getVersion(), packaged: a.isPackaged, userData: a.getPath('userData') }));
    await win.waitForSelector('input[name="username"]', { timeout: 30_000 });
    const ownerSetupShown = await win.evaluate(() => Boolean(document.querySelector('input[name="confirmPassword"]')));
    await win.fill('input[name="username"]', 'deskowner');
    await win.fill('input[name="password"]', 'DeskPass123!');
    await win.click('button[type="submit"]');
    await win.waitForFunction(() => Boolean(window.sessionStorage.getItem('isysware.erp.sessionToken')), null, { timeout: 30_000 });
    const books = await win.evaluate(async () => {
      const cfg = window.electronDesktop.getApiConfig();
      const token = window.sessionStorage.getItem('isysware.erp.sessionToken');
      const today = new Date().toLocaleDateString('en-CA');
      const get = async (p) =>
        (await fetch(`${cfg.apiBaseUrl}${p}`, { headers: { 'X-Desktop-Token': cfg.desktopToken, Authorization: `Bearer ${token}` } })).json();
      const tb = await get(`/api/reports/trial-balance?toDate=${today}`);
      const pl = await get(`/api/reports/profit-loss?toDate=${today}`);
      const bs = await get(`/api/reports/balance-sheet?asOfDate=${today}`);
      const stock = await get('/api/inventory/summary');
      const users = await get('/api/users');
      return {
        apiUrl: cfg.apiBaseUrl,
        tbDr: tb.totals?.closingDrPaisa,
        tbCr: tb.totals?.closingCrPaisa,
        balanced: tb.isBalanced === true && bs.isBalanced === true,
        netProfit: pl.netProfitPaisa,
        assets: bs.totalAssetsPaisa,
        onHand: (stock.summary || []).reduce((a, r) => a + Number(r.onHandQty), 0),
        stockValue: (stock.summary || []).reduce((a, r) => a + r.totalValuePaisa, 0),
        owner: (users.users || []).some((u) => u.username === 'deskowner'),
      };
    });
    await win.screenshot({ path: path.join(evidenceDir, `installed-${label}.png`) });
    return { runtime, ownerSetupShown, books, external };
  } finally {
    await app.close().catch(() => {});
  }
}
function booksIntact(b) {
  // State left by desktopSmoke.mjs: Scenario A restored, plus one Rs. 25 expense.
  return b.balanced && b.netProfit === 97500 && b.tbDr === b.tbCr && b.onHand === 6 && b.stockValue === 90000 && b.owner;
}
const migrationRuns = () => (fs.readFileSync(path.join(DATA_DIR, 'Logs', 'desktop.log'), 'utf8').match(/Applying Prisma migrations/g) || []).length;

try {
  const exeVersion = () => ps(`(Get-Item '${EXE}').VersionInfo.ProductVersion`).split('.').slice(0, 3).join('.');
  const before = exeVersion();
  const migrationsBefore = migrationRuns();
  record('A previous version is installed', before !== NEXT_VERSION && before.length > 0, `installed=${before}`);

  // ── Upgrade while the application is running ──
  const running = spawn(EXE, [], { env: appEnv(), stdio: 'ignore', detached: true });
  running.unref();
  const started = await waitFor(() => /Renderer loaded successfully/.test(fs.readFileSync(path.join(DATA_DIR, 'Logs', 'desktop.log'), 'utf8').split('Electron desktop application starting').pop()), 60_000);
  record('Old version running before the upgrade', started && runningProcesses() > 0, `processes=${runningProcesses()}`);

  const upgradeExit = await runInstaller(SETUP_NEXT);
  const stopped = await waitFor(() => runningProcesses() === 0, 20_000);
  record('Upgrade installer finished and closed the running application', upgradeExit === 0 && stopped, `exit=${upgradeExit} processes=${runningProcesses()}`);

  const after = exeVersion();
  record('Installed binaries replaced by the new version', after === NEXT_VERSION, `${before} -> ${after}`);
  const sc1 = shortcuts();
  const reg1 = uninstallEntries();
  record(
    'Exactly one Desktop shortcut, one Start Menu shortcut and one uninstall entry after upgrade',
    sc1.desktop.length === 1 && sc1.startMenu.length === 1 && reg1.length === 1 && reg1[0].includes(`|${NEXT_VERSION}|`),
    `desktop=${sc1.desktop.length} startMenu=${sc1.startMenu.length} registry=${reg1.join(' ; ')}`,
  );

  const up = await launchAndRead('after-upgrade');
  record('Upgraded application starts from the installed EXE', up.runtime.packaged && up.runtime.version === NEXT_VERSION, `version=${up.runtime.version}`);
  record('Upgrade kept the workspace: no Owner Setup, same owner signs in', up.ownerSetupShown === false && up.books.owner === true);
  record('Books identical after upgrade (Net Profit 975, stock 6 pcs / 900, balanced)', booksIntact(up.books), JSON.stringify(up.books));
  record('No migration was run for an unchanged schema; no outside requests', migrationRuns() === migrationsBefore && up.external.length === 0, `migrationRuns=${migrationRuns()}`);
  const upPort = Number(new URL(up.books.apiUrl).port);
  record('No backend left running after close', (await waitFor(async () => !(await portIsOpen(upPort)), 10_000)) && runningProcesses() === 0);

  // ── Uninstall keeps business data ──
  const dbHash = sha256(DB);
  const backupsBefore = fs.readdirSync(path.join(DATA_DIR, 'Backups')).length;
  const realUserData = up.runtime.userData;
  const realUserDataExisted = fs.existsSync(realUserData);
  execFileSync(UNINSTALLER, ['/S'], { stdio: 'ignore' });
  const removed = await waitFor(() => !fs.existsSync(EXE) && !fs.existsSync(UNINSTALLER), 60_000);
  await sleep(2000);
  const sc2 = shortcuts();
  record('Uninstall removed the program files', removed && (!fs.existsSync(INSTALL_DIR) || fs.readdirSync(INSTALL_DIR).length === 0), fs.existsSync(INSTALL_DIR) ? `left=${fs.readdirSync(INSTALL_DIR).join(',')}` : 'folder removed');
  record('Uninstall removed shortcuts and the uninstall entry', sc2.desktop.length === 0 && sc2.startMenu.length === 0 && uninstallEntries().length === 0);
  record(
    'Uninstall left the business data untouched (database byte-identical, backups kept)',
    fs.existsSync(DB) && sha256(DB) === dbHash && fs.readdirSync(path.join(DATA_DIR, 'Backups')).length === backupsBefore,
    `sha256=${dbHash.slice(0, 16)}… backups=${backupsBefore}`,
  );
  record('Uninstall did not delete the application-data folder', fs.existsSync(realUserData) === realUserDataExisted, realUserData);

  // ── Reinstall reopens the retained workspace ──
  const reinstallExit = await runInstaller(SETUP_NEXT);
  record('Reinstall completed', reinstallExit === 0 && fs.existsSync(EXE), `exit=${reinstallExit}`);
  const re = await launchAndRead('after-reinstall');
  record('Reinstalled application reopens the retained books without reseeding', re.ownerSetupShown === false && booksIntact(re.books), JSON.stringify(re.books));

  report.pass = true;
} catch (err) {
  report.fatal = err instanceof Error ? err.message : String(err);
  console.error('FATAL:', report.fatal);
  process.exitCode = 1;
} finally {
  report.finishedAt = new Date().toISOString();
  fs.writeFileSync(path.join(evidenceDir, 'installer-lifecycle-result.json'), JSON.stringify(report, null, 2));
}
if (report.pass) console.log('INSTALLER_LIFECYCLE_PASSED');
