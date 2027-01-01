// Self-tests for the dashboard: fix loop, issue cards, and the review screen in a real browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from '@playwright/test';
import { Session } from '../dashboard/session.js';
import { ROOT } from '../lib/config.js';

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

test('locked store: the run stops with the reason, and an empty run is listed as not checked', async () => {
  const dir = fs.mkdtempSync(path.join(ROOT, 'results', 'selftest', 'locked-'));
  const error = 'Storefront is password protected but X_PASSWORD is not set in .env';
  fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify({ steps: { playwright: { status: 'error', error } } }));
  const script = `console.log('Run x → ${path.relative(ROOT, dir)}'); process.exitCode = 3`;
  const s = make({ slug: 'selftest', input: {}, cfg: {}, devTheme: { id: '1' }, engineDirs: {}, phases: [{ key: 'scan', status: 'running', progress: 0 }], engineEnv: () => process.env, spawnTracked: () => spawn(process.execPath, ['-e', script]) });
  await assert.rejects(s.runEngine(['functional'], 'scan'), /password protected/);

  s.report1 = { scopes: ['functional'], steps: { playwright: { status: 'ok' } }, playwright: { total: 0 } };
  assert.deepEqual(s.uncheckedSteps(), [{ test: 'Store pages in the browser', reason: 'No browser test ran' }]);
  s.report1.playwright.total = 5;
  assert.deepEqual(s.uncheckedSteps(), []);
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

    // No issues: good news only when everything was checked.
    for (const [notTested, title] of [[[{ test: 'Store pages in the browser', reason: 'No browser test ran' }], 'I couldn’t check everything.'], [[], 'Great news: nothing needs fixing!']]) {
      state = { ...state, id: title, status: 'done', items: [], counts: {}, scores: { functional: 100 }, notTested };
      await page.reload();
      await page.locator('.done-hero').waitFor();
      const shown = await page.locator('#app').innerText();
      assert.ok(shown.includes(title), title);
      assert.equal(shown.includes('No browser test ran'), !!notTested.length, 'what was not checked is named');
      assert.equal(await page.locator('.barrow').count(), notTested.length ? 0 : 1, 'no score for what was not checked');
    }

    state = { status: 'idle' };
    await page.goto('http://narad.test/');
    await page.locator('[data-again]').click();
    assert.match(await page.locator('.wiz').innerText(), /12 minutes/);
    assert.deepEqual(await page.locator('[data-scope].on').evaluateAll((l) => l.map((x) => x.dataset.scope)), ['functional', 'speed']);
    await page.locator('[data-scope=speed]').click();
    await page.locator('#wStart').click();
    await page.waitForFunction(() => Object.keys(localStorage).some((k) => k.startsWith('narad:')));
    assert.deepEqual(started.scopes, ['functional']);
    await page.goto('http://narad.test/#home');
    await page.reload();
    await page.locator('[data-again]').click();
    assert.deepEqual(await page.locator('[data-scope].on').evaluateAll((l) => l.map((x) => x.dataset.scope)), ['functional'], 'the last choice for this store');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test('navigation: Home is always reachable, the open checkup is one click away, one checkup at a time', async () => {
  const html = fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'dashboard', 'public', 'index.html'), 'utf8').replace('__QA_SCOPES__', '["functional","seo"]');
  const base = { id: 'r1', domain: 'one.myshopify.com', input: {}, phases: [], log: [], previews: {}, fixes: [], files: {}, counts: {}, items: [{ id: 'A', kind: 'issue', plain: 'Problem A', title: 'A', severity: 'high', category: 'bug', area: 'functional', fix_type: 'safe', pages: ['/'], devices: [] }], notes: [], notTested: [] };
  let state = { ...base, status: 'awaiting_approval' };
  const posts = [];
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (r) => {
      const p = new URL(r.request().url()).pathname;
      const json = (o) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(o) });
      if (r.request().method() === 'POST') {
        posts.push(p);
        if (p === '/api/skip-fixes') state = { ...state, status: 'done' };
        return json({ ok: true });
      }
      if (p === '/') return r.fulfill({ contentType: 'text/html', body: html });
      if (p === '/api/me') return json({ user: 'Tester', named: true, csrf: 'x', stores: [] });
      if (p === '/api/events') return r.fulfill({ contentType: 'text/event-stream', body: `data: ${JSON.stringify(state)}\n\n` });
      if (p === '/api/recent') return json({ projects: [{ id: 'old', store: 'two.myshopify.com', repo: 'https://github.com/a/b', status: 'done', counts: {}, gaps: 2 }], history: [] });
      if (p === '/api/health') return json({ items: [], ok: true });
      return r.fulfill({ status: 404, body: '{}' });
    });
    const at = (hash) => page.waitForFunction((h) => location.hash === h, hash);
    const shot = (name) => process.env.SHOT_NAV && page.screenshot({ path: path.join(process.env.SHOT_NAV, `nav-${name}.png`), fullPage: true });
    const review = page.locator('.review-head');
    const home = page.locator('#newBtn');
    await page.goto('http://narad.test/');
    await review.waitFor();
    await at('#checkup');
    assert.equal(await page.locator('#tabRun').getAttribute('aria-current'), 'page');
    await shot('review');

    // The logo goes home while the checkup waits; the card and the tab go back.
    await page.locator('#brandBtn').click();
    await home.waitFor();
    await at('#home');
    assert.equal(await page.locator('#tabHome').getAttribute('aria-current'), 'page');
    assert.match(await page.locator('#runCard').innerText(), /one[\s\S]*pick fixes[\s\S]*Back to your review/);
    assert.match(await page.locator('.proj').innerText(), /Not fully checked/);
    await shot('home');
    await page.locator('#runCard a').click();
    await review.waitFor();
    await page.goBack();
    await home.waitFor();
    await page.goForward();
    await review.waitFor();
    await page.locator('#tabHome').click();
    await home.waitFor();
    await page.reload();
    await page.locator('#runCard a').waitFor(); // a reload stays on Home
    await page.locator('#setupBtn').click(); // "Waiting for you to pick fixes" opens exactly that
    await review.waitFor();

    // One checkup at a time: asked first, nothing is ended by itself.
    await page.locator('#tabHome').click();
    await home.click();
    await page.locator('.ask-modal [data-close]').click();
    assert.deepEqual(posts, []);
    assert.equal(await page.locator('#wStore').count(), 0);
    await home.click();
    await page.locator('.ask-modal [data-ok]').click();
    await page.locator('#wStore').waitFor();
    assert.deepEqual(posts, ['/api/skip-fixes']);
    await at('#new');
    await page.goBack();
    await home.waitFor();
    await page.waitForFunction(() => document.querySelector('#tabTxt').textContent === 'Last checkup' && !document.querySelector('#runCard').innerHTML);
    await page.locator('#tabRun').click();
    await page.locator('.done-hero').waitFor();

    // While it runs: Home works, a second one cannot start.
    state = { ...base, status: 'running', progress: 40, phases: [{ key: 'scan', label: 'Check the store', status: 'running', progress: 40 }], items: [] };
    await page.goto('http://narad.test/#home');
    await page.reload();
    await page.locator('#runCard').getByText('40%').waitFor();
    await home.click();
    await page.locator('.ask-modal [data-ok]').click();
    await page.locator('#stopBtn').waitFor();
    assert.deepEqual(posts, ['/api/skip-fixes']);

    // No checkup yet: no empty tab.
    state = { status: 'idle' };
    await page.goto('http://narad.test/#checkup');
    await page.reload();
    await at('#home');
    assert.equal(await page.locator('#tabRun').isVisible(), false);
    await page.setViewportSize({ width: 375, height: 700 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'fits a phone');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test('running screen: updates in place, fits a phone, asks other servers for nothing, holds still on request', async () => {
  const html = fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'dashboard', 'public', 'index.html'), 'utf8').replace('__QA_SCOPES__', '["functional"]');
  const run = (n, at) => ({
    id: 'r1', status: 'running', domain: 'one.myshopify.com', input: { devices: ['mobile'] }, log: [], previews: {}, fixes: [], files: {}, counts: {}, items: [], notes: [], notTested: [], progress: 40,
    phases: [{ key: 'scan', label: 'Check the store', status: 'running', progress: 50, detail: `Browser tests ${n}/20`, started: Date.now() }],
    live: { current: at, feed: [], totals: { critical: 0, high: 0, medium: 0, low: 0 }, pages: ['home', 'product', 'cart'].map((key) => ({ key, label: `<i>${key}</i> page`, status: key === at ? 'checking' : 'waiting' })) },
  });
  const browser = await chromium.launch();
  try {
    for (const [width, reducedMotion] of [[1440, 'no-preference'], [375, 'reduce']]) {
      const page = await browser.newPage({ viewport: { width, height: 800 }, reducedMotion });
      const [errors, outside] = [[], []];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.route('**/*', (r) => {
        const u = new URL(r.request().url());
        const json = (o) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(o) });
        if (u.host !== 'narad.test') outside.push(u.href);
        if (u.pathname === '/') return r.fulfill({ contentType: 'text/html', body: html });
        if (u.pathname === '/api/me') return json({ user: 'Tester', named: true, csrf: 'x', stores: [] });
        if (u.pathname === '/api/events') return r.fulfill({ contentType: 'text/event-stream', body: `data: ${JSON.stringify(run(5, 'home'))}\n\n` });
        if (u.pathname === '/api/recent') return json({ projects: [], history: [] });
        if (u.pathname === '/api/health') return json({ items: [], ok: true });
        return r.fulfill({ status: 404, body: '{}' });
      });
      await page.goto('http://narad.test/');
      await page.locator('.pg.checking').waitFor();
      assert.match(await page.locator('#app').innerText(), /Test 5 of 20[\s\S]*<i>home<\/i> page|<i>home<\/i> page[\s\S]*Test 5 of 20/, 'store text is shown as text');
      assert.equal(await page.locator('.marks i').count(), 20, 'one mark for each test');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
      assert.equal(await page.evaluate(() => fig.raf !== 0), reducedMotion !== 'reduce', 'the drawing moves only for people who want movement');
      assert.ok(await page.evaluate(() => { const c = $('pen'); return c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((v) => v > 0); }), 'the drawing is there either way');
      const kept = await page.evaluate((next) => {
        const [card, mark] = [document.querySelector('.pg'), document.querySelector('.marks i')];
        S = next;
        render();
        return { card: card.isConnected, mark: mark.isConnected, title: document.querySelector('.tour h1').textContent, now: document.querySelectorAll('.pg')[1].classList.contains('checking') };
      }, run(6, 'product'));
      assert.deepEqual(kept, { card: true, mark: true, title: 'Test 6 of 20', now: true });
      if (reducedMotion !== 'reduce') {
        // the eyes follow the pointer, on both sides
        const look = async (x) => { await page.mouse.move(x, 300); await page.waitForTimeout(700); return page.evaluate(() => fig.look[0]); };
        assert.ok((await look(20)) < -0.4 && (await look(width - 20)) > 0.4, 'Narad looks at the pointer');
      }
      assert.deepEqual([errors, outside], [[], []]);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});

