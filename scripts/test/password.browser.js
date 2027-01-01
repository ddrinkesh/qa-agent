// Self-test: the dashboard asks for the store password. The real server runs from a temporary copy
// of the repo, so this PC's .env, saved runs and a running dashboard are never touched. The store
// is the mock store; `shopify` is a stand-in that always fails, so nothing reaches Shopify.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { chromium } from '@playwright/test';
import { ROOT } from '../lib/config.js';
import { saveEnvValue, envFileValue } from '../lib/env-file.js';
import { LOCKED } from '../lib/storefront-auth.js';
import { redact, registerSecret } from '../lib/redact.js';

import { IS_WIN } from '../lib/platform.js';
import { envWithPath, writeStub } from './stub.js';

const firstLine = (child) => new Promise((resolve, reject) => {
  child.stdout.once('data', (d) => resolve(String(d)));
  child.once('exit', (code) => reject(new Error(`stopped (exit ${code})`)));
});
const randomPort = () => 5100 + Math.floor(Math.random() * 800);

test('env file: one value changes, everything else stays, or nothing is written', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-env-'));
  const file = path.join(dir, 'env');
  try {
    saveEnvValue('A_PASSWORD', 'first', file);
    if (!IS_WIN) assert.equal(fs.statSync(file).mode & 0o777, 0o600, 'a new file is private'); // Windows: the folder decides
    const head = '# my notes\r\nTOKEN=abc # note\nexport A_PASSWORD = old\n\nLAST="x y"';
    for (const pw of ['plain', "it's", 'a#b $& $1 "q"', 'back\\slash', ' inner  space'.trim(), 'पासवर्ड', '`tick`']) {
      fs.writeFileSync(file, head, { mode: 0o640 });
      fs.chmodSync(file, 0o640);
      saveEnvValue('A_PASSWORD', pw, file);
      assert.equal(envFileValue('A_PASSWORD', file), pw);
      assert.equal(envFileValue('TOKEN', file), 'abc');
      assert.equal(envFileValue('LAST', file), 'x y');
      saveEnvValue('B_PASSWORD', pw, file);
      assert.equal(envFileValue('B_PASSWORD', file), pw);
      const text = fs.readFileSync(file, 'utf8');
      assert.ok(text.startsWith('# my notes\r\nTOKEN=abc # note\n') && text.includes('\n\nLAST="x y"\nB_PASSWORD='), 'other lines are untouched');
      if (!IS_WIN) assert.equal(fs.statSync(file).mode & 0o777, 0o640, 'the file keeps its access rights');
    }
    // All three quote characters: cannot be written so that it reads back the same.
    const before = fs.readFileSync(file, 'utf8');
    assert.throws(() => saveEnvValue('A_PASSWORD', `a'b"c\`d#e`, file), (e) => /cannot be saved/.test(e.message) && !e.message.includes('d#e'));
    assert.throws(() => saveEnvValue('bad name', 'x', file), /valid setting name/);
    assert.equal(fs.readFileSync(file, 'utf8'), before);
    assert.deepEqual(fs.readdirSync(dir), ['env'], 'no temp file is left');
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});

test('locked store is recognised, also when the password is the word "password"', () => {
  const errors = ['Storefront is password protected but X is not set in .env', 'Storefront password rejected (still on /password). Check the env value.'];
  for (const e of errors) assert.match(e, LOCKED);
  registerSecret('password');
  for (const e of errors) {
    assert.doesNotMatch(redact(e), /password/);
    assert.match(redact(e), LOCKED);
  }
  assert.doesNotMatch('shopify theme dev exited (code 1). The theme is protected', LOCKED);
});

