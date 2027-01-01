#!/usr/bin/env node
// Self-test: a store that refuses cart and product data (HTTP 429) must never produce a finding
// about the store. The checks are listed as "not tested" and there is no Functional score.
//   npm run selftest:refused
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { PLAYWRIGHT, ROOT } from '../lib/config.js';
import { buildReport } from '../build-report.js';

let failed = 0;
const lines = [];
const expect = (ok, label) => {
  lines.push(`${ok ? '✓' : '✗'} ${label}`);
  if (!ok) failed++;
};

/** One Playwright run against a mock store that refuses `mode` (1 = cart and product data, all = every page). */
async function scenario(mode, basePort, grep) {
  const port = basePort + Math.floor(Math.random() * 400);
  const dir = path.join(ROOT, 'results', 'selftest', `refused-${mode}-${Date.now()}`);
  fs.mkdirSync(path.join(dir, 'raw'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify({ store: 'selftest', theme_id: '123456789', scopes: ['functional'], devices: ['desktop'], started_at: new Date().toISOString(), steps: {} }));
  const mock = spawn(process.execPath, [path.join(ROOT, 'scripts', 'test', 'mock-store.js'), String(port)], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, MOCK_REFUSE: mode } });
  try {
    await new Promise((r) => mock.stdout.once('data', r));
    const env = { ...process.env, QA_BASE_URL: `http://localhost:${port}`, QA_STORE: 'selftest', QA_RUN_DIR: dir, QA_THEME_ID: '123456789', QA_DEVICES: 'desktop', QA_BROWSERS: 'chromium' };
    let out = '';
    await new Promise((resolve) => {
      const pw = spawn(process.execPath, [PLAYWRIGHT, 'test', '--grep', grep, '--reporter=json'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'inherit'] });
      pw.stdout.on('data', (d) => (out += d));
      pw.on('close', resolve);
    });
    fs.writeFileSync(path.join(dir, 'raw', 'playwright.json'), out);
    const report = buildReport(dir);
    const pages = (await (await fetch(`http://localhost:${port}/__pages`)).json()).hits;
    return { report, md: fs.readFileSync(path.join(dir, 'report.md'), 'utf8'), pages };
  } finally {
    mock.kill();
  }
}

const [data, all] = await Promise.all([scenario('1', 9100, 'product: |cart page|cart drawer|checkout entry|shopper walk: browse'), scenario('all', 9500, '@functional')]);

const blaming = (r) => r.issues.filter((i) => /^(P-|K-|J-|G-|H-|S-|C-)/.test(i.check) || /429|flaky|failed twice/i.test(i.title)).map((i) => `${i.severity} ${i.check}`);
expect(!blaming(data.report).length, `no finding blames the store (${blaming(data.report).join(', ') || 'none'})`);
const names = new Set(data.report.not_tested.filter((n) => n.stopped).map((n) => n.test.split(' › ').pop()));
for (const t of ['product: add to cart (critical path)', 'product: variant selection updates URL, price, availability', 'cart page: quantity, totals, remove, empty state', 'checkout entry: reach checkout, then STOP', 'shopper walk: browse, add to cart, reach checkout']) expect(names.has(t), `listed as not tested: ${t}`);
expect(data.report.scores.functional === null, `no Functional score (${data.report.scores.functional})`);
expect(/Not tested \(not run is not passed/.test(data.md), 'report says what was not tested');

expect(!blaming(all.report).length, `every page refused: no finding blames the store (${blaming(all.report).join(', ') || 'none'})`);
expect(all.report.scores.functional === null, 'every page refused: no Functional score');
expect(all.report.blocked?.total === all.report.playwright.total && all.report.blocked.done < all.report.blocked.total, `every page refused: the report says it was blocked (${JSON.stringify(all.report.blocked)})`);
expect(all.pages <= 40, `every page refused: Narad stops asking (${all.pages} page loads for ${all.report.playwright.total} tests)`);

console.log(lines.join('\n'));
if (failed) {
  console.error(`Refused-requests self-test: ${failed} expectation(s) failed`);
  process.exit(1);
}
console.log('Refused-requests self-test: passed');
