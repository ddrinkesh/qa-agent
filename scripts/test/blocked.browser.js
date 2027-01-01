// Self-test: Shopify's bot protection refuses Narad. No report that looks finished is made; the page asks
// for the store's "Crawler access" key, tries it, saves it only when it works and sends it to nobody else.
// The real server runs from a temporary copy against the mock store.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { blockWrites } from '../lib/write-block.js';
import { envFileValue } from '../lib/env-file.js';
import { shot, withDashboard } from './with-dashboard.js';

const KEY = { input: 'sig1=("@authority" "signature-agent");created=1798000000;expires=4102444800;keyid="k1";tag="web-bot-auth"', signature: 'sig1=:c2VsZnRlc3Qtc2lnbmF0dXJlLTAwMQ==:' };
const WITH_KEY = { MOCK_KEY: `${KEY.input}|${KEY.signature}` }; // the mock store opens with this key

test('store key: what people paste is understood, or refused with a reason', async () => {
  const { parseKey, keyHeaders } = await import('../lib/store-key.js');
  assert.deepEqual(parseKey({ input: ` Signature-Input: ${KEY.input}\n`, signature: `signature:${KEY.signature}` }), KEY);
  assert.throws(() => parseKey({ input: KEY.input }), /both values/);
  assert.throws(() => parseKey({ input: KEY.input, signature: KEY.input }), /same value/);
  assert.throws(() => parseKey({ input: KEY.input.replace('4102444800', '1700000000'), signature: KEY.signature }), /ended on 2023-11-14/);
  assert.throws(() => parseKey({ input: 'a\r\nX-Evil: 1', signature: 'b' }), /does not look like/);
  const cfg = { domain: 'a.myshopify.com', try_key: { ...KEY, domain: 'shop.com' } };
  for (const [url, ok] of [['https://shop.com/cart', 1], ['https://www.shop.com/', 1], ['https://a.myshopify.com/', 1], ['https://b.myshopify.com/', 0], ['https://shop.com.evil.net/', 0], ['https://cdn.shopify.com/x.js', 0], ['https://checkout.shop.com/', 0], ['not a url', 0]]) assert.equal(!!keyHeaders(url, cfg), !!ok, url);
  assert.equal(keyHeaders('https://shop.com/', { domain: 'shop.com', crawler_env: 'SELFTEST_NO_KEY' }), null);
});

test('store key: follows the redirect to the public address, keeps cookies, never reaches another site', async () => {
  const seen = [];
  const site = (name, answer) => new Promise((resolve) => { const s = http.createServer((req, res) => { seen.push({ name, url: req.url, sig: req.headers.signature || '', cookie: req.headers.cookie || '' }); answer(req, res); }).listen(0, '127.0.0.1', () => resolve(s)); });
  const at = (s, host) => `http://${host}:${s.address().port}`;
  const other = await site('other', (req, res) => res.writeHead(200, { 'Content-Type': 'text/javascript', 'Access-Control-Allow-Origin': '*' }).end(''));
  const shop = await site('shop', (req, res) => res.writeHead(200, { 'Content-Type': 'text/html', 'Set-Cookie': 'a=1' }).end(req.url === '/' ? `<script src="${at(other, 'localhost')}/app.js"></script><script>fetch('/cart.js')</script>` : '{}'));
  const first = await site('first', (req, res) => res.writeHead(302, { Location: `${at(shop, '127.0.0.1')}/` }).end());
  const browser = await chromium.launch();
  try {
    // "localhost" stands for the .myshopify.com address, 127.0.0.1 for the public one.
    const cfg = { slug: 'x', domain: 'localhost', try_key: { ...KEY } };
    const open = async (c) => { const ctx = await browser.newContext(); await blockWrites(ctx, c, { source: 'test' }); const page = await ctx.newPage(); await page.goto(`${at(first, 'localhost')}/`, { waitUntil: 'networkidle' }); await ctx.close(); return seen.splice(0); };
    const before = await open(cfg);
    assert.equal(before.find((r) => r.name === 'shop' && r.url === '/').sig, KEY.signature, 'the redirected page has the key');
    const after = await open({ ...cfg, domain: 'first.invalid', public_domain: 'localhost', try_key: { ...KEY, domain: '127.0.0.1' } });
    const cart = after.find((r) => r.url === '/cart.js');
    assert.deepEqual([cart.sig, cart.cookie], [KEY.signature, 'a=1']);
    const strict = await open({ slug: 'x', domain: '127.0.0.1', try_key: { ...KEY } });
    assert.ok(strict.some((r) => r.name === 'other'), 'the other site was asked');
    assert.deepEqual([...new Set(strict.filter((r) => r.name === 'other').map((r) => r.sig))], [''], 'without the key');
  } finally {
    await browser.close();
    for (const s of [other, shop, first]) s.close();
  }
});

