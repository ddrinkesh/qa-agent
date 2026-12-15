#!/usr/bin/env node
// The ONLY supported way for the agent to upload theme files.
//
//   node scripts/safe-push.js --store <store> --theme <dup_theme_id> --only <file> [--only <file> ...]
//
// Enforces:
//   - guard-theme passes (role is not main)                 CLAUDE.md rule 1
//   - target theme was created by duplicate-theme.js         SECURITY.md part A
//   - --nodelete always on; never --live/--allow-live/--publish  rules 1 and 6
//   - never uploads config/settings_data.json                fix policy "Never"
//   - at most 3 files per push                               fix policy size limit
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, die } from './lib/args.js';
import { loadStore } from './lib/config.js';
import { runShopify } from './lib/shopify-cli.js';
import { isAgentDuplicate, workThemeDir } from './lib/state.js';
import { guard } from './guard-theme.js';

const argv = process.argv.slice(2);
for (const bad of ['--live', '-l', '--allow-live', '-a', '--publish', '-p']) {
  if (argv.includes(bad)) die(`BLOCKED: ${bad} is never allowed`, 2);
}

// Collect repeated --only flags
const only = [];
for (let i = 0; i < argv.length; i++) if (argv[i] === '--only' && argv[i + 1]) only.push(argv[++i]);
const args = parseArgs(argv.filter((a, i) => a !== '--only' && argv[i - 1] !== '--only'));

if (!args.store || !args.theme) die('Usage: node scripts/safe-push.js --store <store> --theme <id> --only <file> [...]');
if (only.length === 0) die('BLOCKED: list the changed files with --only (full pushes are not allowed)');
if (only.length > 3) die('BLOCKED: more than 3 files. This is a risky fix: propose it and wait for approval.');
for (const f of only) {
  if (/settings_data\.json$/.test(f)) die('BLOCKED: settings_data.json values are never changed by the agent');
  if (f.includes('*') || f.includes('..')) die(`BLOCKED: wildcards and ".." are not allowed in --only (${f})`);
  // Other glob characters would let the CLI match more files than listed.
  if (/[?[\]{}!]/.test(f)) die(`BLOCKED: glob characters (? [ ] { } !) are not allowed in --only (${f})`);
}

const cfg = loadStore(args.store, { scopes: [] });
const themeId = String(args.theme);

if (!isAgentDuplicate(cfg.slug, themeId)) {
  die(`BLOCKED: theme ${themeId} was not created by duplicate-theme.js. The fixer may only write to its own duplicates.`, 2);
}

const g = await guard(cfg, themeId);
if (!g.ok) die(g.message, g.code);

const dir = args.path ? path.resolve(args.path) : workThemeDir(cfg.slug, themeId);
for (const f of only) {
  const p = path.join(dir, f);
  if (!fs.existsSync(p)) die(`BLOCKED: ${f} not found in ${dir}`);
  // A directory would push everything inside it.
  if (!fs.statSync(p).isFile()) die(`BLOCKED: ${f} is not a regular file`);
}

const flags = ['theme', 'push', '--theme', themeId, '--path', dir, '--nodelete', '--no-input', '--json'];
for (const f of only) flags.push('--only', f);
const res = await runShopify(flags, { cfg });
if (res.code !== 0) die(`Push failed (exit ${res.code}): ${res.stderr.trim().split('\n').slice(-3).join(' ')}`);
console.log(`Pushed ${only.length} file(s) to duplicate theme ${themeId}: ${only.join(', ')}`);
