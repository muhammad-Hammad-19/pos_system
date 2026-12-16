/**
 * Scenario A — real-browser end-to-end test (playwright-core, no test runner).
 *
 * Run from anywhere:   node frontend/e2e/scenarioA.e2e.mjs
 *
 * What it does
 *  1. Creates a brand-new SQLite database in a fresh run folder (prisma migrate deploy),
 *     starts its own compiled backend and its own `vite preview`, and always stops them.
 *  2. Drives the real UI (typing + clicking only) to create the Owner, log in, create the
 *     masters and post Scenario A.
 *  3. Verifies the expected figures through authenticated API GETs and through the visible
 *     Trial Balance / Balance Sheet / Profit & Loss / Stock report pages.
 *  4. Records console errors, failed requests and a screenshot per step.
 *  5. Writes <run folder>/scenarioA-result.json and exits 0 only when everything passed.
 *
 * Prerequisites: `backend/dist` and `frontend/dist` are built; Edge or Chrome is installed.
 *
 * Optional environment overrides:
 *   E2E_RUN_ROOT       parent folder for run folders
 *   E2E_BACKEND_PORT   default 4020
 *   E2E_FRONTEND_PORT  default 4183
 *   E2E_BROWSER        absolute path of a Chromium-based browser executable
 *   E2E_HEADED=1       show the browser window
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// ───────────────────────────── paths & configuration ─────────────────────────────
const HERE = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = path.resolve(HERE, '..');
const REPO_ROOT = path.resolve(FRONTEND_DIR, '..');
const BACKEND_DIR = path.join(REPO_ROOT, 'backend');
const fwd = (p) => p.replace(/\\/g, '/');

const DEFAULT_RUN_ROOT = path.join(
  os.tmpdir(),
  'claude',
  's',
  '983328620389',
  'scratchpad',
  'e2e-agent',
  'runs',
);
const RUN_ROOT = process.env.E2E_RUN_ROOT || DEFAULT_RUN_ROOT;
const BACKEND_PORT = Number(process.env.E2E_BACKEND_PORT || 4020);
const FRONTEND_PORT = Number(process.env.E2E_FRONTEND_PORT || 4183);
const API_BASE = `http://127.0.0.1:${BACKEND_PORT}`;
const APP_BASE = `http://127.0.0.1:${FRONTEND_PORT}`;
const TOKEN_KEY = 'isysware.erp.sessionToken';

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const RUN_DIR = path.join(RUN_ROOT, `run-${stamp}`);
const DB_FILE = path.join(RUN_DIR, 'scenarioA.db');
const BACKUP_DIR = path.join(RUN_DIR, 'backups');
const RESULT_FILE = path.join(RUN_DIR, 'scenarioA-result.json');

const requireFromRoot = createRequire(path.join(REPO_ROOT, 'package.json'));
const requireFromFrontend = createRequire(path.join(FRONTEND_DIR, 'package.json'));
const requireFromBackend = createRequire(path.join(BACKEND_DIR, 'package.json'));

const NAMES = {
  ownerDisplay: 'E2E Owner',
  ownerUser: 'e2eowner',
  supplier: 'E2E Supplier Alpha',
  customer: 'E2E Customer Beta',
  employee: 'E2E Staff Gamma',
  product: 'E2E Widget',
  expenseAccount: 'Miscellaneous',
};

// ───────────────────────────── result bookkeeping ─────────────────────────────
const result = {
  scenario: 'Scenario A',
  startedAt: new Date().toISOString(),
  finishedAt: null,
  runFolder: fwd(RUN_DIR),
  backend: API_BASE,
  frontend: APP_BASE,
  steps: [],
  figures: [],
  observations: [],
  consoleErrors: [],
  failedRequests: [],
  externalRequests: [],
  fatal: null,
  pass: false,
};
const children = [];
let browser = null;
let page = null;
let stepNo = 0;

const log = (...a) => console.log(...a);
const writeResult = () => {
  result.finishedAt = new Date().toISOString();
  fs.mkdirSync(RUN_DIR, { recursive: true });
  fs.writeFileSync(RESULT_FILE, JSON.stringify(result, null, 2));
};

// ───────────────────────────── process helpers ─────────────────────────────
function portIsFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.once('listening', () => srv.close(() => resolve(true)));
    srv.listen(port, '127.0.0.1');
  });
}

function runToCompletion(cmd, args, opts, logFile) {
  return new Promise((resolve, reject) => {
    const out = fs.createWriteStream(logFile);
    const child = spawn(cmd, args, { ...opts, windowsHide: true });
    child.stdout.pipe(out, { end: false });
    child.stderr.pipe(out, { end: false });
    child.once('error', reject);
    child.once('exit', (code) => {
      out.end();
      if (code === 0) resolve();
      else reject(new Error(`${path.basename(args[0] ?? cmd)} exited with code ${code}; see ${fwd(logFile)}`));
    });
  });
}

function startChild(name, args, opts, logFile) {
  const out = fs.createWriteStream(logFile);
  const child = spawn(process.execPath, args, { ...opts, windowsHide: true });
  child.stdout.pipe(out, { end: false });
  child.stderr.pipe(out, { end: false });
  const entry = { name, child, exited: false, code: null, logFile };
  child.once('exit', (code) => {
    entry.exited = true;
    entry.code = code;
  });
  children.push(entry);
  return entry;
}

async function waitForHttp(url, entry, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = '';
  while (Date.now() < deadline) {
    if (entry.exited) {
      throw new Error(`${entry.name} exited early (code ${entry.code}); see ${fwd(entry.logFile)}`);
    }
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(3000) });
      await r.arrayBuffer();
      return r.status;
    } catch (e) {
      lastErr = String(e?.cause?.code || e?.message || e);
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`${entry.name} did not answer at ${url} within ${timeoutMs} ms (${lastErr})`);
}

async function stopChildren() {
  for (const entry of children) {
    if (entry.exited) continue;
    try {
      entry.child.kill();
    } catch {
      /* already gone */
    }
  }
  const deadline = Date.now() + 5000;
  while (children.some((c) => !c.exited) && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100));
  }
  for (const entry of children) {
    if (!entry.exited && entry.child.pid) {
      // Last resort on Windows: terminate the process tree of our own child only.
      try {
        spawn('taskkill', ['/PID', String(entry.child.pid), '/T', '/F'], { windowsHide: true });
      } catch {
        /* ignore */
      }
    }
  }
}

function findBrowser() {
  const candidates = [
    process.env.E2E_BROWSER,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ].filter(Boolean);
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) throw new Error(`No Chromium-based browser found. Tried: ${candidates.join(', ')}`);
  return found;
}

// ───────────────────────────── money helpers ─────────────────────────────
/** "Rs. 1,600.00" / "Rs. -1,600.00" / "(1,600.00)" / "6" → number, or null when not numeric. */
function parseAmount(text) {
  if (text === null || text === undefined) return null;
  const raw = String(text).replace(/\u00a0/g, ' ').replace(/Rs\.?/gi, '').trim();
  const negative = /^\(.*\)$/.test(raw) || /-\s*[\d.]/.test(raw) || /[\u2212]/.test(raw);
  const digits = raw.replace(/[^0-9.]/g, '');
  if (!digits || Number.isNaN(Number(digits))) return null;
  const n = Number(digits);
  return negative ? -n : n;
}
const rupees = (paisa) => (typeof paisa === 'number' ? paisa / 100 : null);
const near = (a, b) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 0.005;

function figure(name, expected, actual, source, note) {
  const pass = near(expected, actual);
  result.figures.push({ name, expected, actual, pass, source, ...(note ? { note } : {}) });
  return pass;
}

// ───────────────────────────── UI helpers ─────────────────────────────
const shotName = (name) =>
  `${String(stepNo).padStart(2, '0')}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}.png`;

