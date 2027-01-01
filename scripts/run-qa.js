#!/usr/bin/env node
// Run pipeline (PLANNING.md §8):
//   1 load config + secrets  2 guard  3 discover  4 checks  5 (Claude triage)  6 report
//
//   npm run qa -- --store <store> [--scope all|functional,a11y,...] [--theme <id>] [--devices mobile,desktop] [--browsers chromium,firefox] [--save-baseline]
//                 [--pages home,cart]   only these kinds of pages (see scripts/lib/pages.js); without it: the whole store
//                 [--resume results/<store>/<run>]   continue an interrupted run (finished steps are kept)
//
// Exit codes: 0 run complete (issues may exist) · 1 engine/config error · 2 guard blocked
//             3 run finished and report written, but one or more steps failed (see run.json)
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { parseArgs, list, die } from './lib/args.js';
import { loadStore, SCOPES, PLAYWRIGHT, ROOT } from './lib/config.js';
import { newRunId, runDir as mkRunDir, writeJson } from './lib/state.js';
import { redact } from './lib/redact.js';
import { guard } from './guard-theme.js';
import { resolveThemePath, ownCommit } from './pull-theme.js';
import { themeCheck } from './theme-check.js';
import { scanTheme } from './security-scan.js';
import { reviewTheme } from './code-review.js';
import { runSpeed } from './lighthouse.js';
import { buildReport, noTestsReason } from './build-report.js';
import { login } from './lib/storefront-auth.js';
import { discoveryGet } from './lib/store-fetch.js';
import { discover } from './discover.js';
import { cleanPages, speedPages } from './lib/pages.js';
import { checkStorefront } from './lib/storefront-guard.js';

const TAGS = { functional: ['@functional', '@checkout'], design: ['@design'], ux: ['@ux'], a11y: ['@a11y'], seo: ['@seo'], security: ['@security'] };

const args = parseArgs();
if (!args.store) die('Usage: npm run qa -- --store <store> [--scope all|functional,design,ux,a11y,seo,speed,code,security] [--theme <id>] [--devices mobile,desktop]');

const scopeArg = list(args.scope, ['all']);
const scopes = scopeArg.includes('all') ? [...SCOPES] : scopeArg;
const unknown = scopes.filter((s) => !SCOPES.includes(s));
if (unknown.length) die(`Unknown scope(s): ${unknown.join(', ')}. Use: all, ${SCOPES.join(', ')}`);

const pages = cleanPages(args.pages);
if (args.pages && !pages.length && !String(args.pages).includes(',')) die(`Unknown page: ${args.pages}`);

let cfg;
try {
  cfg = loadStore(args.store, { scopes, themeId: args.theme });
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

// --resume <results/store/run>: continue an interrupted run of the same theme and scopes.
// Steps that finished there ("ok" in run.json, with their output files) are kept, not run again.
let resumed = null;
if (args.resume) {
  const want = path.resolve(ROOT, String(args.resume));
  const base = path.join(ROOT, 'results', cfg.slug) + path.sep;
  const old = (() => {
    try {
      return JSON.parse(fs.readFileSync(path.join(want, 'run.json'), 'utf8'));
    } catch {
      return null;
    }
  })();
  if (!want.startsWith(base)) console.warn(`warning: --resume ${args.resume} is not a run of ${cfg.slug}: starting a new run`);
  else if (!old) console.warn(`warning: --resume ${args.resume} has no run.json: starting a new run`);
  else if (String(old.theme_id) !== String(themeId || renderedTheme?.id || 'live') || [...old.scopes].sort().join() !== [...scopes].sort().join() || cleanPages(old.pages).join() !== pages.join()) console.warn('warning: the earlier run used another theme or other scopes: starting a new run');
  else resumed = { dir: want, meta: old };
}

const runId = resumed ? path.basename(resumed.dir) : newRunId();
const dir = resumed ? resumed.dir : mkRunDir(cfg.slug, runId);
fs.mkdirSync(path.join(dir, 'raw', 'findings'), { recursive: true });
const meta = resumed ? { ...resumed.meta, resumed_at: [...(resumed.meta.resumed_at || []), new Date().toISOString()], finished_at: undefined } : {
  store: cfg.slug,
  store_name: cfg.name,
  theme_id: themeId || renderedTheme?.id || 'live',
  access: cfg.access,
  target,
  rendered_theme: renderedTheme,
  scopes,
  ...(pages.length ? { pages } : {}),
  devices: list(args.devices, cfg.devices),
  browsers: list(args.browsers, cfg.browsers),
  started_at: new Date().toISOString(),
  steps: {},
};
const saveMeta = () => writeJson(path.join(dir, 'run.json'), meta);
saveMeta();
console.log(`Run ${runId} → ${path.relative(ROOT, dir)}`);

// Output files that prove a step finished (used when resuming).
const STEP_FILES = {
  playwright: () => ['raw/playwright.json'],
  static: () => [scopes.includes('security') && 'raw/security.json', scopes.includes('code') && 'raw/code-review.json', scopes.includes('code') && 'raw/theme-check.json'].filter(Boolean),
  discover: () => ['urls.json'],
  speed: () => ['raw/speed.json'],
};
const finished = (name) => meta.steps[name]?.status === 'ok' && (STEP_FILES[name]?.() || []).every((f) => fs.existsSync(path.join(dir, f)));

/** Before a step runs again in a resumed run: move its partial output aside so findings are not counted twice. */
function setAside(name) {
  if (!resumed || name !== 'playwright') return;
  const stale = path.join(dir, 'raw', `stale-${Date.now()}`);
  const move = (from) => {
    if (!fs.existsSync(from)) return;
    fs.mkdirSync(stale, { recursive: true });
    fs.renameSync(from, path.join(stale, path.basename(from)));
  };
  const fdir = path.join(dir, 'raw', 'findings');
  for (const f of fs.readdirSync(fdir)) if (/^pw-.*\.jsonl$/.test(f)) move(path.join(fdir, f));
  move(path.join(dir, 'raw', 'playwright.json'));
  move(path.join(dir, 'raw', 'playwright.log'));
}

async function step(name, fn) {
  if (resumed && finished(name)) {
    console.log(`  ${name}: kept from the interrupted attempt`);
    return;
  }
  setAside(name);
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
  const env = { ...process.env, QA_STORE: cfg.slug, QA_RUN_DIR: dir, QA_THEME_ID: themeId, QA_TARGET: target, QA_WORKERS: process.env.QA_WORKERS || (liveAudit ? '2' : '4'), QA_SCOPES: scopes.join(','), QA_PAGES: pages.join(','), QA_DEVICES: meta.devices.join(','), QA_BROWSERS: meta.browsers.join(',') };
  const log = fs.createWriteStream(path.join(dir, 'raw', 'playwright.log'));
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [PLAYWRIGHT, 'test', '--grep', grep], { cwd: ROOT, env });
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
      // Login or setup failed: Playwright still writes a report, with 0 tests. That is a failed step, not a clean store.
      const nothingRan = noTestsReason(JSON.parse(fs.readFileSync(report, 'utf8')));
      if (nothingRan) return reject(new Error(pages.length && /^No (tests found|browser test)/.test(nothingRan) ? 'These kinds of checks have no test for the pages you picked' : nothingRan));
      const summary = tail.match(/(\d+ (passed|failed|flaky|skipped)[^\n]*)/g)?.slice(-4).join(', ');
      console.log(`  playwright: ${summary || `exit ${code}`}`);
      resolve({ exit: code });
    });
  });
}

