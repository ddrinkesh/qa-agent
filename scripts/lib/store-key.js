// "Crawler access" signature of a store: Shopify's own way for a merchant to let their test tool in.
// Made in Shopify admin: Online Store → Preferences → Crawler access (valid at most 90 days, one domain).
// https://help.shopify.com/en/manual/promoting-marketing/seo/crawling-your-store
// The values come from environment variables only, and go only to the domain they were made for.
import { baseUrl } from './config.js';
import { registerSecret } from './redact.js';

/** First words of every "the store does not let us look" error. The dashboard then asks for the key. */
export const BLOCKED = 'Shopify blocked Narad';
export const isBlocked = (message) => String(message || '').startsWith(BLOCKED);

const names = (cfg) => ({ input: `${cfg.crawler_env}_SIGNATURE_INPUT`, signature: `${cfg.crawler_env}_SIGNATURE`, domain: `${cfg.crawler_env}_DOMAIN` });
const bare = (host) => String(host || '').toLowerCase().replace(/^www\./, '');
const hostOf = (url) => {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
};

/** The saved key, or null. cfg.try_key: one that is being tried and not saved yet. */
export function storeKey(cfg) {
  if (cfg.try_key) return cfg.try_key;
  if (!cfg.crawler_env) return null;
  const n = names(cfg);
  const key = { input: process.env[n.input]?.trim(), signature: process.env[n.signature]?.trim(), domain: process.env[n.domain]?.trim() };
  if (!key.input || !key.signature) return null;
  registerSecret(key.signature);
  return key;
}

/** The variables a key is saved in: name → value. */
export const storeKeyEnv = (cfg, key) => {
  const n = names(cfg);
  return { [n.input]: key.input, [n.signature]: key.signature, [n.domain]: key.domain || '' };
};

/** End date inside Signature-Input, or null when it has none. */
export function keyExpires(input) {
  const m = /;\s*expires=(\d{9,11})\b/.exec(input || '');
  return m ? new Date(Number(m[1]) * 1000) : null;
}

/** What a person pasted → { input, signature }. Throws with a sentence they can act on. */
export function parseKey({ input, signature } = {}) {
  const clean = (v, name) => String(v ?? '').trim().replace(new RegExp(`^${name}\\s*:\\s*`, 'i'), '').trim();
  const key = { input: clean(input, 'signature-input'), signature: clean(signature, 'signature') };
  if (!key.input || !key.signature) throw new Error('Paste both values: Signature-Input and Signature.');
  for (const v of Object.values(key)) if (v.length > 4000 || !/^[\x20-\x7e]+$/.test(v)) throw new Error('That does not look like a value from Shopify. Use the copy buttons there.');
  if (key.input === key.signature) throw new Error('Both boxes have the same value. Copy Signature-Input and Signature one by one.');
  const end = keyExpires(key.input);
  if (end && end < new Date()) throw new Error(`This signature ended on ${end.toISOString().slice(0, 10)}. Make a new one in Shopify.`);
  return key;
}

/**
 * Headers for one request, or null when the key does not belong on it. Only the store's own address
 * gets them (the .myshopify.com address redirects to it): never an app, a tracker or another site.
 */
export function keyHeaders(url, cfg) {
  const key = storeKey(cfg);
  if (!key) return null;
  const host = bare(hostOf(url));
  if (!host || ![key.domain, cfg.domain, cfg.public_domain, hostOf(baseUrl(cfg))].some((d) => bare(d) === host)) return null;
  return { 'signature-input': key.input, signature: key.signature, 'signature-agent': '"https://shopify.com"' };
}

/** Options for Playwright's route.continue(). */
export function withKey(req, cfg) {
  const extra = keyHeaders(req.url(), cfg);
  return extra ? { headers: { ...req.headers(), ...extra } } : undefined;
}