async function screenshot(name, fullPage = false) {
  const file = path.join(RUN_DIR, shotName(name));
  try {
    await page.screenshot({ path: file, fullPage });
    return fwd(file);
  } catch (e) {
    return `screenshot failed: ${e.message}`;
  }
}

/** Runs one named step, records {name, ok, detail}, always screenshots, never throws. */
async function step(name, fn, { fullPage = false } = {}) {
  stepNo += 1;
  const entry = { name, ok: false, detail: '' };
  result.steps.push(entry);
  const t0 = Date.now();
  try {
    const detail = await fn();
    entry.ok = true;
    entry.detail = detail ?? '';
  } catch (e) {
    entry.ok = false;
    let visible = '';
    try {
      const alerts = await page.locator('[role=alert]:visible, [role=status]:visible').allInnerTexts();
      if (alerts.length) visible = ` | visible messages: ${alerts.map((s) => s.trim()).filter(Boolean).join(' || ')}`;
    } catch {
      /* page may be gone */
    }
    entry.detail = `${String(e?.message || e).split('\n').slice(0, 12).join(' ')}${visible}`;
    try {
      entry.url = page.url();
    } catch {
      /* ignore */
    }
  }
  if (page) entry.screenshot = await screenshot(name, fullPage);
  entry.ms = Date.now() - t0;
  log(`${entry.ok ? '  ok  ' : ' FAIL '} ${String(stepNo).padStart(2, '0')} ${name}${entry.ok ? '' : ` -> ${entry.detail.slice(0, 300)}`}`);
  writeResult();
  return entry.ok;
}

async function gotoRoute(route) {
  const alreadyThere = await page.evaluate((r) => window.location.hash === `#${r}`, route);
  if (alreadyThere) {
    // Same screen as the previous step: reload so no half-entered form state leaks between steps.
    await page.reload();
  } else {
    await page.goto(`${APP_BASE}/#${route}`);
  }
  await page.waitForFunction((r) => window.location.hash === `#${r}`, route);
  await page.locator('main').first().waitFor({ state: 'visible' });
}

/** Form control that follows a <label> containing `label` inside the same field wrapper. */
function field(label) {
  return page
    .locator('main label')
    .filter({ hasText: label })
    .first()
    .locator('xpath=..')
    .locator('input, select, textarea')
    .first();
}

/** Opens a combobox by accessible name, optionally types a search, clicks the matching option. */
async function pickFromCombobox(ariaName, search, optionText) {
  await page.getByRole('combobox', { name: ariaName }).first().click();
  const listbox = page.locator('[role=listbox]');
  await listbox.waitFor({ state: 'visible' });
  if (search) await page.keyboard.type(search);
  const option = listbox.locator('[role=option]').filter({ hasText: optionText }).first();
  await option.waitFor({ state: 'visible' });
  await option.click();
  await listbox.waitFor({ state: 'hidden' });
}

async function dismissToast() {
  const btn = page.locator('[role=status] button[aria-label="Dismiss"]');
  if (await btn.count()) await btn.first().click().catch(() => {});
  await page.locator('[role=status]').first().waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {});
}

/**
 * Clicks a save button and waits for (a) the mutating API response, (b) the success toast.
 * Throws with the response body when the API did not return 2xx or the toast is not the
 * expected success text.
 */
async function clickAndExpectSaved(button, { urlPart, toastPattern }) {
  await dismissToast();
  const responsePromise = page.waitForResponse(
    (r) => r.url().includes(urlPart) && ['POST', 'PUT', 'PATCH'].includes(r.request().method()),
    { timeout: 20000 },
  );
  await button.click();
  let response;
  try {
    response = await responsePromise;
  } catch {
    const msgs = await page.locator('[role=alert]:visible, [role=status]:visible').allInnerTexts();
    throw new Error(
      `No ${urlPart} request was sent after clicking save (client-side validation?). Visible messages: ${msgs.join(' || ') || 'none'}`,
    );
  }
  const status = response.status();
  const bodyText = await response.text().catch(() => '');
  if (status < 200 || status >= 300) {
    throw new Error(
      `${response.request().method()} ${response.url()} -> HTTP ${status}; request=${response.request().postData() ?? ''}; response=${bodyText.slice(0, 1500)}`,
    );
  }
  const toast = page.locator('[role=status]').last();
  await toast.waitFor({ state: 'visible', timeout: 10000 });
  const toastText = (await toast.innerText()).trim();
  if (!toastPattern.test(toastText)) {
    throw new Error(`Unexpected toast after save: "${toastText}" (expected ${toastPattern})`);
  }
  let body = null;
  try {
    body = JSON.parse(bodyText);
  } catch {
    /* non-JSON */
  }
  return { status, toastText, body };
}

async function mainText() {
  return page.locator('main').first().innerText();
}

/** Reads "Label\nRs. 1,234.00" pairs from the bill summary panel. */
async function summaryAmount(label) {
  const text = await mainText();
  const idx = text.lastIndexOf(label);
  if (idx < 0) return null;
  const m = text.slice(idx + label.length).match(/Rs\.\s*-?[\d,]+(?:\.\d+)?/);
  return m ? parseAmount(m[0]) : null;
}

async function tableRows() {
  return page.$$eval('main table tr', (trs) =>
    trs.map((tr) => Array.from(tr.cells).map((c) => (c.innerText || '').replace(/\s+/g, ' ').trim())),
  );
}

// ───────────────────────────── business steps ─────────────────────────────
async function createContact(route, name, phone) {
  await gotoRoute(route);
  await page.fill('#contact-name', name);
  if (phone) await page.fill('#contact-phone', phone);
  const saved = await clickAndExpectSaved(page.getByRole('button', { name: 'Save', exact: true }), {
    urlPart: '/api/',
    toastPattern: /Saved successfully/i,
  });
  await page.locator('main table').getByText(name, { exact: true }).first().waitFor({ state: 'visible' });
  return `HTTP ${saved.status}; toast "${saved.toastText}"; "${name}" listed in the table`;
}

async function postOpening(accountName, amount) {
  await gotoRoute('/opening/cash-bank');
  await pickFromCombobox('Cash / bank account', '', accountName);
  await field('Opening amount').fill(String(amount));
  await field('Reference / note').fill(`Scenario A opening ${accountName}`);
  const saved = await clickAndExpectSaved(
    page.getByRole('button', { name: 'Save account opening balance' }),
    { urlPart: '/api/opening-balances', toastPattern: /Opening balance posted successfully/i },
  );
  const ref = saved.body?.ref ?? '';
  if (ref) await page.locator('main table').getByText(ref, { exact: true }).first().waitFor({ state: 'visible' });
  return `HTTP ${saved.status}; ref ${ref}; toast "${saved.toastText}"`;
}

async function billRow() {
  const rows = page.locator('main table tbody tr').filter({ hasText: NAMES.product });
  await rows.first().waitFor({ state: 'visible' });
  const count = await rows.count();
  if (count !== 1) throw new Error(`Expected exactly 1 bill line for ${NAMES.product}, found ${count}`);
  return rows.first();
}

async function closeSavedDialog(ref) {
  const dialog = page.getByRole('dialog');
  await dialog.waitFor({ state: 'visible' });
  const text = await dialog.innerText();
  if (ref && !text.includes(ref)) throw new Error(`Saved-document dialog does not show ${ref}`);
  await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
  await dialog.waitFor({ state: 'hidden' });
}

