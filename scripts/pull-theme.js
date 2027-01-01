#!/usr/bin/env node
// Download theme files (read-only) for static checks.
//
//   node scripts/pull-theme.js --store <store> [--theme <id>]
//
// Prints the local path. If the store config has local_theme_path and no --theme
// is given, that path is used and nothing is downloaded.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseArgs, die } from './lib/args.js';
import { loadStore, ROOT } from './lib/config.js';
import { runShopify } from './lib/shopify-cli.js';
import { isAgentDuplicate, workThemeDir } from './lib/state.js';
import { isMain } from './lib/platform.js';

export const PULLED_MARKER = '.qa-pulled';

/** Commit of the theme's own git repository ("-dirty" = uncommitted changes), or null without one. */
export function ownCommit(dir) {
  const git = (...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try {
    // A pulled theme lies inside this tool's repository: that commit says nothing about the theme.
    if (fs.realpathSync(git('rev-parse', '--show-toplevel')) === fs.realpathSync(ROOT)) return null;
    return git('rev-parse', '--short', 'HEAD') + (git('status', '--porcelain') ? '-dirty' : '');
  } catch {
    return null;
  }
}

export async function resolveThemePath(cfg, themeId, { refresh = false } = {}) {
  if (cfg.local_theme_path && (!themeId || String(themeId) === String(cfg.preview_theme_id))) {
    if (!fs.existsSync(cfg.local_theme_path)) throw new Error(`local_theme_path not found: ${cfg.local_theme_path}`);
    return { path: cfg.local_theme_path, source: 'local' };
  }
  if (cfg.access === 'storefront') throw new Error('storefront mode cannot download themes: set local_theme_path to your local theme checkout');
  const id = String(themeId || cfg.preview_theme_id || '');
  if (!/^\d{6,}$/.test(id)) throw new Error('No local_theme_path and no valid theme id to pull');
  const dir = workThemeDir(cfg.slug, id);
  // A cache is valid only if a pull finished: the marker is written last, after a successful pull.
  // A failed or partial pull leaves no marker, so the next run pulls again.
  const marker = path.join(dir, PULLED_MARKER);
  // An agent duplicate's dir holds the fixer's local edits: never re-pull over it (as before).
  const ownDuplicate = isAgentDuplicate(cfg.slug, id) && fs.existsSync(dir);
  if (ownDuplicate || (fs.existsSync(marker) && !refresh)) return { path: dir, source: 'cache' };
  fs.mkdirSync(dir, { recursive: true });
  fs.rmSync(marker, { force: true }); // only the marker file: theme files are never deleted here
  const res = await runShopify(['theme', 'pull', '--theme', id, '--path', dir, '--no-input'], { cfg });
  if (res.code !== 0) throw new Error(`theme pull failed: ${res.stderr.trim().split('\n').slice(-2).join(' ')}`);
  fs.writeFileSync(marker, JSON.stringify({ theme_id: id, pulled_at: new Date().toISOString() }) + '\n');
  return { path: dir, source: 'pulled' };
}

if (isMain(import.meta.url)) {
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
