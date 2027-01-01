#!/usr/bin/env node
// The browser an AI drives to test one special request (scripts/lib/requests.js starts it).
// A small MCP server on stdin/stdout with one browser behind it. What it may do is decided here and in
// tests/support/safety.js, not in the prompt:
// - only pages of this store are opened; a link that leads away is reported, not followed;
// - agentDecision(): no order, payment, login, form or review; on the live site no cart change either;
// - no tool runs code, reads files or shows cookies.
// Every step goes to <run>/raw/requests/<id>.jsonl, blocked and sent writes to <run>/raw/writes.jsonl.
//
//   node scripts/request-browser.js --store <store> --run-dir <dir> --id r1 --devices mobile,desktop
import { withKey } from './lib/store-key.js';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { chromium, devices as PW } from '@playwright/test';
import { parseArgs } from './lib/args.js';
import { loadStore, storefrontUrl, baseUrl } from './lib/config.js';
import { authStatePath } from './lib/state.js';
import { DEVICE_PRESETS, TOUCH_UA } from './lib/devices.js';
import { pageHostOf, writeRecord, appendWrites } from './lib/write-block.js';
import { isBeacon } from './lib/tracking.js';
import { redact } from './lib/redact.js';
import { agentDecision, storeHosts, hostOf, isWrite } from '../tests/support/safety.js';
import { markedShot } from '../tests/support/mark.js';
import { isMain } from './lib/platform.js';