async function postPurchase({ qty, rate, paid, expectedTotal }) {
  await gotoRoute('/purchase/new');
  await pickFromCombobox('Supplier / Party', 'E2E', NAMES.supplier);
  await pickFromCombobox('Add item to purchase bill', 'Widget', NAMES.product);
  const row = await billRow();
  const rateInput = row.getByLabel('Purchase Rate 1');
  const defaultRate = await rateInput.inputValue();
  await rateInput.fill(String(rate));
  await row.locator('td:has(select) input[type=number]').fill(String(qty));
  await field('Payment account').selectOption('1000');
  await field('Amount paid').fill(String(paid));
  const total = await summaryAmount('Net invoice total');
  if (!near(total, expectedTotal)) {
    throw new Error(`Purchase screen shows Net invoice total ${total}, expected ${expectedTotal}`);
  }
  const payable = await summaryAmount('Outstanding payable');
  if (!near(payable, expectedTotal - paid)) {
    throw new Error(`Purchase screen shows Outstanding payable ${payable}, expected ${expectedTotal - paid}`);
  }
  const saved = await clickAndExpectSaved(page.getByRole('button', { name: 'Save Purchase' }), {
    urlPart: '/api/purchases',
    toastPattern: /Purchase bill .+ saved/i,
  });
  const ref = saved.body?.purchase?.ref ?? '';
  await closeSavedDialog(ref);
  return `HTTP ${saved.status}; ${ref}; default rate ${defaultRate} -> entered ${rate}; qty ${qty}; total ${total}; paid ${paid}; payable ${payable}`;
}

async function postSale({ route, priceType, customer, qty, rate, tender, confirmButton, expectedTotal }) {
  await gotoRoute(route);
  const priceSelect = field('Price type');
  const priceTypeOnArrival = await priceSelect.inputValue();
  if (priceTypeOnArrival !== 'Retail') {
    result.observations.push(
      `${route}: "Price type" was already "${priceTypeOnArrival}" when the screen opened (carried over from the previous sale screen instead of the Retail default). The test selected "${priceType}" explicitly.`,
    );
  }
  await priceSelect.selectOption(priceType);
  if (customer) await pickFromCombobox('Customer / Party', 'E2E', customer);
  await pickFromCombobox('Add item to sale invoice', 'Widget', NAMES.product);
  const row = await billRow();
  const rateInput = row.locator('input[type=number]').first();
  const defaultRate = await rateInput.inputValue();
  if (!near(Number(defaultRate), rate)) {
    result.observations.push(
      `${route}: default ${priceType} rate was ${defaultRate}, scenario rate is ${rate}; the test typed ${rate}.`,
    );
    await rateInput.fill(String(rate));
  }
  await row.locator('td:has(select) input[type=number]').fill(String(qty));
  const total = await summaryAmount('Net invoice total');
  if (!near(total, expectedTotal)) {
    throw new Error(`Sale screen shows Net invoice total ${total}, expected ${expectedTotal}`);
  }
  await field('Amount received / tendered').fill(String(tender));
  const saved = await clickAndExpectSaved(page.getByRole('button', { name: confirmButton }), {
    urlPart: '/api/sales',
    toastPattern: /Sales invoice .+ posted/i,
  });
  const sale = saved.body?.sale ?? {};
  await closeSavedDialog(sale.ref ?? '');
  return `HTTP ${saved.status}; ${sale.ref}; saleType ${sale.saleType}; price type on arrival ${priceTypeOnArrival}; default rate ${defaultRate}; qty ${qty} @ ${rate}; total ${total}; tendered ${tender}`;
}

async function postSettlement({ route, accountCode, comboName, search, optionText, typeValue, amount }) {
  await gotoRoute(route);
  await field('Payment account').selectOption(accountCode);
  await pickFromCombobox(comboName, search, optionText);
  const row = page.locator('main table tbody tr').filter({ has: page.getByLabel('Amount 1', { exact: true }) });
  if (typeValue) await row.locator('select').first().selectOption(typeValue);
  await row.getByPlaceholder('Narration').fill(`Scenario A ${route.split('/').pop()}`);
  await page.getByLabel('Amount 1', { exact: true }).fill(String(amount));
  const saved = await clickAndExpectSaved(page.getByRole('button', { name: 'Post Entries' }), {
    urlPart: '/api/payments',
    toastPattern: /Posted 1 settlement entry/i,
  });
  const journal = saved.body?.journals?.[0] ?? {};
  if (journal.ref) {
    await page.locator('main').getByText(journal.ref, { exact: true }).first().waitFor({ state: 'visible' });
  }
  const lines = (journal.lines ?? [])
    .map((l) => `${l.accountCode} Dr ${l.debitPaisa / 100} Cr ${l.creditPaisa / 100}`)
    .join('; ');
  return `HTTP ${saved.status}; ${journal.ref}; ${lines}; toast "${saved.toastText}"`;
}

// ───────────────────────────── verification ─────────────────────────────
async function apiGet(token, route) {
  const r = await fetch(`${API_BASE}${route}`, { headers: { Authorization: `Bearer ${token}` } });
  const text = await r.text();
  if (!r.ok) throw new Error(`GET ${route} -> HTTP ${r.status}: ${text.slice(0, 600)}`);
  return JSON.parse(text);
}

async function verifyApi() {
  const token = await page.evaluate((k) => window.sessionStorage.getItem(k), TOKEN_KEY);
  if (!token) throw new Error(`No session token in sessionStorage key ${TOKEN_KEY}`);
  const before = result.figures.length;

  const accounts = (await apiGet(token, '/api/accounts')).accounts ?? [];
  const bal = (code) => rupees(accounts.find((a) => a.code === code)?.balancePaisa);
  const credit = (code) => {
    const v = bal(code);
    return v === null ? null : -v;
  };
  figure('Cash (1000)', 190100, bal('1000'), 'api');
  figure('Bank (1010)', 109000, bal('1010'), 'api');
  figure('Receivables (1100)', 1600, bal('1100'), 'api');
  figure('Staff Advances (1120)', 400, bal('1120'), 'api');
  figure('Inventory (1200)', 900, bal('1200'), 'api');
  figure('Payables (2000)', 1000, credit('2000'), 'api', 'credit balance (sign flipped)');
  figure('Owner Capital (3000)', 300000, credit('3000'), 'api', 'credit balance (sign flipped)');
  figure('Retail sales (4000)', 500, credit('4000'), 'api', 'credit balance (sign flipped)');
  figure('Wholesale sales (4010)', 2400, credit('4010'), 'api', 'credit balance (sign flipped)');
  figure('COGS (5000)', 1600, bal('5000'), 'api');

  const summary = (await apiGet(token, '/api/inventory/summary')).summary ?? [];
  const item = summary.find((s) => s.name === NAMES.product);
  figure('Remaining stock pcs (inventory summary)', 6, item ? Number(item.onHandQty) : null, 'api');
  figure('Stock value (inventory summary)', 900, rupees(item?.totalValuePaisa), 'api');

  const pl = await apiGet(token, '/api/reports/profit-loss');
  figure('P&L Retail sales', 500, rupees(pl.retailSalesPaisa), 'api');
  figure('P&L Wholesale sales', 2400, rupees(pl.wholesaleSalesPaisa), 'api');
  figure('P&L Net Sales', 2900, rupees(pl.netSalesPaisa), 'api');
  figure('P&L COGS', 1600, rupees(pl.cogsPaisa), 'api');
  figure('P&L Gross Profit', 1300, rupees(pl.grossProfitPaisa), 'api');
  figure('P&L Expenses', 300, rupees(pl.operatingExpensesPaisa), 'api');
  figure('P&L Net Profit', 1000, rupees(pl.netProfitPaisa), 'api');

  const bs = await apiGet(token, '/api/reports/balance-sheet');
  figure('Balance Sheet Total Assets', 302000, rupees(bs.totalAssetsPaisa), 'api');
  figure('Balance Sheet Liabilities + Equity', 302000, rupees(bs.totalLiabilitiesAndEquityPaisa), 'api');
  figure('Balance Sheet Total Liabilities', 1000, rupees(bs.totalLiabilitiesPaisa), 'api');
  figure('Balance Sheet difference (A - L - E)', 0, rupees(bs.balanceDifferencePaisa), 'api');

  const tb = await apiGet(token, '/api/reports/trial-balance');
  figure('Trial Balance closing Dr', 303900, rupees(tb.totals?.closingDrPaisa), 'api');
  figure('Trial Balance closing Cr', 303900, rupees(tb.totals?.closingCrPaisa), 'api');
  figure('Trial Balance isBalanced flag (1 = true)', 1, tb.isBalanced === true ? 1 : 0, 'api');

  const mine = result.figures.slice(before);
  const failed = mine.filter((f) => !f.pass);
  if (failed.length) {
    throw new Error(`${failed.length}/${mine.length} API figures differ: ${failed.map((f) => `${f.name} expected ${f.expected} actual ${f.actual}`).join('; ')}`);
  }
  return `${mine.length} API figures match`;
}

