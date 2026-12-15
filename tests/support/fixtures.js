// Shared Playwright fixtures: store context, safety routes, page monitor, finding recorder.
import fs from 'node:fs';
import path from 'node:path';
import { test as base, expect } from '@playwright/test';
import { loadStore, storefrontUrl, baseUrl, ROOT } from '../../scripts/lib/config.js';
import { finding, appendFindings } from '../../scripts/lib/findings.js';
import { isBeacon } from '../../scripts/lib/tracking.js';
import { safetyDecision, storeHosts } from './safety.js';
import { markedShot } from './mark.js';

const cfg = loadStore(process.env.QA_STORE, { scopes: ['functional'] });
cfg.preview_theme_id = process.env.QA_THEME_ID || (cfg.preview_theme_id ? String(cfg.preview_theme_id) : '');
// 'live' = read-only audit of the live theme (storefront mode, audit_live: true)
const TARGET = process.env.QA_TARGET || (cfg.preview_theme_id ? 'preview' : 'live');
const RUN_DIR = process.env.QA_RUN_DIR;

function loadSelectors() {
  const read = (f) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {});
  const dir = path.join(ROOT, 'tests', 'selectors');
  const merged = { ...read(path.join(dir, 'base.json')) };
  const theme = cfg.theme_type === 'custom' ? null : read(path.join(dir, `${cfg.theme_type}.json`));
  const custom = read(path.join(dir, `custom-${cfg.slug}.json`));
  // Theme-specific selectors first, generic fallbacks after.
  for (const src of [theme, custom]) {
    if (!src) continue;
    for (const [k, v] of Object.entries(src)) if (!k.startsWith('_')) merged[k] = merged[k] ? `${v}, ${merged[k]}` : v;
  }
  return merged;
}
const SELECTORS = loadSelectors();

let URLS = null;
function urls() {
  if (!URLS) URLS = JSON.parse(fs.readFileSync(path.join(RUN_DIR, 'urls.json'), 'utf8'));
  return URLS;
}

// The DANGEROUS list and the write allowlist live in ./safety.js (offline-testable).
const HOSTS = storeHosts(cfg, baseUrl(cfg));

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
      get searchHit() {
        return urls().search_hit;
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
        collected.push(finding({ source: 'playwright', device: `${device}-${browser}`, ...f }));
      },
    };
    await use(qa);
    if (collected.length) {
      const file = path.join(RUN_DIR, 'raw', 'findings', `pw-${testInfo.workerIndex}-${process.pid}.jsonl`);
      appendFindings(file, collected.map((f) => ({ ...f, test: testInfo.titlePath.slice(1).join(' › '), retry: testInfo.retry })));
    }
  },

  // Auto fixture: safety routes + monitor on every page.
  // Context-level, so pop-ups and new tabs are covered too (service workers are blocked in
  // playwright.config.js, so their requests cannot bypass the route).
  monitor: [
    async ({ context, page, qa }, use) => {
      const m = { consoleErrors: [], pageErrors: [], failedResponses: [], requests: [], dialogs: [], blocked: [], beacons: [] };
      await context.route('**/*', (route) => {
        const req = route.request();
        const url = req.url();
        let postData = null;
        try {
          postData = req.postData();
        } catch {
          postData = null; // binary body: not a GraphQL mutation
        }
        const d = safetyDecision({ url, method: req.method(), postData, cfg: qa.cfg, isDevStore: qa.isDevStore, hosts: HOSTS });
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
        return route.continue();
      });
      context.on('console', (msg) => {
        if (msg.type() === 'error') m.consoleErrors.push({ text: msg.text().slice(0, 500), url: msg.location()?.url });
      });
      context.on('weberror', (we) => {
        const err = we.error();
        m.pageErrors.push({ text: String(err?.message ?? err).slice(0, 500), stack: String(err?.stack || '').split('\n').slice(0, 3).join(' | ') });
      });
      context.on('response', (res) => {
        const s = res.status();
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
    },
    { auto: true },
  ],
});

export { expect };

/** Navigate to a template key from urls.json (preview theme). Skips the test if the store has no such page. */
export async function gotoTemplate(page, qa, key, { waitUntil = 'load' } = {}) {
  const p = qa.templates[key];
  test.skip(!p, `No URL for template "${key}" (set pages.${key} in the store config)`);
  const res = await page.goto(qa.url(p), { waitUntil });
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
  for (let i = 0; i < n; i++) if (await loc.nth(i).isVisible()) return loc.nth(i);
  return null;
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

export async function cartJson(page) {
  const r = await page.request.get('/cart.js');
  return r.ok() ? r.json() : null;
}

export async function clearCart(page) {
  await page.request.post('/cart/clear.js').catch(() => {});
}

/** First available variant of a product handle via /products/<handle>.js */
export async function productJson(page, productPath) {
  const r = await page.request.get(`${productPath.split('?')[0]}.js`);
  return r.ok() ? r.json() : null;
}

export const isThirdParty = (url, cfg) => {
  try {
    const h = new URL(url).hostname;
    return !(h === cfg.domain || h === cfg.public_domain || h.endsWith('.shopify.com') || h.endsWith('shopifycdn.com') || h === 'cdn.shopify.com');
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
