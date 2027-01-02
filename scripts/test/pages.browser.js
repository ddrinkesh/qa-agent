// Self-test: "Home page only" opens only the home page, and a design that cannot be read stops the checkup
// before the tests until the person decides. The real server runs against the mock store; a stand-in
// answers for Claude, so no AI and no Figma account is used.
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import { ROOT } from '../lib/config.js';
import { IS_WIN } from '../lib/platform.js';
import { envWithPath } from './stub.js';
import { shot, withDashboard } from './with-dashboard.js';

const CLAUDE = `
const fs = require('fs');
const LOGIN = process.env.FIGMA_LOGIN; // a file: made by "mcp login", read by "mcp list"
if (process.argv[2] === 'mcp') {
  if (process.argv[3] === 'login') fs.writeFileSync(LOGIN, JSON.stringify({ name: process.argv[4], tty: !!process.stdin.isTTY }));
  const ok = LOGIN ? fs.existsSync(LOGIN) : process.env.FIGMA_STATUS !== 'needs-auth';
  if (process.argv[3] === 'list') console.log('claude.ai Figma: https://mcp.figma.com/mcp - ' + (ok ? '\u2714 Connected' : '! Needs authentication'));
  process.exit(0);
}
if (process.argv[2] !== '-p') { console.log('{"loggedIn":true}'); process.exit(0); }
let s = '';
process.stdin.on('data', (d) => (s += d)).on('end', () => {
  const say = (o) => console.log(JSON.stringify(o));
  say({ type: 'system', subtype: 'init', mcp_servers: [{ name: 'claude.ai Figma', status: 'pending' }] });
  const out = /Figma MCP tools/.test(s) ? { error: 'You have reached the Figma MCP tool call limit for your View seat.' }
    : /one web page design/.test(s) ? { sections: [{ name: 'Header', y: 0 }, { name: 'Hero', y: 130 }, { name: 'Footer', y: 700 }] }
    : { items: [], issues: [], dropped: [], needs_human: [] };
  say({ type: 'result', result: JSON.stringify(out) });
});`;
const FIGMA = 'https://www.figma.com/design/ABCDEFGHIJKLMNOPQRSTUVWX/Shop?node-id=3339-2';
const runsIn = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((d) => /^\d{4}-/.test(d)) : []);

test('home page only, design unreadable: asks before the tests, takes a picture, opens no other page', async () => {
  await withDashboard({ claude: CLAUDE, start: { scopes: ['functional', 'design'], pages: ['home'], designs: FIGMA, requests: '' } }, async (page, { at, store }) => {
    await page.getByRole('heading', { name: 'I can’t open your design' }).waitFor({ timeout: 30_000 });
    await page.getByText('reading limit is used up').first().waitFor();
    await shot(page, 'design-unreadable');
    await page.waitForTimeout(2500);
    assert.deepEqual(runsIn(at('results', 'selftest')), [], 'no test started while the question is open');

    // The same link again: the same answer, and the question stays.
    await page.locator('#dTry').click();
    await page.waitForFunction(() => S.log.filter((l) => /Design failed/.test(l.text)).length === 2 && S.design.status === 'unreadable', null, { timeout: 20_000 });
    await page.locator('#dTry:enabled').waitFor({ timeout: 5000 }); // it can be tried again
    assert.deepEqual(runsIn(at('results', 'selftest')), []);

    const b = await chromium.launch();
    const picture = at('Frame 12.png');
    try {
      const p = await b.newPage({ viewport: { width: 375, height: 800 } });
      await p.goto(`${store}/?preview_theme_id=123456789`);
      await p.screenshot({ path: picture, fullPage: true });
    } finally {
      await b.close();
    }
    const chooser = page.waitForEvent('filechooser');
    await page.locator('#dPics').click();
    await (await chooser).setFiles(picture);
    await page.waitForFunction(() => S.design.status === 'confirmed', null, { timeout: 20_000 }); // one page chosen: no question which page it is
    await page.waitForFunction(() => S.live?.pages?.length, null, { timeout: 60_000 });
    assert.deepEqual(await page.evaluate(() => S.live.pages.map((p) => p.key)), ['home']);
    await shot(page, 'home-only');
    await page.waitForFunction(() => ['done', 'error'].includes(S.status), null, { timeout: 90_000 });
    const s = await page.evaluate(() => fetch('/api/state').then((r) => r.json()));
    assert.equal(s.status, 'done', s.error);
    await page.getByText('I checked only the Home page.').waitFor();

    const { paths } = await (await fetch(`${store}/__pages`)).json();
    assert.deepEqual(paths.filter((p) => /^\/(cart|products|collections|search|blogs|pages|account)/.test(p)), [], 'pages that were not chosen are never opened');
    assert.ok(s.design.table.length > 1, `the picture is compared section by section (${s.design.table.length})`);
    const report = fs.readFileSync(at('reports', 'selftest', fs.readdirSync(at('reports', 'selftest')).find((f) => f.endsWith('.html'))), 'utf8');
    assert.match(report, /<b>Pages<\/b>Only: Home page</);
    assert.match(report, /Compared with your design/);
    assert.ok(!/was not compared/.test(report));
  });
});

