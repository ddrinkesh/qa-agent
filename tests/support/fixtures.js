// Shared Playwright fixtures: store context, safety routes, page monitor, finding recorder.
import { wantsPage } from '../../scripts/lib/pages.js';
import { withKey } from '../../scripts/lib/store-key.js';
import fs from 'node:fs';
import path from 'node:path';
import { test as base, expect } from '@playwright/test';
import { loadStore, storefrontUrl, baseUrl, ROOT } from '../../scripts/lib/config.js';
import { finding, appendFindings, needsRepeat, REPEAT_MARK } from '../../scripts/lib/findings.js';
import { isBeacon } from '../../scripts/lib/tracking.js';
import { pageHostOf, writeRecord, appendWrites } from '../../scripts/lib/write-block.js';
import { browserFetch, isRefusal, REFUSED, REFUSED_LIMIT } from '../../scripts/lib/store-fetch.js';
import { safetyDecision, storeHosts, hostOf, isWrite } from './safety.js';
import { markedShot } from './mark.js';

const cfg = loadStore(process.env.QA_STORE, { scopes: ['functional'] });
cfg.preview_theme_id = process.env.QA_THEME_ID || (cfg.preview_theme_id ? String(cfg.preview_theme_id) : '');
// 'live' = read-only audit of the live theme (storefront mode, audit_live: true)
const TARGET = process.env.QA_TARGET || (cfg.preview_theme_id ? 'preview' : 'live');
const RUN_DIR = process.env.QA_RUN_DIR;

// {header} in a selector file: whatever this theme uses as its header. Themes built on
// custom elements (<site-header>) have no <header> tag; Shopify wraps the section either way.
const HEADER = ":is(header, [role='banner'], site-header, header-component, sticky-header, .shopify-section-group-header-group, .shopify-section-header, #shopify-section-header, [id^='shopify-section'][id$='__header'])";

function loadSelectors() {
  const read = (f) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {});
  const dir = path.join(ROOT, 'tests', 'selectors');
  const merged = { ...read(path.join(dir, 'base.json')) };
  const themeType = process.env.QA_SELECTORS || cfg.theme_type; // QA_SELECTORS: self-test only
  const theme = themeType === 'custom' ? null : read(path.join(dir, `${themeType}.json`));
  const custom = read(path.join(dir, `custom-${cfg.slug}.json`));
  // Theme-specific selectors first, generic fallbacks after.
  for (const src of [theme, custom]) {
    if (!src) continue;
    for (const [k, v] of Object.entries(src)) if (!k.startsWith('_')) merged[k] = merged[k] ? `${v}, ${merged[k]}` : v;
  }
  for (const k of Object.keys(merged)) merged[k] = String(merged[k]).replaceAll('{header}', HEADER);
  return merged;
}
const SELECTORS = loadSelectors();

// Checks the user selected (run-qa.js). Empty = all: single tests started by hand.
const RUN_SCOPES = (process.env.QA_SCOPES || '').split(',').filter(Boolean);

let URLS = null;
function urls() {
  if (!URLS) URLS = JSON.parse(fs.readFileSync(path.join(RUN_DIR, 'urls.json'), 'utf8'));
  return URLS;
}

// The DANGEROUS list and the write allowlist live in ./safety.js (offline-testable).
let HOSTS = null;
function storeHostSet() {
  if (!HOSTS) HOSTS = storeHosts(cfg, baseUrl(cfg), urls().store_hosts);
  return HOSTS;
}


/**
 * Write down that something could not be checked because the store refused the request.
 * This is about QA, not about the store: it never becomes a finding.
 */
export function noteNotTested(reason, { stopped = false, kind } = {}) {
  const info = base.info();
  const line = { test: info.titlePath.slice(1).join(' › '), device: info.project.name, tags: info.tags, retry: info.retry, reason, stopped, ...(kind ? { kind } : {}) };
  fs.mkdirSync(path.join(RUN_DIR, 'raw'), { recursive: true });
  fs.appendFileSync(path.join(RUN_DIR, 'raw', 'not-tested.jsonl'), JSON.stringify(line) + '\n');
}