function finishUiCheck(before, label) {
  const mine = result.figures.slice(before);
  const failed = mine.filter((f) => !f.pass);
  if (failed.length) {
    throw new Error(`${failed.length}/${mine.length} ${label} figures differ: ${failed.map((f) => `${f.name} expected ${f.expected} actual ${f.actual}`).join('; ')}`);
  }
  return `${mine.length} ${label} figures match`;
}

async function verifyTrialBalanceUi() {
  await gotoRoute('/accounts/trial-balance');
  await page.locator('main table tr').filter({ hasText: 'Cash in Hand' }).first().waitFor({ state: 'visible' });
  await page.locator('main table tr').filter({ hasText: /^\s*Total/ }).first().waitFor({ state: 'visible' });
  const rows = await tableRows();
  const before = result.figures.length;
  const header = rows.find((r) => r.includes('Closing Dr')) ?? [];
  const drIdx = header.indexOf('Closing Dr');
  const crIdx = header.indexOf('Closing Cr');
  if (drIdx < 0 || crIdx < 0) throw new Error(`Trial Balance header not recognised: ${JSON.stringify(header)}`);
  const byCode = (code) => rows.find((r) => r[0] === code);
  const dr = (code) => parseAmount(byCode(code)?.[drIdx]);
  const cr = (code) => parseAmount(byCode(code)?.[crIdx]);
  figure('TB Cash closing Dr', 190100, dr('1000'), 'ui');
  figure('TB Bank closing Dr', 109000, dr('1010'), 'ui');
  figure('TB Receivables closing Dr', 1600, dr('1100'), 'ui');
  figure('TB Staff Advances closing Dr', 400, dr('1120'), 'ui');
  figure('TB Inventory closing Dr', 900, dr('1200'), 'ui');
  figure('TB Payables closing Cr', 1000, cr('2000'), 'ui');
  figure('TB Owner Capital closing Cr', 300000, cr('3000'), 'ui');
  figure('TB Retail sales closing Cr', 500, cr('4000'), 'ui');
  figure('TB Wholesale sales closing Cr', 2400, cr('4010'), 'ui');
  figure('TB COGS closing Dr', 1600, dr('5000'), 'ui');
  const total = rows.filter((r) => /^Total$/i.test(r[0] ?? '')).pop() ?? [];
  figure('TB Total closing Dr', 303900, parseAmount(total[total.length - 2]), 'ui');
  figure('TB Total closing Cr', 303900, parseAmount(total[total.length - 1]), 'ui');
  const badge = await page.locator('main').getByText('Balanced (Dr = Cr)').count();
  figure('TB "Balanced (Dr = Cr)" badge visible (1 = yes)', 1, badge > 0 ? 1 : 0, 'ui');
  return finishUiCheck(before, 'Trial Balance UI');
}

async function verifyBalanceSheetUi() {
  await gotoRoute('/accounts/balance-sheet');
  await page.locator('main table tr').filter({ hasText: 'Total liabilities & equity' }).first().waitFor({ state: 'visible' });
  const rows = await tableRows();
  const before = result.figures.length;
  const last = (r) => (r ? parseAmount(r[r.length - 1]) : null);
  const byCode = (code) => rows.find((r) => r[0] === code);
  const byLabel = (label) => rows.find((r) => r.some((c) => c === label));
  figure('BS Cash', 190100, last(byCode('1000')), 'ui');
  figure('BS Bank', 109000, last(byCode('1010')), 'ui');
  figure('BS Receivables', 1600, last(byCode('1100')), 'ui');
  figure('BS Staff Advances', 400, last(byCode('1120')), 'ui');
  figure('BS Inventory', 900, last(byCode('1200')), 'ui');
  figure('BS Payables', 1000, last(byCode('2000')), 'ui');
  figure('BS Owner Capital', 300000, last(byCode('3000')), 'ui');
  figure('BS Net profit / loss', 1000, last(byLabel('Net profit / loss')), 'ui');
  figure('BS Total Assets', 302000, last(byLabel('Total · Assets')), 'ui');
  figure('BS Total Liabilities', 1000, last(byLabel('Total · Liabilities')), 'ui');
  figure('BS Total liabilities & equity', 302000, last(byLabel('Total liabilities & equity')), 'ui');
  figure(
    'BS Balance check (Assets − Liabilities − Equity)',
    0,
    last(rows.find((r) => r.some((c) => c.startsWith('Balance check')))),
    'ui',
  );
  return finishUiCheck(before, 'Balance Sheet UI');
}

async function verifyProfitLossUi() {
  await gotoRoute('/reports/profit-loss');
  // 'Net profit / loss' also appears on the Balance Sheet just left; wait for a P&L-only row.
  await page.locator('main table tr').filter({ hasText: 'Gross profit' }).first().waitFor({ state: 'visible' });
  const rows = await tableRows();
  const before = result.figures.length;
  const raw = (label) => rows.find((r) => r[0] === label)?.[1] ?? null;
  const amt = (label) => parseAmount(raw(label));
  // The statement prints deductions (COGS, expenses) as negative amounts; the magnitude is
  // compared and the printed text is kept in the note.
  const deduction = (label) => {
    const v = amt(label);
    return v === null ? null : Math.abs(v);
  };
  figure('P&L Retail sales (net)', 500, amt('Retail sales (net)'), 'ui');
  figure('P&L Wholesale sales (net)', 2400, amt('Wholesale sales (net)'), 'ui');
  figure('P&L Net sales', 2900, amt('Net sales'), 'ui');
  figure('P&L Cost of goods sold', 1600, deduction('Cost of goods sold'), 'ui', `printed as "${raw('Cost of goods sold')}" (deduction)`);
  figure('P&L Gross profit', 1300, amt('Gross profit'), 'ui');
  figure('P&L Total operating expenses', 300, deduction('Total operating expenses'), 'ui', `printed as "${raw('Total operating expenses')}" (deduction)`);
  figure('P&L Net profit / loss', 1000, amt('Net profit / loss'), 'ui');
  return finishUiCheck(before, 'Profit & Loss UI');
}

async function verifyStockUi() {
  await gotoRoute('/reports/stock-report');
  await page.locator('main table tr').filter({ hasText: NAMES.product }).first().waitFor({ state: 'visible' });
  const rows = await tableRows();
  const before = result.figures.length;
  const header = rows.find((r) => r.includes('In stock')) ?? [];
  const row = rows.find((r) => r.includes(NAMES.product)) ?? [];
  figure('Stock report: remaining pcs', 6, parseAmount(row[header.indexOf('In stock')]), 'ui');
  figure('Stock report: stock amount', 900, parseAmount(row[header.indexOf('Stock amount')]), 'ui');
  return finishUiCheck(before, 'Stock Report UI');
}

// ───────────────────────────── main ─────────────────────────────
// ───────────────────────────── all-routes sweep (EN and UR) ─────────────────────────────
function allRoutePaths() {
  const src = fs.readFileSync(path.join(REPO_ROOT, 'shared/src/constants/routes.ts'), 'utf8');
  const paths = [...src.matchAll(/^ {4}path: '([^']+)'/gm)].map((m) => m[1]);
  return [...new Set(paths)].filter((p) => !p.includes(':'));
}

