// Self-tests for the design comparison: small pages are rendered and compared for real.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { alignSections, compareMapping, specCheck } from '../design/compare.js';
import { captureHtmlDesign, captureStore } from '../design/capture.js';
import { matchTemplate, guessTemplate } from '../design/links.js';
import { designMethods } from '../dashboard/design-phase.js';
import { mergeFindings } from '../lib/findings.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-design-'));
const S = (...a) => {
  let y = 0;
  return a.map(([name, h]) => {
    const o = { name, x: 0, y, w: 1000, h };
    y += h;
    return o;
  });
};
const shot = async (name, blocks) => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1000, height: 600 } });
  await p.setContent(`<body style="margin:0;font:60px sans-serif">${blocks.map(([h, bg, t = '']) => `<div style="height:${h}px;background:${bg}">${t}</div>`).join('')}</body>`);
  const file = path.join(dir, `${name}.png`);
  await p.screenshot({ path: file, fullPage: true });
  await b.close();
  return { png: file, width: 1000, height: blocks.reduce((n, [h]) => n + h, 0), texts: [], media: [], designScale: 1 };
};
const map = (id = 'f01-1', name = 'Home') => ({ id, name, page: '/', device: 'desktop', width: 1000 });
const opts = { runDir: dir, outDir: dir };

test('design: sections are paired by what they are, not by position', () => {
  const d = S(['header', 80], ['hero', 600], ['featured', 500], ['testimonials', 400], ['footer', 300]);
  const s = S(['announcement-bar', 40], ['header', 80], ['hero', 600], ['featured', 500], ['footer', 300]);
  const r = alignSections(d, s);
  assert.deepEqual(r.pairs.map(([a, b]) => `${a.name}=${b.name}`), ['header=header', 'hero=hero', 'featured=featured', 'footer=footer']);
  assert.deepEqual([r.missing.map((x) => x.name), r.extra.map((x) => x.name)], [['testimonials'], ['announcement-bar']]);
  // Unnamed frames of about the same height still pair up in order.
  assert.equal(alignSections(S(['Frame 1', 300], ['Frame 2', 500]), S(['rich_text', 320], ['grid', 480])).pairs.length, 2);
});

test('design: a design without sections is compared as one page, no invented extra sections', async () => {
  const p = await shot('same', [[80, '#eee', 'Head'], [400, '#ddd', 'Hero'], [300, '#ccc', 'Grid']]);
  const secs = S(['header', 80], ['hero', 400], ['grid', 300]);
  for (const ds of [[], S(['Body', 780])]) assert.deepEqual((await compareMapping(map(), { ...p, sections: ds }, { ...p, sections: secs }, opts)).findings, []);
});

test('design: a section hidden by image masks is "not compared", never a perfect match', async () => {
  const a = await shot('m1', [[600, '#345', 'Summer sale']]);
  const b = await shot('m2', [[600, '#345', '<p align=right>WRONG</p>']]);
  const secs = S(['hero', 600]);
  const r = await compareMapping(map(), { ...a, sections: secs }, { ...b, sections: secs, media: [{ x: 0, y: 0, w: 1000, h: 600 }] }, opts);
  assert.equal(r.sections[0].ratio, null);
  assert.deepEqual(r.findings.map((f) => [f.check, f.category]), [['design-not-compared', 'needs-human']]);
});

test('design: phone and desktop findings of the same page stay apart, height is its own finding', async () => {
  const a = await shot('k1', [[300, '#345', 'AAAA AAAA'], [300, '#fff', 'BBBB BBBB']]);
  const b = await shot('k2', [[380, '#a45', 'CCCC CCCC'], [300, '#000', 'DDDD DDDD']]);
  const run = (id, name) => compareMapping(map(id, name), { ...a, sections: S(['Frame 1', 300], ['Frame 2', 300]) }, { ...b, sections: S(['text_1', 380], ['text_2', 300]) }, opts);
  const all = [...(await run('f01-1', 'Home 1440')).findings, ...(await run('f02-1', 'Home 375')).findings];
  assert.equal(all.filter((f) => f.check === 'design-section').length, 4);
  assert.equal(all.filter((f) => f.check === 'design-height').length, 2);
  assert.equal(mergeFindings(all).length, 6);
  // The re-test of the same frame gives the same keys, so before and after can be matched.
  assert.deepEqual((await run('f01-2', 'Home 1440')).findings.map((f) => f.key), (await run('f01-1', 'Home 1440')).findings.map((f) => f.key));
});

test('design: frame names only count when they clearly name one page', () => {
  const want = { '404 page': 'not_found', 'Page not found': 'not_found', 'Account page': 'account_login', 'Login page': 'account_login', 'Product listing page': 'collection', 'Product page': 'product', PDP: 'product', 'Home - Desktop': 'home', Homepage: 'home', 'Cart page': 'cart', 'Search results': 'search', 'Blog post': 'blog_article', 'All collections': 'list_collections', 'Products page': null, 'Collections page': null, 'About us': null, Contact: null, 'Post-purchase page': null, 'Landing page': null };
  assert.deepEqual(Object.fromEntries(Object.keys(want).map((n) => [n, matchTemplate(n)])), want);
  assert.equal(guessTemplate('Products page'), 'collection');
  assert.equal(guessTemplate('About us'), 'page');
});