// 3+4. Checks. Static checks run alongside Playwright; Lighthouse runs last, alone,
// so CPU load from other checks does not distort the lab numbers.
if (resumed) console.log(`Resuming: ${Object.keys(meta.steps).filter(finished).join(', ') || 'no step'} already done`);
const parallel = [];
if (browserScopes.length) parallel.push(step('playwright', runPlaywright));

// Report only: there is no theme code to read. The report says so; the security score stays n/a.
if (!cfg.report_only && (scopes.includes('code') || scopes.includes('security'))) {
  parallel.push(
    step('static', async () => {
      const tp = await resolveThemePath(cfg, themeId, { refresh: true }); // yesterday's download is not today's theme
      meta.theme_path = path.relative(ROOT, tp.path) || tp.path;
      meta.theme_source = tp.source;
      meta.commit = ownCommit(tp.path) || (tp.source === 'local' ? 'no-git' : `pulled-${new Date().toISOString().slice(0, 10)}`);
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
  const urlsFile = path.join(dir, 'urls.json');
  if (fs.existsSync(urlsFile)) {
    // Found by the browser tests: an error from an earlier, interrupted attempt no longer counts.
    if (meta.steps.discover?.status === 'error') delete meta.steps.discover;
  } else {
    await step('discover', async () => {
      const s = await login(cfg, { runDir: dir });
      try {
        writeJson(path.join(dir, 'urls.json'), { ...(await discover(cfg, discoveryGet(s))), theme_id: themeId, protected: s.protected, store_hosts: s.store_hosts, store_origin: s.store_origin });
      } finally {
        await s.browser.close();
      }
    });
  }
  await step('speed', async () => {
    // Without a login Lighthouse would measure the password page and report a good score for it.
    if (!fs.existsSync(urlsFile)) throw new Error(`Not measured: ${meta.steps.discover?.error || 'no pages to test were found'}`);
    const r = await runSpeed(cfg, { runDir: dir, templates: speedPages(cfg.speed.templates, pages), compareLive: liveAudit ? false : undefined, devices: meta.devices.includes('desktop') ? ['mobile', 'desktop'] : ['mobile'] });
    return { rows: r.rows.length };
  });
}

meta.finished_at = new Date().toISOString();
saveMeta();

// 6. Report (draft; Claude triage finalises)
const report = buildReport(dir);
console.log(`\nScores: ${Object.entries(report.scores).map(([k, v]) => `${k} ${v ?? 'n/a'}`).join(' · ')}`);
console.log(`Issues: Critical ${report.counts.critical} · High ${report.counts.high} · Medium ${report.counts.medium} · Low ${report.counts.low} · check by hand ${report.counts.check}`);
console.log(`Draft report: ${path.relative(ROOT, path.join(dir, 'report.md'))}`);
console.log(`Data:         ${path.relative(ROOT, path.join(dir, 'report.json'))}`);
const failedSteps = Object.entries(meta.steps).filter(([, v]) => v.status !== 'ok');
if (failedSteps.length) {
  console.log(`Incomplete steps: ${failedSteps.map(([k]) => k).join(', ')} (see run.json)`);
  process.exitCode = 3;
}
