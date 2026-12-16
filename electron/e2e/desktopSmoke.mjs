import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ELECTRON_DIR = path.resolve(HERE, '..');
const REPO_ROOT = path.resolve(ELECTRON_DIR, '..');
const FRONTEND_DIR = path.join(REPO_ROOT, 'frontend');

const requireFromFrontend = createRequire(path.join(FRONTEND_DIR, 'package.json'));
const { _electron: electron } = requireFromFrontend('playwright-core');

// ERP_APP_EXE: run against an installed/packaged executable instead of the source build.
// ERP_SMOKE_DATA_DIR: use (and keep) this empty data folder instead of a temporary one.
const APP_EXE = process.env.ERP_APP_EXE?.trim() || '';
const keepData = Boolean(process.env.ERP_SMOKE_DATA_DIR?.trim());
const runDir = keepData
  ? path.resolve(process.env.ERP_SMOKE_DATA_DIR.trim())
  : fs.mkdtempSync(path.join(os.tmpdir(), 'isysware-e1-smoke-'));
if (keepData) {
  fs.mkdirSync(runDir, { recursive: true });
  if (fs.readdirSync(runDir).length > 0) throw new Error(`ERP_SMOKE_DATA_DIR must be empty: ${runDir}`);
}
const evidenceDir = path.join(REPO_ROOT, 'qa-evidence', APP_EXE ? 'R1' : 'E1');
fs.mkdirSync(evidenceDir, { recursive: true });

const report = {
  startedAt: new Date().toISOString(),
  runDir,
  checks: [],
  externalRequests: [],
  consoleErrors: [],
  pass: false,
};

function record(name, ok, detail = '') {
  report.checks.push({ name, ok, detail });
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) {
    throw new Error(`Check failed: ${name} (${detail})`);
  }
}

async function launchApp() {
  const electronExe = path.join(REPO_ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
  const mainEntry = path.join(ELECTRON_DIR, 'dist', 'main.js');
  const cleanEnv = { ...process.env, ERP_DATA_DIR: runDir };
  delete cleanEnv.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    executablePath: APP_EXE || electronExe,
    args: APP_EXE ? [] : [mainEntry],
    env: cleanEnv,
    timeout: 180_000,
  });

  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');

  // Wait until app:// origin is loaded (past the startup loading screen)
  await win.waitForFunction(
    () => window.location.protocol === 'app:' && document.querySelector('#root')?.children.length > 0,
    null,
    { timeout: 180_000 },
  );

  // Block any external network calls to verify 100% offline operation
  await win.context().route('**/*', (route) => {
    const url = route.request().url();
    if (
      url.startsWith('app://') ||
      url.startsWith('http://127.0.0.1:') ||
      url.startsWith('data:') ||
      url.startsWith('blob:')
    ) {
      return route.continue();
    }
    report.externalRequests.push(url);
    return route.abort();
  });

  win.on('console', (msg) => {
    if (msg.type() === 'error') {
      // The run deliberately provokes refused calls (403 without desktop token, 401 after restore).
      if (report.expectRefusedCalls && /status of (401|403)/.test(msg.text())) return;
      report.consoleErrors.push(msg.text());
    }
  });

  return { app, win };
}

async function apiCall(win, method, apiPath, body, token) {
  return win.evaluate(
    async ({ method: m, apiPath: p, body: b, token: t }) => {
      const cfg = window.electronDesktop.getApiConfig();
      const headers = {
        'Content-Type': 'application/json',
        'X-Desktop-Token': cfg.desktopToken,
      };
      if (t) headers.Authorization = `Bearer ${t}`;
      const res = await fetch(`${cfg.apiBaseUrl}${p}`, {
        method: m,
        headers,
        body: b ? JSON.stringify(b) : undefined,
      });
      const json = await res.json().catch(() => ({}));
      return { status: res.status, body: json };
    },
    { method, apiPath, body, token },
  );
}

async function stubSaveDialog(app, filePath) {
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = async () => (target ? { canceled: false, filePath: target } : { canceled: true });
  }, filePath);
}

async function stubOpenDialog(app, filePath) {
  await app.evaluate(({ dialog }, target) => {
    dialog.showOpenDialog = async () =>
      target ? { canceled: false, filePaths: [target] } : { canceled: true, filePaths: [] };
  }, filePath);
}

function portIsOpen(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    socket.setTimeout(1500);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
    socket.once('timeout', () => {
      socket.destroy();
      resolve(false);
    });
  });
}

async function waitPortClosed(port, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!(await portIsOpen(port))) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