/** Same, and end the test as skipped (not passed, not failed). */
export function stopNotTested(what) {
  const reason = `${what}: ${REFUSED}`;
  noteNotTested(reason, { stopped: true });
  try {
    base.skip(true, `Not tested. ${reason}`);
  } catch (e) {
    e.qaNotTested = true; // lets the shopper walk tell this from a failed step
    throw e;
  }
}

// Pages refused after every retry, over all workers of this run. Past the limit the store is refusing
// QA as a whole: the rest of the run stops asking, because more requests only make the refusal longer.
const REFUSED_PAGES = path.join(RUN_DIR || '.', 'raw', 'refused-pages.txt');
const storeRefusesAll = () => fs.existsSync(REFUSED_PAGES) && fs.readFileSync(REFUSED_PAGES, 'utf8').split('\n').filter(Boolean).length >= REFUSED_LIMIT;

// Refused answers the tested page itself got (documents, cart, product and search data), per context.
const refusals = new WeakMap();
const REFUSAL_PATHS = /\/(cart|products|search)(\/|\.|\?|$)/;
export const refusalCount = (page) => refusals.get(page.context())?.length || 0;
/** Stop when the page was refused since `before`: a step that failed then proves nothing. */
export function stopIfRefused(page, before, what) {
  const list = refusals.get(page.context()) || [];
  if (list.length > before) stopNotTested(`${what} (${list[before]})`);
}

