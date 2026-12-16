// Performance probe: loads a representative dataset into a brand-new temporary SQLite database
// through the real backend API and measures posting and report latency. Measurements are printed
// and written to JSON; nothing here asserts a benchmark target.
//
//   node frontend/e2e/perfProbe.mjs [outputJsonPath]
import crypto from 'node:crypto';
import fs from 'node:fs';
import { INTEGRATION_PORT, setup, teardown } from './integrationBackend.setup.mjs';

const API = `http://127.0.0.1:${INTEGRATION_PORT}`;
const PRODUCTS = Number(process.env.PERF_PRODUCTS ?? 300);
const SALES = Number(process.env.PERF_SALES ?? 600);
const out = process.argv[2] ?? '';

let token = '';
async function call(method, route, body) {
  const t0 = performance.now();
  const res = await fetch(`${API}${route}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(method !== 'GET' ? { 'X-Idempotency-Key': crypto.randomUUID() } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const ms = performance.now() - t0;
  if (!res.ok) throw new Error(`${method} ${route} -> HTTP ${res.status}: ${text.slice(0, 300)}`);
  return { ms, bytes: text.length, json: text ? JSON.parse(text) : null };
}

function stats(samples) {
  const s = [...samples].sort((a, b) => a - b);
  const pick = (q) => s[Math.min(s.length - 1, Math.floor(q * s.length))];
  const round = (v) => Math.round(v * 10) / 10;
  return { n: s.length, medianMs: round(pick(0.5)), p95Ms: round(pick(0.95)), maxMs: round(s[s.length - 1]) };
}

const result = { dataset: {}, posting: {}, reads: {}, reconciliation: {} };

try {
  await setup();
  const password = `Pp1!${crypto.randomBytes(12).toString('base64url')}`;
  await call('POST', '/api/auth/setup-owner', {
    displayName: 'Perf Owner',
    username: 'owner',
    password,
    confirmPassword: password,
  });
  token = (await call('POST', '/api/auth/login', { username: 'owner', password })).json.token;
  const date = (await call('GET', '/api/system/settings')).json.settings.businessDate;

  await call('POST', '/api/opening-balances/cash', { accountCode: '1000', amount: '5000000.00', date, note: 'perf' });
  const supplier = (await call('POST', '/api/contacts', { roleView: 'supplier', name: 'Perf Supplier', phone: '03001110000' })).json.contact.id;
  const customers = [];
  for (let i = 0; i < 40; i++) {
    const c = await call('POST', '/api/contacts', {
      roleView: 'customer',
      name: `Perf Customer ${i + 1}`,
      phone: `0300222${String(i).padStart(4, '0')}`,
    });
    customers.push(c.json.contact.id);
  }

  const productTimes = [];
  const products = [];
  for (let i = 0; i < PRODUCTS; i++) {
    const r = await call('POST', '/api/products', {
      name: `Perf Item ${i + 1}`,
      category: `Cat ${i % 12}`,
      measureCategory: 'Count',
      unit: 'Piece',
      minStock: '1',
      cost: '100.00',
      wholesale: '130.00',
      retail: '150.00',
    });
    productTimes.push(r.ms);
    products.push(r.json.product.id);
  }
  result.posting.createProduct = stats(productTimes);

  const purchaseTimes = [];
  for (let i = 0; i < PRODUCTS; i += 10) {
    const items = products.slice(i, i + 10).map((productId, k) => ({
      productId,
      entryUnit: 'Piece',
      paidQty: '100',
      ratePerEnteredUnit: (90 + ((i + k) % 20)).toFixed(2),
    }));
    const r = await call('POST', '/api/purchases', {
      contactId: supplier,
      supplierRef: `PERF-P${i}`,
      date,
      paymentAccountCode: '1000',
      paidAmount: '0',
      items,
    });
    purchaseTimes.push(r.ms);
  }
  result.posting.purchase10Lines = stats(purchaseTimes);

  const saleTimes = [];
  for (let i = 0; i < SALES; i++) {
    const credit = i % 3 === 0;
    const lines = [0, 1, 2].map((k) => ({
      productId: products[(i * 7 + k * 13) % products.length],
      entryUnit: 'Piece',
      paidQty: '1',
      ratePerEnteredUnit: '150.00',
    }));
    const r = await call('POST', '/api/sales', {
      mode: credit ? 'credit' : 'cash',
      saleType: credit ? 'Wholesale' : 'Retail',
      contactId: credit ? customers[i % customers.length] : '',
      date,
      paymentAccountCode: '1000',
      tenderAmount: credit ? '0' : '450.00',
      items: lines,
    });
    saleTimes.push(r.ms);
  }
  result.posting.sale3Lines = stats(saleTimes);

  const receiptTimes = [];
  for (let i = 0; i < 40; i++) {
    const r = await call('POST', '/api/payments/batch', {
      routeKind: 'cashReceipt',
      date,
      paymentAccountCode: '1000',
      rows: [{ targetId: customers[i], transactionType: 'sale', amount: '100.00', narration: '' }],
    });
    receiptTimes.push(r.ms);
  }
  result.posting.customerReceipt = stats(receiptTimes);

  const reads = [
    '/api/products',
    '/api/contacts',
    '/api/accounts',
    '/api/vouchers',
    '/api/sales',
    '/api/purchases',
    '/api/inventory/summary',
    '/api/inventory/movements',
    '/api/payments/contact-balances',
    '/api/payments/settlements',
    '/api/reports/dashboard',
    '/api/reports/trial-balance',
    '/api/reports/profit-loss',
    '/api/reports/balance-sheet',
    '/api/reports/stock',
    '/api/reports/sales-summary',
    '/api/reports/purchase-summary',
    '/api/reports/contact-balances',
    '/api/reports/cash-book',
    '/api/reports/daily-transactions',
    '/api/reports/recovery',
  ];
  for (const route of reads) {
    const samples = [];
    let bytes = 0;
    let error = null;
    for (let i = 0; i < 5; i++) {
      try {
        const r = await call('GET', route);
        samples.push(r.ms);
        bytes = r.bytes;
      } catch (e) {
        error = String(e.message).slice(0, 160);
        break;
      }
    }
    result.reads[route] = error ? { error } : { ...stats(samples), responseKB: Math.round(bytes / 1024) };
  }

  // Books must still reconcile at this volume.
  const journals = (await call('GET', '/api/vouchers')).json.journals;
  let dr = 0;
  let cr = 0;
  let inventoryGl = 0;
  for (const j of journals) {
    for (const l of j.lines) {
      dr += l.debitPaisa;
      cr += l.creditPaisa;
      if (l.accountCode === '1200') inventoryGl += l.debitPaisa - l.creditPaisa;
    }
  }
  const summary = (await call('GET', '/api/inventory/summary')).json.summary;
  const fifoValue = summary.reduce((s, r) => s + r.totalValuePaisa, 0);
  const negativeStock = summary.filter((r) => Number(r.onHandQty) < 0).length;
  result.dataset = {
    products: PRODUCTS,
    customers: customers.length,
    purchases: purchaseTimes.length,
    sales: SALES,
    receipts: receiptTimes.length,
    journals: journals.length,
  };
  result.reconciliation = {
    totalDebitPaisa: dr,
    totalCreditPaisa: cr,
    debitMinusCreditPaisa: dr - cr,
    inventoryGlPaisa: inventoryGl,
    fifoStockValuePaisa: fifoValue,
    inventoryGlMinusFifoPaisa: inventoryGl - fifoValue,
    productsWithNegativeStock: negativeStock,
  };
  console.log(JSON.stringify(result, null, 2));
  if (out) fs.writeFileSync(out, JSON.stringify(result, null, 2));
} catch (err) {
  console.error('PERF PROBE FAILED:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await teardown();
}
