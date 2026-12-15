#!/usr/bin/env node
// Fix target for stores without admin access (storefront mode), or whenever fixes should
// go through code review instead of a duplicate theme.
//
//   node scripts/fix-branch.js --store <store> [--base <ref>]
//
// Creates a NEW local branch qa-fix/<store>-<stamp> from <ref> (default HEAD) of
// local_theme_path, checked out as a separate git worktree in work/<store>/git-<stamp>/.
// The developer's own checkout is not touched. Nothing is pushed and nothing reaches Shopify:
// a developer reviews the branch, pushes it / opens a PR, and deploys.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseArgs, die } from './lib/args.js';
import { loadStore, ROOT } from './lib/config.js';
import { registerDuplicate, workThemeDir } from './lib/state.js';

const args = parseArgs();
if (!args.store) die('Usage: node scripts/fix-branch.js --store <store> [--base <ref>]');
const cfg = loadStore(args.store, { scopes: ['code'] });
const repo = cfg.local_theme_path;
if (!repo || !fs.existsSync(repo)) die('BLOCKED: local_theme_path is not set or does not exist. Fix branches are made from the local theme repo.');

const git = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
try {
  git('rev-parse', '--is-inside-work-tree');
} catch {
  die(`BLOCKED: ${repo} is not a git repository`);
}

const base = String(args.base || 'HEAD');
if (!/^[\w./-]+$/.test(base)) die('BLOCKED: invalid --base ref');
let baseCommit;
try {
  baseCommit = git('rev-parse', '--short', `${base}^{commit}`);
} catch {
  die(`BLOCKED: ref ${base} not found in ${repo}`);
}

const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);
const id = `git-${stamp}`;
const branch = `qa-fix/${cfg.slug}-${stamp}`;
const dir = workThemeDir(cfg.slug, id);
if (fs.existsSync(dir)) die(`BLOCKED: ${dir} already exists`);
fs.mkdirSync(path.dirname(dir), { recursive: true });

try {
  git('worktree', 'add', '-b', branch, dir, baseCommit);
} catch (e) {
  die(`git worktree add failed: ${String(e.stderr || e.message).trim()}`);
}

registerDuplicate({ store: cfg.slug, theme_id: id, type: 'git', branch, base: baseCommit, repo });
console.log(JSON.stringify({ type: 'git', theme_id: id, branch, base_commit: baseCommit, path: path.relative(ROOT, dir) }, null, 2));
