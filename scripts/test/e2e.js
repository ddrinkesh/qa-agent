#!/usr/bin/env node
// End-to-end engine self-test: mock storefront with planted bugs → Playwright → report.
// Proves the engine finds real defects and does not report false ones on the purchase path.
//   npm run selftest:e2e
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { ROOT } from '../lib/config.js';
import { buildReport } from '../build-report.js';

const PORT = 4600 + Math.floor(Math.random() * 300);
const dir = path.join(ROOT, 'results', 'selftest', `e2e-${Date.now()}`);
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify({ store: 'selftest', theme_id: '123456789', scopes: ['functional', 'a11y', 'seo', 'ux', 'security'], devices: ['mobile', 'desktop'], started_at: new Date().toISOString(), steps: {} }));

const mock = spawn(process.execPath, [path.join(ROOT, 'scripts', 'test', 'mock-store.js'), String(PORT)], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 800));
let failed = 0;
try {
  const env = { ...process.env, QA_BASE_URL: `http://localhost:${PORT}`, QA_STORE: 'selftest', QA_RUN_DIR: dir, QA_THEME_ID: '123456789', QA_DEVICES: 'mobile,desktop', QA_BROWSERS: 'chromium' };
  const pw = spawnSync('npx', ['playwright', 'test', '--grep', '@functional|@a11y|@seo|@ux|@security', '--reporter=json'], { cwd: ROOT, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  fs.mkdirSync(path.join(dir, 'raw'), { recursive: true });
  if (!fs.existsSync(path.join(dir, 'raw', 'playwright.json'))) fs.writeFileSync(path.join(dir, 'raw', 'playwright.json'), pw.stdout);
  const r = buildReport(dir);
  const checks = new Set(r.issues.map((i) => i.check));

  const mustFind = ['B6-search-xss', 'H-hero-lazy', 'axe-image-alt', 'G-horizontal-scroll'];
  const mustNotFind = ['K-qty-change', 'K-item-missing', 'K-checkout-reach', 'P-atc', 'P-atc-missing', 'P-variant-url', 'K-remove', 'G-http-status', 'G-js-exception'];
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
  console.log(`playwright: ${JSON.stringify(r.playwright)} · report: ${path.relative(ROOT, path.join(dir, 'report.md'))}`);
} finally {
  mock.kill();
}
if (failed) {
  console.error(`E2E self-test: ${failed} expectation(s) failed`);
  process.exit(1);
}
console.log('E2E self-test: passed');
