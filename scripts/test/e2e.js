#!/usr/bin/env node
// End-to-end engine self-test: mock storefront with planted bugs → Playwright → report.
// Proves the engine finds real defects and does not report false ones on the purchase path.
//   npm run selftest:e2e
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { PLAYWRIGHT, ROOT } from '../lib/config.js';
import { buildReport } from '../build-report.js';
import { loadStore } from '../lib/config.js';
import { checkStorefront } from '../lib/storefront-guard.js';
import { login } from '../lib/storefront-auth.js';

const PORT = 4600 + Math.floor(Math.random() * 300);
const dir = path.join(ROOT, 'results', 'selftest', `e2e-${Date.now()}`);
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify({ store: 'selftest', theme_id: '123456789', scopes: ['functional', 'design', 'speed', 'a11y', 'seo', 'ux', 'security'], devices: ['mobile', 'desktop'], started_at: new Date().toISOString(), steps: {} }));

const mock = spawn(process.execPath, [path.join(ROOT, 'scripts', 'test', 'mock-store.js'), String(PORT)], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 800));
let failed = 0;
try {
  process.env.QA_BASE_URL = `http://localhost:${PORT}`;
  const expect = (ok, label) => {
    console.log(`${ok ? '✓' : '✗'} ${label}`);
    if (!ok) failed++;
  };
  // Storefront-mode guard against the mock (reads window.Shopify.theme)
  const cfg = loadStore('selftest', { scopes: ['functional'] });
  const g1 = await checkStorefront(cfg);
  expect(g1.ok && g1.target === 'preview', `storefront guard confirms preview theme (${g1.message})`);
  const g2 = await checkStorefront({ ...cfg, preview_theme_id: '555555555' });
  expect(!g2.ok && g2.code === 3, 'storefront guard blocks when a different theme renders');
  const g3 = await checkStorefront({ ...cfg, preview_theme_id: '' });
  expect(!g3.ok && g3.code === 2, 'storefront guard blocks live site without audit_live');
  const g4 = await checkStorefront({ ...cfg, preview_theme_id: '', audit_live: true });
  expect(g4.ok && g4.target === 'live', 'storefront guard allows read-only live audit with audit_live: true');

  // A store domain that redirects to a public domain: login must report the public host.
  const redirect = http.createServer((req, res) => res.writeHead(302, { Location: `http://127.0.0.1:${PORT}${req.url}` }).end());
  await new Promise((r) => redirect.listen(0, r));
  process.env.QA_BASE_URL = `http://localhost:${redirect.address().port}`;
  const session = await login(cfg);
  await session.browser.close();
  redirect.close();
  process.env.QA_BASE_URL = `http://localhost:${PORT}`;
  expect(session.store_hosts?.includes('127.0.0.1'), `login reports the public domain (${session.store_hosts})`);

  const env = { ...process.env, QA_BASE_URL: `http://localhost:${PORT}`, QA_STORE: 'selftest', QA_RUN_DIR: dir, QA_THEME_ID: '123456789', QA_DEVICES: 'mobile,desktop', QA_BROWSERS: 'chromium' };
  const pw = spawnSync(process.execPath, [PLAYWRIGHT, 'test', '--grep', '@functional|@a11y|@seo|@ux|@security', '--reporter=json'], { cwd: ROOT, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  fs.mkdirSync(path.join(dir, 'raw'), { recursive: true });
  if (!fs.existsSync(path.join(dir, 'raw', 'playwright.json'))) fs.writeFileSync(path.join(dir, 'raw', 'playwright.json'), pw.stdout);
  const r = buildReport(dir);
  const checks = new Set(r.issues.map((i) => i.check));

  const mustFind = ['B6-search-xss', 'H-hero-lazy', 'axe-image-alt', 'G-horizontal-scroll', 'L-text-overlap', 'L-image-stretched', 'L-covered-control', 'L-text-clipped',
    'W-link-target', 'W-count-name', 'W-count-total', 'W-old-domain', 'W-sku-search', 'W-title-wrong', 'W-title-duplicate', 'W-cart-total'];
  const mustNotFind = ['K-qty-change', 'K-item-missing', 'K-checkout-reach', 'P-atc', 'P-atc-missing', 'P-atc-wrong-item', 'P-variant-url', 'K-remove', 'G-http-status', 'G-js-exception',
    // The shopper walk must get through the mock store without a false failure.
    'J-home', 'J-menu-nav', 'J-card-open', 'J-variant', 'J-add-to-cart', 'J-cart-open', 'J-cart-qty', 'J-checkout', 'J-covered', 'J-search-open', 'J-search-submit', 'J-search-result'];
  for (const c of mustFind) {
    const ok = checks.has(c);
    console.log(`${ok ? '✓' : '✗'} finds planted bug ${c}`);
    if (!ok) failed++;
  }
  for (const c of mustNotFind) {
    const ok = !checks.has(c);
    console.log(`${ok ? '✓' : '✗'} no false ${c}`);
    if (!ok) failed++;
  }
  // The mock refuses direct (non-browser) requests like Shopify does: nothing may be read as a store fault.
  expect(!r.issues.some((i) => /\b429\b/.test(`${i.title} ${i.actual || ''}`)), 'no finding made from a refused request');
  expect(r.not_tested.length === 0, `everything readable in the browser was tested (${r.not_tested.length} refused)`);
  const beacons = await (await fetch(`http://localhost:${PORT}/__beacons`)).json();
  expect(beacons.hits === 0, `no analytics beacon reached the store from guard, login or tests (hits: ${beacons.hits})`);
  const writes = await (await fetch(`http://localhost:${PORT}/__writes`)).json();
  expect(writes.hits === 0, `no app form post reached the store on its public domain (hits: ${writes.hits})`);
  const log = path.join(dir, 'raw', 'writes.jsonl');
  const logged = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
  expect(logged.some((w) => w.action === 'block' && w.url.endsWith('/apps/probe/submit')), 'blocked write is logged');
  expect(logged.some((w) => w.action === 'continue' && w.url.endsWith('/cart/add.js')), 'allowed write is logged');
  console.log(`playwright: ${JSON.stringify(r.playwright)} · report: ${path.relative(ROOT, path.join(dir, 'report.md'))}`);
} finally {
  mock.kill();
}
if (failed) {
  console.error(`E2E self-test: ${failed} expectation(s) failed`);
  process.exit(1);
}
console.log('E2E self-test: passed');