const RAW_KEY_PATTERN =
  /(?:^|[\s(])(routes|routeSummaries|common|utilities|accounts|reports|master|sale|purchase|payments|app|api|auth|setup|login|validation|pending|home)[.][a-z][A-Za-z0-9]+(?=$|[\s),:])/m;

async function sweepRoutes(language) {
  const routes = allRoutePaths();
  if (routes.length < 40) throw new Error(`Route registry parse returned only ${routes.length} routes`);
  const problems = [];
  for (const route of routes) {
    const errorsBefore = result.consoleErrors.length;
    const failedBefore = result.failedRequests.length;
    await page.goto(`${APP_BASE}/#${route}`);
    await page.waitForFunction((r) => window.location.hash === `#${r}`, route);
    const main = page.locator('main').first();
    await main.waitFor({ state: 'visible' });
    try {
      await page.waitForFunction(
        () => {
          const el = document.querySelector('main');
          const text = el ? el.innerText : '';
          return text.trim().length > 20 && !/Loading workspace|لوڈ ہو رہا/.test(text);
        },
        null,
        { timeout: 20000 },
      );
    } catch {
      problems.push(`${route}: still loading or empty after 20s`);
      continue;
    }
    await page.waitForLoadState('networkidle').catch(() => undefined);
    const text = await main.innerText();
    const dir = await page.evaluate(() => document.documentElement.dir);
    const lang = await page.evaluate(() => document.documentElement.lang);
    if (language === 'ur' && (dir !== 'rtl' || lang !== 'ur')) problems.push(`${route}: dir=${dir} lang=${lang}`);
    if (language === 'en' && dir !== 'ltr') problems.push(`${route}: dir=${dir}`);
    const rawKey = RAW_KEY_PATTERN.exec(text);
    if (rawKey) problems.push(`${route}: untranslated key "${rawKey[0]}"`);
    if (/Page not found|Local ERP service unavailable/i.test(text)) problems.push(`${route}: error screen shown`);
    if (result.consoleErrors.length > errorsBefore) problems.push(`${route}: console error`);
    if (result.failedRequests.length > failedBefore) problems.push(`${route}: failed request`);
  }
  if (problems.length) throw new Error(`${problems.length} route problem(s) [${language}]: ${problems.join('; ')}`);
  return `${routes.length} routes rendered in ${language.toUpperCase()} with real backend data, no console errors, no failed requests`;
}

async function switchLanguage(language) {
  // Settings change only (not a business entry): done through the API, then the app is reloaded.
  const token = await page.evaluate((k) => window.sessionStorage.getItem(k), TOKEN_KEY);
  const current = await apiGet(token, '/api/system/settings');
  const r = await fetch(`${API_BASE}/api/system/language`, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-Idempotency-Key': `e2e-lang-${language}-${Date.now()}`,
    },
    body: JSON.stringify({ language, timezone: current.settings.timezone }),
  });
  if (!r.ok) throw new Error(`PUT /api/system/language -> HTTP ${r.status}: ${(await r.text()).slice(0, 300)}`);
  await page.reload();
  await page.waitForFunction((l) => document.documentElement.lang === l, language);
}

