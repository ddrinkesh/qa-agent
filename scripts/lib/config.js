// Loads and validates stores/<store>.yml. Secrets are resolved from env only.
import fs from 'node:fs';
import path from 'node:path';
import * as yaml from 'js-yaml';
import dotenv from 'dotenv';
import { registerSecret, SECRET_PATTERNS } from './redact.js';
import { here } from './platform.js';

export const ROOT = path.resolve(here(import.meta.url), '..', '..');
export const PLAYWRIGHT = path.join(ROOT, 'node_modules', '@playwright', 'test', 'cli.js'); // started with node: `npx` is not a program on Windows
export const ENV_FILE = path.join(ROOT, '.env'); // this PC's secrets, gitignored
dotenv.config({ path: ENV_FILE, quiet: true });

export const THEME_TYPES = ['dawn', 'horizon', 'custom'];
export const CHECKOUT_MODES = ['reach_only', 'full_bogus'];
// admin: Theme Access token or CLI login (guard via Admin, fixes on duplicate theme)
// storefront: no admin access at all (read-only; guard via window.Shopify.theme; fixes as git branch)
export const ACCESS_MODES = ['admin', 'storefront'];
export const SCOPES = ['functional', 'design', 'ux', 'a11y', 'seo', 'speed', 'code', 'security'];
// Scopes that need a reachable storefront (domain + preview theme)
const BROWSER_SCOPES = ['functional', 'design', 'ux', 'a11y', 'seo', 'speed'];

const ENV_NAME = /^[A-Z][A-Z0-9_]*$/;

export const DEFAULTS = {
  access: 'admin',
  theme_type: 'dawn',
  checkout_mode: 'reach_only',
  budgets: 'default',
  pages: {},
  fallback_products: [],
  apps: [],
  markets: [],
  devices: ['mobile', 'tablet', 'desktop'],
  browsers: ['chromium'],
  consent_required: false,
  visual: { max_diff_pixel_ratio: 0.02, mask: [] },
  speed: { runs: 3, compare_live: true, templates: ['home', 'collection', 'product', 'cart', 'search', 'blog_article'] },
  search_terms: { hit: '', miss: 'zzqqxx-no-results' },
  store_wide: { pages: 40, product_pages: 1000 },
  old_domains: [],
};

export function storePath(name) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name || '')) {
    throw new Error(`Invalid store name "${name}". Use lowercase letters, digits and dashes.`);
  }
  return path.join(ROOT, 'stores', `${name}.yml`);
}

/** Env var that holds a store's password when its config names none. */
const envBase = (slug) => `${/^[0-9]/.test(slug) ? 'STORE_' : ''}${slug.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`;
export const passwordEnvName = (slug) => `${envBase(slug)}_STOREFRONT_PASSWORD`;

export function listStores() {
  return fs
    .readdirSync(path.join(ROOT, 'stores'))
    .filter((f) => f.endsWith('.yml') && !f.startsWith('_'))
    .map((f) => f.replace(/\.yml$/, ''));
}

/**
 * Validate a parsed config. Returns { errors, warnings }.
 * scopes: which scopes the run needs; browser scopes require domain + theme id.
 */
