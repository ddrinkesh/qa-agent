// Dashboard intake: turn "git repo URL + store link" into a validated session input.
// Nothing here writes to Shopify. The only write is a NEW stores/<slug>.yml when none exists.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, storePath, passwordEnvName } from './config.js';

const HANDLE = /^[a-z0-9][a-z0-9-]*$/;

/**
 * Accepts: "shop", "shop.myshopify.com", "https://shop.myshopify.com/...",
 * "https://admin.shopify.com/store/shop/...", a preview link, or a custom domain.
 * Returns { domain: "<shop>.myshopify.com", handle } or { customDomain } when the
 * myshopify domain must be looked up from the storefront. A link to one theme (preview link,
 * or the theme editor in the admin) adds linkTheme.
 */
export function parseStoreLink(input) {
  let linkTheme; // theme of a pasted preview link
  let s = String(input || '').trim().toLowerCase();
  if (!s) throw new Error('Store link is required');
  if (HANDLE.test(s)) return { handle: s, domain: `${s}.myshopify.com` };
  if (!/^https?:\/\//.test(s)) s = `https://${s}`;
  let u;
  try {
    u = new URL(s);
    linkTheme = u.searchParams.get('preview_theme_id')?.match(/^\d{6,}$/)?.[0];
  } catch {
    throw new Error(`Not a valid store link: ${input}`);
  }
  const admin = u.hostname === 'admin.shopify.com' && u.pathname.match(/^\/store\/([a-z0-9][a-z0-9-]*)/);
  const adminTheme = u.pathname.match(/\/themes\/(\d{6,})(\/|$)/)?.[1];
  if (admin) return { handle: admin[1], domain: `${admin[1]}.myshopify.com`, ...(adminTheme && { linkTheme: adminTheme }) };
  const my = u.hostname.match(/^([a-z0-9][a-z0-9-]*)\.myshopify\.com$/);
  if (my) return { handle: my[1], domain: u.hostname, linkTheme };
  if (/^[a-z0-9.-]+\.[a-z]{2,}$/.test(u.hostname)) return { customDomain: u.hostname, linkTheme };
  throw new Error(`Not a valid store link: ${input}`);
}

/** Custom domain → <shop>.myshopify.com, read from the public storefront HTML (read-only GET). */
export async function resolveCustomDomain(host) {
  const res = await fetch(`https://${host}/`, { redirect: 'follow', signal: AbortSignal.timeout(20_000) });
  const html = await res.text();
  const m = html.match(/Shopify\.shop\s*=\s*["']([a-z0-9][a-z0-9-]*)\.myshopify\.com["']/i) || html.match(/["']myshopifyDomain["']\s*:\s*["']([a-z0-9][a-z0-9-]*)\.myshopify\.com/i);
  if (!m) throw new Error(`Could not find the .myshopify.com domain for ${host}. Paste the admin link or <shop>.myshopify.com instead.`);
  return { handle: m[1].toLowerCase(), domain: `${m[1].toLowerCase()}.myshopify.com` };
}

/** https://host/owner/repo(.git) or git@host:owner/repo.git. Rejects anything that could be read as a git option. */
export function parseRepoUrl(input) {
  const s = String(input || '').trim();
  const https = /^https:\/\/[a-z0-9.-]+(:\d+)?\/[\w.-]+(\/[\w.-]+)+?(\.git)?\/?$/i;
  const ssh = /^git@[a-z0-9.-]+:[\w.-]+(\/[\w.-]+)+?(\.git)?$/i;
  if (!https.test(s) && !ssh.test(s)) throw new Error('Git repo must look like https://github.com/owner/repo or git@github.com:owner/repo.git');
  if (/\s|^-/.test(s)) throw new Error('Invalid git repo URL');
  const name = s.replace(/\.git\/?$/, '').replace(/\/$/, '').split(/[/:]/).pop();
  return { url: s, name };
}

export function parseBranch(input) {
  const s = String(input || '').trim();
  if (!s) return null;
  if (!/^[\w./-]+$/.test(s) || s.startsWith('-') || s.includes('..')) throw new Error('Invalid branch name');
  return s;
}

export function slugFor(handle) {
  const slug = handle.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!HANDLE.test(slug)) throw new Error(`Cannot make a store name from "${handle}"`);
  return slug;
}

const themeTypeOf = (name) => (/dawn/i.test(name) ? 'dawn' : /horizon/i.test(name) ? 'horizon' : 'custom');

/** dawn | horizon | custom, from the public home page (report only: no theme code). Unknown = custom. */
export async function storefrontThemeType(host) {
  try {
    const res = await fetch(`https://${host}/`, { redirect: 'follow', signal: AbortSignal.timeout(20_000) });
    return themeTypeOf((await res.text()).match(/Shopify\.theme\s*=\s*\{[^}]*"schema_name"\s*:\s*"([^"]*)"/)?.[1] || '');
  } catch {
    return 'custom';
  }
}

/** dawn | horizon | custom, from config/settings_schema.json theme_info. */
export function detectThemeType(dir) {
  try {
    const schema = JSON.parse(fs.readFileSync(path.join(dir, 'config', 'settings_schema.json'), 'utf8'));
    const info = (Array.isArray(schema) ? schema : []).find((x) => x?.name === 'theme_info') || {};
    return themeTypeOf(String(info.theme_name || ''));
  } catch {
    /* not a theme or unreadable: custom */
  }
  return 'custom';
}

export function isThemeDir(dir) {
  return ['layout', 'sections', 'templates'].every((d) => fs.existsSync(path.join(dir, d)));
}

/**
 * Create stores/<slug>.yml for a store seen for the first time. An existing file is
 * never rewritten: session values reach the engine through QA_OVERRIDE_* env vars.
 */
export function ensureStoreConfig(slug, { domain, themeType, repoUrl }) {
  const file = storePath(slug);
  if (fs.existsSync(file)) return { file, created: false };
  const envBase = (/^[0-9]/.test(slug) ? 'STORE_' : '') + slug.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
  const text = [
    `# Created by the QA dashboard on ${new Date().toISOString().slice(0, 10)} from ${repoUrl ? repoUrl.replace(/\/\/[^@/]+@/, '//') : 'a report-only checkup (no theme code)'}`,
    '# Review and extend (pages, apps, markets, figma_url). Secrets go in .env, never here.',
    `name: ${slug}`,
    `access: ${/\.myshopify\.com$/.test(domain) ? 'admin' : 'storefront'}`, // admin mode needs the myshopify domain
    `domain: ${domain}`,
    `theme_type: ${themeType}`,
    '# preview_theme_id is set per session: the Shopify CLI development theme',
    `password_env: ${passwordEnvName(slug)}   # only if the storefront is password protected`,
    `token_env: ${envBase}_THEME_TOKEN              # optional Theme Access token; else the shopify CLI login is used`,
    'apps: []',
    'checkout_mode: reach_only',
    'dev_store: false',
    'budgets: default',
    'devices: [mobile, desktop]',
    '',
  ].join('\n');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return { file: path.relative(ROOT, file), created: true };
}
