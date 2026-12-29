// Self-tests for the dashboard: fix loop, issue cards, and the review screen in a real browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { Session } from '../dashboard/session.js';

const make = (over) => Object.assign(Object.create(Session.prototype), {
  _chain: Promise.resolve(), previews: {}, abort: new AbortController(), phases: [{ key: 'fix', status: 'pending', progress: 0 }], notes: [], log: [],
  check() {}, say() {}, act() {}, changed() {}, saveNow() {}, restoreClean() {}, ...over,
});

test('fix loop: a used-up Claude limit stops the loop and keeps the open fixes for later', async () => {
  const fixes = ['a', 'b', 'c'].map((key) => ({ key, ids: [key], title: key, status: 'queued' }));
  const s = make({ fixes, generateFix: async (fx) => { if (fx.key === 'b') throw new Error("You've hit your session limit · resets 3pm"); return { status: 'no_change', note: '' }; } });
  await assert.rejects(s.fixLoop(), /usage limit/i);
  assert.deepEqual(fixes.map((f) => f.status), ['no_change', 'queued', 'queued']);
  // Any other error costs one fix, not the rest.
  for (const f of fixes) f.status = 'queued';
  s.generateFix = async (fx) => { if (fx.key === 'b') throw new Error('timeout'); return { status: 'no_change' }; };
  await s.fixLoop();
  assert.deepEqual(fixes.map((f) => f.status), ['no_change', 'failed', 'no_change']);
});

test('issue cards: an unstable finding stays unstable, whatever the AI says', () => {
  const s = make({ clone: '/nonexistent' });
  const issue = (id, over) => ({ id, check: 'P-atc', area: 'functional', source: 'playwright', severity: 'medium', title: id, pages: ['/'], devices: ['mobile-chromium'], ...over });
  const { views, needsHuman } = s.buildViews({ issues: [issue('Q1', { category: 'flaky', certainty: 'unstable' }), issue('Q2', { category: 'needs-human', certainty: 'confirmed', check: 'P-price' })] }, '/nonexistent', { issues: [{ id: 'Q1', category: 'bug', severity: 'critical' }, { id: 'Q2', category: 'bug' }] });
  assert.deepEqual(views.map((v) => [v.id, v.category]).sort(), [['Q1', 'flaky'], ['Q2', 'bug']]);
  assert.deepEqual(needsHuman.map((n) => n.id), ['Q1']);
});

test('review screen: sure bugs and doubts are apart, gaps are shown, choices are remembered', async () => {
  const html = fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'dashboard', 'public', 'index.html'), 'utf8').replace('__QA_SCOPES__', JSON.stringify(['functional', 'design', 'ux', 'a11y', 'seo', 'speed', 'code', 'security']));
  const item = (id, over) => ({ id, kind: 'issue', plain: `Problem ${id}`, title: id, severity: 'high', category: 'bug', area: 'functional', fix_type: 'safe', pages: ['/'], devices: ['mobile-chromium'], ...over });
  let state = {
    id: 'r1', status: 'awaiting_approval', input: {}, phases: [], log: [], previews: {}, fixes: [], files: {},
    counts: { critical: 0, high: 1, medium: 0, low: 0, check: 1 },
    items: [item('A', { certainty: 'confirmed', steps: ['Open the home page', 'Tap <b>Menu</b>'] }), item('B', { category: 'needs-human', certainty: 'once', unsure: true })],
    notes: ['The link you pasted shows theme 123456.'], notTested: [{ test: 'cart opens', reason: 'the store refused the page' }],
  };
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    let started = null;
    await page.route('**/*', (r) => {
      const p = new URL(r.request().url()).pathname;
      const json = (o) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(o) });
      if (p === '/') return r.fulfill({ contentType: 'text/html', body: html });
      if (p === '/api/me') return json({ user: 'Tester', named: true, csrf: 'x', stores: [] });
      if (p === '/api/state') return json(state);
      if (p === '/api/events') return r.fulfill({ contentType: 'text/event-stream', body: `data: ${JSON.stringify(state)}\n\n` });
      if (p === '/api/recent') return json({ projects: [{ id: 'old', store: 'one.myshopify.com', repo: 'https://github.com/a/b', status: 'done', scopes: ['functional', 'speed'], devices: ['desktop'], checkMinutes: 12 }], history: [] });
      if (p === '/api/health') return json({ items: [], ok: true });
      if (p === '/api/start') {
        started = r.request().postDataJSON();
        return json({ ok: true });
      }
      return r.fulfill({ status: 404, body: '{}' });
    });
    await page.goto('http://narad.test/');
    await page.locator('.pcard').first().waitFor();
    assert.deepEqual(await page.locator('.sumtiles b').allTextContents(), ['1', '0', '0', '1']);
    assert.deepEqual(await page.locator('.pcard input[type=checkbox]').evaluateAll((l) => l.map((x) => x.checked)), [true, false], 'a doubtful finding is not switched on by itself');
    const text = await page.locator('#app').innerText();
    for (const t of ['Seen twice', 'Could not be repeated', 'Not checked', 'the store refused the page', 'theme 123456']) assert.ok(text.includes(t), t);
    assert.equal(await page.locator('.pcard ol li').nth(1).textContent(), 'Tap <b>Menu</b>', 'store text is shown as text');
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true });

    state = { status: 'idle' };
    await page.reload();
    await page.locator('[data-again]').click();
    assert.match(await page.locator('.wiz').innerText(), /12 minutes/);
    assert.deepEqual(await page.locator('[data-scope].on').evaluateAll((l) => l.map((x) => x.dataset.scope)), ['functional', 'speed']);
    await page.locator('[data-scope=speed]').click();
    await page.locator('#wStart').click();
    await page.waitForFunction(() => Object.keys(localStorage).some((k) => k.startsWith('narad:')));
    assert.deepEqual(started.scopes, ['functional']);
    await page.reload();
    await page.locator('[data-again]').click();
    assert.deepEqual(await page.locator('[data-scope].on').evaluateAll((l) => l.map((x) => x.dataset.scope)), ['functional'], 'the last choice for this store');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