export const test = base.extend({
  qa: async ({}, use, testInfo) => {
    const device = testInfo.project.metadata.device;
    const browser = testInfo.project.metadata.browser;
    const collected = [];
    const qa = {
      cfg,
      device,
      browser,
      // Largest selected device (desktop, else laptop, tablet, mobile): runs the one-device checks.
      // Older configs without the flag: desktop only, as before.
      isPrimary: testInfo.project.metadata.primary ?? device === 'desktop',
      runDir: RUN_DIR,
      get templates() {
        return urls().templates;
      },
      /** Is this page part of the checkup? ("On which pages?") For tests that loop over pages. */
      wants: (key) => wantsPage(key, process.env.QA_PAGES),
      get searchHit() {
        return urls().search_hit;
      },
      /** Hosts this store really renders on (found at login). */
      get storeHosts() {
        return urls().store_hosts || [];
      },
      sel: (key) => {
        if (!SELECTORS[key]) throw new Error(`Unknown selector key "${key}"`);
        return SELECTORS[key];
      },
      url: (p) => storefrontUrl(cfg, p),
      isDevStore: cfg.dev_store === true,
      target: TARGET,
      isLiveAudit: TARGET === 'live',
      /** Record a finding (hint severity/category; Claude triage confirms). */
      record: (f) => {
        const x = finding({ source: 'playwright', device: `${device}-${browser}`, ...f });
        if (!RUN_SCOPES.length || RUN_SCOPES.includes(x.area)) collected.push(x);
      },
      /** A control Narad could not find: maybe missing, maybe only unusual. A question, not a store bug. */
      notFound: (what, f) => qa.record({ severity: 'medium', area: 'functional', ...f, category: 'needs-human', certainty: 'not-found', title: `Narad could not find ${what}`, fix: f.fix || 'Look at the page by hand. If it is there, add its selector to tests/selectors/custom-<store>.json.' }),
    };
    await use(qa);
    if (collected.length) {
      const file = path.join(RUN_DIR, 'raw', 'findings', `pw-${testInfo.workerIndex}-${process.pid}.jsonl`);
      appendFindings(file, collected.map((f) => ({ ...f, test: testInfo.titlePath.slice(1).join(' › '), retry: testInfo.retry })));
    }
    // Repeat check: the test passed but noted something. Ending this try makes Playwright run it
    // once more in a fresh browser; build-report.js then compares both tries.
    const again = collected.filter(needsRepeat);
    if (again.length && testInfo.retry === 0 && testInfo.project.retries > 0 && testInfo.status === 'passed' && !testInfo.errors.length) {
      throw new Error(`${REPEAT_MARK} ${again.length} finding(s) to look at again: ${[...new Set(again.map((f) => f.check))].join(', ')}`);
    }
  },

  // Auto fixture: safety routes + monitor on every page.
  // Context-level, so pop-ups and new tabs are covered too (service workers are blocked in
  // playwright.config.js, so their requests cannot bypass the route).
  monitor: [
    async ({ context, page, qa }, use, testInfo) => {
      if (storeRefusesAll()) stopNotTested(`Stopped after ${REFUSED_LIMIT} refused pages`);
      const m = { consoleErrors: [], pageErrors: [], failedResponses: [], requests: [], dialogs: [], blocked: [], beacons: [] };
      const hosts = storeHostSet();
      const writes = []; // every non-read request, blocked or not: proof of what QA sent
      await context.route('**/*', (route) => {
        const req = route.request();
        const url = req.url();
        let postData = null;
        try {
          postData = req.postData();
        } catch {
          postData = null; // binary body: not a GraphQL mutation
        }
        const d = safetyDecision({ url, method: req.method(), postData, cfg: qa.cfg, isDevStore: qa.isDevStore, hosts, pageHost: pageHostOf(req) });
        if (d.action !== 'beacon' && isWrite(req.method())) writes.push(writeRecord(d, req.method(), url));
        // Analytics beacons: always aborted so QA traffic never reaches client analytics.
        // The 'request' event still fires, so analytics checks can count what would be sent.
        if (d.action === 'beacon') {
          m.beacons.push(url.split('?')[0].slice(0, 200));
          return route.abort('blockedbyclient');
        }
        if (d.action === 'block') {
          m.blocked.push({ url: url.split('?')[0], method: req.method(), why: d.why });
          return route.abort('blockedbyclient');
        }
        return route.continue(withKey(req, qa.cfg));
      });
      context.on('console', (msg) => {
        if (/status of 4(29|30)\b/.test(msg.text()) && storeHostSet().has(hostOf(msg.location()?.url || ''))) return; // refused, see 'response' below
        if (msg.type() === 'error') m.consoleErrors.push({ text: msg.text().slice(0, 500), url: msg.location()?.url });
      });
      context.on('weberror', (we) => {
        const err = we.error();
        m.pageErrors.push({ text: String(err?.message ?? err).slice(0, 500), stack: String(err?.stack || '').split('\n').slice(0, 3).join(' | ') });
      });
      context.on('response', (res) => {
        const s = res.status();
        // Refused by bot protection: not a broken request of this store.
        if (isRefusal(s, res.headers()['cf-mitigated']) && storeHostSet().has(hostOf(res.url()))) {
          const p = new URL(res.url()).pathname;
          if (res.request().isNavigationRequest() || REFUSAL_PATHS.test(p)) refusals.set(context, [...(refusals.get(context) || []), p]);
          return;
        }
        if (s >= 400 && !isBeacon(res.url()) && !/favicon|\/monorail|\/\.well-known|\/web-pixels/.test(res.url())) {
          m.failedResponses.push({ status: s, url: res.url().slice(0, 300), type: res.request().resourceType() });
        }
      });
      context.on('request', (req) => m.requests.push({ url: req.url(), type: req.resourceType(), method: req.method(), t: Date.now() }));
      context.on('dialog', async (d) => {
        m.dialogs.push({ type: d.type(), message: d.message().slice(0, 200) });
        await d.dismiss().catch(() => {});
      });
      void page; // page depends on context: listeners are in place before the first navigation
      await use(m);
      appendWrites(RUN_DIR, writes, { device: qa.device, test: testInfo.titlePath.slice(1).join(' › ') });
    },
    { auto: true },
  ],
});

export { expect };

/** page.goto, repeated when the page reloads itself at that moment (cart after a change): that stops our navigation. */
async function openPage(page, url, opts) {
  for (let i = 0; ; i++) {
    try {
      return await page.goto(url, opts);
    } catch (e) {
      if (i >= 3 || !/interrupted by another navigation|net::ERR_ABORTED/.test(e.message)) throw e;
      await page.waitForTimeout(500);
    }
  }
}

