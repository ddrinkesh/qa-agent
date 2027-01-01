#!/usr/bin/env node
// Approve the current preview theme screenshots as the new visual baseline.
// A QA/Developer must look at the screenshots first (PLANNING.md §5 screen 7).
//
//   npm run baseline -- --store <store> --yes [--templates home,product]
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { parseArgs, list, die } from './lib/args.js';
import { loadStore, PLAYWRIGHT, ROOT } from './lib/config.js';
import { newRunId, runDir } from './lib/state.js';
import { guard } from './guard-theme.js';
import { checkStorefront } from './lib/storefront-guard.js';

const args = parseArgs();
if (!args.store) die('Usage: npm run baseline -- --store <store> --yes [--templates home,product]');
if (!args.yes) die('Look at the latest run screenshots first, then re-run with --yes to approve them as the baseline.');
const cfg = loadStore(args.store, { scopes: ['design'] });
const g = cfg.access === 'storefront' ? await checkStorefront(cfg) : await guard(cfg, cfg.preview_theme_id);
if (!g.ok) die(g.message, g.code);

const templates = list(args.templates);
const grep = templates.length ? `@design.*(${templates.join('|')})|visual: (${templates.join('|')})$` : '@design';
const env = { ...process.env, QA_STORE: cfg.slug, QA_RUN_DIR: runDir(cfg.slug, `${newRunId()}-baseline`), QA_THEME_ID: String(cfg.preview_theme_id), QA_BROWSERS: 'chromium' };
const r = spawnSync(process.execPath, [PLAYWRIGHT, 'test', '--grep', grep, '--update-snapshots=all'], { cwd: ROOT, env, stdio: 'inherit' });

let who = 'unknown';
try {
  who = execFileSync('git', ['config', 'user.name'], { encoding: 'utf8' }).trim();
} catch {}
const log = path.join(ROOT, 'baselines', cfg.slug, 'APPROVALS.md');
fs.mkdirSync(path.dirname(log), { recursive: true });
fs.appendFileSync(log, `- ${new Date().toISOString()} · approved by ${who} · theme ${cfg.preview_theme_id} · templates ${templates.join(', ') || 'all'} · exit ${r.status}\n`);
if (r.status !== 0) die('Playwright ended with an error: some page pictures were NOT updated. Read the output above, then run this again.', r.status || 1);
console.log(`Baseline updated for ${cfg.slug}. Logged in baselines/${cfg.slug}/APPROVALS.md`);