export function validate(cfg, scopes = SCOPES) {
  const errors = [];
  const warnings = [];
  const needsBrowser = scopes.some((s) => BROWSER_SCOPES.includes(s));

  if (!cfg || typeof cfg !== 'object') return { errors: ['Config is empty or not a map'], warnings };
  if (!cfg.name) errors.push('name is required');

  const storefront = cfg.access === 'storefront';
  if (!ACCESS_MODES.includes(cfg.access)) errors.push(`access must be one of ${ACCESS_MODES.join(', ')}`);

  // Admin mode needs the .myshopify.com domain (CLI). Storefront mode accepts the public domain too.
  const domainOk = typeof cfg.domain === 'string' && (storefront ? /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(cfg.domain) : /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(cfg.domain));
  if (!domainOk && (needsBrowser || cfg.domain)) {
    errors.push(storefront ? 'domain must be a bare host name, e.g. client-x.myshopify.com or www.client.com' : 'domain must be the <shop>.myshopify.com domain (not a custom domain)');
  }
  if (cfg.public_domain && !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(cfg.public_domain)) {
    errors.push('public_domain must be a bare host name, e.g. www.client.com');
  }

  if (!THEME_TYPES.includes(cfg.theme_type)) errors.push(`theme_type must be one of ${THEME_TYPES.join(', ')}`);
  if (!CHECKOUT_MODES.includes(cfg.checkout_mode)) errors.push(`checkout_mode must be one of ${CHECKOUT_MODES.join(', ')}`);
  if (cfg.checkout_mode === 'full_bogus' && cfg.dev_store !== true) {
    errors.push('checkout_mode full_bogus is only allowed with dev_store: true (CLAUDE.md hard rule 2)');
  }

  const idOk = /^\d{6,}$/.test(String(cfg.preview_theme_id ?? ''));
  if (storefront) {
    if (cfg.preview_theme_id && !idOk) errors.push('preview_theme_id must be a numeric theme id');
    // No preview theme = the run tests the LIVE theme (read-only). Must be confirmed explicitly.
    if (!cfg.preview_theme_id && needsBrowser && cfg.audit_live !== true) {
      errors.push('storefront mode without preview_theme_id tests the LIVE site: set audit_live: true to confirm a read-only live audit');
    }
    if (cfg.token_env) warnings.push('token_env is ignored in storefront mode (no admin access is used)');
    if (cfg.checkout_mode === 'full_bogus') errors.push('checkout_mode full_bogus is not available in storefront mode');
  } else if (!idOk && (needsBrowser || cfg.preview_theme_id)) {
    errors.push('preview_theme_id must be a numeric theme id');
  }

  for (const key of ['password_env', 'token_env']) {
    if (cfg[key] === undefined || cfg[key] === null) continue;
    if (!ENV_NAME.test(String(cfg[key]))) errors.push(`${key} must be an ENV VAR NAME (UPPER_SNAKE), not a value`);
  }
  if (!cfg.token_env && !storefront) warnings.push('token_env not set: guard-theme will rely on the Shopify CLI login session');
  if (storefront && !cfg.local_theme_path && scopes.some((x) => ['code', 'security'].includes(x))) {
    warnings.push('storefront mode has no theme download: set local_theme_path for code/security file checks');
  }

  // Refuse configs that contain secret values (SECURITY.md part A)
  const raw = JSON.stringify(cfg);
  for (const { id, re } of SECRET_PATTERNS) {
    re.lastIndex = 0;
    if (re.test(raw)) errors.push(`config contains a secret value (${id}). Move it to .env and reference the env var name.`);
  }

  const bareHost = (d) => typeof d === 'string' && /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d);
  if (cfg.old_domains && !(Array.isArray(cfg.old_domains) && cfg.old_domains.every(bareHost))) errors.push('old_domains must be a list of bare host names, e.g. [client.com]');
  for (const [k, v] of Object.entries(cfg.store_wide || {})) if (!Number.isInteger(v) || v < 0) errors.push(`store_wide.${k} must be a whole number`);

  if (cfg.pages && typeof cfg.pages !== 'object') errors.push('pages must be a map of template -> path');
  for (const [k, v] of Object.entries(cfg.pages || {})) {
    if (typeof v !== 'string' || !v.startsWith('/')) errors.push(`pages.${k} must be a path starting with "/"`);
  }
  if (cfg.local_theme_path && !fs.existsSync(cfg.local_theme_path)) {
    warnings.push(`local_theme_path does not exist: ${cfg.local_theme_path}`);
  }
  if (cfg.budgets && !fs.existsSync(path.join(ROOT, 'budgets', `${cfg.budgets}.json`))) {
    errors.push(`budgets file budgets/${cfg.budgets}.json not found`);
  }
  if (needsBrowser && Object.keys(cfg.pages || {}).length === 0) {
    warnings.push('pages is empty: discover.js will pick URLs from the sitemap');
  }
  return { errors, warnings };
}

function deepMerge(base, over) {
  if (Array.isArray(over) || typeof over !== 'object' || over === null) return over ?? base;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) {
    out[k] = typeof v === 'object' && v !== null && !Array.isArray(v) && typeof base?.[k] === 'object' ? deepMerge(base[k], v) : v;
  }
  return out;
}

/**
 * Dashboard "Report only": no theme code and no admin access, the store is only looked at.
 * themeId: the theme of a pasted preview link; empty = the live site, as a read-only audit.
 * Nothing in the store file can turn a write back on.
 */