/** page.goto that waits and tries again when the store refuses the page. Still refused = not tested. */
export async function gotoStore(page, url, opts = {}) {
  for (const wait of [2000, 5000, 0]) {
    const res = await openPage(page, url, opts);
    if (!res || !isRefusal(res.status(), res.headers()['cf-mitigated'])) return res;
    if (wait) await page.waitForTimeout(wait);
  }
  fs.appendFileSync(REFUSED_PAGES, `${new URL(url).pathname}\n`);
  return stopNotTested(`Page ${new URL(url).pathname}`);
}

/** Navigate to a template key from urls.json (preview theme). Skips the test if the store has no such page. */
export async function gotoTemplate(page, qa, key, { waitUntil = 'load' } = {}) {
  const p = qa.templates[key];
  if (!p && urls().refused?.length) stopNotTested(`No ${key} page found, ${urls().refused[0]}`);
  test.skip(!p, `No URL for template "${key}" (set pages.${key} in the store config)`);
  const res = await gotoStore(page, qa.url(p), { waitUntil });
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
  return { res, path: p };
}

/** First visible element for a selector list, or null. */
export async function firstVisible(page, selector, { timeout = 3000 } = {}) {
  const loc = page.locator(selector);
  try {
    await loc.first().waitFor({ state: 'attached', timeout });
  } catch {
    return null;
  }
  const n = Math.min(await loc.count(), 20);
  for (let i = 0; i < n; i++) if ((await loc.nth(i).isVisible()) && (await onScreen(page, loc.nth(i)))) return loc.nth(i);
  return null;
}

/** False for a closed drawer parked beside the screen: "visible" for the browser, not for a shopper. */
async function onScreen(page, loc) {
  const b = await loc.boundingBox().catch(() => null);
  const w = page.viewportSize()?.width;
  return !b || !w || (b.x < w - 1 && b.x + b.width > 1);
}

/**
 * Tap the menu button and return the menu that opened (Locator), or null.
 * Works without knowing the theme: aria-controls, known menu names, else whatever links appeared.
 */
export async function openMenu(page, qa, toggle, tap = () => toggle.click()) {
  const controls = await toggle.getAttribute('aria-controls').catch(() => null);
  const look = (opts) =>
    page.evaluate(({ controls, sel, first }) => {
      const shown = (el) => {
        const r = el.getBoundingClientRect();
        return r.width > 4 && r.height > 4 && r.right > 8 && r.left < innerWidth - 8 && r.bottom > 0 && r.top < innerHeight && el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
      };
      const items = (root) => [...root.querySelectorAll('a[href], button, summary')].filter(shown);
      if (first) {
        for (const el of items(document)) el.setAttribute('data-qa-seen', '1');
        return false;
      }
      const fresh = (root) => items(root).filter((el) => !el.hasAttribute('data-qa-seen'));
      const known = [...(controls || '').split(/\s+/).map((id) => id && document.getElementById(id)), ...document.querySelectorAll(sel), ...document.querySelectorAll('details[open] > :not(summary), dialog[open], [aria-modal="true"]')].filter(Boolean);
      let menu = known.find((el) => shown(el) && fresh(el).length);
      if (!menu) {
        const links = fresh(document).filter((el) => el.tagName === 'A');
        if (links.length > 1) {
          menu = links[0].parentElement;
          while (menu.parentElement !== document.body && !links.every((l) => menu.contains(l))) menu = menu.parentElement;
        }
      }
      if (!menu) return false;
      document.querySelectorAll('[data-qa-menu]').forEach((el) => el.removeAttribute('data-qa-menu'));
      menu.setAttribute('data-qa-menu', '1');
      return true;
    }, { controls, sel: qa.sel('menu_drawer'), ...opts }).catch(() => false);
  await look({ first: true });
  await tap();
  return (await pollUntil(() => look({}), { timeout: 4000 })) ? page.locator('[data-qa-menu]').first() : null;
}

/**
 * Save a screenshot into the run dir and return its relative path for findings.
 * With marks ([{ target, label }]) the broken part gets a red box, a label and a close-up.
 */