async function signIn(win) {
  await win.waitForSelector('input[name="username"]', { timeout: 20_000 });
  await win.fill('input[name="username"]', 'deskowner');
  await win.fill('input[name="password"]', 'DeskPass123!');
  await win.click('button[type="submit"]');
  await win.waitForFunction(() => Boolean(window.sessionStorage.getItem('isysware.erp.sessionToken')), null, {
    timeout: 20_000,
  });
  return win.evaluate(() => window.sessionStorage.getItem('isysware.erp.sessionToken'));
}

let activeApp = null;

try {
  // ── Launch 1: Fresh Install ─────────────────────────────────────────────────
  const { app: app1, win: win1 } = await launchApp();
  activeApp = app1;

  const sec = await win1.evaluate(() => ({
    origin: window.location.origin,
    isDesktop: window.electronDesktop?.isDesktop === true,
    hasRequire: typeof window.require !== 'undefined',
    hasProcess: typeof window.process !== 'undefined',
    apiUrl: window.electronDesktop?.getApiConfig().apiBaseUrl,
  }));

  record('Electron origin is app://isysware-erp', sec.origin === 'app://isysware-erp', sec.origin);
  record('Preload bridge exposed & Node globals absent', sec.isDesktop && !sec.hasRequire && !sec.hasProcess);
  record('Loopback API allocated on 127.0.0.1', /^http:\/\/127\.0\.0\.1:\d+$/.test(sec.apiUrl), sec.apiUrl);

  const info = await win1.evaluate(() => window.electronDesktop.getDesktopInfo());
  const runtime = await app1.evaluate(({ app }) => ({
    packaged: app.isPackaged,
    version: app.getVersion(),
    name: app.getName(),
    exe: process.execPath,
    electron: process.versions.electron,
    userData: app.getPath('userData'),
    loginItem: app.getLoginItemSettings().openAtLogin,
  }));
  report.runtime = runtime;
  if (APP_EXE) {
    record(
      'Running the installed packaged application (not the source build)',
      runtime.packaged === true && path.resolve(runtime.exe).toLowerCase() === path.resolve(APP_EXE).toLowerCase(),
      `version=${runtime.version} electron=${runtime.electron} exe=${runtime.exe}`,
    );
    record(
      'Application identity and data location are stable; no auto-start registered',
      runtime.name === 'iSysware Trading ERP' && /\iSysware Trading ERP$/.test(runtime.userData) && runtime.loginItem === false,
      `userData=${runtime.userData}`,
    );
    const resources = path.join(path.dirname(APP_EXE), 'resources');
    record(
      'Installed resources present (app.asar, backend, Prisma engines, migrations, frontend)',
      ['app.asar', 'backend/dist/backend/src/server.js', 'backend/node_modules/.prisma/client/query_engine-windows.dll.node', 'backend/node_modules/@prisma/engines/schema-engine-windows.exe', 'backend/prisma/migrations/migration_lock.toml', 'frontend/dist/index.html'].every((rel) => fs.existsSync(path.join(resources, rel))),
    );
  }
  record('Database lives in isolated ERP_DATA_DIR', info.databasePath.startsWith(runDir), info.databasePath);

  // Verify printers discovery works without crashing even if no physical printer
  const printers = await win1.evaluate(() => window.electronDesktop.listPrinters());
  record('Printer discovery returns array', Array.isArray(printers), `count=${printers.length}`);

  // First-launch Owner Setup via UI
  await win1.waitForSelector('input[name="displayName"], input[placeholder*="Owner"], h1', { timeout: 15_000 });
  const heading1 = await win1.textContent('h1');
  record('First launch shows Owner Setup screen', /Owner/i.test(heading1 || ''), heading1?.trim());

  await win1.fill('input[name="displayName"]', 'Desktop Owner');
  await win1.fill('input[name="username"]', 'deskowner');
  await win1.fill('input[name="password"]', 'DeskPass123!');
  await win1.fill('input[name="confirmPassword"]', 'DeskPass123!');
  await win1.click('button[type="submit"]');

  // Now wait for LoginPage ("Welcome Back") -> sign in
  await win1.waitForSelector('h1:has-text("Welcome Back")', { timeout: 15_000 });
  await win1.fill('input[name="username"]', 'deskowner');
  await win1.fill('input[name="password"]', 'DeskPass123!');
  await win1.click('button[type="submit"]');

  await win1.waitForFunction(
    () => Boolean(window.sessionStorage.getItem('isysware.erp.sessionToken')),
    null,
    { timeout: 15_000 },
  );
  record('Owner created and logged in on Electron desktop UI', true);

  // Obtain session token from sessionStorage for Scenario A verification
  const token = await win1.evaluate(() => window.sessionStorage.getItem('isysware.erp.sessionToken'));
  record('Session token stored in sessionStorage', Boolean(token));

  // Verify unauthorized call without X-Desktop-Token is blocked (403)
  report.expectRefusedCalls = true;
  const unauthPortCheck = await win1.evaluate(async () => {
    const cfg = window.electronDesktop.getApiConfig();
    const res = await fetch(`${cfg.apiBaseUrl}/api/system/bootstrap`);
    return res.status;
  });
  record('API rejects requests without X-Desktop-Token (403)', unauthPortCheck === 403, `status=${unauthPortCheck}`);
  report.expectRefusedCalls = false;

  // Post Scenario A through the live Electron backend API and verify in UI
  const today = new Date().toISOString().slice(0, 10);
  const supRes = await apiCall(
    win1,
    'POST',
    '/api/contacts',
    { roleView: 'supplier', name: 'Desk Supplier', phone: '03001112233', requestId: 'e1-sup-1' },
    token,
  );
  const custRes = await apiCall(
    win1,
    'POST',
    '/api/contacts',
    { roleView: 'customer', name: 'Desk Customer', phone: '03004445566', requestId: 'e1-cust-1' },
    token,
  );
  const empRes = await apiCall(
    win1,
    'POST',
    '/api/employees',
    { name: 'Desk Staff', phone: '03007778899', salary: '10000', requestId: 'e1-emp-1' },
    token,
  );
  const prodRes = await apiCall(
    win1,
    'POST',
    '/api/products',
    {
      name: 'Desk Widget',
      category: 'Crockery',
      measureCategory: 'Count',
      unit: 'Piece',
      retail: '250',
      wholesale: '200',
      cost: '100',
      requestId: 'e1-prod-1',
    },
    token,
  );
  record(
    'Masters created in SQLite',
    supRes.status === 201 && custRes.status === 201 && empRes.status === 201 && prodRes.status === 201,
    `sup=${supRes.status} cust=${custRes.status} emp=${empRes.status} prod=${prodRes.status}`,
  );

  const supId = supRes.body.contact?.id ?? supRes.body.id;
  const custId = custRes.body.contact?.id ?? custRes.body.id;
  const empId = empRes.body.employee?.id ?? empRes.body.id;
  const prodId = prodRes.body.product?.id ?? prodRes.body.id;

  // Opening Cash 200,000 + Bank 100,000
  const obCash = await apiCall(
    win1,
    'POST',
    '/api/opening-balances/cash',
    { date: today, accountCode: '1000', amount: '200000', note: 'Opening Cash', requestId: 'e1-ob-1' },
    token,
  );
  const obBank = await apiCall(
    win1,
    'POST',
    '/api/opening-balances/cash',
    { date: today, accountCode: '1010', amount: '100000', note: 'Opening Bank', requestId: 'e1-ob-2' },
    token,
  );
  record('Opening Cash & Bank posted', obCash.status === 201 && obBank.status === 201, `cash=${obCash.status} bank=${obBank.status}`);

  // Purchase 1: 10 @ 100 credit; Purchase 2: 10 @ 150 paying 500 cash
  const p1 = await apiCall(
    win1,
    'POST',
    '/api/purchases',
    {
      date: today,
      contactId: supId,
      paymentAccountCode: '1000',
      paidAmount: '0',
      items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '10', ratePerEnteredUnit: '100' }],
      requestId: 'e1-pur-1',
    },
    token,
  );
  const p2 = await apiCall(
    win1,
    'POST',
    '/api/purchases',
    {
      date: today,
      contactId: supId,
      paymentAccountCode: '1000',
      paidAmount: '500',
      items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '10', ratePerEnteredUnit: '150' }],
      requestId: 'e1-pur-2',
    },
    token,
  );
  record('Scenario A purchases posted', p1.status === 201 && p2.status === 201, `p1=${p1.status} p2=${p2.status}`);

  // Sale 1: Credit wholesale 12 @ 200; Sale 2: Paid retail 2 @ 250
  const s1 = await apiCall(
    win1,
    'POST',
    '/api/sales',
    {
      date: today,
      mode: 'credit',
      saleType: 'Wholesale',
      contactId: custId,
      paymentAccountCode: '1000',
      tenderAmount: '0',
      items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '12', ratePerEnteredUnit: '200' }],
      requestId: 'e1-sale-1',
    },
    token,
  );
  const s2 = await apiCall(
    win1,
    'POST',
    '/api/sales',
    {
      date: today,
      mode: 'cash',
      saleType: 'Retail',
      paymentAccountCode: '1000',
      tenderAmount: '500',
      items: [{ productId: prodId, entryUnit: 'Piece', paidQty: '2', ratePerEnteredUnit: '250' }],
      requestId: 'e1-sale-2',
    },
    token,
  );
  record('Scenario A sales posted', s1.status === 201 && s2.status === 201, `s1=${s1.status} s2=${s2.status}`);

  // Recovery 800, Supplier payment 1000 (bank), Expense 300, Staff advance 400, Transfer 10000
  const pay1 = await apiCall(
    win1,
    'POST',
    '/api/payments/batch',
    {
      routeKind: 'cashReceipt',
      date: today,
      paymentAccountCode: '1000',
      rows: [{ targetId: custId, transactionType: 'sale', amount: '800' }],
      requestId: 'e1-pay-1',
    },
    token,
  );
  const pay2 = await apiCall(
    win1,
    'POST',
    '/api/payments/batch',
    {
      routeKind: 'cashPayment',
      date: today,
      paymentAccountCode: '1010',
      rows: [{ targetId: supId, transactionType: 'purchase', amount: '1000' }],
      requestId: 'e1-pay-2',
    },
    token,
  );
  const pay3 = await apiCall(
    win1,
    'POST',
    '/api/payments/batch',
    {
      routeKind: 'expenses',
      date: today,
      paymentAccountCode: '1000',
      rows: [{ targetId: '6-007', transactionType: 'expense', amount: '300', narration: 'Desk Expense' }],
      requestId: 'e1-pay-3',
    },
    token,
  );
  const pay4 = await apiCall(
    win1,
    'POST',
    '/api/payments/batch',
    {
      routeKind: 'staffPay',
      date: today,
      paymentAccountCode: '1000',
      rows: [{ targetId: empId, transactionType: 'staffAdvance', amount: '400' }],
      requestId: 'e1-pay-4',
    },
    token,
  );
  const trf = await apiCall(
    win1,
    'POST',
    '/api/vouchers/transfer',
    {
      date: today,
      fromAccountCode: '1000',
      toAccountCode: '1010',
      amount: '10000',
      note: 'Cash to Bank',
      requestId: 'e1-trf-1',
    },
    token,
  );
  record(
    'Scenario A payments & transfer posted',
    pay1.status === 201 && pay2.status === 201 && pay3.status === 201 && pay4.status === 201 && trf.status === 201,
    `pay1=${pay1.status} pay2=${pay2.status} pay3=${pay3.status} pay4=${pay4.status} trf=${trf.status}`,
  );

  // Verify Trial Balance, Balance Sheet, P&L via API and UI
  const tb = await apiCall(win1, 'GET', `/api/reports/trial-balance?toDate=${today}`, undefined, token);
  const pl = await apiCall(win1, 'GET', `/api/reports/profit-loss?toDate=${today}`, undefined, token);
  const bs = await apiCall(win1, 'GET', `/api/reports/balance-sheet?asOfDate=${today}`, undefined, token);
  record(
    'Scenario A financial statements reconcile (TB 303,900, Net Profit 1,000, Assets 302,000)',
    tb.body.totals?.closingDrPaisa === 30390000 &&
      tb.body.totals?.closingCrPaisa === 30390000 &&
      tb.body.isBalanced === true &&
      bs.body.isBalanced === true &&
      pl.body.netProfitPaisa === 100000 &&
      bs.body.totalAssetsPaisa === 30200000 &&
      bs.body.totalLiabilitiesAndEquityPaisa === 30200000,
    `TB=${tb.body.totals?.closingDrPaisa} NP=${pl.body.netProfitPaisa} Assets=${bs.body.totalAssetsPaisa}`,
  );

  // Navigate to Trial Balance & Balance Sheet in UI and capture screenshot
  await win1.evaluate(() => {
    window.location.hash = '#/accounts/trial-balance';
  });
  await win1.waitForSelector('text=303,900', { timeout: 15_000 });
  await win1.screenshot({ path: path.join(evidenceDir, 'electron-trial-balance-en.png') });
  record('Trial Balance UI displays 303,900 in Electron window', true);

  // ── Native file dialogs, exports and PDF (dialogs answered by a test stub in the main process) ──
  const exportDir = path.join(runDir, 'exports');
  fs.mkdirSync(exportDir, { recursive: true });

  const csvPath = path.join(exportDir, 'trial-balance.csv');
  await stubSaveDialog(app1, csvPath);
  await win1.click('button:has-text("CSV")');
  await win1.waitForFunction(() => true);
  for (let i = 0; i < 40 && !fs.existsSync(csvPath); i++) await new Promise((r) => setTimeout(r, 250));
  const csvText = fs.existsSync(csvPath) ? fs.readFileSync(csvPath, 'utf8') : '';
  record(
    'CSV export saved through native dialog with Scenario A totals',
    csvText.includes('Cash in Hand') && csvText.includes('190,100.00') && csvText.includes('303,900.00'),
    `bytes=${csvText.length}`,
  );

  const xlsxPath = path.join(exportDir, 'trial-balance.xlsx');
  await stubSaveDialog(app1, xlsxPath);
  await win1.click('button:has-text("Excel")');
  for (let i = 0; i < 60 && !fs.existsSync(xlsxPath); i++) await new Promise((r) => setTimeout(r, 250));
  const xlsxHead = fs.existsSync(xlsxPath) ? fs.readFileSync(xlsxPath).subarray(0, 2).toString('latin1') : '';
  record('Excel export saved through native dialog (valid .xlsx container)', xlsxHead === 'PK', `head=${xlsxHead}`);

  const pdfPath = path.join(exportDir, 'trial-balance.pdf');
  await stubSaveDialog(app1, pdfPath);
  const pdfRes = await win1.evaluate(() =>
    window.electronDesktop.exportHtmlToPdf({
      html: '<div class="erp-print-doc"><h2>iSysware Trading ERP</h2><table class="erp-print-table"><tr><th>Account</th><th class="num">Dr</th></tr><tr><td>Cash in Hand</td><td class="num">190,100.00</td></tr></table></div>',
      paperSize: 'A4',
      defaultFileName: 'trial-balance.pdf',
      title: 'Trial Balance',
    }),
  );
  const pdfBuf = fs.existsSync(pdfPath) ? fs.readFileSync(pdfPath) : Buffer.alloc(0);
  record(
    'PDF generated offline through native save dialog',
    pdfRes.canceled === false && pdfBuf.subarray(0, 4).toString('latin1') === '%PDF' && pdfBuf.length > 2000,
    `bytes=${pdfBuf.length}`,
  );
  fs.copyFileSync(pdfPath, path.join(evidenceDir, 'electron-export.pdf'));
  fs.copyFileSync(csvPath, path.join(evidenceDir, 'electron-export.csv'));
  fs.copyFileSync(xlsxPath, path.join(evidenceDir, 'electron-export.xlsx'));

  const thermalPath = path.join(exportDir, 'receipt-80mm.pdf');
  await stubSaveDialog(app1, thermalPath);
  await win1.evaluate(() =>
    window.electronDesktop.exportHtmlToPdf({
      html: '<div>Receipt INV-0002<br/>Total Rs. 500.00</div>',
      paperSize: '80mm',
      thermalHeightMm: 120,
      defaultFileName: 'receipt.pdf',
    }),
  );
  record('80mm receipt PDF generated', fs.existsSync(thermalPath) && fs.statSync(thermalPath).size > 800);

  // Cancelling a dialog has no side effect.
  await stubSaveDialog(app1, '');
  const cancelled = await win1.evaluate(() =>
    window.electronDesktop.saveExportFile({ defaultFileName: 'x.csv', kind: 'csv', base64Data: 'QQ==' }),
  );
  record('Cancelled save dialog writes nothing', cancelled.canceled === true && fs.readdirSync(exportDir).length === 4);

  // The live database and application files can never be chosen as an export or backup target.
  const dbSizeBefore = fs.statSync(info.databasePath).size;
  await stubSaveDialog(app1, info.databasePath);
  const overwriteDb = await win1.evaluate(() =>
    window.electronDesktop
      .saveExportFile({ defaultFileName: 'x.csv', kind: 'csv', base64Data: 'QQ==' })
      .then(() => 'written')
      .catch((e) => String(e.message || e)),
  );
  await stubSaveDialog(
    app1,
    APP_EXE ? path.join(path.dirname(APP_EXE), 'resources', 'app.asar') : path.join(REPO_ROOT, 'electron', 'dist', 'main.js'),
  );
  const overwriteApp = await win1.evaluate(() =>
    window.electronDesktop
      .saveExportFile({ defaultFileName: 'x.csv', kind: 'csv', base64Data: 'QQ==' })
      .then(() => 'written')
      .catch((e) => String(e.message || e)),
  );
  record(
    'Overwrite of live database and application files refused',
    /protected/i.test(overwriteDb) && /protected/i.test(overwriteApp) && fs.statSync(info.databasePath).size === dbSizeBefore,
    `db="${overwriteDb.slice(0, 60)}" app="${overwriteApp.slice(0, 60)}"`,
  );

  // IPC argument validation: malformed input is rejected before any dialog or file access.
  const badIpc = await win1.evaluate(async () => {
    const tries = [
      () => window.electronDesktop.saveExportFile({ defaultFileName: 'x', kind: 'exe', base64Data: 'QQ==' }),
      () => window.electronDesktop.saveExportFile({ defaultFileName: '', kind: 'csv', base64Data: 'QQ==' }),
      () => window.electronDesktop.printHtml({ html: '', paperSize: 'A4' }),
      () => window.electronDesktop.exportHtmlToPdf({ html: '<p>x</p>', paperSize: 'Letter', defaultFileName: 'a.pdf' }),
      () => window.electronDesktop.printHtml({ html: '<p>x</p>', paperSize: 'A4', copies: 5000 }),
    ];
    let rejected = 0;
    for (const t of tries) {
      try {
        await t();
      } catch {
        rejected += 1;
      }
    }
    return rejected;
  });
  record('Malformed IPC arguments rejected', badIpc === 5, `rejected=${badIpc}/5`);

  // Restore picker: a non-database file and the live database are refused; a real backup is accepted.
  const fakeDb = path.join(exportDir, 'not-a-database.db');
  fs.writeFileSync(fakeDb, 'this is not sqlite, just text that is long enough');
  await stubOpenDialog(app1, fakeDb);
  const pickFake = await win1.evaluate(() =>
    window.electronDesktop.openRestoreFile().then(() => 'accepted').catch((e) => String(e.message || e)),
  );
  await stubOpenDialog(app1, info.databasePath);
  const pickLive = await win1.evaluate(() =>
    window.electronDesktop.openRestoreFile().then(() => 'accepted').catch((e) => String(e.message || e)),
  );
  await stubOpenDialog(app1, '');
  const pickCancel = await win1.evaluate(() => window.electronDesktop.openRestoreFile());
  record(
    'Restore picker validates file content and refuses the live database',
    pickFake !== 'accepted' && pickLive !== 'accepted' && pickCancel.canceled === true,
    `fake="${pickFake.slice(0, 50)}" live="${pickLive.slice(0, 50)}"`,
  );
  fs.rmSync(fakeDb, { force: true });

  // Renderer cannot reach Node, the shell or the filesystem, and cannot open other windows or sites.
  const escape = await win1.evaluate(async () => {
    const out = { keys: Object.keys(window.electronDesktop).sort().join(','), popup: null, nav: null };
    const popup = window.open('https://example.com');
    out.popup = popup === null;
    return out;
  });
  record(
    'Bridge exposes only the approved desktop functions; popups denied',
    escape.popup === true &&
      escape.keys ===
        'exportHtmlToPdf,getApiConfig,getDesktopInfo,isDesktop,listPrinters,openImageFile,openImportFile,openRestoreFile,printHtml,saveBackupCopy,saveExportFile',
    escape.keys,
  );

  // Create a backup snapshot via API
  const bkp = await apiCall(win1, 'POST', '/api/backups', { type: 'Manual', requestId: 'e1-bkp-1' }, token);
  record('Backup created via SQLite VACUUM INTO', bkp.status === 201 && Boolean(bkp.body.meta?.id));
  const backupId = bkp.body.meta.id;

  const backupCopyPath = path.join(exportDir, 'backup-copy.db');
  await stubSaveDialog(app1, backupCopyPath);
  const copyRes = await win1.evaluate(
    async ({ id, t }) => {
      const cfg = window.electronDesktop.getApiConfig();
      const res = await fetch(`${cfg.apiBaseUrl}/api/backups/${id}/download`, {
        headers: { 'X-Desktop-Token': cfg.desktopToken, Authorization: `Bearer ${t}` },
      });
      const bytes = new Uint8Array(await res.arrayBuffer());
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return window.electronDesktop.saveBackupCopy({ defaultFileName: 'backup-copy.db', base64Data: btoa(bin) });
    },
    { id: backupId, t: token },
  );
  const copyHead = fs.existsSync(backupCopyPath) ? fs.readFileSync(backupCopyPath).subarray(0, 15).toString('latin1') : '';
  record('Backup copy saved to a chosen destination as a real SQLite file', copyRes.canceled === false && copyHead === 'SQLite format 3');

  // A transaction posted after the backup: it must disappear after the restore.
  const afterBackup = await apiCall(
    win1,
    'POST',
    '/api/payments/batch',
    {
      routeKind: 'expenses',
      date: today,
      paymentAccountCode: '1000',
      rows: [{ targetId: '6-007', transactionType: 'expense', amount: '50', narration: 'After backup' }],
    },
    token,
  );
  record('Post-backup expense posted (books now differ from the backup)', afterBackup.status === 201);

  // Switch to Urdu RTL and verify rendering
  await apiCall(win1, 'PUT', '/api/system/language', { language: 'ur', timezone: 'Asia/Karachi' }, token);
  await win1.reload();
  await win1.waitForFunction(() => document.documentElement.dir === 'rtl', null, { timeout: 15_000 });
  await win1.screenshot({ path: path.join(evidenceDir, 'electron-login-ur-rtl.png') });
  record('Urdu RTL direction persists across reload in Electron', true);

  // Close Launch 1
  await app1.close();
  activeApp = null;
  record('Electron app closed cleanly', true);
  const port1 = Number(new URL(sec.apiUrl).port);
  record('Backend process stopped with the app (port released, no orphan)', await waitPortClosed(port1), `port=${port1}`);
  const walAfterClose = fs.readdirSync(path.join(runDir, 'Database')).join(',');
  record('Database files left in place after shutdown', walAfterClose.includes('trading_erp.sqlite'), walAfterClose);

  // ── Launch 2: Restart & Persistence + Restore Round-Trip ────────────────────
  const { app: app2, win: win2 } = await launchApp();
  activeApp = app2;
  await win2.waitForSelector('input[name="username"]', { timeout: 20_000 });
  const launch2 = await win2.evaluate(() => ({
    dir: document.documentElement.dir,
    hasConfirm: Boolean(document.querySelector('input[name="confirmPassword"]')),
    apiUrl: window.electronDesktop.getApiConfig().apiBaseUrl,
    tokenLen: window.electronDesktop.getApiConfig().desktopToken.length,
  }));
  record('Subsequent launch skips Owner Setup and loads Login directly', launch2.hasConfirm === false);
  record('Login screen opens in the saved language (Urdu, RTL)', launch2.dir === 'rtl', `dir=${launch2.dir}`);
  await win2.screenshot({ path: path.join(evidenceDir, 'electron-login-ur-rtl.png') });

  // Second launch while the app is running: it must exit by itself and start no second backend.
  const electronExe2 = path.join(REPO_ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
  const secondEnv = { ...process.env, ERP_DATA_DIR: runDir };
  delete secondEnv.ELECTRON_RUN_AS_NODE;
  const second = spawn(APP_EXE || electronExe2, APP_EXE ? [] : [path.join(ELECTRON_DIR, 'dist', 'main.js')], {
    env: secondEnv,
    stdio: 'ignore',
  });
  const secondExit = await new Promise((resolve) => {
    const timer = setTimeout(() => {
      second.kill();
      resolve('still-running');
    }, 20_000);
    second.once('exit', (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
  const stillSame = await win2.evaluate(() => window.electronDesktop.getApiConfig().apiBaseUrl);
  const logNow = fs.readFileSync(path.join(runDir, 'Logs', 'desktop.log'), 'utf8');
  const backendStarts = (logNow.match(/Starting local ERP backend/g) || []).length;
  record(
    'Second launch exits and does not start a second backend',
    secondExit !== 'still-running' && stillSame === launch2.apiUrl && backendStarts === 2,
    `exit=${secondExit} backendStarts=${backendStarts}`,
  );

  const token2 = await signIn(win2);
  const tbAfterRestart = await apiCall(win2, 'GET', `/api/reports/trial-balance?toDate=${today}`, undefined, token2);
  record(
    'Committed Scenario A balances identical after desktop restart',
    tbAfterRestart.body.totals?.closingDrPaisa === 30390000 && tbAfterRestart.body.totals?.closingCrPaisa === 30390000,
    `TB=${tbAfterRestart.body.totals?.closingDrPaisa}`,
  );

  // Restore round-trip
  const restoreRes = await apiCall(
    win2,
    'POST',
    '/api/backups/restore',
    { backupId, confirmation: 'RESTORE', requestId: 'e1-rst-1' },
    token2,
  );
  record('Restore round-trip succeeded and requires reauth', restoreRes.status === 200 && restoreRes.body.requiresReauth === true);

  // Old token must be revoked after restore
  report.expectRefusedCalls = true;
  const staleCheck = await apiCall(win2, 'GET', `/api/reports/trial-balance?toDate=${today}`, undefined, token2);
  record('Pre-restore session token revoked after restore', staleCheck.status === 401);

  // Sign in again in the same window and compare with the backup state. The reload still carries the
  // revoked session once (answered 401, which sends the app to the login screen).
  await win2.reload();
  const token3 = await signIn(win2);
  report.expectRefusedCalls = false;
  const afterRestore = await win2.evaluate(() => ({ dir: document.documentElement.dir }));
  const tbRestored = await apiCall(win2, 'GET', `/api/reports/trial-balance?toDate=${today}`, undefined, token3);
  const plRestored = await apiCall(win2, 'GET', `/api/reports/profit-loss?toDate=${today}`, undefined, token3);
  const bsRestored = await apiCall(win2, 'GET', `/api/reports/balance-sheet?asOfDate=${today}`, undefined, token3);
  const stockRestored = await apiCall(win2, 'GET', '/api/inventory/summary', undefined, token3);
  const usersRestored = await apiCall(win2, 'GET', '/api/users', undefined, token3);
  const onHand = (stockRestored.body.summary || []).reduce((a, r) => a + Number(r.onHandQty), 0);
  const stockValue = (stockRestored.body.summary || []).reduce((a, r) => a + r.totalValuePaisa, 0);
  record(
    'After restore: books equal the backup (post-backup expense gone, language back to English)',
    tbRestored.body.totals?.closingDrPaisa === 30390000 &&
      plRestored.body.netProfitPaisa === 100000 &&
      bsRestored.body.totalAssetsPaisa === 30200000 &&
      bsRestored.body.isBalanced === true &&
      afterRestore.dir === 'ltr',
    `TB=${tbRestored.body.totals?.closingDrPaisa} NP=${plRestored.body.netProfitPaisa} dir=${afterRestore.dir}`,
  );
  record(
    'After restore: stock 6 pcs worth 900 and the Owner account are intact',
    onHand === 6 && stockValue === 90000 && (usersRestored.body.users || []).some((u) => u.username === 'deskowner'),
    `onHand=${onHand} value=${stockValue}`,
  );
  const postRestoreSale = await apiCall(
    win2,
    'POST',
    '/api/payments/batch',
    {
      routeKind: 'expenses',
      date: today,
      paymentAccountCode: '1000',
      rows: [{ targetId: '6-007', transactionType: 'expense', amount: '25', narration: 'After restore' }],
    },
    token3,
  );
  record('New transactions post normally after restore', postRestoreSale.status === 201, `status=${postRestoreSale.status}`);

  const port2 = Number(new URL(launch2.apiUrl).port);
  await app2.close();
  activeApp = null;
  record('Backend stopped after second session (no orphan)', await waitPortClosed(port2), `port=${port2}`);

  // ── Launch 3: the restored database and the later transaction survive a restart ──
  const { app: app3, win: win3 } = await launchApp();
  activeApp = app3;
  const token4 = await signIn(win3);
  const tbFinal = await apiCall(win3, 'GET', `/api/reports/trial-balance?toDate=${today}`, undefined, token4);
  const plFinal = await apiCall(win3, 'GET', `/api/reports/profit-loss?toDate=${today}`, undefined, token4);
  record(
    'Restart after restore keeps the committed data (Net Profit 975 after the Rs. 25 expense)',
    tbFinal.body.isBalanced === true && plFinal.body.netProfitPaisa === 97500,
    `NP=${plFinal.body.netProfitPaisa}`,
  );
  await app3.close();
  activeApp = null;

  const finalLog = fs.readFileSync(path.join(runDir, 'Logs', 'desktop.log'), 'utf8');
  record(
    'Every launch verified database integrity before opening the window',
    (finalLog.match(/Database migration and integrity verification passed/g) || []).length === 3 &&
      (finalLog.match(/Applying Prisma migrations/g) || []).length === 1,
    `integrityPasses=${(finalLog.match(/integrity verification passed/g) || []).length} migrationRuns=${(finalLog.match(/Applying Prisma migrations/g) || []).length}`,
  );

  // Verify desktop.log has no leaked secrets
  const logText = fs.readFileSync(path.join(runDir, 'Logs', 'desktop.log'), 'utf8');
  record(
    'Desktop log contains zero plaintext passwords or tokens',
    !logText.includes('DeskPass123!') &&
      !logText.includes(token) &&
      !logText.includes(fs.readFileSync(path.join(runDir, 'config', 'runtime.key'), 'utf8').trim()),
  );
  record('Zero external network requests during entire Electron run', report.externalRequests.length === 0);
  record('Zero console errors during entire Electron run', report.consoleErrors.length === 0);

  report.pass = true;
} catch (err) {
  report.fatal = err instanceof Error ? err.message : String(err);
  if (activeApp) {
    try {
      const wins = activeApp.windows();
      if (wins[0]) {
        await wins[0].screenshot({ path: path.join(evidenceDir, 'debug-failure.png') });
        console.error('BODY TEXT:', (await wins[0].textContent('body'))?.slice(0, 500));
      }
    } catch {}
  }
  console.error('FATAL:', report.fatal);
  throw err;
} finally {
  if (activeApp) {
    await activeApp.close().catch(() => {});
  }
  report.finishedAt = new Date().toISOString();
  fs.writeFileSync(path.join(evidenceDir, 'desktop-smoke-result.json'), JSON.stringify(report, null, 2));
  if (!keepData) {
    try {
      fs.rmSync(runDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // Ignore Windows temp cleanup lock if any
    }
  }
}

console.log('ELECTRON_DESKTOP_SMOKE_PASSED');
