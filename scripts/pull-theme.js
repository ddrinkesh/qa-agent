#!/usr/bin/env node
// Download theme files (read-only) for static checks.
//
//   node scripts/pull-theme.js --store <store> [--theme <id>]
//
// Prints the local path. If the store config has local_theme_path and no --theme
// is given, that path is used and nothing is downloaded.
import fs from 'node:fs';
import { parseArgs, die } from './lib/args.js';
import { loadStore } from './lib/config.js';
import { runShopify } from './lib/shopify-cli.js';
import { workThemeDir } from './lib/state.js';

export async function resolveThemePath(cfg, themeId, { refresh = false } = {}) {
  if (cfg.local_theme_path && (!themeId || String(themeId) === String(cfg.preview_theme_id))) {
    if (!fs.existsSync(cfg.local_theme_path)) throw new Error(`local_theme_path not found: ${cfg.local_theme_path}`);
    return { path: cfg.local_theme_path, source: 'local' };
  }
  const id = String(themeId || cfg.preview_theme_id || '');
  if (!/^\d{6,}$/.test(id)) throw new Error('No local_theme_path and no valid theme id to pull');
  const dir = workThemeDir(cfg.slug, id);
  if (fs.existsSync(dir) && !refresh) return { path: dir, source: 'cache' };
  fs.mkdirSync(dir, { recursive: true });
  const res = await runShopify(['theme', 'pull', '--theme', id, '--path', dir, '--no-input'], { cfg });
  if (res.code !== 0) throw new Error(`theme pull failed: ${res.stderr.trim().split('\n').slice(-2).join(' ')}`);
  return { path: dir, source: 'pulled' };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = parseArgs();
  if (!args.store) die('Usage: node scripts/pull-theme.js --store <store> [--theme <id>] [--refresh]');
  const cfg = loadStore(args.store, { scopes: [] });
  try {
    const r = await resolveThemePath(cfg, args.theme, { refresh: !!args.refresh });
    console.log(JSON.stringify(r));
  } catch (e) {
    die(e.message);
  }
}
