#!/usr/bin/env node
// Duplicate a theme so the fixer has a safe target, then pull it locally.
//
//   node scripts/duplicate-theme.js --store <store> [--from <theme_id>] [--name "QA fix ..."]
//
// --from defaults to the store's preview_theme_id. The new theme is registered in
// .qa-state/duplicates.json; safe-push.js only writes to themes listed there.
import { parseArgs, die } from './lib/args.js';
import { loadStore } from './lib/config.js';
import { runShopify, parseJsonOutput, listThemes } from './lib/shopify-cli.js';
import { registerDuplicate, workThemeDir } from './lib/state.js';
import { guard } from './guard-theme.js';

const args = parseArgs();
if (!args.store) die('Usage: node scripts/duplicate-theme.js --store <store> [--from <theme_id>] [--name <name>]');
const cfg = loadStore(args.store, { scopes: [] });
if (cfg.access === 'storefront') die('BLOCKED: storefront mode has no admin access. Use scripts/fix-branch.js to fix in a git branch of local_theme_path.');
const from = String(args.from || cfg.preview_theme_id || '');
if (!/^\d{6,}$/.test(from)) die('BLOCKED: --from theme id missing or invalid');

const date = new Date().toISOString().slice(0, 16).replace('T', ' ');
const name = (args.name || `QA fix ${date}`).slice(0, 50);

const before = new Set((await listThemes(cfg)).map((t) => t.id));
const res = await runShopify(['theme', 'duplicate', '--theme', from, '--name', name, '--force', '--json', '--no-input'], { cfg });
if (res.code !== 0) die(`Duplicate failed (exit ${res.code}): ${res.stderr.trim().split('\n').slice(-3).join(' ')}`);

let newId;
try {
  const out = parseJsonOutput(res.stdout);
  newId = String(out?.theme?.id ?? out?.id ?? '').replace(/\D/g, '');
} catch {
  /* fall through to list diff */
}
if (!newId) {
  const created = (await listThemes(cfg)).filter((t) => !before.has(t.id) && t.name === name);
  if (created.length !== 1) die('Duplicate ran but the new theme id could not be determined. Check the theme library manually.');
  newId = created[0].id;
}

const g = await guard(cfg, newId);
if (!g.ok) die(`${g.message}\nNew theme was NOT registered as a fix target.`, g.code);

registerDuplicate({ store: cfg.slug, theme_id: newId, name, from_theme_id: from });

const dir = workThemeDir(cfg.slug, newId);
const pull = await runShopify(['theme', 'pull', '--theme', newId, '--path', dir, '--no-input'], { cfg });
if (pull.code !== 0) die(`Duplicated as ${newId} but pull failed: ${pull.stderr.trim().split('\n').slice(-2).join(' ')}`);

console.log(JSON.stringify({ theme_id: newId, name, from_theme_id: from, path: dir }, null, 2));
