// Storefront-mode guard: no admin access, so read the theme the storefront actually renders
// from window.Shopify.theme ({ id, name, role }). Read-only: storefront mode never writes to
// Shopify, so this guard decides WHAT is being tested, not whether a write is safe.
import { storefrontUrl } from './config.js';
import { login } from './storefront-auth.js';
import { BLOCKED } from './store-key.js';

/**
 * Pure decision. theme = window.Shopify.theme (or null), cfg = store config.
 * Returns { ok, code, target: 'preview'|'live', theme, message }.
 */
export function evaluateStorefront(theme, cfg) {
  if (!theme || !theme.id) {
    return { ok: false, code: 1, message: 'BLOCKED: window.Shopify.theme not found. Not a Shopify storefront, or the page did not load. Cannot tell which theme is tested.' };
  }
  const id = String(theme.id);
  const role = theme.role ? String(theme.role).toLowerCase() : null;
  const wanted = cfg.preview_theme_id ? String(cfg.preview_theme_id) : null;

  if (wanted) {
    if (id !== wanted) {
      return { ok: false, code: 3, theme, message: `BLOCKED: asked for preview theme ${wanted} but the storefront rendered theme ${id} ("${theme.name}"). The preview link is invalid or expired; get a fresh preview theme id.` };
    }
    if (role === 'main') {
      if (cfg.audit_live !== true) return { ok: false, code: 2, theme, message: `BLOCKED: theme ${id} is the LIVE theme. Set audit_live: true for a read-only live audit, or use an unpublished theme.` };
      return { ok: true, code: 0, target: 'live', theme, message: `OK (read-only LIVE audit): theme ${id} ("${theme.name}") role=main` };
    }
    return { ok: true, code: 0, target: 'preview', theme, message: `OK: preview theme ${id} ("${theme.name}") role=${role ?? 'unknown'}` };
  }

  // No preview id: the storefront shows the live theme.
  if (cfg.audit_live !== true) return { ok: false, code: 2, theme, message: 'BLOCKED: no preview_theme_id, so this would test the LIVE site. Set audit_live: true to confirm a read-only live audit.' };
  return { ok: true, code: 0, target: 'live', theme, message: `OK (read-only LIVE audit): theme ${id} ("${theme.name}") role=${role ?? 'unknown'}` };
}

export async function checkStorefront(cfg) {
  let session;
  try {
    session = await login(cfg);
    if (session.refused) return { ok: false, code: 1, message: `${BLOCKED} before the first test (HTTP 429, bot protection).` };
    const page = await session.context.newPage();
    await page.goto(storefrontUrl(cfg, '/'), { waitUntil: 'domcontentloaded', timeout: 45_000 });
    const theme = await page.evaluate(() => {
      const t = window.Shopify && window.Shopify.theme;
      return t ? { id: t.id, name: t.name, role: t.role, schema_name: t.schema_name, schema_version: t.schema_version } : null;
    });
    // host: where visitors land (the public domain, when the myshopify address redirects to it)
    return { ...evaluateStorefront(theme, cfg), host: session.store_hosts?.[0] };
  } catch (e) {
    return { ok: false, code: 1, message: `BLOCKED: could not load storefront: ${e.message}` };
  } finally {
    await session?.browser.close();
  }
}
