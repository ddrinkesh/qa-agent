// Shared finding model used by every check and by the report builder.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { redact } from './redact.js';
import { toPosix } from './platform.js';

export const SEVERITIES = ['critical', 'high', 'medium', 'low'];
export const CATEGORIES = ['bug', 'flaky', 'app', 'content', 'platform', 'needs-human'];
export const AREAS = ['functional', 'design', 'ux', 'a11y', 'seo', 'speed', 'code', 'security'];

/**
 * @typedef {Object} Finding
 * @property {string} source    tool that produced it (playwright, axe, lighthouse, theme-check, security-scan, code-review)
 * @property {string} check     rule / check id
 * @property {string} area      one of AREAS
 * @property {string} title
 * @property {string} severity  one of SEVERITIES (a hint; Claude triage confirms)
 * @property {string} category  one of CATEGORIES (a hint; Claude triage confirms)
 * @property {string} [same]      problem id used instead of the title to recognise duplicates (titles differ per device)
 * @property {string} [certainty] confirmed (seen on the repeat too) | unstable (not seen on the repeat) |
 *                                once (could not be repeated) | not-found (Narad could not find the control)
 */
export function finding(f) {
  const out = {
    source: f.source,
    check: f.check,
    area: AREAS.includes(f.area) ? f.area : 'functional',
    title: redact(f.title),
    severity: SEVERITIES.includes(f.severity) ? f.severity : 'medium',
    category: CATEGORIES.includes(f.category) ? f.category : 'needs-human',
    page: f.page,
    device: f.device,
    file: toPosix(f.file),
    line: f.line,
    evidence: f.evidence === undefined ? undefined : redact(typeof f.evidence === 'string' ? f.evidence : JSON.stringify(f.evidence)).slice(0, 2000),
    expected: f.expected,
    actual: f.actual === undefined ? undefined : redact(String(f.actual)).slice(0, 1000),
    steps: f.steps,
    fix: f.fix,
    safe_fix: !!f.safe_fix,
    screenshot: toPosix(f.screenshot),
    wcag: f.wcag,
    certainty: f.certainty,
  };
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  out.key = dedupeKey(out, f.same);
  return out;
}

/** Same cause on several pages = one issue (PROMPTS.md triage). */
export function dedupeKey(f, same) {
  const msg = same || String(f.title || '').replace(/\d+(\.\d+)?/g, '#');
  return crypto.createHash('sha1').update([f.source, f.check, f.file || '', f.line || '', msg].join('|')).digest('hex').slice(0, 12);
}

export function appendFindings(file, list) {
  if (!list.length) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, list.map((f) => JSON.stringify(f)).join('\n') + '\n');
}

export function readFindingsDir(dir) {
  const out = [];
  // Lines that are not a JSON object (e.g. truncated by a killed worker) are skipped, not fatal.
  // The count is kept on the returned array as `badLines` so the report can mention it.
  out.badLines = 0;
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.jsonl')) continue;
    for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        const v = JSON.parse(line);
        if (v && typeof v === 'object' && !Array.isArray(v)) out.push(v);
        else out.badLines++;
      } catch {
        out.badLines++;
      }
    }
  }
  return out;
}

// What a shopper notices first: used to order equally severe findings.
const AREA_ORDER = ['functional', 'ux', 'design', 'security', 'a11y', 'speed', 'seo', 'code'];
export const areaRank = (a) => (AREA_ORDER.indexOf(a) + 1 || AREA_ORDER.length + 1);

// Different checks that hit the same problem. Listed once, under the most severe of them.
const SAME_PROBLEM = [
  ['J-menu-nav', 'G-mobile-menu'],
  ['J-search-open', 'S-input'],
  ['J-search-result', 'S-results'],
  ['J-add-to-cart', 'P-atc', 'P-atc-missing'],
  ['J-cart-qty', 'K-qty-change', 'K-qty-input'],
  ['J-checkout', 'K-checkout-reach', 'K-checkout-btn'],
  ['J-cart-open', 'K-drawer'],
  ['axe-target-size', 'A-target-size'],
];
const problemOf = (check) => SAME_PROBLEM.findIndex((g) => g.includes(check));
/** Shared id of checks that report the same problem, or null: another of them may report it in the re-test. */
export const problemKey = (f) => (problemOf(f.check) < 0 ? null : `problem-${problemOf(f.check)}`);

/** Findings a person must look at first: not proven to be a bug of the store. */
export const isUncertain = (f) => ['needs-human', 'flaky'].includes(f.category) || f.certainty === 'not-found';

/** Bugs per severity; everything uncertain is counted once under "check". */
export function countFindings(list) {
  const c = { critical: 0, high: 0, medium: 0, low: 0, check: 0 };
  for (const f of list) c[isUncertain(f) ? 'check' : f.severity]++;
  return c;
}