test('password box: asked before the upload, only a working password is saved, never shown', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-password-'));
  const at = (...p) => path.join(root, ...p);
  const write = (file, data) => (fs.mkdirSync(path.dirname(file), { recursive: true }), fs.writeFileSync(file, data));
  for (const d of ['scripts', 'budgets', 'tests', 'package.json']) fs.cpSync(path.join(ROOT, d), at(d), { recursive: true });
  write(at('stores', 'selftest.yml'), fs.readFileSync(path.join(ROOT, 'stores', 'selftest.yml')));
  fs.symlinkSync(path.join(ROOT, 'node_modules'), at('node_modules'), 'junction');
  const envText = '# keep me\nOTHER=1\n';
  write(at('.env'), envText);
  writeStub(at('bin'), 'shopify', "console.error('preview step reached'); process.exitCode = 1;");
  // A run that was cut off after the download: the server continues it with "Connect to store".
  const clone = at('work', 'selftest', 'clone-1');
  write(path.join(clone, 'layout', 'theme.liquid'), 'x');
  const git = (...a) => execFileSync('git', ['-C', clone, '-c', 'user.name=t', '-c', 'user.email=t@localhost', ...a], { stdio: 'ignore' });
  git('init', '-q');
  git('checkout', '-q', '-b', 'qa-fix/selftest-1');
  git('add', '.');
  git('commit', '-q', '-m', 'theme');
  const id = 's-20270101000000';
  const now = new Date().toISOString();
  const phases = ['setup', 'auth', 'devserver', 'scan', 'design', 'triage', 'report', 'approval', 'fix', 'retest', 'final'].map((key) => ({ key, label: { setup: 'Download theme', auth: 'Connect to store' }[key] || key, status: key === 'setup' ? 'done' : 'pending', progress: 0, detail: '' }));
  write(at('.qa-state', 'sessions', id, 'resume.json'), JSON.stringify({ v: 1, id, input: { repo: 'https://github.com/a/b', store: 'qa-selftest-mock', scopes: ['functional'] }, status: 'interrupted', phases, slug: 'selftest', domain: 'qa-selftest-mock.myshopify.com', clone, branchName: 'qa-fix/selftest-1', scopes: ['functional'], startedAt: now, interruptedAt: now, savedAt: now }));
  fs.mkdirSync(at('.qa-state', 'sessions', id, 'patches'), { recursive: true });
  write(at('.qa-state', 'dashboard', 'profile.json'), JSON.stringify({ name: 'Tester' }));

  const [storePort, port] = [randomPort(), randomPort() + 1000];
  const env = { ...envWithPath(at('bin')), QA_BASE_URL: `http://127.0.0.1:${storePort}` };
  for (const k of ['SELFTEST_STOREFRONT_PASSWORD', 'QA_DASHBOARD_DIR', 'QA_THEME_ID']) delete env[k];
  const mock = spawn(process.execPath, [path.join(ROOT, 'scripts', 'test', 'mock-store.js'), String(storePort)], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, MOCK_LOCKED: '1' } });
  const start = () => spawn(process.execPath, [at('scripts', 'dashboard', 'server.js'), '--port', String(port)], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env });
  const ended = (child) => new Promise((r) => (child.kill(), child.exitCode === null && child.signalCode === null ? child.once('exit', r) : r()));
  let server = start();
  let printed = '';
  for (const s of [server.stdout, server.stderr]) s.on('data', (d) => (printed += d));
  const browser = await chromium.launch();
  try {
    await Promise.all([firstLine(mock), firstLine(server)]);
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`http://localhost:${port}/`);
    assert.equal(await page.evaluate(async () => (await document.fonts.load('600 16px "Bai Jamjuree"')).length > 0), true, 'the page font comes from the dashboard');
    const box = page.locator('#storePw');
    await box.waitFor();
    assert.equal(await box.getAttribute('type'), 'password');
    assert.match(await page.locator('#app').innerText(), /This store has a password[\s\S]*Connect to store/);
    assert.doesNotMatch(printed, /preview step reached/, 'asked before anything else is started');
    const shot = (name) => process.env.SHOT_PW && page.screenshot({ path: path.join(process.env.SHOT_PW, `password-${name}.png`), fullPage: true });
    await shot('ask');

    const typed = ['wrong-guess', 'too-many', 'mock-pass'];
    for (const [pw, answer] of [[typed[0], 'does not open the store'], [typed[1], 'refuses more tries']]) {
      await box.fill(pw);
      await page.keyboard.press('Enter');
      await page.waitForFunction((s) => document.querySelector('#pwMsg').textContent.includes(s), answer);
      assert.equal(fs.readFileSync(at('.env'), 'utf8'), envText, 'a password that does not work is not saved');
    }
    await shot('wrong');
    // Another web site cannot send a password: no token, no change.
    const forged = await fetch(`http://localhost:${port}/api/store-password`, { method: 'POST', body: JSON.stringify({ password: typed[2] }) });
    assert.equal(forged.status, 403);

    await box.fill(typed[2]);
    await page.locator('#pwGo').click();
    // The run went on to the next thing: the Shopify login (the stand-in fails there on purpose).
    await page.waitForFunction(() => document.querySelector('#app').textContent.includes('preview step reached'));
    assert.equal(await box.count(), 0);
    assert.equal(fs.readFileSync(at('.env'), 'utf8'), `${envText}SELFTEST_STOREFRONT_PASSWORD='mock-pass'\n`);

    // Not in the page's data, the terminal, or any file of the run.
    const places = { terminal: printed, state: await page.evaluate(() => fetch('/api/state').then((r) => r.text())) };
    for (const f of fs.readdirSync(at('.qa-state'), { recursive: true })) if (fs.statSync(at('.qa-state', f)).isFile()) places[f] = fs.readFileSync(at('.qa-state', f), 'utf8');
    assert.ok(Object.keys(places).some((f) => f.endsWith('resume.json')) && Object.keys(places).some((f) => f.endsWith('state.json')));
    assert.match(places[path.join('dashboard', 'audit.log')], /"store-password"/);
    for (const [where, text] of Object.entries(places)) for (const pw of typed) assert.ok(!text.includes(pw), `${pw} found in ${where}`);
    assert.deepEqual(errors, []);

    // Saved by an older version: waiting for a choice with nothing to choose. It finishes after a restart.
    await ended(server);
    const file = at('.qa-state', 'sessions', id, 'resume.json');
    const old = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const p of old.phases) p.status = ['approval', 'fix', 'retest', 'final'].includes(p.key) ? 'pending' : 'done';
    write(file, JSON.stringify({ ...old, status: 'awaiting_approval', error: null, items: [] }));
    server = start();
    await firstLine(server);
    await page.waitForFunction(() => document.querySelector('.done-hero'), null, { timeout: 15_000 });
    assert.equal((await (await fetch(`http://localhost:${port}/api/state`)).json()).status, 'done');

    // Narad is updated while it is open: no checkup starts half new, half old, and the reason is said.
    await page.evaluate(() => loadHealth());
    assert.ok(!(await page.evaluate(() => HEALTH.items.some((i) => i.key === 'narad'))));
    fs.appendFileSync(at('scripts', 'dashboard', 'ops.js'), '\n// updated\n');
    const said = await page.evaluate(async () => (await (await fetch('/api/start', { method: 'POST', headers: { 'x-qa-csrf': ME.csrf }, body: JSON.stringify({ reportOnly: true, store: 'selftest' }) })).json()).error);
    assert.match(said, /updated while it was open/);
    await page.evaluate(() => loadHealth());
    assert.ok(await page.evaluate(() => HEALTH.items.some((i) => i.key === 'narad' && i.status === 'fail')));
  } finally {
    await browser.close();
    mock.kill();
    await ended(server);
    fs.rmSync(root, { recursive: true, force: true });
  }
});