test('design spec: other font of the same family name, transparency and wide colours are seen', () => {
  const t = (o) => ({ text: 'Shop now', fontFamily: 'Inter', fontSize: 16, fontWeight: 400, lineHeight: 24, letterSpacing: 0, color: 'rgb(0, 0, 0)', selector: 'a', y: 0, x: 0, ...o });
  const n = (a, b) => specCheck([t(a)], [t(b)]).diffs.length;
  assert.equal(n({ fontFamily: 'Roboto' }, { fontFamily: 'Roboto Condensed' }), 1);
  assert.equal(n({ fontFamily: 'Inter' }, { fontFamily: 'Inter Tight' }), 1);
  assert.equal(n({ fontFamily: 'Poppins' }, { fontFamily: 'Poppins-Regular' }), 0);
  assert.equal(n({ fontFamily: 'Inter' }, { fontFamily: 'Inter Variable' }), 0);
  assert.equal(n({ color: '#000000' }, { color: 'rgba(0, 0, 0, 0.3)' }), 1);
  assert.equal(n({ color: '#000000' }, { color: 'color(srgb 1 0 0)' }), 1);
  assert.equal(n({ color: '#ff0000' }, { color: 'color(srgb 1 0 0)' }), 0);
  assert.equal(n({ color: '#00000080' }, { color: 'rgba(0, 0, 0, 0.5)' }), 0);
});

const phase = (over) => Object.assign(Object.create(designMethods), { design: { index: {}, results: {}, verdicts: {}, ...over } });
const sec = (over) => ({ key: 's01', sName: 'hero', ratio: 0.05, designHeight: 600, storeHeight: 600, ...over });

test('re-test: a design fix counts as fixed only when it was compared again and is right now', () => {
  const out = (kind, before, after, extra = {}) =>
    phase({ index: { k: { mapId: 'f01-1', section: 's01', kind } }, results: { f01: { before: [sec(before)], after: after && [sec(after)], ...extra } } }).designOutcome({ key: 'k' });
  assert.equal(out('pixels', { ratio: 0.2 }, { ratio: 0.04 }).fixed, false, 'better is not fixed');
  assert.equal(out('pixels', { ratio: 0.2 }, { ratio: 0.002 }).fixed, true);
  assert.equal(out('pixels', { ratio: 0.2 }, { ratio: null }).tested, false);
  assert.equal(out('height', { storeHeight: 700, ratio: 0 }, { storeHeight: 700, ratio: 0 }).fixed, false);
  assert.equal(out('height', { storeHeight: 700, ratio: 0 }, { storeHeight: 604, ratio: 0 }).fixed, true);
  assert.equal(out('finding', {}, null).tested, false, 'page could not be captured again');
  assert.equal(out('finding', {}, {}, { keys2: ['k'] }).fixed, false);
  assert.equal(out('finding', {}, {}, { keys2: [] }).fixed, true);
});

test('re-test: what Claude judged in the first run is not listed again as new', () => {
  const p = phase({ verdicts: { 'f01:s01': { verdict: 'match', ratio: 0.05, sName: 'hero' }, 'f01:s02': { verdict: 'content-only', ratio: 0.05, sName: 'grid' }, 'f01:s03': { verdict: 'match', ratio: 0.05, sName: 'faq' } } });
  const index = { a: { mapId: 'f01-2', section: 's01' }, b: { mapId: 'f01-2', section: 's02' }, c: { mapId: 'f01-2', section: 's03' } };
  const all = [sec({ key: 'f01:s01' }), sec({ key: 'f01:s02', sName: 'grid' }), sec({ key: 'f01:s03', sName: 'faq', ratio: 0.4 })];
  const list = ['a', 'b', 'c'].map((key) => ({ key, check: 'design-section', category: 'needs-human', severity: 'medium' }));
  p.applyVerdicts(list, index, all);
  assert.deepEqual(list.map((f) => [f.key, f.category]), [['b', 'content'], ['c', 'needs-human']]);
});

test('design capture: password page and missing design are errors, 100vh designs keep their height', async () => {
  const inner = '<body style="margin:0"><style>.h{height:100vh}</style><div class="h">Hero</div><div style="min-height:50vh">Half</div></body>';
  const srv = http.createServer((req, res) => {
    const p = req.url.split('?')[0];
    if (p === '/locked') return res.writeHead(302, { location: '/password' }).end();
    if (p === '/gone') return res.writeHead(404, { 'content-type': 'text/html' }).end('<h1>Gone</h1>');
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(p === '/frame' ? inner : p === '/viewer' ? '<title>x</title><iframe src="/frame" style="width:1200px;height:900px"></iframe>' : '<h1>Password</h1>');
  });
  await new Promise((r) => srv.listen(0, r));
  const base = `http://localhost:${srv.address().port}`;
  const old = process.env.QA_BASE_URL;
  try {
    await assert.rejects(captureHtmlDesign(`${base}/gone`, { width: 1440, outFile: path.join(dir, 'g.png') }), /404/);
    const v = await captureHtmlDesign(`${base}/viewer`, { width: 1440, outFile: path.join(dir, 'v.png') });
    assert.equal(v.height, 1350);
    process.env.QA_BASE_URL = base;
    const cfg = { slug: 'selftest-none', domain: 'mock.myshopify.com' };
    const cap = (o) => captureStore(cfg, { width: 1440, outFile: path.join(dir, 's.png'), runDir: dir, ...o });
    await assert.rejects(cap({ pagePath: '/locked' }), /password/i);
    await assert.rejects(cap({ pagePath: '/gone' }), /404/);
    await cap({ pagePath: '/gone', template: 'not_found' });
  } finally {
    if (old === undefined) delete process.env.QA_BASE_URL;
    else process.env.QA_BASE_URL = old;
    srv.close();
  }
});