// ---- repeat check ----
/** Error text of a first try that Narad ends on purpose, so the same test runs again. */
export const REPEAT_MARK = 'QA repeat check:';
// Read from the page source or re-checked in place: a second visit adds nothing.
const NO_REPEAT = /^(L-|W-|G-(horizontal-scroll|broken-image|console-error|failed-request|js-exception|footer-link|http-status|translation-missing|liquid-error)|H-featured-link)/;
export const needsRepeat = (f) => ['functional', 'ux'].includes(f.area) && f.severity !== 'low' && f.category !== 'content' && !NO_REPEAT.test(f.check);

/**
 * Compare what each try of a test found.
 * @param findings recorded findings with { test, device, retry }
 * @param tries    Map "test|device" -> { ran: [retry numbers that really ran], total }
 */
export function settleRepeats(findings, tries) {
  const seen = new Map();
  const id = (f) => `${f.test}|${f.device || ''}|${f.key}`;
  for (const f of findings) seen.set(id(f), (seen.get(id(f)) || new Set()).add(f.retry ?? 0));
  return findings.map((f) => {
    const t = tries.get(`${f.test}|${f.device || ''}`);
    const missing = f.certainty === 'not-found';
    if ((f.certainty && !missing) || !t || t.total < 2 || NO_REPEAT.test(f.check)) return f;
    if (t.ran.length < 2) return missing ? f : { ...f, certainty: 'once', category: f.category === 'content' ? f.category : 'needs-human' };
    if (t.ran.every((n) => seen.get(id(f)).has(n))) return missing ? f : { ...f, certainty: 'confirmed' };
    if (['content', 'platform'].includes(f.category)) return f;
    return { ...f, certainty: 'unstable', category: 'flaky', severity: ['critical', 'high'].includes(f.severity) ? 'medium' : 'low' };
  });
}

/** Merge duplicates: keeps the highest severity, collects pages and devices. */
export function mergeFindings(list) {
  const map = new Map();
  const rank = (s) => SEVERITIES.indexOf(s);
  // Unstable sightings last: they never change what a confirmed one says.
  for (const f of [...list].sort((a, b) => (a.certainty === 'unstable') - (b.certainty === 'unstable'))) {
    const k = f.key || dedupeKey(f);
    const cur = map.get(k);
    if (!cur) {
      map.set(k, { ...f, pages: f.page ? [f.page] : [], devices: f.device ? [f.device] : [], occurrences: 1 });
      continue;
    }
    cur.occurrences++;
    if (f.certainty === 'unstable' && cur.certainty !== 'unstable') continue;
    if (f.certainty === 'confirmed') cur.certainty = 'confirmed';
    if (f.page && !cur.pages.includes(f.page)) cur.pages.push(f.page);
    if (f.device && !cur.devices.includes(f.device)) cur.devices.push(f.device);
    if (rank(f.severity) < rank(cur.severity)) cur.severity = f.severity;
  }
  const sorted = [...map.values()].sort((a, b) => rank(a.severity) - rank(b.severity) || areaRank(a.area) - areaRank(b.area));
  const out = [];
  for (const f of sorted) {
    const group = problemOf(f.check);
    const first = group < 0 ? null : out.find((x) => problemOf(x.check) === group && x.check !== f.check);
    if (!first) {
      out.push(f);
      continue;
    }
    first.also = [...new Set([...(first.also || []), f.check])];
    for (const k of ['pages', 'devices']) for (const v of f[k]) if (!first[k].includes(v)) first[k].push(v);
    first.occurrences += f.occurrences;
  }
  return out;
}

/**
 * Area score 0-100. Transparent formula, printed in every report:
 * 100 - 25*C - 10*H - 4*M - 1*L, counting each distinct problem type (check + severity) once,
 * so one pattern repeated in 40 files costs the same as in 1 file. Floor 0.
 * Content/platform issues are excluded (the theme cannot fix them), and so are unstable findings
 * and controls Narad could not find (not proven to be a fault).
 */
export function areaScore(findings) {
  const w = { critical: 25, high: 10, medium: 4, low: 1 };
  const types = new Set();
  for (const f of findings) if (!['content', 'platform', 'flaky'].includes(f.category) && f.certainty !== 'not-found') types.add(`${f.check}|${f.severity}`);
  let s = 100;
  for (const t of types) s -= w[t.split('|')[1]] || 0;
  return Math.max(0, s);
}

export const SCORE_FORMULA = '100 − 25×Critical − 10×High − 4×Medium − 1×Low per area, counting each distinct problem type once (content, platform, unstable and "not found" excluded); Speed = median Lighthouse mobile performance score; n/a = area not in this run.';
