// Self-test: Narad is updated (git pull) while it is open. The page is read from disk each time, the
// program only once, so an old program would throw away the new choices of a new page. The real
// launcher and server run from a temporary copy on their own port: an open Narad is never touched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from '@playwright/test';
import { ROOT } from '../lib/config.js';
import { freePort } from './free-port.js';
import { IS_WIN, endTree } from '../lib/platform.js';
import { envWithPath, writeStub } from './stub.js';

const LAUNCHER = IS_WIN ? [process.execPath, 'bin/qa.js'] : ['bash', 'bin/qa'];
/** Ask a window to close, with everything in it. */
const close = (w, sig) => { try { if (IS_WIN) endTree(w.pid); else process.kill(-w.pid, sig); } catch { /* ended */ } };

const until = async (what, fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) if (await fn()) return;
  assert.fail(`waited too long: ${what}`);
};
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('updated while open: the old Narad is replaced, a lost "Report only" comes back, later updates need nobody', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'qa-update-')));
  const at = (...p) => path.join(root, ...p);
  const write = (file, data, mode) => (fs.mkdirSync(path.dirname(file), { recursive: true }), fs.writeFileSync(file, data, { mode }));
  for (const d of ['scripts', 'bin', 'budgets', 'tests', 'package.json']) fs.cpSync(path.join(ROOT, d), at(d), { recursive: true });
  write(at('stores', 'selftest.yml'), fs.readFileSync(path.join(ROOT, 'stores', 'selftest.yml')));
  fs.symlinkSync(path.join(ROOT, 'node_modules'), at('node_modules'), 'junction');
  for (const stub of ['xdg-open', 'open', 'shopify']) writeStub(at('stubs'), stub, 'process.exitCode = 1;');
  write(at('.qa-state', 'dashboard', 'profile.json'), JSON.stringify({ name: 'Tester' }));
  // What an old program saved of a "Report only" checkup: no link, and no word about the choice.
  const id = 's-20270101000000';
  const now = new Date().toISOString();
  const phases = ['setup', 'auth', 'devserver', 'scan', 'design', 'triage', 'report', 'approval', 'fix', 'retest', 'final'].map((key) => ({ key, label: key === 'setup' ? 'Download theme' : key, status: key === 'setup' ? 'error' : 'pending', progress: 0, detail: '' }));
  const saved = at('.qa-state', 'sessions', id, 'resume.json');
  write(saved, JSON.stringify({ v: 1, id, input: { repo: '', store: 'qa-selftest-mock', scopes: ['functional'], devices: ['mobile'] }, status: 'error', error: 'Git repo must look like https://github.com/owner/repo or git@github.com:owner/repo.git', phases, startedAt: now, savedAt: now }));

  const port = await freePort();
  const env = { ...envWithPath(at('stubs')), QA_NO_BROWSER: '1', QA_DASHBOARD_PORT: String(port) };
  for (const k of ['QA_DASHBOARD_DIR', 'QA_LAUNCHER', 'QA_THEME_ID']) delete env[k];
  const windows = [];
  const open = (cmd, ...a) => {
    const w = spawn(cmd, a, { cwd: root, env, detached: !IS_WIN, stdio: ['ignore', 'pipe', 'pipe'] });
    w.printed = '';
    for (const s of [w.stdout, w.stderr]) s.on('data', (d) => (w.printed += d));
    windows.push(w);
    return w;
  };
  const me = () => fetch(`http://localhost:${port}/api/me`).then((r) => r.json()).catch(() => null);
  const browser = await chromium.launch();
  try {
    // The old program: it does not know about versions.
    const file = at('scripts', 'dashboard', 'server.js');
    const code = fs.readFileSync(file, 'utf8');
    const oldCode = code.replace(', outdated: outdated()', '').replace("url.pathname === '/api/restart'", 'false').replace('&& outdated()) return', '&& false) return');
    assert.equal(oldCode.match(/outdated\(\)/g).length, 1, 'only the switched-off restart still asks');
    fs.writeFileSync(file, oldCode);
    const old = open(process.execPath, 'scripts/dashboard/server.js');
    await until('the old Narad runs', me);
    fs.writeFileSync(file, code); // git pull

    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`http://localhost:${port}/`);
    await page.getByRole('heading', { name: 'I was updated. Please start me again.' }).waitFor();
    assert.equal(await page.locator('#newBtn').count(), 0, 'no checkup can be started');

    // `qa` again: the old one closes, the page goes on by itself, and the lost choice is back.
    const qa = open(...LAUNCHER);
    await page.getByRole('heading', { name: 'I missed your “Report only” choice.' }).waitFor({ timeout: 30_000 });
    assert.ok(!alive(old.pid), 'the old program ended');
    assert.match(qa.printed, /Closing the old one first/);
    assert.match(await page.locator('#goBtn').innerText(), /Continue from “Find the store”/);
    assert.equal((await fetch(`http://localhost:${port}/api/state`).then((r) => r.json())).input.reportOnly, true);

    // `qa` a second time only opens the browser.
    const csrf = (await me()).csrf;
    const again = open(...LAUNCHER);
    await until('the second qa ends', () => again.exitCode !== null);
    assert.match(again.printed, /already running/);
    assert.equal((await me()).csrf, csrf, 'the same Narad still runs');

    // The next update: opening the page is enough.
    fs.appendFileSync(at('scripts', 'dashboard', 'ops.js'), '\n// updated\n');
    assert.equal((await me()).outdated, true);
    await page.reload();
    await until('Narad started again by itself', async () => { const m = await me(); return m && m.csrf !== csrf && m.outdated === false; });
    assert.match(qa.printed, /Narad was updated\. Starting again/);
    await page.getByRole('heading', { name: 'I missed your “Report only” choice.' }).waitFor();

    // Busy with a checkup: nothing is closed.
    await page.evaluate(() => api('/api/start', { reportOnly: true, repo: '', store: 'qa-selftest-mock', scopes: ['functional'], devices: ['mobile'] }));
    const state = await fetch(`http://localhost:${port}/api/state`).then((r) => r.json());
    assert.equal(state.input.reportOnly, true);
    assert.ok(!state.phases.some((p) => p.key === 'devserver'), 'report steps only');
    await page.evaluate(() => api('/api/stop', {}));
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    for (const w of windows) close(w, 'SIGTERM');
    await until('all windows closed', () => windows.every((w) => w.exitCode !== null || w.signalCode !== null), 12_000).catch(() => { for (const w of windows) close(w, 'SIGKILL'); });
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