test('Figma not connected: said at once, and the checkup goes on without the design when asked', async () => {
  await withDashboard({ claude: CLAUDE, env: { FIGMA_STATUS: 'needs-auth' }, start: { scopes: ['functional'], pages: ['not_found'], designs: FIGMA, requests: '' } }, async (page) => {
    await page.getByText('Figma is not connected on this computer.').first().waitFor({ timeout: 30_000 });
    await page.locator('#dSkip').click();
    await page.waitForFunction(() => S.phases.find((p) => p.key === 'scan').status === 'running', null, { timeout: 20_000 });
    assert.match(await page.evaluate(() => S.notes.join(' ')), /you chose to go on without it/);
    await page.evaluate(() => api('/api/stop', {}).catch(() => {}));
  });
});

test('Connect Figma: opens the login in a real terminal window, notices it, then opens the same link', { skip: !IS_WIN && 'opens a terminal window; checked on Windows' }, async () => {
  const login = path.join(os.tmpdir(), `qa-figma-login-${process.pid}.json`);
  fs.rmSync(login, { force: true });
  try {
    await withDashboard({ claude: CLAUDE, env: { FIGMA_LOGIN: login }, start: { scopes: ['functional'], pages: ['not_found'], designs: FIGMA, requests: '' } }, async (page) => {
      await page.locator('#dConnect').waitFor({ timeout: 30_000 });
      await shot(page, 'connect-figma');
      await page.locator('#dConnect').click();
      // The stand-in's Figma answers with its reading limit: proof that the link was opened again after the login.
      await page.getByText('reading limit is used up').first().waitFor({ timeout: 40_000 });
      assert.deepEqual(JSON.parse(fs.readFileSync(login, 'utf8')), { name: 'claude.ai Figma', tty: true });
      await page.locator('#dConnect').waitFor({ state: 'detached', timeout: 10_000 });

      await page.evaluate(() => showSetup());
      await page.getByText('connected (claude.ai Figma)').waitFor({ timeout: 20_000 });
      await page.getByText('no connection needed: paste the public share link').waitFor();
      await shot(page, 'setup-connections');
      await page.evaluate(() => api('/api/stop', {}).catch(() => {}));
    });
  } finally {
    fs.rmSync(login, { force: true });
  }
});

