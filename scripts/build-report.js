#!/usr/bin/env node
// Build report.json + report.md (CLAUDE.md report format) from a run directory.
// The markdown is a DRAFT: Claude triage (agents/triage.md) confirms category and
// severity, merges causes and writes the final report into reports/.
//
//   node scripts/build-report.js --run-dir results/<store>/<run>   (or --store <store> for latest run)
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, die } from './lib/args.js';
import { loadStore } from './lib/config.js';
import { finding, readFindingsDir, mergeFindings, settleRepeats, countFindings, isUncertain, areaScore, AREAS, SEVERITIES, SCORE_FORMULA, REPEAT_MARK } from './lib/findings.js';
import { latestRunDir, writeJson } from './lib/state.js';
import { redact, redactDeep } from './lib/redact.js';
import { REFUSED_LIMIT } from './lib/store-fetch.js';
import { isMain } from './lib/platform.js';

const readJson = (f, fb = null) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return fb;
  }
};

/** Walk the Playwright JSON report: failures, flaky tests, skipped, totals. */
export function parsePlaywright(report) {
  const tests = [];
  const walk = (suite, trail) => {
    for (const s of suite.suites || []) walk(s, [...trail, s.title].filter(Boolean));
    for (const spec of suite.specs || []) {
      for (const t of spec.tests || []) {
        const results = t.results || [];
        const last = results[results.length - 1] || {};
        // A first try ended by the repeat check did not fail: Narad asked for a second look.
        const real = results.filter((r) => r.error && !String(r.error.message || '').includes(REPEAT_MARK));
        const ran = results.filter((r) => !['skipped', 'interrupted'].includes(r.status));
        const err = real[0]?.error;
        const skipped = (t.annotations || []).find((a) => a.type === 'skip' && a.description)?.description;
        let status = t.status;
        if (results.length > 1 && last.status === 'skipped') status = 'skipped';
        else if (status === 'flaky' && !real.length) status = 'expected';
        else if (status === 'unexpected' && ran.length > 1 && real.length < ran.length) status = 'flaky';
        tests.push({
          title: [...trail, spec.title].join(' › '),
          file: spec.file,
          line: spec.line,
          project: t.projectName,
          status, // expected | unexpected | flaky | skipped
          tries: { total: results.length, ran: ran.map((r) => r.retry ?? results.indexOf(r)) },
          notRepeated: results.length > 1 && last.status === 'skipped' ? skipped || 'the repeat was skipped' : undefined,
          tags: spec.tags || [],
          duration: results.reduce((s, r) => s + (r.duration || 0), 0),
          error: err ? redact(String(err.message || '').replace(/\u001b\[[0-9;]*m/g, '')).slice(0, 800) : undefined,
          attachments: (last.attachments || []).filter((a) => a.path && /png|zip/.test(a.contentType || a.name)).map((a) => ({ name: a.name, path: a.path })),
          skipReason: last.annotations?.find?.((a) => a.type === 'skip')?.description || (t.annotations || []).find((a) => a.type === 'skip')?.description,
        });
      }
    }
  };
  for (const s of report?.suites || []) walk(s, [s.title].filter((x) => x && !x.endsWith('.js')));
  const count = (st) => tests.filter((t) => t.status === st).length;
  return { tests, totals: { total: tests.length, passed: count('expected'), failed: count('unexpected'), flaky: count('flaky'), skipped: count('skipped') } };
}

/** Why Playwright ran no test at all (login or setup failed), or null when tests ran. */
export function noTestsReason(report) {
  if (parsePlaywright(report).totals.total) return null;
  const message = String(report?.errors?.[0]?.message || '').replace(/\u001b\[[0-9;]*m/g, '').split('\n')[0].replace(/^Error: /, '');
  return redact(message) || 'No browser test ran';
}

const AREA_BY_TAG = { '@a11y': 'a11y', '@seo': 'seo', '@design': 'design', '@ux': 'ux', '@security': 'security', '@speed': 'speed' };

export function buildReport(runDir) {
  const meta = readJson(path.join(runDir, 'run.json'), {});
  const urls = readJson(path.join(runDir, 'urls.json'), {});
  const raw = path.join(runDir, 'raw');

  const all = [];
  // Findings from a first attempt and its retry merge into one issue (same dedupe key).
  const recorded = readFindingsDir(path.join(raw, 'findings'));
  const pw = parsePlaywright(readJson(path.join(raw, 'playwright.json'), {}));
  // Seen on both tries = confirmed, on one of two = unstable.
  all.push(...settleRepeats(recorded, new Map(pw.tests.map((t) => [`${t.title}|${t.project || ''}`, t.tries]))));
  const scopes = meta.scopes || AREAS;

  // Failed / flaky Playwright tests without a recorded finding become findings themselves
  // Most severe recorded finding per full test title + device (project name = finding device).
  // A low finding on mobile must not hide a hard failure on desktop.
  const rank = (s) => (SEVERITIES.includes(s) ? SEVERITIES.indexOf(s) : SEVERITIES.length);
  const recordedTests = new Map();
  for (const f of all) {
    if (!f.test) continue;
    const k = `${f.test}|${f.device || ''}`;
    if (!recordedTests.has(k) || rank(f.severity) < rank(recordedTests.get(k))) recordedTests.set(k, f.severity);
  }
  for (const t of pw.tests) {
    const recordedHere = recordedTests.get(`${t.title}|${t.project || ''}`);
    if (t.status === 'flaky') {
      if (recordedHere !== undefined) continue; // the finding itself says it is unstable
      all.push(finding({ source: 'playwright', check: 'flaky-test', area: 'functional', severity: 'low', category: 'flaky', title: `Failed on one of two tries: ${t.title}`, device: t.project, evidence: t.error, file: t.file, line: t.line }));
    } else if (t.status === 'unexpected') {
      const tagged = t.tags.map((x) => AREA_BY_TAG[x]).filter((a) => a && scopes.includes(a));
      const area = t.tags.includes('@functional') && scopes.includes('functional') ? 'functional' : tagged[0] || 'functional';
      const visual = /toHaveScreenshot|screenshot/i.test(t.error || '');
      const missingBaseline = /snapshot doesn.t exist|missing/i.test(t.error || '');
      // Skip only if that test on that device already recorded a finding at least as severe (high).
      if (!visual && recordedHere !== undefined && rank(recordedHere) <= rank('high')) continue;
      all.push(
        finding({
          // One check id per test, so each failing test costs its own score deduction.
          source: 'playwright', check: visual ? (missingBaseline ? 'visual-no-baseline' : 'visual-diff') : `test-failed:${t.file || ''}:${t.line || ''}`, area: visual ? 'design' : area,
          severity: visual ? (missingBaseline ? 'low' : 'medium') : 'high', category: 'needs-human',
          title: visual ? (missingBaseline ? `No approved baseline: ${t.title}` : `Visual difference vs baseline: ${t.title}`) : `Test failed twice: ${t.title}`,
          device: t.project, evidence: t.error, screenshot: t.attachments[0]?.path ? path.relative(runDir, t.attachments[0].path) : undefined,
        }),
      );
    }
  }

  const speed = readJson(path.join(raw, 'speed.json'));
  if (speed) all.push(...speed.findings);
  const tc = readJson(path.join(raw, 'theme-check.json'));
  if (tc) all.push(...tc.findings);
  const sec = readJson(path.join(raw, 'security.json'), []);
  all.push(...sec);
  const cr = readJson(path.join(raw, 'code-review.json'), []);
  all.push(...cr);

  // What the store refused to show (bot protection, rate limit): not run, not passed, not a finding.
  const refusedLines = fs.existsSync(path.join(raw, 'not-tested.jsonl')) ? fs.readFileSync(path.join(raw, 'not-tested.jsonl'), 'utf8').split('\n').filter(Boolean) : [];
  const notTested = refusedLines.flatMap((l) => {
    try {
      return [JSON.parse(l)];
    } catch {
      return [];
    }
  });
  if (urls.refused?.length) notTested.push({ test: 'Finding pages to test', reason: `${urls.refused.length} request(s) refused, first: ${urls.refused[0]}`, stopped: false });
  for (const t of pw.tests) if (t.notRepeated) notTested.push({ test: t.title, device: t.project, tags: t.tags, reason: `It failed once and could not be repeated: ${t.notRepeated}`, stopped: true });
  // Setup hints (one line each), not findings about the store.
  const setup = [...new Set(notTested.filter((n) => n.kind === 'setup').map((n) => n.reason))];
  for (let i = notTested.length - 1; i >= 0; i--) if (notTested[i].kind === 'setup') notTested.splice(i, 1);
  // No Functional score when a critical-path check (@smoke or the buying walk) could not run.
  const pathRefused = notTested.some((n) => n.stopped && (n.tags?.includes('@smoke') || /shopper walk: browse/.test(n.test)));

  // Checks the user did not select stay out, also when a selected test noticed them. What the person
  // asked for in their own words always counts.
  const issues = mergeFindings(all.filter((f) => scopes.includes(f.area) || f.source === 'request')).map((f, i) => ({ id: `QA-${String(i + 1).padStart(3, '0')}`, ...f, triage: 'pending' }));

  // An area whose producing step failed, or whose raw output is missing, has no score (n/a):
  // a check that did not run must not look like a clean 100.
  const stepFailed = (name) => !!meta.steps?.[name] && meta.steps[name].status !== 'ok';
  const missing = (file) => !fs.existsSync(path.join(raw, file));
  // The store stopped letting us in (tests/support/fixtures.js): the few tests before that say nothing
  // about a whole area, so no browser area gets a score.
  const refusedPages = missing('refused-pages.txt') ? 0 : fs.readFileSync(path.join(raw, 'refused-pages.txt'), 'utf8').split('\n').filter(Boolean).length;
  const blocked = refusedPages >= REFUSED_LIMIT ? { done: pw.totals.passed + pw.totals.failed + pw.totals.flaky, total: pw.totals.total } : null;
  const browserIncomplete = stepFailed('playwright') || missing('playwright.json') || !pw.totals.total || !!blocked;
  const incomplete = {
    functional: browserIncomplete || pathRefused,
    design: browserIncomplete,
    ux: browserIncomplete,
    a11y: browserIncomplete,
    seo: browserIncomplete,
    // static part is required; the runtime part only counts when the playwright step ran
    security: stepFailed('static') || missing('security.json') || stepFailed('playwright'),
    code: stepFailed('static') || missing('code-review.json') || missing('theme-check.json'),
    speed: stepFailed('speed') || missing('speed.json'),
  };
  const scores = {};
  for (const area of AREAS) {
    const inArea = issues.filter((f) => f.area === area);
    const ran = (meta.scopes || AREAS).includes(area);
    scores[area] = ran && !incomplete[area] ? areaScore(inArea) : null;
  }
  if (scores.speed !== null) {
    // Speed = median mobile preview performance; null without one successful Lighthouse row.
    const mob = (speed?.rows || []).filter((r) => r.device === 'mobile' && r.preview && !r.preview.error && typeof r.preview.performance === 'number').map((r) => r.preview.performance);
    const s = [...mob].sort((a, b) => a - b);
    scores.speed = s.length ? s[Math.floor((s.length - 1) / 2)] : null;
  }
  const counts = countFindings(issues);

  const report = redactDeep({
    store: meta.store,
    store_name: meta.store_name,
    theme_id: meta.theme_id,
    access: meta.access || 'admin',
    target: meta.target || 'preview',
    rendered_theme: meta.rendered_theme || null,
    commit: meta.commit || 'n/a',
    date: meta.started_at,
    finished_at: meta.finished_at,
    scopes: meta.scopes,
    devices: meta.devices,
    ...(meta.pages ? { pages: meta.pages } : {}),
    steps: meta.steps,
    bad_finding_lines: recorded.badLines || 0,
    urls: urls.templates,
    not_tested: notTested,
    blocked,
    setup_notes: setup,
    discovery_notes: urls.notes || [],
    playwright: pw.totals,
    theme_check: tc?.summary || null,
    speed: speed ? { rows: speed.rows, field: speed.field, runs: speed.runs } : null,
    scores,
    score_formula: SCORE_FORMULA,
    counts,
    issues,
    needs_human: issues.filter(isUncertain).map((f) => f.id),
  });
  writeJson(path.join(runDir, 'report.json'), report);
  fs.writeFileSync(path.join(runDir, 'report.md'), renderMarkdown(report, pw));
  return report;
}

export const CERTAINTY = {
  confirmed: 'seen again when repeated',
  unstable: 'seen once, not seen when repeated',
  once: 'seen once, could not be repeated',
  'not-found': 'Narad could not find this control; check by hand',
};
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const fmtScore = (v) => (v === null || v === undefined ? 'n/a' : String(v));

export function renderMarkdown(r, pw) {
  const L = [];
  const date = (r.date || '').slice(0, 10);
  L.push(`# QA Report — ${r.store} — ${r.theme_id} — ${date} — commit ${r.commit}`);
  L.push('');
  L.push('> DRAFT generated by the engine. Categories and severities are hints until Claude triage (agents/triage.md) confirms them.');
  L.push('');
  if (r.target === 'live') {
    L.push(`> **Read-only LIVE audit** (${r.access} mode): the live theme${r.rendered_theme ? ` ${r.rendered_theme.id} "${r.rendered_theme.name}"` : ''} was tested. Nothing was written to the store, analytics beacons were blocked, and exploit-style payload tests were skipped.`);
    L.push('');
  } else if (r.access === 'storefront') {
    L.push(`> Storefront mode (no admin access): preview theme confirmed via window.Shopify.theme${r.rendered_theme ? ` (${r.rendered_theme.id} "${r.rendered_theme.name}")` : ''}.`);
    L.push('');
  }
  L.push(`**Summary:** Functional ${fmtScore(r.scores.functional)} / Design ${fmtScore(r.scores.design)} / UX ${fmtScore(r.scores.ux)} / A11y ${fmtScore(r.scores.a11y)} / SEO ${fmtScore(r.scores.seo)} / Speed ${fmtScore(r.scores.speed)} / Code ${fmtScore(r.scores.code)} / Security ${fmtScore(r.scores.security)}`);
  L.push('');
  L.push(`**Issues:** Critical ${r.counts.critical} · High ${r.counts.high} · Medium ${r.counts.medium} · Low ${r.counts.low} · Check by hand ${r.counts.check}`);
  L.push('');
  L.push(`**Run:** scopes ${(r.scopes || []).join(', ')} · devices ${(r.devices || []).join(', ')} · tests ${r.playwright.total} (passed ${r.playwright.passed}, failed ${r.playwright.failed}, flaky ${r.playwright.flaky}, skipped ${r.playwright.skipped})${r.theme_check ? ` · Theme Check errors ${r.theme_check.errors}, warnings ${r.theme_check.warnings}${r.theme_check.new_warnings !== null ? `, new ${r.theme_check.new_warnings}` : ''}` : ''}`);
  L.push('');
  if (r.not_tested?.length) {
    L.push('**Not tested (not run is not passed):**');
    const seen = new Set(r.not_tested.map((n) => `- ${n.test}: ${n.reason}`));
    L.push(...[...seen].slice(0, 20));
    if (seen.size > 20) L.push(`- and ${seen.size - 20} more in raw/not-tested.jsonl`);
    L.push('');
  }
  if (r.setup_notes?.length) {
    L.push(...r.setup_notes.map((n) => `**Setup:** ${n}`));
    L.push('');
  }
  if (r.bad_finding_lines) {
    L.push(`**Note:** ${r.bad_finding_lines} unreadable line(s) in raw/findings/*.jsonl were skipped (truncated output?).`);
    L.push('');
  }
  if (r.steps) {
    const failed = Object.entries(r.steps).filter(([, v]) => v.status !== 'ok');
    if (failed.length) {
      L.push('**Steps that did not complete:**');
      for (const [k, v] of failed) L.push(`- ${k}: ${v.status}${v.error ? ` — ${v.error}` : ''}`);
      L.push('');
    }
  }

  if (r.speed?.rows?.length) {
    L.push('## Page speed (Lighthouse median)');
    L.push('');
    L.push('| Template | Device | Score | LCP | TBT | CLS | Live vs preview | Main cause |');
    L.push('|---|---|---|---|---|---|---|---|');
    for (const row of r.speed.rows) {
      const p = row.preview || {};
      if (p.error) {
        L.push(`| ${row.template} | ${row.device} | error | | | | | ${p.error} |`);
        continue;
      }
      const cause = p.lcp_element?.selector ? `LCP: \`${p.lcp_element.selector.slice(0, 50)}\`` : p.long_tasks?.[0] ? `JS: ${p.long_tasks[0].url.split('/').pop()} ${p.long_tasks[0].ms} ms` : '';
      const live = row.live && !row.live.error ? `live ${row.live.performance} (${row.delta.performance >= 0 ? '+' : ''}${row.delta.performance})` : '';
      L.push(`| ${row.template} | ${row.device} | ${p.performance} | ${(p.lcp_ms / 1000).toFixed(2)} s | ${Math.round(p.tbt_ms)} ms | ${Number(p.cls).toFixed(3)} | ${live} | ${cause} |`);
    }
    const field = Object.entries(r.speed.field || {}).filter(([, f]) => f.available);
    L.push('');
    L.push(field.length ? `Field data (CrUX p75): ${field.map(([t, f]) => `${t}: ${JSON.stringify(f.url || f.origin)}`).join('; ')}` : 'Field data: not available (no PSI_API_KEY or not enough traffic).');
    L.push('');
  }

  L.push('## Issues');
  L.push('');
  const big = (f) => ['critical', 'high'].includes(f.severity);
  // Critical/High in full; Medium/Low code-area findings grouped per check to keep the report readable.
  const grouped = new Map();
  for (const f of r.issues) {
    if (!big(f) && f.area === 'code' && r.issues.filter((x) => x.check === f.check).length > 5) {
      if (!grouped.has(f.check)) grouped.set(f.check, []);
      grouped.get(f.check).push(f);
      continue;
    }
    L.push(`### ${f.id} [${cap(f.severity)}] [${f.category}] ${f.title}`);
    const where = [f.pages?.length ? f.pages.slice(0, 6).join(', ') : null, f.devices?.length ? f.devices.join(', ') : null].filter(Boolean).join(' · ');
    if (where) L.push(`- **Page + device:** ${where}`);
    if (CERTAINTY[f.certainty]) L.push(`- **Certainty:** ${CERTAINTY[f.certainty]}`);
    if (f.steps) L.push(`- **Steps:** ${(Array.isArray(f.steps) ? f.steps : [f.steps]).join(' → ')}`);
    if (f.expected || f.actual) L.push(`- **Expected vs actual:** ${f.expected ?? '—'} vs ${f.actual ?? '—'}`);
    if (f.file) L.push(`- **Cause:** \`${f.file}${f.line ? `:${f.line}` : ''}\``);
    else L.push('- **Cause:** unknown (triage)');
    if (f.evidence) L.push(`- **Evidence:** \`${String(f.evidence).replace(/`/g, "'").replace(/\n/g, ' ⏎ ').slice(0, 400)}\``);
    if (f.wcag) L.push(`- **WCAG:** ${f.wcag}`);
    if (f.screenshot) L.push(`- **Screenshot:** ${f.screenshot}`);
    if (f.fix) L.push(`- **Suggested fix:** ${f.fix}${f.safe_fix ? ' _(safe fix)_' : ''}`);
    L.push(`- _source: ${f.source} · check: ${f.check}${f.occurrences > 1 ? ` · ${f.occurrences} occurrences` : ''}_`);
    L.push('');
  }
  if (grouped.size) {
    L.push('### Grouped code findings');
    L.push('');
    L.push('| Check | Severity | Count | Examples | Suggested fix |');
    L.push('|---|---|---|---|---|');
    for (const [check, list] of grouped) {
      L.push(`| ${check} | ${list[0].severity} | ${list.length} | ${list.slice(0, 3).map((f) => `\`${f.file}:${f.line}\``).join(', ')} | ${list[0].fix || ''} |`);
    }
    L.push('');
  }

  L.push('## Fixes applied');
  L.push('');
  L.push('None (engine run). Fixes are applied only on request, on a duplicate theme, with before → after numbers.');
  L.push('');
  L.push('## Needs human');
  L.push('');
  const nh = r.issues.filter(isUncertain);
  L.push(nh.length ? nh.map((f) => `- ${f.id} ${f.title}`).join('\n') : 'None.');
  L.push('');
  L.push('---');
  L.push(`Scores: ${r.score_formula}`);
  if (pw?.tests?.length) {
    const skipped = pw.tests.filter((t) => t.status === 'skipped' && t.skipReason && !/only$/.test(t.skipReason));
    if (skipped.length) {
      L.push('');
      L.push('Skipped checks (not run, not passed): ' + [...new Set(skipped.map((t) => `${t.title.split(' › ').pop()} — ${t.skipReason}`))].slice(0, 15).join('; '));
    }
  }
  return redact(L.join('\n')) + '\n';
}

if (isMain(import.meta.url)) {
  const args = parseArgs();
  let dir = args['run-dir'];
  if (!dir && args.store) {
    loadStore(args.store, { scopes: [] });
    dir = latestRunDir(args.store);
  }
  if (!dir || !fs.existsSync(dir)) die('Usage: node scripts/build-report.js --run-dir <dir> | --store <store>');
  const r = buildReport(path.resolve(dir));
  console.log(`Report: ${path.join(dir, 'report.md')} — Critical ${r.counts.critical}, High ${r.counts.high}, Medium ${r.counts.medium}, Low ${r.counts.low}`);
}
