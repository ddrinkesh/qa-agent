#!/usr/bin/env node
// Run pipeline (PLANNING.md §8):
//   1 load config + secrets  2 guard  3 discover  4 checks  5 (Claude triage)  6 report
//
//   npm run qa -- --store <store> [--scope all|functional,a11y,...] [--theme <id>] [--devices mobile,desktop] [--browsers chromium,firefox] [--save-baseline]
//
// Exit codes: 0 run complete (issues may exist) · 1 engine/config error · 2 guard blocked
//             3 run finished and report written, but one or more steps failed (see run.json)
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { parseArgs, list, die } from './lib/args.js';
import { loadStore, SCOPES, ROOT } from './lib/config.js';
import { newRunId, runDir as mkRunDir, writeJson } from './lib/state.js';
import { redact } from './lib/redact.js';
import { guard } from './guard-theme.js';
import { resolveThemePath } from './pull-theme.js';
import { themeCheck } from './theme-check.js';
import { scanTheme } from './security-scan.js';
import { reviewTheme } from './code-review.js';
import { runSpeed } from './lighthouse.js';
import { buildReport } from './build-report.js';
import { login } from './lib/storefront-auth.js';
import { discover } from './discover.js';
import { checkStorefront } from './lib/storefront-guard.js';

const TAGS = { functional: ['@functional', '@checkout'], design: ['@design'], ux: ['@ux'], a11y: ['@a11y'], seo: ['@seo'], security: ['@security'] };

const args = parseArgs();
if (!args.store) die('Usage: npm run qa -- --store <store> [--scope all|functional,design,ux,a11y,seo,speed,code,security] [--theme <id>] [--devices mobile,desktop]');

const scopeArg = list(args.scope, ['all']);
const scopes = scopeArg.includes('all') ? [...SCOPES] : scopeArg;
const unknown = scopes.filter((s) => !SCOPES.includes(s));
if (unknown.length) die(`Unknown scope(s): ${unknown.join(', ')}. Use: all, ${SCOPES.join(', ')}`);

let cfg;
try {
  cfg = loadStore(args.store, { scopes });
} catch (e) {
  die(e.message);
}
for (const w of cfg._warnings) console.warn(`warning: ${w}`);

const themeId = String(args.theme || cfg.preview_theme_id || '');
cfg.preview_theme_id = themeId;
// Security has static + runtime parts; without a domain only the static part runs.
const offline = !cfg.domain;
const browserScopes = offline ? [] : scopes.filter((s) => TAGS[s]);
if (offline && scopes.some((s) => TAGS[s] && s !== 'security')) die('Browser scopes need domain + preview_theme_id in the store config.');
if (offline) console.warn('warning: no domain in store config: running static checks only (no guard, no storefront)');

// 2. Guard (PLANNING.md §8 step 2)
//    admin mode: Admin API role check; the target must not be the live theme.
//    storefront mode: read-only; window.Shopify.theme must be the requested theme;
//    the live theme is allowed only with audit_live: true (read-only audit).
let target = 'preview';
let renderedTheme = null;
if (!offline) {
  const g = cfg.access === 'storefront' ? await checkStorefront(cfg) : await guard(cfg, themeId);
  console.log(g.message);
  if (!g.ok) process.exit(g.code === 2 ? 2 : 1);
  if (g.target) target = g.target;
  if (g.theme) renderedTheme = { id: String(g.theme.id), name: g.theme.name, role: g.theme.role ?? null };
}
const liveAudit = target === 'live';

const runId = newRunId();
const dir = mkRunDir(cfg.slug, runId);
fs.mkdirSync(path.join(dir, 'raw', 'findings'), { recursive: true });
const meta = {
  store: cfg.slug,
  store_name: cfg.name,
  theme_id: themeId || renderedTheme?.id || 'live',
  access: cfg.access,
  target,
  rendered_theme: renderedTheme,
  scopes,
  devices: list(args.devices, cfg.devices),
  browsers: list(args.browsers, cfg.browsers),
  started_at: new Date().toISOString(),
  steps: {},
};
const saveMeta = () => writeJson(path.join(dir, 'run.json'), meta);
saveMeta();
console.log(`Run ${runId} → ${path.relative(ROOT, dir)}`);

async function step(name, fn) {
  const t0 = Date.now();
  try {
    const r = await fn();
    meta.steps[name] = { status: 'ok', ms: Date.now() - t0, ...(r && typeof r === 'object' && !Array.isArray(r) ? r : {}) };
  } catch (e) {
    meta.steps[name] = { status: 'error', ms: Date.now() - t0, error: redact(e.message).slice(0, 500) };
    console.error(`  ✗ ${name}: ${redact(e.message)}`);
  }
  saveMeta();
}