// Stand-ins for programs without any login. Each login they get is added to the file PROBE.
const LOGINS = `
const fs = require('fs');
const a = process.argv.slice(2), F = process.env.PROBE;
const done = () => (fs.existsSync(F) ? fs.readFileSync(F, 'utf8') : '').split('\\n');
const last = (re) => done().filter((l) => re.test(l)).pop() || '';
const logins = (x) => done().filter((l) => l === x + ' login in a terminal');
const add = (x) => fs.appendFileSync(F, x + (process.stdin.isTTY ? ' in a terminal' : '') + '\\n');`;
const NEW_PC = {
  claude: `${LOGINS}
if (a[0] === 'auth' && a[1] === 'status') console.log(JSON.stringify({ loggedIn: logins('claude').length > 0, email: 'person' + logins('claude').length + '@example.com' }));
if (a[0] === 'auth' && a[1] === 'login') add('claude login');
if (a[0] === 'mcp' && a[1] === 'add') add('figma add');
if (a[0] === 'mcp' && /^log(in|out)$/.test(a[1])) add(a[2] + ' ' + a[1]);
if (a[0] === 'mcp' && a[1] === 'list' && process.env.CLAUDE_AI_FIGMA) console.log('claude.ai Figma: https://mcp.figma.com/mcp - \\u2714 Connected');
if (a[0] === 'mcp' && a[1] === 'list' && done().includes('figma add')) console.log('figma: https://mcp.figma.com/mcp (HTTP) - ' + (/login/.test(last(/^figma log/)) ? '\\u2714 Connected' : '! Needs authentication'));`,
  git: `${LOGINS}
if (a[0] === 'config' && a.includes('credential.helper')) console.log('manager');
if (a[0] === 'config' && a[1] === '--global' && a[3]) fs.appendFileSync(F, a[2] + '=' + a[3] + '\\n');
if (a[0] === 'config' && a[1] === '--global' && !a[3]) console.log((last(new RegExp('^' + a[2] + '=')).split('=')[1]) || '');
if (a[0] === '--version') console.log('git version 2');
if (a[0] === 'credential-manager' && a[2] === 'list') logins('github').forEach((_, n) => console.log('someone-' + (n + 1)));
if (a[0] === 'credential-manager' && a[2] === 'login') add('github login');`,
  ssh: 'process.exit(255);',
  npm: `${LOGINS}
if (a.join(' ') === 'install -g @shopify/cli') add('shopify installed'); else process.exit(1);`,
  // Like the real CLI: an unknown flag ends it, and messages come in a box.
  shopify: `${LOGINS}
const no = (t) => { console.error('\\u256d\\u2500 error \\u2500\\u256e\\n\\u2502  ' + t.replace(' to ', '  \\u2502\\n\\u2502  to ') + '  \\u2502\\n\\u2570\\u2500\\u256f'); process.exit(1); };
if (!done().some((l) => l.startsWith('shopify installed'))) process.exit(1);
if (a.includes('--no-input')) no('Nonexistent flag: --no-input');
if (a[0] === 'version') console.log('3.94.1');
if (a[0] === 'auth' && a[1] === 'login') add('shopify login');
if (a[0] === 'theme' && a[1] === 'list') {
  if (!logins('shopify').length) no('Authorization is required to continue, but the current environment does not support interactive prompts.');
  if (process.env.SHOPIFY_FLAG_STORE === 'two.myshopify.com') no('You are not authorized to use the CLI to develop in the provided store: two.myshopify.com');
  console.log(JSON.stringify([{ id: 1, name: 'Live', role: 'live' }, { id: 2, name: 'Copy', role: 'unpublished' }]));
}`,
};
test('Connections: on a new computer, Claude, Figma and GitHub are each connected with one button', { skip: !IS_WIN && 'opens terminal windows; checked on Windows' }, async () => {
  const probe = path.join(os.tmpdir(), `qa-logins-${process.pid}.txt`);
  fs.rmSync(probe, { force: true });
  try {
    await withDashboard({ programs: NEW_PC, env: { PROBE: probe }, start: { pages: ['not_found'], requests: '' } }, async (page, { at }) => {
      await page.locator('#connBtn').click();
      for (const k of ['claude', 'figma', 'github']) await page.locator(`[data-connect="${k}"]`).waitFor({ timeout: 20_000 });
      await shot(page, 'connections-none');
      for (const k of ['claude', 'figma', 'github']) {
        await page.locator(`[data-connect="${k}"]`).click();
        await page.locator(`[data-conn="${k}"]`).getByText('Connected', { exact: true }).waitFor({ timeout: 20_000 });
      }
      await shot(page, 'connections-all');
      assert.deepEqual(fs.readFileSync(probe, 'utf8').trim().split('\n'), ['claude login in a terminal', 'figma add', 'figma login in a terminal', 'github login in a terminal']);

      // Another account for each. Not while a checkup runs with the old one.
      const row = (k) => page.locator(`[data-conn="${k}"]`);
      const another = (k) => row(k).getByRole('button', { name: 'Use another account' });
      await page.evaluate(() => api('/api/stop', {}).catch(() => {}));
      await page.waitForFunction(() => !['running', 'fixing'].includes(S.status), null, { timeout: 30_000 });
      await row('claude').getByText('logged in as person1@example.com').waitFor();
      await another('claude').click();
      await row('claude').getByText('logged in as person2@example.com').waitFor({ timeout: 20_000 });
      await another('figma').click();
      await page.getByText('Figma now uses the other account.').waitFor({ timeout: 20_000 });
      await another('github').click();
      await row('github').getByText('logged in as someone-2').waitFor({ timeout: 20_000 });
      assert.deepEqual(fs.readFileSync(probe, 'utf8').trim().split('\n').slice(4), ['claude login in a terminal', 'figma logout', 'figma login in a terminal', 'github login in a terminal']);
      // Git gets the chosen account, for Narad's commands only.
      const gitArgs = () => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', `import { ghCredentialArgs } from ${JSON.stringify(pathToFileURL(at('scripts', 'lib', 'git-auth.js')).href)}; console.log(JSON.stringify(await ghCredentialArgs()))`], { env: { ...envWithPath(at('stubs')), PROBE: probe }, encoding: 'utf8' }));
      assert.deepEqual(gitArgs(), ['-c', 'credential.https://github.com.username=someone-2']);
      await row('github').locator('select').selectOption('someone-1');
      await row('github').getByText('logged in as someone-1').waitFor({ timeout: 20_000 });
      assert.deepEqual(gitArgs(), ['-c', 'credential.https://github.com.username=someone-1']);
      await row('github').locator('select').selectOption('');
      await row('github').getByText('2 accounts are saved').waitFor({ timeout: 20_000 });
      assert.deepEqual(gitArgs(), []);
      assert.equal(await page.evaluate(() => api('/api/github-account', { name: 'x" & calc' }).then(() => 'taken', () => 'refused')), 'refused');
      await shot(page, 'connections-another');
      for (const width of [768, 375]) {
        await page.setViewportSize({ width, height: 800 });
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scroll at ${width}px`);
        await shot(page, `connections-${width}`);
        if (process.env.QA_SHOTS) { await page.getByRole('button', { name: 'Done' }).click(); await shot(page, `header-${width}`); await page.locator('#connBtn').click(); }
      }
      await page.evaluate(() => api('/api/stop', {}).catch(() => {}));
    });
  } finally {
    fs.rmSync(probe, { force: true });
  }
});

test('Set up without a terminal: install the Shopify CLI, git name, log in to a store, and go on after "not logged in"', { skip: !IS_WIN && 'opens terminal windows; checked on Windows' }, async () => {
  const probe = path.join(os.tmpdir(), `qa-logins-shop-${process.pid}.txt`);
  fs.writeFileSync(probe, 'claude login in a terminal\ngithub login in a terminal\n');
  try {
    await withDashboard({ programs: NEW_PC, env: { PROBE: probe }, start: { pages: ['not_found'], requests: '' } }, async (page) => {
      const steps = () => fs.readFileSync(probe, 'utf8').trim().split('\n').slice(2);
      await page.evaluate(() => api('/api/stop', {}).catch(() => {}));
      await page.waitForFunction(() => !['running', 'fixing'].includes(S.status), null, { timeout: 30_000 });
      await page.evaluate(() => showSetup());
      await page.locator('[data-install="shopify"]').waitFor({ timeout: 20_000 });
      await shot(page, 'setup-missing');
      await page.locator('[data-install="shopify"]').click();
      await page.getByText('3.94.1').waitFor({ timeout: 20_000 });

      await page.getByLabel('Name for the fixes').fill('Asha Patel');
      await page.getByLabel('Email for the fixes').fill('not an address');
      await page.locator('#gitName button').click();
      await page.getByText('That does not look like an email address.').waitFor();
      await page.getByLabel('Email for the fixes').fill('asha@example.com');
      await page.locator('#gitName button').click();
      await page.getByText('commits as Asha Patel').waitFor({ timeout: 20_000 });
      assert.deepEqual(steps(), ['shopify installed', 'user.name=Asha Patel', 'user.email=asha@example.com']);
      assert.equal(await page.evaluate(() => api('/api/install', { what: 'constructor' }).then(() => 'taken', (e) => e.message)), 'Unknown program');
      await page.getByRole('button', { name: 'Done' }).click();

      const shop = page.locator('[data-conn="shopify"]');
      const tryStore = async (s) => { await shop.getByLabel('Store to try the login on').fill(s); await shop.getByRole('button', { name: 'Check' }).click(); };
      await page.locator('#connBtn').click();
      await shop.getByLabel('Store to try the login on').waitFor({ timeout: 20_000 });
      await tryStore('https://admin.shopify.com/store/one/themes');
      await shop.getByText('not logged in').waitFor({ timeout: 20_000 });
      assert.equal(await shop.getByLabel('Store to try the login on').inputValue(), 'one.myshopify.com');
      await shot(page, 'shopify-login');
      await shop.locator('[data-connect]').click();
      await shop.getByText('logged in, I can see 2 themes').waitFor({ timeout: 20_000 });
      await tryStore('two');
      await shop.getByText('this account has no access to the store').waitFor({ timeout: 20_000 });
      await shot(page, 'shopify-no-access');
      await page.setViewportSize({ width: 375, height: 800 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('.modal .box').scrollWidth <= document.querySelector('.modal .box').clientWidth), 'no sideways scroll at 375px');
      await shot(page, 'shopify-375');
      await page.setViewportSize({ width: 1360, height: 900 });
      await page.getByRole('button', { name: 'Done' }).click();

      // A checkup that stopped because nobody was logged in: one button logs in and goes on.
      fs.writeFileSync(probe, fs.readFileSync(probe, 'utf8').replace('shopify login in a terminal\n', ''));
      let resumed = 0;
      await page.route('**/api/resume', (route) => { resumed++; return route.fulfill({ json: { ok: true } }); });
      await page.evaluate(() => { Object.assign(S, { status: 'error', resumable: true, resumeFrom: 'Open the store', domain: 'one.myshopify.com', input: { ...S.input, store: 'one.myshopify.com' }, error: 'No Shopify CLI access to one.myshopify.com. Log in once: Connections, Shopify' }); away = false; view = ''; render(true); });
      await page.getByRole('heading', { name: 'not logged in to one.myshopify.com yet' }).waitFor();
      await shot(page, 'error-login');
      await page.locator('#shopLogin').click();
      for (let i = 0; i < 100 && !resumed; i++) await page.waitForTimeout(200);
      assert.equal(resumed, 1, 'the checkup goes on by itself');
    });
  } finally {
    fs.rmSync(probe, { force: true });
  }
});

test('Connections: another Figma account next to the claude.ai connector, and a login can be cancelled', { skip: !IS_WIN && 'opens terminal windows; checked on Windows' }, async () => {
  const probe = path.join(os.tmpdir(), `qa-logins-ai-${process.pid}.txt`);
  // The login that never finishes: closed without logging in.
  const programs = { ...NEW_PC, git: NEW_PC.git.replace("add('github login')", '0') };
  fs.writeFileSync(probe, 'claude login in a terminal\n');
  try {
    await withDashboard({ programs, env: { PROBE: probe, CLAUDE_AI_FIGMA: '1' }, start: { pages: ['not_found'], requests: '' } }, async (page) => {
      const row = (k) => page.locator(`[data-conn="${k}"]`);
      await page.locator('#connBtn').click();
      await row('figma').getByText('connected (claude.ai Figma)').waitFor({ timeout: 20_000 });
      await page.evaluate(() => api('/api/stop', {}).catch(() => {}));
      await page.waitForFunction(() => !['running', 'fixing'].includes(S.status), null, { timeout: 30_000 });
      await row('figma').getByRole('button', { name: 'Use another account' }).click();
      await row('figma').getByText('connected (figma)').waitFor({ timeout: 20_000 });
      assert.deepEqual(fs.readFileSync(probe, 'utf8').trim().split('\n').slice(1), ['figma add', 'figma login in a terminal'], 'the connector is not logged out');

      await row('github').getByRole('button', { name: 'Connect' }).click();
      await row('github').getByRole('button', { name: 'Waiting. Cancel?' }).click();
      await row('github').getByRole('button', { name: 'Connect' }).waitFor({ timeout: 5000 });
      assert.equal(await page.evaluate(() => connecting), null);
    });
  } finally {
    fs.rmSync(probe, { force: true });
  }
});

test('new checkup: "Check Home page only" switches the page on; the person can change it', async () => {
  const html = fs.readFileSync(path.join(ROOT, 'scripts', 'dashboard', 'public', 'index.html'), 'utf8').replace('__QA_SCOPES__', JSON.stringify(['functional', 'design', 'ux', 'code']));
  const { PAGE_GROUPS } = await import('../lib/pages.js');
  const browser = await chromium.launch();
  let sent = null;
  try {
    const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (route) => {
      const u = new URL(route.request().url());
      if (u.pathname === '/') return route.fulfill({ contentType: 'text/html', body: html });
      if (u.pathname === '/api/start') sent = route.request().postDataJSON();
      const json = { '/api/me': { user: 'T', named: true, csrf: 'x', stores: [], outdated: false }, '/api/state': { status: 'idle' }, '/api/recent': { projects: [], history: [] }, '/api/health': { items: [] }, '/api/start': { ok: true } }[u.pathname];
      return json ? route.fulfill({ json }) : route.fulfill({ status: 404, body: '' });
    });
    await page.goto('http://narad.test/');
    await page.locator('#newBtn').waitFor();
    assert.deepEqual(await page.evaluate(() => PAGES.map(([k]) => k)), Object.keys(PAGE_GROUPS), 'the page and the engine know the same pages');

    await page.evaluate(() => { Object.assign(W, { step: 3, store: 'shop.com', report: true, design: false }); view = 'wizard'; render(true); });
    await page.locator('#wRequests').fill('Check Home page only.\ncheck all properlly pixel perfect');
    await page.getByText('Got it: I check only the Home page, and 1 request').waitFor();
    await page.locator('#wNext').click();
    const on = () => page.locator('#pageTiles .tile.on').allInnerTexts();
    assert.deepEqual(await on(), ['Home page']);
    await page.getByText('I open only the Home page.').waitFor();
    await shot(page, 'pages-step');
    await page.getByRole('button', { name: 'Cart and checkout' }).click();
    assert.deepEqual(await on(), ['Home page', 'Cart and checkout']);
    // Back and forward again: the choice made by hand stays.
    await page.locator('#wBack').click();
    await page.locator('#wNext').click();
    assert.deepEqual(await on(), ['Home page', 'Cart and checkout']);
    await page.getByRole('button', { name: 'The whole store' }).click();
    assert.deepEqual(await on(), ['The whole store']);
    await page.getByRole('button', { name: 'Home page', exact: true }).click();
    await page.locator('#wStart').click();
    for (let i = 0; i < 50 && !sent; i++) await page.waitForTimeout(100);
    assert.deepEqual([sent.pages, sent.requests], [['home'], 'check all properlly pixel perfect'], 'the page choice is not sent as a request');

    const read = (t) => page.evaluate((x) => readRequests(x), t);
    for (const [text, pages, requests] of [
      ['check only home, product', ['home', 'product'], []],
      ['Home page only, the slider must move by itself', ['home'], ['the slider must move by itself']],
      ['The cart page must show only 1 product', [], ['The cart page must show only 1 product']],
      ['Do not check the home page only', [], ['Do not check the home page only']],
      ['Only products in stock show on the home page', [], ['Only products in stock show on the home page']],
    ]) assert.deepEqual(await read(text), { pages, requests }, text);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
