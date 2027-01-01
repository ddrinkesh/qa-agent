// Safety net decision for every browser request (CLAUDE.md hard rules 2 and 3).
// Pure function, no Playwright import, so scripts/test can check it offline.
import { isBeacon } from '../../scripts/lib/tracking.js';

// Requests that would place orders, charge cards, send emails or create records.
// Blocked on every store unless it is a dev store (CLAUDE.md hard rule 2).
// 'WRITE' = any method except GET/HEAD/OPTIONS.
export const DANGEROUS = [
  { method: 'POST', re: /\/contact(\?|#|$)/, why: 'contact/newsletter form submit (sends email / creates customer)' },
  // /account, /account/login, /account/register, /account/recover, /account/addresses, /account/addresses/<id>
  { method: 'POST', re: /\/account(\/(login|register|recover|reset|activate)(\/[^?#]*)?|\/addresses(\/\d+)?)?\/?(\?|#|$)/, why: 'customer account write / login' },
  { method: 'POST', re: /\/checkouts?\//, why: 'checkout write' },
  { method: 'POST', re: /\/wallets\//, why: 'wallet payment' },
  { method: 'ANY', re: /(deposit\.shopifycs\.com|checkout\.pci\.shopifyinc\.com|pay\.shopify\.com)/, why: 'payment / card vault' },
  { method: 'POST', re: /\/comments(\?|$)/, why: 'blog comment' },
  // Third-party email / SMS signup and review apps: a submit sends real emails or publishes a review.
  { method: 'WRITE', re: /^https?:\/\/(a\.klaviyo\.com|manage\.kmail-lists\.com)\//, why: 'Klaviyo signup / profile write' },
  { method: 'WRITE', re: /^https?:\/\/([\w-]+\.)*judge\.me\//, why: 'Judge.me review write' },
  { method: 'WRITE', re: /^https?:\/\/([\w-]+\.)*omnisend\.com\//, why: 'Omnisend signup / profile write' },
];

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
// Optional market/locale prefix, e.g. /en-ca/cart/add.js
const LOCALE = '(\\/[a-z]{2}(-[a-z]{2,4})?)?';
// Non-GET requests allowed on the store's own domain when it is not a dev store.
// Cart writes stay on a throwaway cart; search and password only read.
const ALLOWED_WRITES = [
  new RegExp(`^${LOCALE}\\/cart(\\/[\\w.-]*)?$`, 'i'), // /cart (checkout button form), /cart/add(.js), change, update, clear
  new RegExp(`^${LOCALE}\\/search(\\/[\\w.-]*)?$`, 'i'), // /search, /search/suggest(.json)
  /^\/password\/?$/i,
  // Cloudflare's browser check (Shopify's bot protection). It is not a store endpoint and creates no
  // record; with it blocked, the store answers every page with 429.
  /^\/cdn-cgi\/challenge-platform\//,
];
// Storefront API endpoint: queries are reads (allowed), mutations are writes.
const STOREFRONT_API = /^\/api\/([\w-]+\/)?graphql(\.json)?$/i;

export function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

/** True for any method that can change something. */
export const isWrite = (method) => !READ_METHODS.has(String(method || 'GET').toUpperCase());

/**
 * Hostnames that serve this store (the safety allowlist applies to them).
 * `found` = hosts the storefront redirected to at login: most configs do not name the public domain.
 * Each host also counts with and without "www.".
 */
export function storeHosts(cfg, baseUrl, found = []) {
  const hosts = [cfg.domain, cfg.public_domain, hostOf(baseUrl || ''), ...found].filter(Boolean);
  return new Set(hosts.flatMap((h) => [h, h.startsWith('www.') ? h.slice(4) : `www.${h}`]));
}

const isOwnHost = (h, hosts, pageHost) => hosts.has(h) || h.endsWith('.myshopify.com') || (!!pageHost && h === pageHost);

/**
 * Decide what to do with one request.
 * pageHost = host of the page that sends it. A page writing to its own host is writing to the
 * store, even when that host was not known at login (market or script redirect).
 * @returns {{action: 'continue'|'beacon'|'block', why?: string}}
 */
export function safetyDecision({ url, method, postData, cfg, isDevStore, hosts, pageHost = '' }) {
  method = String(method || 'GET').toUpperCase();
  // Analytics beacons: always aborted so QA traffic never reaches client analytics.
  if (cfg.tracking_beacons !== 'allow' && isBeacon(url)) return { action: 'beacon' };
  if (isDevStore) return { action: 'continue' };
  // Beacons the store config allows (tracking_beacons: allow) keep working.
  if (isBeacon(url)) return { action: 'continue' };

  const write = isWrite(method);
  const hit = DANGEROUS.find((d) => (d.method === 'ANY' || d.method === method || (d.method === 'WRITE' && write)) && d.re.test(url));
  if (hit) return { action: 'block', why: hit.why };
  if (!write) return { action: 'continue' };

  let u;
  try {
    u = new URL(url);
  } catch {
    return { action: 'block', why: 'unparseable URL on a write request' };
  }
  const h = u.hostname;
  const ownHost = isOwnHost(h, hosts, pageHost);
  // Storefront API: block mutations (customerCreate, checkout*, cart* via API ...), allow queries.
  if (STOREFRONT_API.test(u.pathname) && ownHost) {
    return /\bmutation\b/.test(String(postData || '')) ? { action: 'block', why: 'Storefront API mutation' } : { action: 'continue' };
  }
  // Store's own domain: allowlist only. Anything else (forms, app proxies, localization,
  // customer account, unknown endpoints) is aborted.
  if (ownHost) {
    if (ALLOWED_WRITES.some((re) => re.test(u.pathname))) return { action: 'continue' };
    return { action: 'block', why: 'write request to the store outside the QA allowlist (cart, search, password)' };
  }
  // Other Shopify hosts (customer accounts, Shop Pay, shop.app): never written to from QA.
  if (/(^|\.)(shopify\.com|shop\.app|shopifysvc\.com)$/.test(h)) return { action: 'block', why: 'write request to a Shopify service outside the store' };
  // Third-party hosts: page-load app traffic is left alone (blocking it would break app widgets
  // and create false findings); email signup and review writes are blocked by DANGEROUS above.
  if (/subscri(be|ption)|sign-?up|newsletter|opt-?in/i.test(u.pathname)) return { action: 'block', why: 'third-party email signup' };
  return { action: 'continue' };
}

// Shopify changes the cart on plain links too: /cart/add?id=1, /cart/change?line=1&quantity=0, /cart/123:1.
const CART_CHANGE = new RegExp(`^${LOCALE}\\/cart\\/(add|change|update|clear|\\d+:\\d+)`, 'i');

/**
 * Stricter rules for the browser an AI drives to test a person's own requests (scripts/request-browser.js).
 * It clicks things no fixed test has looked at, so it may do less than the tests:
 * - the dev store exception does not count: no form, account or checkout write, on any store;
 * - live = the live site is only looked at: nothing that changes the cart, links included;
 * - typed = text was typed on this page: nothing more goes to other services, because a chat, review
 *   or signup app would send it to a real person.
 */
export function agentDecision(req, { live = false, typed = false } = {}) {
  const d = safetyDecision({ ...req, isDevStore: false });
  if (d.action !== 'continue') return d;
  let u;
  try {
    u = new URL(req.url);
  } catch {
    return { action: 'block', why: 'unparseable URL' };
  }
  const write = isWrite(req.method);
  if (isOwnHost(u.hostname, req.hosts, req.pageHost)) {
    const cart = CART_CHANGE.test(u.pathname) || (write && /\/cart\/?$/i.test(u.pathname));
    return live && cart ? { action: 'block', why: 'the live site is only looked at: nothing is put in the cart' } : d;
  }
  return write && typed ? { action: 'block', why: 'typed text is not sent to another service (it could reach a real person)' } : d;
}