const MAX_STEPS = 80; // one request, not a tour of the store
const MAX_TEXT = 24_000; // characters of a page in one answer
const MAX_CHANGES = 70; // changed lines shown after a click
const noRef = (l) => l.replace(/ \[(ref=\w+|active|cursor=pointer)\]/g, '');
const plain = (t) => String(t).replace(/\u001b\[[0-9;]*m/g, '');
const cut = (l) => (l.length > 240 ? `${l.slice(0, 240)}…` : l);

/** Page path without the preview parameters that only QA adds. */
const shown = (url) => {
  try {
    const u = new URL(url);
    for (const k of ['preview_theme_id', '_ab', '_fd', '_sc', 'pb']) u.searchParams.delete(k);
    return u.pathname + u.search + u.hash;
  } catch {
    return url;
  }
};

export class StoreBrowser {
  constructor({ cfg, runDir, id, devices, hosts = [] }) {
    Object.assign(this, { cfg, runDir, id, devices, live: !cfg.preview_theme_id, steps: 0, shots: 0, lines: [], events: [], typed: false });
    this.hosts = storeHosts(cfg, baseUrl(cfg), hosts);
  }

  ours(url) {
    const h = hostOf(url);
    return this.hosts.has(h) || h.endsWith('.myshopify.com');
  }

  log(row) {
    const file = path.join(this.runDir, 'raw', 'requests', `${this.id}.jsonl`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${redact(JSON.stringify({ t: new Date().toISOString(), ...row }))}\n`);
  }

  event(text) {
    if (this.events.length < 12 && !this.events.includes(text)) this.events.push(text);
  }

  /** A new visitor: empty cart, nothing remembered. */
  async visit(device = this.device || this.devices[0]) {
    if (!this.devices.includes(device)) throw new Error(`Use one of these screens: ${this.devices.join(', ')}`);
    this.browser ||= await chromium.launch();
    await this.context?.close().catch(() => {});
    const state = authStatePath(this.cfg.slug);
    const ua = TOUCH_UA[device]?.chromium;
    const context = await this.browser.newContext({
      ...PW['Desktop Chrome'], ...DEVICE_PRESETS[device], ...(ua ? { userAgent: ua } : {}),
      locale: 'en-US', serviceWorkers: 'block', acceptDownloads: false, ...(fs.existsSync(state) ? { storageState: state } : {}),
    });
    Object.assign(this, { context, device, typed: false, lines: [], events: [], errors: [], failed: [], beacons: new Set(), scripts: new Set() });
    await context.route('**/*', (route) => this.decide(route));
    // Chat apps talk over web sockets: the same rule for typed text.
    await context.routeWebSocket(/.*/, (ws) => {
      const server = ws.connectToServer();
      ws.onMessage((m) => (this.typed ? this.event(`BLOCKED BY QA (not a store problem): message to ${hostOf(ws.url())}`) : server.send(m)));
    });
    context.on('console', (m) => m.type() === 'error' && !/ERR_BLOCKED_BY_CLIENT/.test(m.text()) && this.errors.push(cut(m.text())));
    context.on('weberror', (e) => this.errors.push(cut(String(e.error()?.message || e.error()))));
    context.on('response', (r) => r.status() >= 400 && !isBeacon(r.url()) && this.failed.push(`${r.status()} ${r.url().split('?')[0].slice(0, 160)}`));
    context.on('dialog', (d) => {
      this.event(`The page showed a message box: "${cut(d.message())}" (closed)`);
      d.dismiss().catch(() => {});
    });
    this.page = await context.newPage();
    context.on('page', (p) => this.newTab(p));
    this.log({ visit: device });
  }

  async newTab(p) {
    await p.waitForURL(/^(?!about:blank)/, { timeout: 4000, waitUntil: 'commit' }).catch(() => {});
    const url = this.leaving || p.url();
    this.leaving = null;
    this.event(`A new tab opened: ${this.ours(url) ? `${shown(url)} (open that page to look at it)` : `${url.split('?')[0]} (outside the store, not opened)`}`);
    await p.close().catch(() => {});
  }

  decide(route) {
    const req = route.request();
    const url = req.url();
    const method = req.method();
    let postData = null;
    try {
      postData = req.postData();
    } catch {
      postData = null; // binary body: not a GraphQL mutation
    }
    let nav = false;
    try {
      nav = req.isNavigationRequest() && !req.frame().parentFrame();
    } catch {
      nav = req.isNavigationRequest(); // the first page of a new tab has no frame yet
    }
    if (nav && /^https?:/.test(url) && !this.ours(url)) {
      this.leaving = url;
      this.event(`That leads to ${url.split('?')[0]}, outside the store (not opened).`);
      return route.fulfill({ status: 204 }); // "no content": the browser stays on the page it is on
    }
    if (req.resourceType() === 'script' && !this.ours(url)) this.scripts.add(hostOf(url));
    const d = agentDecision({ url, method, postData, cfg: this.cfg, hosts: this.hosts, pageHost: pageHostOf(req) }, { live: this.live, typed: this.typed });
    if (d.action === 'beacon') {
      this.beacons.add(hostOf(url));
      return route.abort('blockedbyclient');
    }
    if (isWrite(method)) appendWrites(this.runDir, [writeRecord(d, method, url)], { source: `request ${this.id}`, device: this.device });
    if (d.action === 'block') {
      this.event(`BLOCKED BY QA (not a store problem): ${method} ${url.split(/[?#]/)[0].slice(0, 120)}: ${d.why}`);
      return nav ? route.fulfill({ status: 204 }) : route.abort('blockedbyclient');
    }
    return route.continue(withKey(req, this.cfg));
  }

  async settle() {
    await this.page.waitForTimeout(350);
    await this.page.waitForLoadState('domcontentloaded', { timeout: 15_000 }).catch(() => {});
    await this.page.waitForLoadState('networkidle', { timeout: 3500 }).catch(() => {});
    // A redirect can still lead away, or to another theme: neither is what was asked to be tested.
    if (/^https?:/.test(this.page.url()) && !this.ours(this.page.url())) {
      this.event(`That leads to ${this.page.url().split('?')[0]}, outside the store. I went back.`);
      await this.page.goBack({ waitUntil: 'domcontentloaded', timeout: 15_000 }).catch(() => {});
      return;
    }
    if (this.live) return;
    const theme = () => this.page.evaluate(() => window.Shopify?.theme?.id).catch(() => null);
    const wrong = async () => {
      const t = await theme();
      return t && String(t) !== String(this.cfg.preview_theme_id);
    };
    if (!(await wrong())) return;
    await this.page.goto(storefrontUrl(this.cfg, shown(this.page.url())), { waitUntil: 'domcontentloaded' }).catch(() => {});
    if (await wrong()) throw new Error(`The store shows another theme here than theme ${this.cfg.preview_theme_id}. This page cannot be tested.`);
  }

  async snapshot() {
    for (let i = 0; ; i++) {
      try {
        return (await this.page.ariaSnapshot({ mode: 'ai' })).split('\n').map(cut);
      } catch (e) {
        if (i >= 2) throw e;
        await this.page.waitForTimeout(600); // the page was just changing
      }
    }
  }

  head() {
    const events = this.events.splice(0);
    return [`Page: ${shown(this.page.url())} on ${this.device} (${this.page.viewportSize().width}px)`, ...events.map((e) => `! ${e}`)].join('\n');
  }

  /** The page as a list of what is on it. [ref=e12] names a thing for the other tools. */
  async pageText(from = 1) {
    this.lines = await this.snapshot();
    let size = 0;
    const part = [];
    for (const l of this.lines.slice(from - 1)) {
      if ((size += l.length + 1) > MAX_TEXT) break;
      part.push(l);
    }
    const next = from + part.length;
    return `${this.head()}\n<page>\n${part.join('\n')}\n</page>${next <= this.lines.length ? `\nMore: lines ${next} to ${this.lines.length}. Use look with from_line ${next}, or find.` : ''}`;
  }

  /** After a click: only what is new, so the answer stays short. */
  async changes() {
    const before = new Map();
    for (const l of this.lines) before.set(noRef(l), (before.get(noRef(l)) || 0) + 1);
    const now = await this.snapshot();
    const fresh = now.filter((l) => {
      const n = before.get(noRef(l)) || 0;
      if (n) before.set(noRef(l), n - 1);
      return !n;
    });
    const gone = [...before.values()].reduce((a, b) => a + b, 0);
    this.lines = now;
    if (!fresh.length) return `${this.head()}\n${gone ? `Nothing new on the page; ${gone} line(s) disappeared.` : 'Nothing on the page changed.'}`;
    return `${this.head()}\nNew or changed (${gone} line(s) disappeared):\n<page>\n${fresh.slice(0, MAX_CHANGES).join('\n')}\n</page>${fresh.length > MAX_CHANGES ? `\n${fresh.length - MAX_CHANGES} more changed lines: use look.` : ''}`;
  }

  target(ref) {
    if (!this.page) throw new Error('Open a page first.');
    if (!/^(f\d+)?e\d+$/.test(String(ref || ''))) throw new Error('Give the ref of a thing on the page, for example e12. Use look or find to get it.');
    return this.page.locator(`aria-ref=${ref}`);
  }

  async act(fn) {
    if (!this.page) throw new Error('Open a page first.');
    await fn();
    await this.settle();
    return this.changes();
  }

  // ---- tools ----
  async open({ page = '/', screen }) {
    let p = String(page).trim();
    if (/^https?:\/\//i.test(p)) {
      if (!this.ours(p)) throw new Error(`${p} is not a page of this store.`);
      p = shown(p);
    }
    if (!/^\/(?!\/)/.test(p)) throw new Error('Give a path of this store, for example /products/blue-shirt');
    if (!this.page || (screen && screen !== this.device)) await this.visit(screen);
    this.typed = false;
    const res = await this.page.goto(storefrontUrl(this.cfg, p), { waitUntil: 'domcontentloaded', timeout: 45_000 }).catch((e) => {
      throw new Error(/ERR_ABORTED/.test(e.message) && this.events.length ? 'This page was not opened.' : `The page did not open: ${e.message.split('\n')[0]}`);
    });
    if ([429, 430].includes(res?.status())) throw new Error('Shopify refuses this page for now (bot protection). That is not a store problem: answer cannot_check if you cannot go on.');
    await this.settle();
    if (res?.status() >= 400) this.event(`The store answered with error ${res.status()} for this page.`);
    this.opened = shown(this.page.url());
    return this.pageText();
  }
  look({ from_line = 1 }) {
    if (!this.page) throw new Error('Open a page first.');
    return this.pageText(Math.max(1, Number(from_line) || 1));
  }
  async find({ text }) {
    if (!this.page) throw new Error('Open a page first.');
    const q = String(text || '').toLowerCase().trim();
    if (!q) throw new Error('Give the text to find.');
    this.lines = await this.snapshot();
    const hits = this.lines.flatMap((l, i) => (l.toLowerCase().includes(q) ? [i] : []));
    if (!hits.length) return `${this.head()}\n"${text}" is not on this page now. It may be closed, further down in a list that loads later, or on another page.`;
    const rows = new Set(hits.slice(0, 15).flatMap((i) => [i - 2, i - 1, i, i + 1, i + 2]));
    return `${this.head()}\n${hits.length} match(es):\n<page>\n${this.lines.map((l, i) => `${i + 1}: ${l}`).filter((_, i) => rows.has(i)).join('\n')}\n</page>`;
  }
  click({ ref }) {
    return this.act(() => this.target(ref).click({ timeout: 6000 }));
  }
  type({ ref, text, enter = false }) {
    return this.act(async () => {
      const el = this.target(ref);
      const search = await el.evaluate((n) => n.type === 'search' || n.name === 'q' || !!n.closest('[role=search], form[action*="/search"]'), null, { timeout: 6000 });
      if (!search && /[^\d\s.,+-]/.test(String(text))) this.typed = true;
      await el.fill(String(text ?? ''), { timeout: 6000 });
      if (enter) await el.press('Enter');
    });
  }
  choose({ ref, option }) {
    return this.act(() => this.target(ref).selectOption(String(option), { timeout: 6000 }));
  }
  press({ key }) {
    if (!/^(Enter|Escape|Tab|Shift\+Tab|Space|Arrow(Up|Down|Left|Right)|Home|End|PageUp|PageDown)$/.test(String(key))) throw new Error('Use Enter, Escape, Tab, Shift+Tab, Space, ArrowUp, ArrowDown, ArrowLeft, ArrowRight, Home, End, PageUp or PageDown.');
    return this.act(() => this.page.keyboard.press(key));
  }
  hover({ ref }) {
    return this.act(() => this.target(ref).hover({ timeout: 6000 }));
  }
  scroll({ to }) {
    return this.act(() => (/^(f\d+)?e\d+$/.test(String(to)) ? this.target(to).scrollIntoViewIfNeeded({ timeout: 6000 }) : this.page.evaluate((w) => scrollTo({ top: { top: 0, bottom: document.documentElement.scrollHeight, up: scrollY - innerHeight * 0.8, down: scrollY + innerHeight * 0.8 }[w] ?? 0, behavior: 'instant' }), String(to))));
  }
  back() {
    return this.act(() => this.page.goBack({ waitUntil: 'domcontentloaded', timeout: 15_000 }));
  }
  wait({ seconds = 2 }) {
    return this.act(() => this.page.waitForTimeout(Math.min(10, Math.max(0, Number(seconds) || 0)) * 1000));
  }
  /** How one thing looks and where it is: for requests about colour, size, place, links. */
  async details({ ref }) {
    const d = await this.target(ref).evaluate((el) => {
      const c = getComputedStyle(el), r = el.getBoundingClientRect();
      const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      const attr = Object.fromEntries(['href', 'src', 'alt', 'title', 'type', 'name', 'value', 'placeholder', 'aria-label', 'aria-expanded', 'target', 'rel', 'loading', 'disabled'].filter((a) => el.hasAttribute(a)).map((a) => [a, String(el.getAttribute(a)).slice(0, 200)]));
      return {
        tag: el.tagName.toLowerCase(), text: (el.innerText || '').trim().slice(0, 300), attributes: attr,
        box: { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }, on_screen: r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth,
        covered_by: at && at !== el && !el.contains(at) && !at.contains(el) ? `${at.tagName.toLowerCase()}${at.className && typeof at.className === 'string' ? `.${at.className.trim().split(/\s+/)[0]}` : ''}` : null,
        style: Object.fromEntries(['color', 'backgroundColor', 'fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'textTransform', 'textAlign', 'textDecorationLine', 'padding', 'margin', 'border', 'borderRadius', 'display', 'position', 'opacity'].map((k) => [k, c[k]])),
      };
    }, null, { timeout: 6000 });
    return `${this.head()}\n<page>\n${JSON.stringify(d, null, 1)}\n</page>`;
  }
  /** What a shopper does not see: title, description, structured data, scripts, tracking, errors. */
  async page_facts() {
    if (!this.page) throw new Error('Open a page first.');
    const f = await this.page.evaluate(() => {
      const meta = (n) => document.querySelector(`meta[name="${n}"], meta[property="${n}"]`)?.content ?? null;
      const types = [...document.querySelectorAll('script[type="application/ld+json"]')].flatMap((s) => { try { const j = JSON.parse(s.textContent); return (Array.isArray(j) ? j : j['@graph'] || [j]).map((x) => String(x['@type'])); } catch { return ['not readable']; } });
      return { title: document.title, description: meta('description'), robots: meta('robots'), canonical: document.querySelector('link[rel=canonical]')?.href ?? null, social_title: meta('og:title'), social_image: meta('og:image'), language: document.documentElement.lang, h1: [...document.querySelectorAll('h1')].map((h) => h.innerText.trim().slice(0, 120)).slice(0, 5), structured_data: types.slice(0, 20), page_height: document.documentElement.scrollHeight, wider_than_screen: document.documentElement.scrollWidth > innerWidth + 1 };
    });
    return `${this.head()}\n<page>\n${JSON.stringify({ ...f, other_script_hosts: [...this.scripts].slice(0, 30), tracking_wanted_to_send_to: [...this.beacons].slice(0, 20), script_errors: [...new Set(this.errors)].slice(-8), failed_requests: [...new Set(this.failed)].slice(-8) }, null, 1)}\n</page>\nTracking is always stopped by QA. "tracking_wanted_to_send_to" shows which services the page would have reported to.`;
  }
  async cart() {
    if (!this.page) throw new Error('Open a page first.');
    const c = await this.page.evaluate(() => fetch('/cart.js').then((r) => (r.ok ? r.json() : { error: r.status })).catch(() => ({ error: 'not reachable' })));
    const money = (v) => (typeof v === 'number' ? (v / 100).toFixed(2) : v);
    return `${this.head()}\nThe cart as Shopify holds it:\n<page>\n${JSON.stringify(c.error ? c : { items: c.item_count, total: money(c.total_price), currency: c.currency, lines: (c.items || []).slice(0, 20).map((i) => ({ title: i.title, quantity: i.quantity, price: money(i.price), line_total: money(i.line_price), properties: i.properties })) }, null, 1)}\n</page>`;
  }
  async screenshot({ ref, label = '' }) {
    if (!this.page) throw new Error('Open a page first.');
    const marks = ref ? [{ target: this.target(ref), label: String(label).slice(0, 40) }] : [];
    const rel = await markedShot(this.page, { runDir: this.runDir, device: this.device, browser: 'chromium' }, `request-${this.id}-${++this.shots}`, marks, { title: String(label).slice(0, 80) });
    const jpeg = await this.page.screenshot({ type: 'jpeg', quality: 65, scale: 'css' });
    this.shot = rel;
    return { text: `${this.head()}\nSaved as ${path.basename(rel)}`, image: jpeg.toString('base64') };
  }
  async restart({ screen }) {
    await this.visit(screen);
    return `New visitor on ${this.device}: empty cart, nothing remembered. Open a page.`;
  }

  async call(name, args = {}) {
    if (!TOOLS[name]) throw new Error(`No tool ${name}`);
    if (++this.steps > MAX_STEPS) throw new Error('That was the last step for this request. Answer now with what you have seen. What you did not see is "cannot_check".');
    Object.assign(this, { shot: null, opened: null });
    try {
      const r = await this[name](args);
      this.log({ tool: name, args, ok: true, device: this.device, ...(this.opened ? { page: this.opened } : {}), ...(this.shot ? { shot: this.shot } : {}) });
      return typeof r === 'string' ? { text: redact(r) } : { ...r, text: redact(r.text) };
    } catch (e) {
      // Playwright says why a click failed (covered, not visible, gone): that is useful to the tester.
      const why = redact(plain(e.message)).split('\n').map((l) => l.trim().replace(/^- /, '')).filter((l) => l && !/^(Call log|=+)/.test(l));
      const key = why.filter((l) => /intercepts pointer events|not visible|outside of the viewport|not enabled|not stable/i.test(l)).slice(-2);
      const text = [...new Set([why[0], ...key])].map(cut).join('\n');
      this.log({ tool: name, args, ok: false, device: this.device, error: text });
      const events = this.events.splice(0);
      throw new Error([text, ...events.map((x) => `! ${x}`)].join('\n'));
    }
  }

  async close() {
    await this.browser?.close().catch(() => {});
  }
}

const ref = { type: 'string', description: 'The ref of the thing, e.g. e12, from the latest answer' };
const tool = (description, properties = {}, required = []) => ({ description, inputSchema: { type: 'object', properties, required, additionalProperties: false } });
const TOOLS = {
  open: tool('Open a page of the store and see what is on it. Another screen starts as a new visitor.', { page: { type: 'string', description: 'Path, e.g. /collections/all' }, screen: { type: 'string', description: 'mobile, tablet, laptop or desktop' } }, ['page']),
  look: tool('See everything on the page now.', { from_line: { type: 'number' } }),
  find: tool('Find text on the page now, with what is around it.', { text: { type: 'string' } }, ['text']),
  click: tool('Click or tap a thing. Answers with what changed.', { ref }, ['ref']),
  type: tool('Type into a field (replaces what is there).', { ref, text: { type: 'string' }, enter: { type: 'boolean', description: 'Press Enter after it' } }, ['ref', 'text']),
  choose: tool('Choose an option of a dropdown (select).', { ref, option: { type: 'string', description: 'Its text or value' } }, ['ref', 'option']),
  press: tool('Press a key, e.g. Escape or Tab.', { key: { type: 'string' } }, ['key']),
  hover: tool('Point at a thing without clicking.', { ref }, ['ref']),
  scroll: tool('Scroll to top, bottom, up, down, or to a ref.', { to: { type: 'string' } }, ['to']),
  back: tool('Go back one page.'),
  wait: tool('Wait up to 10 seconds, e.g. for a pop-up.', { seconds: { type: 'number' } }),
  details: tool('How one thing looks: colour, font, size, place, link address, and if something covers it.', { ref }, ['ref']),
  page_facts: tool('What shoppers do not see: page title, Google description, structured data, tracking, script errors.'),
  cart: tool('What is in the cart, as Shopify holds it.'),
  screenshot: tool('Take a screenshot and see it. With ref, that thing is marked on the saved picture.', { ref, label: { type: 'string', description: 'A few words for the mark' } }),
  restart: tool('Start again as a new visitor with an empty cart. Use it to repeat a problem.', { screen: { type: 'string' } }),
};

/** MCP over stdio: one JSON message per line, one call at a time (there is one browser). */
function serve(browser) {
  const send = (o) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...o })}\n`);
  let queue = Promise.resolve();
  const handle = async ({ id, method, params }) => {
    if (id === undefined) return; // a notification
    if (method === 'initialize') return send({ id, result: { protocolVersion: params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'store', version: '1.0.0' } } });
    if (method === 'tools/list') return send({ id, result: { tools: Object.entries(TOOLS).map(([name, t]) => ({ name, ...t })) } });
    if (method === 'ping') return send({ id, result: {} });
    if (method !== 'tools/call') return send({ id, error: { code: -32601, message: `Unknown method ${method}` } });
    try {
      const r = await browser.call(params?.name, params?.arguments || {});
      send({ id, result: { content: [{ type: 'text', text: r.text }, ...(r.image ? [{ type: 'image', data: r.image, mimeType: 'image/jpeg' }] : [])] } });
    } catch (e) {
      send({ id, result: { isError: true, content: [{ type: 'text', text: redact(e.message) }] } });
    }
  };
  const lines = readline.createInterface({ input: process.stdin });
  lines.on('line', (l) => {
    let m;
    try {
      m = JSON.parse(l);
    } catch {
      return;
    }
    queue = queue.then(() => handle(m)).catch(() => {});
  });
  const end = () => browser.close().finally(() => process.exit(0));
  lines.on('close', end); // Claude finished or was stopped
  for (const s of ['SIGTERM', 'SIGINT']) process.on(s, end);
}

if (isMain(import.meta.url)) {
  const a = parseArgs(process.argv.slice(2));
  const cfg = loadStore(a.store, { scopes: ['functional'] });
  let hosts = [];
  try {
    hosts = JSON.parse(fs.readFileSync(path.join(a['run-dir'], 'urls.json'), 'utf8')).store_hosts || [];
  } catch {
    /* the hosts of the store file are enough */
  }
  serve(new StoreBrowser({ cfg, runDir: path.resolve(a['run-dir']), id: a.id, devices: String(a.devices).split(',').filter((d) => DEVICE_PRESETS[d]), hosts }));
}