async function main() {
  fs.mkdirSync(RUN_DIR, { recursive: true });
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  log(`Run folder: ${fwd(RUN_DIR)}`);

  // --- preflight -----------------------------------------------------------
  const serverJs = path.join(BACKEND_DIR, 'dist', 'backend', 'src', 'server.js');
  if (!fs.existsSync(serverJs)) throw new Error(`Backend build missing: ${fwd(serverJs)}`);
  if (!fs.existsSync(path.join(FRONTEND_DIR, 'dist', 'index.html'))) {
    throw new Error(`Frontend build missing: ${fwd(path.join(FRONTEND_DIR, 'dist'))}`);
  }
  for (const port of [BACKEND_PORT, FRONTEND_PORT]) {
    if (!(await portIsFree(port))) throw new Error(`Port ${port} is already in use; set E2E_BACKEND_PORT / E2E_FRONTEND_PORT`);
  }
  const prismaCli = requireFromBackend.resolve('prisma/build/index.js');
  let viteCli;
  try {
    viteCli = path.join(path.dirname(requireFromFrontend.resolve('vite/package.json')), 'bin', 'vite.js');
  } catch {
    viteCli = path.join(path.dirname(requireFromRoot.resolve('vite/package.json')), 'bin', 'vite.js');
  }
  const { chromium } = requireFromRoot('playwright-core');

  // --- fresh database --------------------------------------------------------
  const databaseUrl = `file:${fwd(DB_FILE)}`;
  log('Creating fresh database (prisma migrate deploy)...');
  await runToCompletion(
    process.execPath,
    [prismaCli, 'migrate', 'deploy'],
    { cwd: BACKEND_DIR, env: { ...process.env, DATABASE_URL: databaseUrl } },
    path.join(RUN_DIR, 'prisma-migrate.log'),
  );
  if (!fs.existsSync(DB_FILE)) throw new Error(`prisma migrate deploy did not create ${fwd(DB_FILE)}`);

  // --- own backend + own preview ----------------------------------------------
  const backend = startChild(
    'backend',
    [serverJs],
    {
      cwd: BACKEND_DIR,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        PORT: String(BACKEND_PORT),
        DATABASE_URL: databaseUrl,
        ERP_BACKUP_DIR: fwd(BACKUP_DIR),
        JWT_SECRET: crypto.randomBytes(48).toString('hex'),
        LOGIN_RATE_LIMIT_MAX: '200',
      },
    },
    path.join(RUN_DIR, 'backend.log'),
  );
  const preview = startChild(
    'vite preview',
    [viteCli, 'preview', '--port', String(FRONTEND_PORT), '--strictPort', '--host', '127.0.0.1'],
    { cwd: FRONTEND_DIR, env: { ...process.env } },
    path.join(RUN_DIR, 'preview.log'),
  );
  await waitForHttp(`${API_BASE}/api/accounts`, backend);
  await waitForHttp(`${APP_BASE}/`, preview);
  log(`Backend ${API_BASE} and preview ${APP_BASE} are up.`);

  // --- browser -----------------------------------------------------------------
  browser = await chromium.launch({ executablePath: findBrowser(), headless: process.env.E2E_HEADED !== '1' });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
  // Offline proof: anything that is not this computer is blocked and recorded.
  await context.route('**/*', (route) => {
    const url = route.request().url();
    if (/^(https?|wss?):\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(url) || /^(data|blob|about):/.test(url)) {
      return route.continue();
    }
    result.externalRequests.push(url.slice(0, 200));
    return route.abort();
  });
  await context.addInitScript((apiBase) => {
    window.__ERP_API_BASE_URL__ = apiBase;
  }, API_BASE);
  page = await context.newPage();
  page.setDefaultTimeout(12000);

  const currentStep = () => result.steps[result.steps.length - 1]?.name ?? '(before first step)';
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      result.consoleErrors.push({ step: currentStep(), text: msg.text().slice(0, 1000), location: msg.location()?.url ?? '' });
    }
  });
  page.on('pageerror', (err) => {
    result.consoleErrors.push({ step: currentStep(), text: `pageerror: ${String(err?.stack || err).slice(0, 1500)}` });
  });
  page.on('requestfailed', (req) => {
    result.failedRequests.push({
      step: currentStep(),
      method: req.method(),
      url: req.url(),
      status: null,
      error: req.failure()?.errorText ?? 'request failed',
    });
  });
  page.on('response', async (res) => {
    if (res.status() < 400) return;
    let body = '';
    try {
      body = (await res.text()).slice(0, 1000);
    } catch {
      /* body unavailable */
    }
    result.failedRequests.push({
      step: currentStep(),
      method: res.request().method(),
      url: res.url(),
      status: res.status(),
      requestBody: /auth|setup|login|password/i.test(res.url()) ? '(omitted: credentials)' : (res.request().postData() ?? '').slice(0, 1000),
      responseBody: body,
    });
  });

  const ownerPassword = `Aa1!${crypto.randomBytes(12).toString('base64url')}`;

  // --- steps ---------------------------------------------------------------------
  await step('Create Owner account (first-run screen)', async () => {
    await page.goto(`${APP_BASE}/#/login`);
    await page.locator('#setup-display-name').waitFor({ state: 'visible', timeout: 20000 });
    await page.fill('#setup-display-name', NAMES.ownerDisplay);
    await page.fill('#setup-username', NAMES.ownerUser);
    await page.fill('#setup-password', ownerPassword);
    await page.fill('#setup-confirm-password', ownerPassword);
    const saved = await clickAndExpectSaved(page.locator('button[type=submit]'), {
      urlPart: '/api/',
      toastPattern: /Owner account created/i,
    });
    await page.locator('#login-username').waitFor({ state: 'visible' });
    return `HTTP ${saved.status}; toast "${saved.toastText}"; login form shown`;
  });

  await step('Log in as Owner', async () => {
    await page.locator('#login-username').waitFor({ state: 'visible' });
    await page.fill('#login-username', NAMES.ownerUser);
    await page.fill('#login-password', ownerPassword);
    await page.locator('button[type=submit]').click();
    await page.waitForFunction((k) => !!window.sessionStorage.getItem(k), TOKEN_KEY);
    await page.getByRole('button', { name: 'Log out' }).or(page.getByText('Log out')).first().waitFor({ state: 'visible' });
    const text = await page.locator('body').innerText();
    if (!text.includes(NAMES.ownerDisplay)) throw new Error('Owner display name not shown after login');
    const m = text.match(/Business Date:\s*([^\n|]+)/);
    return `Logged in at ${page.url()}; business date shown: ${m ? m[1].trim() : 'n/a'}`;
  });

  await step('Create supplier', () => createContact('/master/suppliers', NAMES.supplier, '0300 1111111'));
  await step('Create credit customer', () => createContact('/master/customers', NAMES.customer, '0300 2222222'));

  await step('Create employee', async () => {
    await gotoRoute('/master/employees');
    await page.fill('#emp-name', NAMES.employee);
    await page.fill('#emp-designation', 'Helper');
    await page.fill('#emp-salary', '30000');
    const saved = await clickAndExpectSaved(page.getByRole('button', { name: 'Save', exact: true }), {
      urlPart: '/api/',
      toastPattern: /Saved successfully/i,
    });
    await page.locator('main table').getByText(NAMES.employee, { exact: true }).first().waitFor({ state: 'visible' });
    return `HTTP ${saved.status}; toast "${saved.toastText}"; employee listed`;
  });

  await step('Create product (Piece, purchase 100 / wholesale 200 / retail 250)', async () => {
    await gotoRoute('/master/products');
    await page.fill('#prod-name', NAMES.product);
    await page.selectOption('#prod-measure-cat', 'Count');
    await page.locator('#prod-unit option[value="Piece"]').waitFor({ state: 'attached' });
    await page.selectOption('#prod-unit', 'Piece');
    await page.fill('#prod-cost', '100');
    await page.fill('#prod-wholesale', '200');
    await page.fill('#prod-retail', '250');
    const saved = await clickAndExpectSaved(page.getByRole('button', { name: 'Save', exact: true }), {
      urlPart: '/api/',
      toastPattern: /Saved successfully/i,
    });
    const row = page.locator('main table tbody tr').filter({ hasText: NAMES.product }).first();
    await row.waitFor({ state: 'visible' });
    const rowText = (await row.innerText()).replace(/\s+/g, ' ');
    if (!/Piece/.test(rowText) || !/100\.00/.test(rowText) || !/200\.00/.test(rowText) || !/250\.00/.test(rowText)) {
      throw new Error(`Product row does not show the entered unit/prices: ${rowText}`);
    }
    return `HTTP ${saved.status}; row: ${rowText.slice(0, 160)}`;
  });

  await step('Opening Cash 200,000', () => postOpening('Cash in Hand', 200000));
  await step('Opening Bank 100,000', () => postOpening('Bank Account', 100000));

  await step('Credit purchase 10 pcs @100 (nothing paid)', () =>
    postPurchase({ qty: 10, rate: 100, paid: 0, expectedTotal: 1000 }));
  await step('Partial-payment purchase 10 pcs @150, paying 500 cash', () =>
    postPurchase({ qty: 10, rate: 150, paid: 500, expectedTotal: 1500 }));

  await step('Credit wholesale sale 12 pcs @200', () =>
    postSale({
      route: '/sale/credit',
      priceType: 'Wholesale',
      customer: NAMES.customer,
      qty: 12,
      rate: 200,
      tender: 0,
      confirmButton: 'Confirm Credit Sale',
      expectedTotal: 2400,
    }));
  await step('Paid retail sale 2 pcs @250 (cash)', () =>
    postSale({
      route: '/sale/cash',
      priceType: 'Retail',
      customer: null,
      qty: 2,
      rate: 250,
      tender: 500,
      confirmButton: 'Collect & Confirm Sale',
      expectedTotal: 500,
    }));

  await step('Customer recovery (receipt) 800 cash', () =>
    postSettlement({
      route: '/payments/cash-from-customer',
      accountCode: '1000',
      comboName: 'Customer name 1',
      search: 'E2E',
      optionText: NAMES.customer,
      typeValue: 'sale',
      amount: 800,
    }));
  await step('Supplier payment 1,000 from bank', () =>
    postSettlement({
      route: '/payments/payment-to-supplier',
      accountCode: '1010',
      comboName: 'Supplier name 1',
      search: 'E2E',
      optionText: NAMES.supplier,
      typeValue: 'purchase',
      amount: 1000,
    }));
  await step('Cash expense 300', () =>
    postSettlement({
      route: '/payments/cash-expenses',
      accountCode: '1000',
      comboName: 'Expense account 1',
      search: 'Misc',
      optionText: NAMES.expenseAccount,
      typeValue: null,
      amount: 300,
    }));
  await step('Staff advance 400 cash', () =>
    postSettlement({
      route: '/payments/payment-to-staff',
      accountCode: '1000',
      comboName: 'Staff name 1',
      search: 'E2E',
      optionText: NAMES.employee,
      typeValue: 'staffAdvance',
      amount: 400,
    }));

  await step('Cash to Bank transfer 10,000', async () => {
    await gotoRoute('/accounts/cash-bank-accounts');
    await page.selectOption('#trf-from', '1000');
    await page.selectOption('#trf-to', '1010');
    await page.fill('#trf-amt', '10000');
    await page.fill('#trf-note', 'Scenario A bank deposit');
    const saved = await clickAndExpectSaved(page.getByRole('button', { name: 'Post Transfer' }), {
      urlPart: '/api/vouchers/transfer',
      toastPattern: /Saved successfully/i,
    });
    const ref = saved.body?.journal?.ref ?? '';
    if (ref) await page.locator('main table').getByText(ref, { exact: true }).first().waitFor({ state: 'visible' });
    return `HTTP ${saved.status}; ${ref}; toast "${saved.toastText}"`;
  });

  await step('Verify figures via API', verifyApi);
  await step('Verify Trial Balance page', verifyTrialBalanceUi, { fullPage: true });
  await step('Verify Balance Sheet page', verifyBalanceSheetUi, { fullPage: true });
  await step('Verify Profit & Loss page', verifyProfitLossUi, { fullPage: true });
  await step('Verify Stock Report page', verifyStockUi, { fullPage: true });

  // ───────────── exports, backup/restore from the screen, restricted user ─────────────
  async function loginThroughUi(username, password, displayName) {
    await page.locator('#login-username').waitFor({ state: 'visible' });
    await page.fill('#login-username', username);
    await page.fill('#login-password', password);
    await page.locator('button[type=submit]').click();
    await page.waitForFunction((k) => !!window.sessionStorage.getItem(k), TOKEN_KEY);
    await page.getByText(displayName).first().waitFor({ state: 'visible' });
  }

  async function logoutThroughUi() {
    await page.getByRole('button', { name: 'Log out' }).first().click();
    await page.locator('#login-username').waitFor({ state: 'visible' });
    const token = await page.evaluate((k) => window.sessionStorage.getItem(k), TOKEN_KEY);
    if (token) throw new Error('Session token still present after logout');
  }

  async function downloadVia(buttonName, saveAs) {
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 30000 }),
      page.getByRole('button', { name: buttonName }).first().click(),
    ]);
    const target = path.join(RUN_DIR, saveAs);
    await download.saveAs(target);
    return { target, suggested: download.suggestedFilename(), bytes: fs.readFileSync(target) };
  }

  await step('Export Trial Balance to CSV and Excel', async () => {
    await gotoRoute('/accounts/trial-balance');
    await page.locator('main table tr').filter({ hasText: 'Cash in Hand' }).first().waitFor({ state: 'visible' });
    const csv = await downloadVia('CSV', 'export-trial-balance.csv');
    const csvText = csv.bytes.toString('utf8');
    if (!csvText.includes('Cash in Hand')) throw new Error('CSV export does not contain the Cash in Hand row');
    if (!/190,?100/.test(csvText)) throw new Error('CSV export does not contain the cash balance 190100');
    if (!/303,?900/.test(csvText)) throw new Error('CSV export does not contain the trial balance total 303900');
    const xlsx = await downloadVia(/Excel/, 'export-trial-balance.xlsx');
    if (xlsx.bytes.length < 2000 || xlsx.bytes.subarray(0, 2).toString('latin1') !== 'PK') {
      throw new Error(`Excel export is not a valid .xlsx container (${xlsx.bytes.length} bytes)`);
    }
    return `CSV ${csv.suggested} (${csv.bytes.length} bytes, totals present); XLSX ${xlsx.suggested} (${xlsx.bytes.length} bytes)`;
  });

  let backupFilePath = '';
  await step('Backup Now downloads a real database file', async () => {
    await gotoRoute('/utilities/backup');
    await page.getByRole('button', { name: 'Backup Now' }).waitFor({ state: 'visible' });
    const file = await downloadVia('Backup Now', 'downloaded-backup.db');
    if (file.bytes.subarray(0, 15).toString('latin1') !== 'SQLite format 3') {
      throw new Error('Downloaded backup is not a SQLite database file');
    }
    backupFilePath = file.target;
    await page.locator('main table').getByText('Manual').first().waitFor({ state: 'visible' });
    const text = await mainText();
    if (!text.includes('scenarioA.db')) throw new Error('Backup page does not show the real database path');
    return `${file.suggested} (${file.bytes.length} bytes) downloaded; history lists the Manual backup; real data path shown`;
  });

  await step('Restore from an uploaded backup file forces sign-in and keeps the books', async () => {
    if (!backupFilePath) throw new Error('No backup file from the previous step');
    await gotoRoute('/utilities/backup');
    await page.locator('input[type=file]').setInputFiles(backupFilePath);
    const dialog = page.getByRole('dialog');
    await dialog.waitFor({ state: 'visible' });
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/backups/restore') && r.request().method() === 'POST', {
        timeout: 120000,
      }),
      dialog.getByRole('button', { name: 'Restore', exact: true }).click(),
    ]);
    if (response.status() !== 200) throw new Error(`Restore returned HTTP ${response.status()}`);
    await page.locator('#login-username').waitFor({ state: 'visible', timeout: 30000 });
    await loginThroughUi(NAMES.ownerUser, ownerPassword, NAMES.ownerDisplay);
    await gotoRoute('/utilities/backup');
    await page.locator('main table').getByText('Before Restore').first().waitFor({ state: 'visible' });
    return 'Restore HTTP 200; app returned to the login screen; owner signed in again; safety backup listed';
  });
  await step('Trial Balance unchanged after restore', verifyTrialBalanceUi, { fullPage: true });

  await step('Restricted user is limited by the screen and by the backend', async () => {
    const ownerToken = await page.evaluate((k) => window.sessionStorage.getItem(k), TOKEN_KEY);
    const clerkPassword = `Cc2!${crypto.randomBytes(12).toString('base64url')}`;
    const headers = { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' };
    // User administration is setup, not a business entry: done through the API.
    const created = await fetch(`${API_BASE}/api/users`, {
      method: 'POST',
      headers: { ...headers, 'X-Idempotency-Key': `e2e-user-${Date.now()}` },
      body: JSON.stringify({
        displayName: 'E2E Clerk',
        username: 'e2eclerk',
        password: clerkPassword,
        confirmPassword: clerkPassword,
        active: true,
      }),
    });
    if (created.status !== 201) throw new Error(`Create user -> HTTP ${created.status}: ${(await created.text()).slice(0, 300)}`);
    const userId = (await created.json()).user.id;
    const granted = await fetch(`${API_BASE}/api/users/${userId}/privileges`, {
      method: 'PUT',
      headers: { ...headers, 'X-Idempotency-Key': `e2e-priv-${Date.now()}` },
      body: JSON.stringify({ privileges: ['cashSale'] }),
    });
    if (granted.status !== 200) throw new Error(`Grant privileges -> HTTP ${granted.status}`);

    await logoutThroughUi();
    await loginThroughUi('e2eclerk', clerkPassword, 'E2E Clerk');

    // Allowed screen opens.
    await gotoRoute('/sale/cash');
    await field('Price type').waitFor({ state: 'visible' });

    // Denied screens bounce back to Home with a visible message.
    const denied = [];
    for (const route of ['/utilities/users', '/utilities/backup', '/accounts/trial-balance', '/purchase/new']) {
      await page.goto(`${APP_BASE}/#${route}`);
      await page.getByText('Access denied').first().waitFor({ state: 'visible', timeout: 10000 });
      await page.waitForFunction(() => window.location.hash === '#/', null, { timeout: 10000 });
      denied.push(route);
      await dismissToast();
    }

    // The backend refuses the same user directly, whatever the screen does.
    const clerkToken = await page.evaluate((k) => window.sessionStorage.getItem(k), TOKEN_KEY);
    const probes = [
      ['GET', '/api/users'],
      ['GET', '/api/backups/history'],
      ['GET', '/api/vouchers'],
      ['GET', '/api/purchases'],
      ['POST', '/api/backups'],
      ['POST', '/api/vouchers/transfer'],
    ];
    for (const [method, route] of probes) {
      const r = await fetch(`${API_BASE}${route}`, {
        method,
        headers: { Authorization: `Bearer ${clerkToken}`, 'Content-Type': 'application/json' },
        body: method === 'POST' ? '{}' : undefined,
      });
      if (r.status !== 403) throw new Error(`${method} ${route} as restricted user -> HTTP ${r.status}, expected 403`);
    }

    await logoutThroughUi();
    const afterLogout = await fetch(`${API_BASE}/api/products`, { headers: { Authorization: `Bearer ${clerkToken}` } });
    if (afterLogout.status !== 401) throw new Error(`Token still accepted after logout: HTTP ${afterLogout.status}`);
    await loginThroughUi(NAMES.ownerUser, ownerPassword, NAMES.ownerDisplay);
    return `Paid Sale opens; ${denied.length} screens denied in the UI; ${probes.length} backend calls refused with 403; token rejected after logout`;
  });


  await step('Print / PDF of the Trial Balance carries the same totals', async () => {
    await gotoRoute('/accounts/trial-balance');
    await page.locator('main table tr').filter({ hasText: 'Cash in Hand' }).first().waitFor({ state: 'visible' });
    // Record the app's print request instead of opening the browser's blocking print dialog.
    await page.evaluate(() => {
      window.__printCalls = 0;
      window.print = () => {
        window.__printCalls += 1;
      };
    });
    await page.getByRole('button', { name: /Print/ }).first().click();
    const root = page.locator('#erp-print-root');
    await root.waitFor({ state: 'attached' });
    await page.waitForFunction(() => window.__printCalls === 1);
    const printText = await root.evaluate((el) => el.textContent || '');
    for (const needle of ['Trial Balance', 'Cash in Hand', '190,100', '303,900']) {
      if (!printText.includes(needle)) throw new Error(`Print view does not contain "${needle}"`);
    }
    // Render the print layout to a real PDF with the browser's own print engine.
    const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
    const target = path.join(RUN_DIR, 'print-trial-balance.pdf');
    fs.writeFileSync(target, pdf);
    if (pdf.subarray(0, 4).toString('latin1') !== '%PDF' || pdf.length < 3000) {
      throw new Error(`Print output is not a valid PDF (${pdf.length} bytes)`);
    }
    return `Print view contains title, cash balance and totals; PDF written (${pdf.length} bytes)`;
  });

  await step('Day End closes the day, locks it and changes no balances', async () => {
    const token = await page.evaluate((k) => window.sessionStorage.getItem(k), TOKEN_KEY);
    const before = (await apiGet(token, '/api/system/settings')).settings.businessDate;
    const journalsBefore = (await apiGet(token, '/api/vouchers')).journals.length;

    await gotoRoute('/utilities/day-end');
    await page.getByRole('button', { name: 'Close Day & Start Next Day' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.waitFor({ state: 'visible' });
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/day-end/close') && r.request().method() === 'POST', {
        timeout: 120000,
      }),
      dialog.getByRole('button', { name: 'Confirm', exact: true }).click(),
    ]);
    if (response.status() >= 300) throw new Error(`Day End close returned HTTP ${response.status()}`);

    const after = (await apiGet(token, '/api/system/settings')).settings.businessDate;
    const expectedNext = new Date(`${before}T00:00:00Z`);
    expectedNext.setUTCDate(expectedNext.getUTCDate() + 1);
    if (after !== expectedNext.toISOString().slice(0, 10)) {
      throw new Error(`Business date moved from ${before} to ${after}, expected ${expectedNext.toISOString().slice(0, 10)}`);
    }

    // Closing must not create any accounting entry of its own.
    const journalsAfter = (await apiGet(token, '/api/vouchers')).journals.length;
    if (journalsAfter !== journalsBefore) {
      throw new Error(`Day End changed the number of journals: ${journalsBefore} -> ${journalsAfter}`);
    }

    // The closed date no longer accepts postings; closing it twice is refused.
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const late = await fetch(`${API_BASE}/api/vouchers/transfer`, {
      method: 'POST',
      headers: { ...headers, 'X-Idempotency-Key': `e2e-late-${Date.now()}` },
      body: JSON.stringify({ date: before, fromAccountCode: '1000', toAccountCode: '1010', amount: '1.00', note: 'late' }),
    });
    if (late.status < 400) throw new Error(`Posting on the closed date ${before} was accepted (HTTP ${late.status})`);
    const again = await fetch(`${API_BASE}/api/day-end/close`, {
      method: 'POST',
      headers: { ...headers, 'X-Idempotency-Key': `e2e-reclose-${Date.now()}` },
      body: JSON.stringify({ businessDate: before, hasActiveDraft: false, createAutoBackup: false }),
    });
    if (again.status < 400) throw new Error(`Closing ${before} a second time was accepted (HTTP ${again.status})`);

    const dayEnd = await apiGet(token, '/api/day-end');
    if (!dayEnd.history.some((h) => (h.date ?? h.businessDate) === before)) {
      throw new Error('Closed day is not in the Day End history');
    }
    const history = (await apiGet(token, '/api/backups/history')).history;
    const hasDayEndBackup = history.some((b) => b.type === 'Day End');
    await page.locator('main').getByText(/Closed Business Days/i).first().waitFor({ state: 'visible' });
    return `Closed ${before}, next ${after}; journals unchanged (${journalsAfter}); late posting HTTP ${late.status}; second close HTTP ${again.status}; Day End backup ${hasDayEndBackup ? 'saved' : 'NOT saved'}`;
  });
  await step('Trial Balance unchanged after Day End', async () => {
    await gotoRoute('/accounts/trial-balance');
    // The report defaults to the new business date; totals to date must be unchanged.
    await page.locator('main table tr').filter({ hasText: 'Cash in Hand' }).first().waitFor({ state: 'visible' });
    const rows = await tableRows();
    const flat = rows.map((r) => r.join(' | ')).join('\n');
    if (!/303,900\.00/.test(flat)) throw new Error('Trial Balance total 303,900.00 not shown after Day End');
    if (!/190,100\.00/.test(flat)) throw new Error('Cash 190,100.00 not shown after Day End');
    return 'Trial Balance still shows Cash 190,100.00 and totals 303,900.00 on the new business date';
  }, { fullPage: true });

  await step('All routes render in English', () => sweepRoutes('en'));
  await step('All routes render in Urdu (RTL)', async () => {
    await switchLanguage('ur');
    return sweepRoutes('ur');
  }, { fullPage: true });
}

