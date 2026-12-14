// Loads and validates stores/<store>.yml. Secrets are resolved from env only.
import fs from 'node:fs';
import path from 'node:path';
import * as yaml from 'js-yaml';
import dotenv from 'dotenv';
import { registerSecret, SECRET_PATTERNS } from './redact.js';

export const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
dotenv.config({ path: path.join(ROOT, '.env'), quiet: true });

export const THEME_TYPES = ['dawn', 'horizon', 'custom'];
export const CHECKOUT_MODES = ['reach_only', 'full_bogus'];
export const SCOPES = ['functional', 'design', 'ux', 'a11y', 'seo', 'speed', 'code', 'security'];
// Scopes that need a reachable storefront (domain + preview theme)
const BROWSER_SCOPES = ['functional', 'design', 'ux', 'a11y', 'seo', 'speed'];

const ENV_NAME = /^[A-Z][A-Z0-9_]*$/;

export const DEFAULTS = {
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
};

export function storePath(name) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name || '')) {
    throw new Error(`Invalid store name "${name}". Use lowercase letters, digits and dashes.`);
  }
  return path.join(ROOT, 'stores', `${name}.yml`);
}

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

  const domainOk = typeof cfg.domain === 'string' && /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(cfg.domain);
  if (!domainOk && (needsBrowser || cfg.domain)) {
    errors.push('domain must be the <shop>.myshopify.com domain (not a custom domain)');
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
  if (!idOk && (needsBrowser || cfg.preview_theme_id)) errors.push('preview_theme_id must be a numeric theme id');

  for (const key of ['password_env', 'token_env']) {
    if (cfg[key] === undefined || cfg[key] === null) continue;
    if (!ENV_NAME.test(String(cfg[key]))) errors.push(`${key} must be an ENV VAR NAME (UPPER_SNAKE), not a value`);
  }
  if (!cfg.token_env) warnings.push('token_env not set: guard-theme will rely on the Shopify CLI login session');

  // Refuse configs that contain secret values (SECURITY.md part A)
  const raw = JSON.stringify(cfg);
  for (const { id, re } of SECRET_PATTERNS) {
    re.lastIndex = 0;
    if (re.test(raw)) errors.push(`config contains a secret value (${id}). Move it to .env and reference the env var name.`);
  }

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

/** Load a store config. Throws on validation errors. */
export function loadStore(name, { scopes = SCOPES } = {}) {
  const file = storePath(name);
  if (!fs.existsSync(file)) throw new Error(`Store config not found: stores/${name}.yml`);
  const parsed = yaml.load(fs.readFileSync(file, 'utf8'), { schema: yaml.JSON_SCHEMA });
  const cfg = deepMerge(DEFAULTS, parsed || {});
  cfg.slug = name;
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
  const u = new URL(p, baseUrl(cfg));
  if (preview && cfg.preview_theme_id) u.searchParams.set('preview_theme_id', String(cfg.preview_theme_id));
  return u.toString();
}