export function asReportOnly(cfg, { domain, themeId } = {}) {
  return Object.assign(cfg, { report_only: true, access: 'storefront', audit_live: true, domain: domain || cfg.domain, preview_theme_id: themeId ? String(themeId) : undefined, local_theme_path: undefined, checkout_mode: 'reach_only', dev_store: false });
}

/** Load a store config. Throws on validation errors. themeId: theme to test in this run (--theme). */
export function loadStore(name, { scopes = SCOPES, themeId = process.env.QA_THEME_ID } = {}) {
  const file = storePath(name);
  if (!fs.existsSync(file)) throw new Error(`Store config not found: stores/${name}.yml`);
  const parsed = yaml.load(fs.readFileSync(file, 'utf8'), { schema: yaml.JSON_SCHEMA });
  const cfg = deepMerge(DEFAULTS, parsed || {});
  cfg.slug = name;
  cfg.password_env ??= passwordEnvName(name);
  cfg.crawler_env ??= `${envBase(name)}_CRAWLER`; // start of three variable names, see store-key.js
  // Dashboard sessions (scripts/dashboard): the theme under test is the Shopify CLI development
  // theme served from a fresh clone. These overrides apply to this process and its children only;
  // the store file on disk is never rewritten. Values pass the same validation below.
  if (process.env.QA_OVERRIDE_DOMAIN) cfg.domain = process.env.QA_OVERRIDE_DOMAIN;
  if (process.env.QA_OVERRIDE_PREVIEW_THEME_ID) cfg.preview_theme_id = process.env.QA_OVERRIDE_PREVIEW_THEME_ID;
  if (process.env.QA_OVERRIDE_LOCAL_THEME_PATH) cfg.local_theme_path = process.env.QA_OVERRIDE_LOCAL_THEME_PATH;
  if (process.env.QA_OVERRIDE_PREVIEW_THEME_ID || process.env.QA_OVERRIDE_DOMAIN) cfg.access = 'admin';
  if (process.env.QA_OVERRIDE_REPORT_ONLY === '1') asReportOnly(cfg, { domain: process.env.QA_OVERRIDE_DOMAIN, themeId: process.env.QA_OVERRIDE_PREVIEW_THEME_ID });
  if (themeId) cfg.preview_theme_id = String(themeId); // before validation: the store file may have none
  if (cfg.local_theme_path) cfg.local_theme_path = path.resolve(ROOT, cfg.local_theme_path);
  const { errors, warnings } = validate(cfg, scopes);
  if (errors.length) {
    const e = new Error(`stores/${name}.yml is invalid:\n  - ${errors.join('\n  - ')}`);
    e.validation = { errors, warnings };
    throw e;
  }
  cfg._warnings = warnings;
  // Register secret values so redact() always masks them.
  for (const key of ['password_env', 'token_env']) if (cfg[key]) registerSecret(process.env[cfg[key]]);
  return cfg;
}

/** Read a secret by config key ('password' | 'token'). Never log the return value. */
export function secret(cfg, kind) {
  const envName = cfg[`${kind}_env`];
  if (!envName) return undefined;
  const v = process.env[envName];
  return v && v.trim() ? v.trim() : undefined;
}

export function budgets(cfg) {
  const base = JSON.parse(fs.readFileSync(path.join(ROOT, 'budgets', 'default.json'), 'utf8'));
  if (!cfg.budgets || cfg.budgets === 'default') return base;
  const over = JSON.parse(fs.readFileSync(path.join(ROOT, 'budgets', `${cfg.budgets}.json`), 'utf8'));
  if (!over.reason) throw new Error(`budgets/${cfg.budgets}.json must include a "reason" for overriding defaults (PAGE-SPEED.md)`);
  return deepMerge(base, over);
}

// QA_BASE_URL: test-only override to point the engine at a local mock storefront (selftest).
export const baseUrl = (cfg) => process.env.QA_BASE_URL || `https://${cfg.domain}`;

export function storefrontUrl(cfg, p = '/', { preview = true } = {}) {
  // Paths only: "//other.host/x" or a full URL must never take the browser off the store.
  const base = new URL(baseUrl(cfg));
  const u = new URL(String(p || '/').replace(/^\/{2,}/, '/'), base);
  if (u.host !== base.host) throw new Error(`Not a page of this store: ${String(p).slice(0, 100)}`);
  if (preview && cfg.preview_theme_id) u.searchParams.set('preview_theme_id', String(cfg.preview_theme_id));
  return u.toString();
}