function runPlaywright() {
  const grep = browserScopes.flatMap((s) => TAGS[s]).join('|');
  const env = { ...process.env, QA_STORE: cfg.slug, QA_RUN_DIR: dir, QA_THEME_ID: themeId, QA_TARGET: target, QA_WORKERS: process.env.QA_WORKERS || (liveAudit ? '2' : '4'), QA_DEVICES: meta.devices.join(','), QA_BROWSERS: meta.browsers.join(',') };
  const log = fs.createWriteStream(path.join(dir, 'raw', 'playwright.log'));
  return new Promise((resolve, reject) => {
    const child = spawn('npx', ['playwright', 'test', '--grep', grep], { cwd: ROOT, env });
    let tail = '';
    const onData = (d) => {
      const s = redact(String(d));
      log.write(s);
      tail = (tail + s).slice(-3000);
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', reject);
    child.on('close', (code) => {
      log.end();
      const report = path.join(dir, 'raw', 'playwright.json');
      if (!fs.existsSync(report)) return reject(new Error(`Playwright produced no report (exit ${code}). Last output: ${tail.split('\n').slice(-6).join(' | ')}`));
      const summary = tail.match(/(\d+ (passed|failed|flaky|skipped)[^\n]*)/g)?.slice(-4).join(', ');
      console.log(`  playwright: ${summary || `exit ${code}`}`);
      resolve({ exit: code });
    });
  });
}

// 3+4. Checks. Static checks run alongside Playwright; Lighthouse runs last, alone,
// so CPU load from other checks does not distort the lab numbers.
const parallel = [];
if (browserScopes.length) parallel.push(step('playwright', runPlaywright));

if (scopes.includes('code') || scopes.includes('security')) {
  parallel.push(
    step('static', async () => {
      const tp = await resolveThemePath(cfg, themeId);
      meta.theme_path = path.relative(ROOT, tp.path) || tp.path;
      meta.theme_source = tp.source;
      try {
        meta.commit = execFileSync('git', ['-C', tp.path, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
        const dirty = execFileSync('git', ['-C', tp.path, 'status', '--porcelain'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
        if (dirty) meta.commit += '-dirty';
      } catch {
        meta.commit = tp.source === 'local' ? 'no-git' : `pulled-${new Date().toISOString().slice(0, 10)}`;
      }
      if (scopes.includes('security')) {
        const sec = scanTheme(tp.path, { apps: cfg.apps });
        writeJson(path.join(dir, 'raw', 'security.json'), sec);
        console.log(`  security scan: ${sec.length} finding(s)`);
      }
      if (scopes.includes('code')) {
        const cr = reviewTheme(tp.path);
        writeJson(path.join(dir, 'raw', 'code-review.json'), cr);
        console.log(`  code review: ${cr.length} finding(s)`);
        const tc = await themeCheck(tp.path, { store: cfg.slug });
        writeJson(path.join(dir, 'raw', 'theme-check.json'), { summary: tc.summary, issues: tc.issues, findings: tc.findings });
        // Baseline is written only on the first run for this theme path, or with --save-baseline,
        // so a new warning keeps showing until it is fixed (or deliberately accepted).
        tc.saveBaseline({ force: !!args['save-baseline'] });
        console.log(`  theme check: ${tc.summary.errors} error(s), ${tc.summary.warnings} warning(s)${tc.summary.new_warnings !== null ? `, ${tc.summary.new_warnings} new` : ''}`);
      }
      return { theme_path: meta.theme_path };
    }),
  );
}
await Promise.all(parallel);

if (scopes.includes('speed')) {
  // Speed-only runs: no Playwright global setup ran, so log in and discover here.
  if (!fs.existsSync(path.join(dir, 'urls.json'))) {
    await step('discover', async () => {
      const s = await login(cfg);
      try {
        const get = async (p) => {
          const r = await s.context.request.get(p, { maxRedirects: 3, timeout: 30_000 });
          return { status: r.status(), text: await r.text() };
        };
        writeJson(path.join(dir, 'urls.json'), { ...(await discover(cfg, get)), theme_id: themeId, protected: s.protected });
      } finally {
        await s.browser.close();
      }
    });
  }
  await step('speed', async () => {
    const r = await runSpeed(cfg, { runDir: dir, compareLive: liveAudit ? false : undefined, devices: meta.devices.includes('desktop') ? ['mobile', 'desktop'] : ['mobile'] });
    return { rows: r.rows.length };
  });
}

meta.finished_at = new Date().toISOString();
saveMeta();

// 6. Report (draft; Claude triage finalises)
const report = buildReport(dir);
console.log(`\nScores: ${Object.entries(report.scores).map(([k, v]) => `${k} ${v ?? 'n/a'}`).join(' · ')}`);
console.log(`Issues: Critical ${report.counts.critical} · High ${report.counts.high} · Medium ${report.counts.medium} · Low ${report.counts.low} · needs-human ${report.needs_human.length}`);
console.log(`Draft report: ${path.relative(ROOT, path.join(dir, 'report.md'))}`);
console.log(`Data:         ${path.relative(ROOT, path.join(dir, 'report.json'))}`);
const failedSteps = Object.entries(meta.steps).filter(([, v]) => v.status !== 'ok');
if (failedSteps.length) {
  console.log(`Incomplete steps: ${failedSteps.map(([k]) => k).join(', ')} (see run.json)`);
  process.exitCode = 3;
}