let exitCode = 1;
const onSignal = async () => {
  result.fatal = 'Interrupted by signal';
  await cleanup();
  process.exit(1);
};
async function cleanup() {
  try {
    if (browser) await browser.close();
  } catch {
    /* ignore */
  }
  await stopChildren();
}
process.once('SIGINT', onSignal);
process.once('SIGTERM', onSignal);

try {
  await main();
} catch (e) {
  result.fatal = String(e?.stack || e);
  console.error(`FATAL: ${e?.message || e}`);
} finally {
  await cleanup();
  const stepsOk = result.steps.length > 0 && result.steps.every((s) => s.ok);
  const figuresOk = result.figures.length > 0 && result.figures.every((f) => f.pass);
  result.pass =
    !result.fatal &&
    stepsOk &&
    figuresOk &&
    result.consoleErrors.length === 0 &&
    result.failedRequests.length === 0 &&
    result.externalRequests.length === 0;
  writeResult();
  exitCode = result.pass ? 0 : 1;

  const failedSteps = result.steps.filter((s) => !s.ok);
  const failedFigures = result.figures.filter((f) => !f.pass);
  log('');
  log('──────── Scenario A summary ────────');
  log(`Steps:    ${result.steps.length - failedSteps.length}/${result.steps.length} ok`);
  log(`Figures:  ${result.figures.length - failedFigures.length}/${result.figures.length} match`);
  log(`Console errors: ${result.consoleErrors.length}   Failed requests: ${result.failedRequests.length}   Observations: ${result.observations.length}   External (non-local) requests attempted: ${result.externalRequests.length}`);
  for (const s of failedSteps) log(`  step FAILED: ${s.name} -> ${s.detail.slice(0, 300)}`);
  for (const f of failedFigures) log(`  figure MISMATCH [${f.source}]: ${f.name} expected ${f.expected} actual ${f.actual}`);
  for (const c of result.consoleErrors) log(`  console error (${c.step}): ${c.text.slice(0, 200)}`);
  for (const r of result.failedRequests) log(`  failed request (${r.step}): ${r.method} ${r.url} -> ${r.status ?? r.error}`);
  for (const o of result.observations) log(`  observation: ${o}`);
  if (result.fatal) log(`  fatal: ${result.fatal.split('\n')[0]}`);
  log(`Result:   ${result.pass ? 'PASS' : 'FAIL'}`);
  log(`Run folder: ${fwd(RUN_DIR)}`);
  log(`Result file: ${fwd(RESULT_FILE)}`);
}
process.exit(exitCode);
