#!/usr/bin/env node
// False-alarm self-test: a correct store with a custom theme (MOCK_THEME=custom) must give no
// functional, design or ux finding, and the main checks must really run.
//   npm run selftest:clean
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { PLAYWRIGHT, ROOT } from '../lib/config.js';
import { buildReport } from '../build-report.js';

const PORT = 5100 + Math.floor(Math.random() * 300); // not 5060-5061: Chromium blocks them
const dir = path.join(ROOT, 'results', 'selftest', `clean-${Date.now()}`);
const scopes = ['functional', 'design', 'ux'];
fs.mkdirSync(path.join(dir, 'raw'), { recursive: true });
fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify({ store: 'selftest', theme_id: '123456789', scopes, devices: ['mobile', 'desktop'], started_at: new Date().toISOString(), steps: {} }));
const mock = spawn(process.execPath, [path.join(ROOT, 'scripts', 'test', 'mock-store.js'), String(PORT)], { stdio: 'ignore', env: { ...process.env, MOCK_THEME: 'custom' } });
await new Promise((r) => setTimeout(r, 800));
let failed = 0;
const expect = (ok, label) => {
  console.log(`${ok ? '✓' : '✗'} ${label}`);
  if (!ok) failed++;
};
try {
  const env = { ...process.env, QA_BASE_URL: `http://localhost:${PORT}`, QA_STORE: 'selftest', QA_RUN_DIR: dir, QA_THEME_ID: '123456789', QA_SCOPES: scopes.join(','), QA_DEVICES: 'mobile,desktop', QA_BROWSERS: 'chromium', QA_SELECTORS: 'custom' };
  const pw = spawnSync(process.execPath, [PLAYWRIGHT, 'test', '--grep', '@functional|@design|@ux'], { cwd: ROOT, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  fs.writeFileSync(path.join(dir, 'raw', 'playwright.log'), pw.stdout);
  const r = buildReport(dir);
  for (const i of r.issues) console.log(`  ${i.severity} ${i.check} [${i.certainty || '-'}] ${i.title} | ${i.pages} | ${i.devices} | ${String(i.actual || i.evidence || '').slice(0, 200)}`);
  expect(r.issues.length === 0, `no false alarm on a correct custom theme (${r.issues.length})`);
  expect(r.playwright.failed === 0 && r.playwright.flaky === 0, `no failed or unstable test (failed ${r.playwright.failed}, flaky ${r.playwright.flaky})`);
  expect(r.playwright.passed >= 30, `the checks really ran (${r.playwright.passed} passed, ${r.playwright.skipped} skipped)`);
  expect(r.urls.collection === '/collections/tees' && r.urls.product === '/products/test-tee', `test pages have products in stock (${r.urls.collection}, ${r.urls.product})`);
  expect(r.setup_notes.length === 1, 'missing page pictures give one setup note');
  const log = fs.existsSync(path.join(dir, 'raw', 'writes.jsonl')) ? fs.readFileSync(path.join(dir, 'raw', 'writes.jsonl'), 'utf8') : '';
  expect(/cart\/add/.test(log), 'the shopper walk added a product');
  console.log(`report: ${path.relative(ROOT, path.join(dir, 'report.md'))}`);
} finally {
  mock.kill();
}
if (failed) {
  console.error(`Clean-store self-test: ${failed} expectation(s) failed`);
  process.exit(1);
}
console.log('Clean-store self-test: passed');