test('home screen: pointing at a number shows how that is checked, by mouse, keyboard and touch', async () => {
  const html = fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'dashboard', 'public', 'index.html'), 'utf8').replace('__QA_SCOPES__', '["functional"]');
  const browser = await chromium.launch();
  const open = async (options) => {
    const page = await (await browser.newContext(options)).newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (r) => {
      const p = new URL(r.request().url()).pathname;
      const json = (o) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(o) });
      if (p === '/') return r.fulfill({ contentType: 'text/html', body: html });
      if (p === '/api/me') return json({ user: 'Tester', named: true, csrf: 'x', stores: [] });
      if (p === '/api/events') return r.fulfill({ contentType: 'text/event-stream', body: 'data: {"status":"idle"}\n\n' });
      if (p === '/api/recent') return json({ projects: [], history: [] });
      if (p === '/api/health') return json({ items: [], ok: true });
      return r.fulfill({ status: 404, body: '{}' });
    });
    await page.goto('http://narad.test/');
    await page.waitForFunction(() => fig.hits.filter((h) => h.call).length === 8 && fig.n.every((v, i) => Math.abs(v - fig.goal.n[i]) < 0.01));
    return { page, errors };
  };
  const number = (page, part) => page.evaluate((x) => { const h = fig.hits.find((v) => v.call === x), b = $('pen').getBoundingClientRect(); return [b.left + h.x, b.top + h.y]; }, part);
  const areas = [['body', 'Works properly'], ['head', 'Looks right'], ['veena', 'Easy to use'], ['earL', 'Works for everyone'], ['ball', 'Found on Google'], ['spring', 'Loads fast'], ['cap', 'Code health'], ['base', 'Safety']];
  try {
    for (const reducedMotion of ['no-preference', 'reduce']) {
      const { page, errors } = await open({ viewport: { width: 1440, height: 900 }, reducedMotion });
      const panel = page.locator('#detail'), title = page.locator('#detail .detail-in:not(.old) h3');
      assert.equal(await panel.isVisible(), false);
      for (const [i, [part, name]] of areas.entries()) {
        await page.mouse.move(...(await number(page, part)));
        await page.waitForFunction((t) => document.querySelector('#detail .detail-in:not(.old) h3')?.textContent === t, `${i + 1}${name}`);
        assert.ok((await page.locator('#detail .detail-in:not(.old) li').count()) >= 6, `${name} lists its checks`);
      }
      // it stays while someone reads it, and closes when they leave the drawing
      const box = await panel.boundingBox();
      await page.mouse.move(box.x + 80, box.y + 200);
      await page.waitForTimeout(500);
      assert.equal(await title.innerText(), '8\nSafety');
      await page.mouse.move(200, 300);
      await panel.waitFor({ state: 'hidden' });
      // the keyboard does the same, and Escape closes it
      await page.locator('.home .legend button').first().focus();
      await page.keyboard.press('Tab');
      await panel.waitFor();
      assert.match(await title.innerText(), /Looks right/);
      await page.keyboard.press('Escape');
      await panel.waitFor({ state: 'hidden' });
      // the small drawing comes to rest
      if (reducedMotion !== 'reduce') await page.evaluate(() => { openDetail('cap'); fig.demo.round = 1; fig.demo.q = 99; });
      else await page.evaluate(() => openDetail('cap'));
      await page.waitForFunction(() => fig.demo.done && !fig.raf, null, { timeout: 10000 });
      assert.deepEqual(errors, []);
      await page.close();
    }
    // on a phone there is no room beside the drawing: a dialog
    const { page, errors } = await open({ viewport: { width: 375, height: 800 }, hasTouch: true, isMobile: true });
    await page.locator('.home .legend button').nth(4).tap();
    assert.match(await page.locator('.modal h2').innerText(), /Found on Google/);
    await page.locator('.modal [data-close]').tap();
    await page.locator('.modal').waitFor({ state: 'detached' });
    assert.ok((await page.evaluate(() => document.documentElement.scrollWidth)) <= 375);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test('done screen: a fix without a code change is never shown as solved', async () => {
  const html = fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'dashboard', 'public', 'index.html'), 'utf8').replace('__QA_SCOPES__', '["functional"]');
  const fix = (title, status, outcome) => ({ key: title, ids: [title], title, status, outcome, kind: 'safe', summary: 'Summary', files: [] });
  const base = { id: 'd1', status: 'done', domain: 'one.myshopify.com', input: {}, log: [], phases: [], previews: {}, files: {}, counts: {}, items: [], notes: [], notTested: [], progress: 100 };
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    const open = async (fixes) => {
      await page.unrouteAll();
      await page.route('**/*', (r) => {
        const p = new URL(r.request().url()).pathname;
        const json = (o) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(o) });
        if (p === '/') return r.fulfill({ contentType: 'text/html', body: html });
        if (p === '/api/me') return json({ user: 'Tester', named: true, csrf: 'x', stores: [] });
        if (p === '/api/events') return r.fulfill({ contentType: 'text/event-stream', body: `data: ${JSON.stringify({ ...base, fixes })}\n\n` });
        if (p === '/api/recent') return json({ projects: [], history: [] });
        if (p === '/api/health') return json({ items: [], ok: true });
        return r.fulfill({ status: 404, body: '{}' });
      });
      await page.goto('about:blank');
      await page.goto('http://narad.test/#checkup');
      await page.locator('.done-hero').waitFor();
      return [await page.locator('.done-hero').innerText(), await page.locator('.fixlist').innerText()].map((t) => t.replaceAll('\u00a0', ' '));
    };
    const [some, rows] = await open([fix('A', 'applied', 'fixed'), fix('B', 'no_change', 'no_change'), fix('C', 'applied', 'still_failing')]);
    assert.match(some, /I fixed 1 thing\.[\s\S]*2 of 3 things are not fixed/);
    assert.match(rows, /B\s+Not fixed: I made no change in the code/);
    const [none] = await open([fix('A', 'applied', 'still_failing')]);
    assert.match(none, /I couldn’t fix what you picked/);
    assert.ok(!/All done/.test(none));
  } finally {
    await browser.close();
  }
});

test('a checkup with nothing to fix finishes by itself', async () => {
  const phases = ['setup', 'scan', 'design', 'triage', 'report', 'approval', 'fix', 'retest', 'final'].map((key, i) => ({ key, status: i < 5 ? 'done' : 'pending', progress: 0 }));
  const over = { phases, opened: true, design: { links: [], status: 'none' }, run1: '/nonexistent', report1: {}, views1: [], status: 'running', recordHistory() {}, stopDev: async () => {} };
  const s = make({ ...over, items: [] });
  await s.pipeline();
  assert.equal(s.status, 'done', s.error);
  assert.deepEqual(s.phases.slice(5).map((p) => p.status), ['skipped', 'skipped', 'skipped', 'skipped']);
  const waiting = make({ ...over, phases: phases.map((p, i) => ({ ...p, status: i < 5 ? 'done' : 'pending' })), items: [{ id: 'A' }] });
  await waiting.pipeline();
  assert.equal(waiting.status, 'awaiting_approval', waiting.error);
});