test('blocked checkup: no report, the page asks for the key, a wrong one is refused, the right one goes on', async () => {
  await withDashboard({ mock: { MOCK_REFUSE: 'all', ...WITH_KEY } }, async (page, { at, printed }) => {
    await page.getByRole('heading', { name: 'Shopify stopped me.' }).waitFor({ timeout: 30_000 });
    await shot(page, 'blocked');
    assert.equal(await page.locator('#partBtn').count(), 0, 'nothing was tested: nothing to report');
    assert.equal(fs.existsSync(at('reports')), false, 'no report was made');

    await page.locator('#keyIn').fill(KEY.input);
    await page.locator('#keySig').fill('sig1=:d3Jvbmc=:');
    await page.locator('#keyGo').click();
    await page.locator('#keyMsg', { hasText: 'did not let me in' }).waitFor({ timeout: 30_000 });
    assert.equal(envFileValue('SELFTEST_CRAWLER_SIGNATURE', at('.env')), undefined, 'a key that does not work is not saved');

    await page.locator('#keySig').fill(KEY.signature);
    await page.locator('#keyGo').click();
    await page.waitForFunction(() => S.status !== 'error' || !S.askKey, null, { timeout: 30_000 });
    assert.equal(envFileValue('SELFTEST_CRAWLER_SIGNATURE', at('.env')), KEY.signature);
    assert.equal(envFileValue('SELFTEST_CRAWLER_DOMAIN', at('.env')), '127.0.0.1');
    await page.waitForFunction(() => S.phases.find((p) => p.key === 'auth').status !== 'running', null, { timeout: 30_000 });
    assert.ok(!(await page.evaluate(() => /blocked/i.test(S.error || ''))), 'the store opens now');
    await page.evaluate(() => api('/api/stop', {}).catch(() => {}));

    const places = { terminal: printed(), state: await page.evaluate(() => fetch('/api/state').then((r) => r.text())) };
    for (const f of fs.readdirSync(at('.qa-state'), { recursive: true })) if (fs.statSync(at('.qa-state', f)).isFile()) places[f] = fs.readFileSync(at('.qa-state', f), 'utf8');
    for (const [where, text] of Object.entries(places)) assert.ok(!text.includes(KEY.signature), `the key is in ${where}`);
  });
});

test('blocked half way: no finished-looking report; "Report what I have" says on page 1 that it is not complete', async () => {
  await withDashboard({ mock: { MOCK_REFUSE_AFTER: '14', ...WITH_KEY } }, async (page, { at }) => {
    await page.getByRole('heading', { name: 'Shopify stopped me.' }).waitFor({ timeout: 80_000 });
    const error = await page.evaluate(() => S.error);
    const [, done, all] = /after (\d+) of (\d+) tests/.exec(error) || [];
    assert.ok(Number(done) < Number(all), error);
    await page.getByText(`I did ${done} of ${all} tests`).waitFor();
    assert.equal(fs.existsSync(at('reports')), false, 'no report was made');
    await shot(page, 'blocked-half');

    // The triage answer is written here: this test asks no AI.
    const runs = at('results', 'selftest');
    for (const r of fs.readdirSync(runs)) fs.writeFileSync(path.join(runs, r, 'triage.json'), JSON.stringify({ issues: [], needs_human: [] }));
    await page.locator('#partBtn').click();
    await page.getByRole('button', { name: 'Make it' }).click();
    await page.getByRole('heading', { name: 'This report is not complete.' }).waitFor({ timeout: 40_000 });
    await shot(page, 'partial');
    const text = await page.locator('main').innerText();
    assert.ok(!/HTTP 429/.test(text) && /Shopify blocked Narad/.test(text), 'reasons in plain words, without codes');
    const state = await page.evaluate(() => fetch('/api/state').then((r) => r.json()));
    assert.equal(state.partial, true);
    const html = fs.readdirSync(at('reports', 'selftest')).find((f) => f.endsWith('.html'));
    const report = fs.readFileSync(at('reports', 'selftest', html), 'utf8');
    assert.ok(report.includes(`Not complete. Shopify stopped the checkup after ${done} of ${all} tests.`), 'said first');
    assert.match(report, /Not finished, so no result: Works properly\./);
    assert.match(report, /Not checked<\/b>[\s\S]{0,200}Check the home page[\s\S]{0,200}Shopify blocked Narad before I could test this\./);
    assert.ok(!/class="num"/.test(report), 'no score');
  });
});
