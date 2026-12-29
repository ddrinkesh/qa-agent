// Self-test for the speed runs: the live page is measured as the live page, the login reaches the
// store only, and a password page is never measured as a store page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { runSpeed } from '../lighthouse.js';
import { authStatePath } from '../lib/state.js';

const DIGEST = 'digest-value-1';
const listen = (fn) => new Promise((r) => { const s = http.createServer(fn).listen(0, () => r(s)); });

test('speed: preview and live are separate visits, login cookie stays with the store', async () => {
  const leaked = [];
  const seen = [];
  const other = await listen((req, res) => {
    if (/digest-value/.test(req.headers.cookie || '')) leaked.push(req.url);
    res.writeHead(200, { 'content-type': 'text/javascript', 'access-control-allow-origin': '*' }).end('');
  });
  const store = await listen((req, res) => {
    const u = new URL(req.url, 'http://x');
    const cookie = req.headers.cookie || '';
    if (u.pathname === '/favicon.ico') return res.writeHead(204).end();
    if (u.pathname !== '/password' && !cookie.includes(DIGEST)) return res.writeHead(302, { location: '/password' }).end();
    const head = { 'content-type': 'text/html' };
    if (u.searchParams.get('preview_theme_id')) head['set-cookie'] = 'preview_theme=1; path=/';
    const preview = u.searchParams.has('preview_theme_id') || cookie.includes('preview_theme=1');
    if (u.pathname === '/') seen.push(`${u.searchParams.has('preview_theme_id') ? 'asked-preview' : 'asked-live'}:${preview ? 'preview' : 'live'}`);
    res.writeHead(200, head).end(`<!doctype html><title>${preview ? 'Preview' : 'Live'}</title><h1>${u.pathname} text</h1><script src="http://127.0.0.1:${other.address().port}/app.js"></script>`);
  });
  const slug = 'selftest-speed';
  const cfg = { slug, domain: 'localhost', preview_theme_id: '123456789', pages: {}, speed: { runs: 1, templates: ['home'], compare_live: true } };
  const old = process.env.QA_BASE_URL;
  process.env.QA_BASE_URL = `http://localhost:${store.address().port}`;
  delete process.env.PSI_API_KEY;
  const state = authStatePath(slug);
  const run = async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-speed-'));
    return runSpeed(cfg, { runDir: dir, devices: ['mobile'] });
  };
  try {
    fs.mkdirSync(path.dirname(state), { recursive: true });
    fs.writeFileSync(state, JSON.stringify({ cookies: [{ name: 'storefront_digest', value: DIGEST, domain: 'localhost', path: '/' }] }));
    const r = await run();
    assert.ok(seen.length >= 2 && seen.every((s) => ['asked-preview:preview', 'asked-live:live'].includes(s)), seen.join(' '));
    assert.deepEqual(leaked, []);
    assert.ok(r.rows[0].preview && !r.rows[0].preview.error, JSON.stringify(r.rows[0]));

    fs.writeFileSync(state, JSON.stringify({ cookies: [] }));
    const locked = await run();
    assert.match(locked.rows[0].preview.error, /password/i);
  } finally {
    fs.rmSync(state, { force: true });
    if (old === undefined) delete process.env.QA_BASE_URL;
    else process.env.QA_BASE_URL = old;
    store.close();
    other.close();
  }
});