export async function snap(page, qa, name, marks, opts) {
  if (marks?.length) return markedShot(page, qa, name, marks, opts);
  const rel = path.join('screenshots', `${name}-${qa.device}-${qa.browser}.png`.replace(/[^\w.-]+/g, '_'));
  await page.screenshot({ path: path.join(qa.runDir, rel), fullPage: false }).catch(() => {});
  return rel;
}

/**
 * Request store data the way the tested page would (same browser session, same cart).
 * Links to other sites are requested directly.
 */
export async function storeFetch(page, target, opts = {}) {
  const here = hostOf(page.url());
  const origin = here && storeHostSet().has(here) ? new URL(page.url()).origin : urls().store_origin || baseUrl(cfg);
  const u = new URL(target, origin);
  if (u.origin !== origin && !storeHostSet().has(u.hostname)) {
    const r = await page.request.get(u.href, { maxRedirects: 5 }).catch(() => null);
    const status = r?.status() ?? 0;
    return { status, ok: !!r?.ok(), refused: isRefusal(status, r?.headers()['cf-mitigated']), type: '', text: '' };
  }
  return browserFetch(page.context(), origin, u.pathname + u.search, opts);
}

/** The cart as Shopify holds it. Refused = the test stops as "not tested"; never read as an empty cart. */
export async function cartJson(page) {
  const r = await storeFetch(page, '/cart.js');
  if (r.refused) stopNotTested('Cart contents /cart.js');
  return r.ok ? JSON.parse(r.text) : null;
}

/** Best effort: every test has its own cart, so a refused clear cannot change a result. */
export async function clearCart(page) {
  await storeFetch(page, '/cart/clear.js', { method: 'POST', body: false, waits: [] });
}

/** Product data via /products/<handle>.js (null when the store has no such product). */
export async function productJson(page, productPath) {
  const r = await storeFetch(page, `${productPath.split('?')[0]}.js`);
  if (r.refused) stopNotTested(`Product data ${productPath.split('?')[0]}.js`);
  return r.ok ? JSON.parse(r.text) : null;
}

/** Status of each link: [{ href, status }] for the broken ones. Stops at the first refusal. */
export async function brokenLinks(page, hrefs, what, { pause = 0 } = {}) {
  const broken = [];
  for (const [i, href] of hrefs.entries()) {
    const r = await storeFetch(page, href.split('#')[0], { body: false });
    if (r.refused) {
      noteNotTested(`${what}: ${hrefs.length - i} of ${hrefs.length} links not checked. ${REFUSED}`);
      break;
    }
    if (!r.status || r.status >= 400) broken.push({ href, status: r.status || 'no response' });
    if (pause) await page.waitForTimeout(pause);
  }
  return broken;
}

export const isThirdParty = (url, cfg) => {
  try {
    const h = new URL(url).hostname;
    return !(storeHostSet().has(h) || h === cfg.domain || h === cfg.public_domain || h.endsWith('.shopify.com') || h.endsWith('shopifycdn.com') || h === 'cdn.shopify.com');
  } catch {
    return false;
  }
};

// Storefront password cookie saved by global setup. Clearing it lands every page on /password.
const AUTH_COOKIES = ['storefront_digest'];
/** Clear cookies like a first visit, but keep the storefront password session. */
export async function clearCookiesKeepAuth(context) {
  const keep = AUTH_COOKIES.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  await context.clearCookies({ name: new RegExp(`^(?!(${keep})$)`) });
}

/** True when the page is the cart page (optionally market-prefixed), not a URL that only contains "/cart". */
export function isCartPage(page) {
  try {
    return /^(\/[a-z]{2}(-[a-z]{2,4})?)?\/cart\/?$/i.test(new URL(page.url()).pathname);
  } catch {
    return false;
  }
}

/** Poll fn() until it returns truthy or the timeout ends. Returns the last value. */
export async function pollUntil(fn, { timeout = 5000, interval = 250 } = {}) {
  const end = Date.now() + timeout;
  for (;;) {
    const v = await fn();
    if (v || Date.now() >= end) return v;
    await new Promise((r) => setTimeout(r, interval));
  }
}
