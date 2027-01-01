#!/usr/bin/env node
// Guard: refuse any write to the live theme (CLAUDE.md hard rule 1).
//
//   node scripts/guard-theme.js <theme_id> --store <store>
//
// Exit codes (fail closed: anything but 0 means "do not write"):
//   0  safe       theme exists and role is not "main"
//   2  BLOCKED    theme is the live theme (role main)
//   3  BLOCKED    theme id not found in the store
//   1  BLOCKED    could not verify (config, auth or CLI error)
import { parseArgs } from './lib/args.js';
import { loadStore } from './lib/config.js';
import { listThemes } from './lib/shopify-cli.js';
import { isMain } from './lib/platform.js';

export function evaluateGuard(themes, themeId) {
  const id = String(themeId).replace(/\D/g, '');
  const theme = themes.find((t) => t.id === id);
  if (!theme) return { ok: false, code: 3, message: `BLOCKED: theme ${id} not found in store` };
  if (!theme.role) return { ok: false, code: 1, message: `BLOCKED: role for theme ${id} unknown; cannot verify` };
  if (theme.role === 'main' || theme.role === 'live') {
    return { ok: false, code: 2, message: `BLOCKED: theme ${id} ("${theme.name}") is the LIVE theme (role ${theme.role}). Stop and report.` };
  }
  return { ok: true, code: 0, theme, message: `OK: theme ${id} ("${theme.name}") role=${theme.role}` };
}

export async function guard(cfg, themeId) {
  if (cfg.access === 'storefront') return { ok: false, code: 1, message: 'BLOCKED: storefront mode has no admin access; theme writes are not possible' };
  if (!/^\d{6,}$/.test(String(themeId ?? ''))) return { ok: false, code: 1, message: `BLOCKED: invalid theme id "${themeId}"` };
  try {
    return evaluateGuard(await listThemes(cfg), themeId);
  } catch (err) {
    return { ok: false, code: 1, message: `BLOCKED: could not verify theme role: ${err.message}` };
  }
}

if (isMain(import.meta.url)) {
  const args = parseArgs();
  const themeId = args._[0] || args.theme;
  const store = args.store || process.env.QA_STORE;
  if (!themeId || !store) {
    console.error('Usage: node scripts/guard-theme.js <theme_id> --store <store>');
    process.exit(1);
  }
  let cfg;
  try {
    cfg = loadStore(store, { scopes: [] });
  } catch (err) {
    console.error(`BLOCKED: ${err.message}`);
    process.exit(1);
  }
  if (cfg.access === 'storefront') {
    console.error('BLOCKED: storefront mode has no admin access, so no theme writes are possible. Fixes go to a git branch (scripts/fix-branch.js). For the read-only theme check use scripts/check-storefront.js.');
    process.exit(1);
  }
  if (!cfg.domain) {
    console.error('BLOCKED: store config has no domain; cannot verify theme role');
    process.exit(1);
  }
  const result = await guard(cfg, themeId);
  (result.ok ? console.log : console.error)(result.message);
  process.exit(result.code);
}
