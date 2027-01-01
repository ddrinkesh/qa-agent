#!/usr/bin/env node
// Self-test: no page opened outside the Playwright tests may write to the store.
// Login, design capture, "after" screenshots and Lighthouse each open a mock page that posts an
// app form while it loads (from the page, a beacon and a cross-site iframe).
//   npm run selftest:writes
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT, loadStore } from '../lib/config.js';
import { authStatePath } from '../lib/state.js';
import { login } from '../lib/storefront-auth.js';
import { captureStore } from '../design/capture.js';
import { runSpeed } from '../lighthouse.js';
import { Session } from '../dashboard/session.js';
import { freePort } from './free-port.js';

const results = path.join(ROOT, 'results', 'selftest', `writes-${Date.now()}`);
// Own slug: the login state must not collide with a parallel `selftest:e2e`.
const slug = 'selftest-writes';
const base = { ...loadStore('selftest', { scopes: ['functional'] }), slug, public_domain: 'localhost' }; // the iframe is on the public domain
delete process.env.PSI_API_KEY; // no outside calls from a self-test
process.env.MOCK_STORE_PASSWORD = 'mock-pass';

let failed = 0;
const lines = [];
const expect = (ok, label) => {
  lines.push(`${ok ? '✓' : '✗'} ${label}`);
  if (!ok) failed++;
};

/** One mock store per check, so the counters show which check wrote. */
async function withMock(name, run, env = {}) {
  const port = await freePort();
  const mock = spawn(process.execPath, [path.join(ROOT, 'scripts', 'test', 'mock-store.js'), String(port)], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, ...env } });
  const dir = path.join(results, name);
  fs.mkdirSync(dir, { recursive: true });
  try {
    await new Promise((resolve, reject) => {
      mock.stdout.once('data', resolve);
      mock.once('exit', () => reject(new Error('mock store did not start')));
    });
    await run(`http://127.0.0.1:${port}`, dir);
    const writes = await (await fetch(`http://127.0.0.1:${port}/__writes`)).json();
    expect(writes.hits === 0, `${name}: no app form post reached the store ${JSON.stringify(writes.from)}`);
    const log = path.join(dir, 'raw', 'writes.jsonl');
    const logged = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
    expect(logged.some((w) => w.action === 'block' && w.url.endsWith('/apps/probe/submit')), `${name}: blocked write is logged`);
    expect(logged.some((w) => w.action === 'continue' && w.url.endsWith('/cart/add.js')), `${name}: cart write still allowed`);
  } catch (e) {
    expect(false, `${name}: ${e.message}`);
  } finally {
    mock.kill();
  }
}

// The base URL is read from process.env, so these run one after another (Lighthouse needs a quiet PC anyway).
await withMock('login', async (origin, dir) => {
  process.env.QA_BASE_URL = origin;
  const cfg = { ...base, password_env: 'MOCK_STORE_PASSWORD' };
  const s = await login(cfg, { runDir: dir });
  await s.context.pages()[0]?.waitForLoadState('networkidle').catch(() => {});
  await s.browser.close();
  expect(s.protected === true, 'login: storefront password still works');
}, { MOCK_LOCKED: '1' });

await withMock('capture', async (origin, dir) => {
  process.env.QA_BASE_URL = origin;
  const r = await captureStore(base, { pagePath: '/__probe', width: 1280, outFile: path.join(dir, 'store.png'), runDir: dir });
  expect(fs.existsSync(r.png), 'capture: screenshot written');
});

await withMock('after-shot', async (origin, dir) => {
  process.env.QA_BASE_URL = origin;
  const out = await Session.prototype.afterShot.call({ slug, cfg: base }, { id: 'QA-1', pages: ['/__probe'], devices: ['desktop-chromium'] }, dir);
  expect(!!out && fs.existsSync(out), 'after-shot: screenshot written');
});

await withMock('lighthouse', async (origin, dir) => {
  process.env.QA_BASE_URL = origin;
  fs.writeFileSync(path.join(dir, 'urls.json'), JSON.stringify({ templates: { page: '/__probe' } }));
  const r = await runSpeed(base, { runDir: dir, templates: ['page'], devices: ['mobile'], runs: 1, compareLive: false });
  expect(typeof r.rows[0]?.preview?.performance === 'number', `lighthouse: page still scored (${r.rows[0]?.preview?.performance ?? r.rows[0]?.preview?.error})`);
});

fs.rmSync(authStatePath(slug), { force: true });
console.log(lines.join('\n'));
if (failed) {
  console.error(`Write-block self-test: ${failed} expectation(s) failed`);
  process.exit(1);
}
console.log('Write-block self-test: passed');
process.exit(0);
