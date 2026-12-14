// Shared Playwright fixtures: store context, safety routes, page monitor, finding recorder.
import fs from 'node:fs';
import path from 'node:path';
import { test as base, expect } from '@playwright/test';
import { loadStore, storefrontUrl, ROOT } from '../../scripts/lib/config.js';
import { finding, appendFindings } from '../../scripts/lib/findings.js';

const cfg = loadStore(process.env.QA_STORE, { scopes: ['functional'] });
cfg.preview_theme_id = process.env.QA_THEME_ID || String(cfg.preview_theme_id);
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

// Requests that would place orders, charge cards, send emails or create records.
// Blocked on every store unless it is a dev store (CLAUDE.md hard rule 2).
const DANGEROUS = [
  { method: 'POST', re: /\/contact(\?|#|$)/, why: 'contact/newsletter form submit (sends email / creates customer)' },
  { method: 'POST', re: /\/account(\/register|\/recover|\/addresses)?(\?|$)/, why: 'customer account write' },
  { method: 'POST', re: /\/checkouts?\//, why: 'checkout write' },
  { method: 'POST', re: /\/wallets\//, why: 'wallet payment' },
  { method: 'ANY', re: /(deposit\.shopifycs\.com|checkout\.pci\.shopifyinc\.com|pay\.shopify\.com)/, why: 'payment / card vault' },
  { method: 'POST', re: /\/comments(\?|$)/, why: 'blog comment' },
];

export const test = base.extend({
  qa: async ({}, use, testInfo) => {
    const device = testInfo.project.metadata.device;
    const browser = testInfo.project.metadata.browser;
    const collected = [];
    const qa = {
      cfg,
      device,
      browser,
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
  monitor: [
    async ({ page, qa }, use) => {
      const m = { consoleErrors: [], pageErrors: [], failedResponses: [], requests: [], dialogs: [], blocked: [] };
      if (!qa.isDevStore) {
        await page.route('**/*', (route) => {
          const req = route.request();
          const hit = DANGEROUS.find((d) => (d.method === 'ANY' || d.method === req.method()) && d.re.test(req.url()));
          if (hit) {
            m.blocked.push({ url: req.url().split('?')[0], method: req.method(), why: hit.why });
            return route.abort('blockedbyclient');
          }
          return route.continue();
        });
      }
      page.on('console', (msg) => {
        if (msg.type() === 'error') m.consoleErrors.push({ text: msg.text().slice(0, 500), url: msg.location()?.url });
      });
      page.on('pageerror', (err) => m.pageErrors.push({ text: String(err.message).slice(0, 500), stack: String(err.stack || '').split('\n').slice(0, 3).join(' | ') }));
      page.on('response', (res) => {
        const s = res.status();
        if (s >= 400 && !/favicon|\/monorail|\/\.well-known|\/web-pixels/.test(res.url())) {
          m.failedResponses.push({ status: s, url: res.url().slice(0, 300), type: res.request().resourceType() });
        }
      });
      page.on('request', (req) => m.requests.push({ url: req.url(), type: req.resourceType(), method: req.method(), t: Date.now() }));
      page.on('dialog', async (d) => {
        m.dialogs.push({ type: d.type(), message: d.message().slice(0, 200) });
        await d.dismiss().catch(() => {});
      });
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

/** Save a screenshot into the run dir and return its relative path for findings. */
export async function snap(page, qa, name) {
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
