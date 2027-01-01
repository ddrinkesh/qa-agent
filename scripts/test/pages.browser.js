// Self-test: "Home page only" opens only the home page, and a design that cannot be read stops the checkup
// before the tests until the person decides. The real server runs against the mock store; a stand-in
// answers for Claude, so no AI and no Figma account is used.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { ROOT } from '../lib/config.js';
import { shot, withDashboard } from './with-dashboard.js';

const CLAUDE = `
if (process.argv[2] !== '-p') { console.log('{"loggedIn":true}'); process.exit(0); }
let s = '';
process.stdin.on('data', (d) => (s += d)).on('end', () => {
  const say = (o) => console.log(JSON.stringify(o));
  say({ type: 'system', subtype: 'init', mcp_servers: [{ name: 'plugin:figma:figma', status: process.env.FIGMA_STATUS || 'connected' }] });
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
