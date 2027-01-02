// Shared by the self-tests that use the real dashboard server.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from '@playwright/test';
import { ROOT, loadStore } from '../lib/config.js';
import { freePort } from './free-port.js';
import { envWithPath, writeStub } from './stub.js';

const firstLine = (child) => new Promise((resolve, reject) => { child.stdout.once('data', (d) => resolve(String(d))); child.once('exit', (code) => reject(new Error(`stopped (exit ${code})`))); });
const mockStore = (port, extra) => spawn(process.execPath, [path.join(ROOT, 'scripts', 'test', 'mock-store.js'), String(port)], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, ...extra } });

/**
 * The real dashboard from a temporary copy, next to a mock store, with a report-only checkup started.
 * claude: the source of a stand-in for the `claude` program (no AI is asked). programs: the same for others, by name. run(page, { at, printed, store })
 */
export async function withDashboard({ mock: mockEnv = {}, env: more = {}, claude = '', programs = {}, start = {} }, run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-dashboard-'));
  const at = (...p) => path.join(root, ...p);
  const write = (file, data) => (fs.mkdirSync(path.dirname(file), { recursive: true }), fs.writeFileSync(file, data));
  for (const d of ['scripts', 'budgets', 'tests', 'assets', 'package.json', 'playwright.config.js']) fs.cpSync(path.join(ROOT, d), at(d), { recursive: true });
  write(at('stores', 'selftest.yml'), fs.readFileSync(path.join(ROOT, 'stores', 'selftest.yml')));
  fs.symlinkSync(path.join(ROOT, 'node_modules'), at('node_modules'), 'junction');
  write(at('.qa-state', 'dashboard', 'profile.json'), JSON.stringify({ name: 'Tester' }));
  const [storePort, port] = [await freePort(), await freePort()];
  for (const [name, source] of Object.entries({ ...programs, ...(claude && { claude }) })) writeStub(at('stubs'), name, source);
  const env = { ...envWithPath(at('stubs')), ...more, QA_BASE_URL: `http://127.0.0.1:${storePort}` };
  for (const k of ['QA_DASHBOARD_DIR', 'QA_THEME_ID', 'QA_LAUNCHER']) delete env[k];
  const mock = mockStore(storePort, mockEnv);
  const server = spawn(process.execPath, [at('scripts', 'dashboard', 'server.js'), '--port', String(port)], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env });
  let printed = '';
  for (const s of [server.stdout, server.stderr]) s.on('data', (d) => (printed += d));
  const browser = await chromium.launch();
  try {
    await Promise.all([firstLine(mock), firstLine(server)]);
    const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`http://localhost:${port}/`);
    await page.locator('#newBtn').waitFor();
    const theme = loadStore('selftest', { scopes: [] }).preview_theme_id || '123456789';
    await page.evaluate(([t, o]) => api('/api/start', { reportOnly: true, repo: '', store: `https://qa-selftest-mock.myshopify.com/?preview_theme_id=${t}`, config: 'selftest', scopes: ['functional'], devices: ['mobile'], requests: 'Check the home page', ...o }), [theme, start]);
    await page.goto(`http://localhost:${port}/#checkup`);
    await run(page, { at, printed: () => printed, store: `http://127.0.0.1:${storePort}` });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    mock.kill();
    await new Promise((r) => { server.once('exit', r); server.kill(); });
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
/** A picture of the page when QA_SHOTS names a folder. */
export const shot = (page, name) => process.env.QA_SHOTS && page.waitForTimeout(600).then(() => page.screenshot({ path: path.join(process.env.QA_SHOTS, `${name}.png`), fullPage: true }));
