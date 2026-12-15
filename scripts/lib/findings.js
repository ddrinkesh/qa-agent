// Shared finding model used by every check and by the report builder.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { redact } from './redact.js';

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
    file: f.file,
    line: f.line,
    evidence: f.evidence === undefined ? undefined : redact(typeof f.evidence === 'string' ? f.evidence : JSON.stringify(f.evidence)).slice(0, 2000),
    expected: f.expected,
    actual: f.actual === undefined ? undefined : redact(String(f.actual)).slice(0, 1000),
    steps: f.steps,
    fix: f.fix,
    safe_fix: !!f.safe_fix,
    screenshot: f.screenshot,
    wcag: f.wcag,
  };
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  out.key = dedupeKey(out);
  return out;
}

/** Same cause on several pages = one issue (PROMPTS.md triage). */
export function dedupeKey(f) {
  const msg = String(f.title || '').replace(/\d+(\.\d+)?/g, '#');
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

/** Merge duplicates: keeps the highest severity, collects pages and devices. */
export function mergeFindings(list) {
  const map = new Map();
  const rank = (s) => SEVERITIES.indexOf(s);
  for (const f of list) {
    const k = f.key || dedupeKey(f);
    const cur = map.get(k);
    if (!cur) {
      map.set(k, { ...f, pages: f.page ? [f.page] : [], devices: f.device ? [f.device] : [], occurrences: 1 });
      continue;
    }
    cur.occurrences++;
    if (f.page && !cur.pages.includes(f.page)) cur.pages.push(f.page);
    if (f.device && !cur.devices.includes(f.device)) cur.devices.push(f.device);
    if (rank(f.severity) < rank(cur.severity)) cur.severity = f.severity;
  }
  return [...map.values()].sort((a, b) => rank(a.severity) - rank(b.severity) || a.area.localeCompare(b.area));
}

/**
 * Area score 0-100. Transparent formula, printed in every report:
 * 100 - 25*C - 10*H - 4*M - 1*L, counting each distinct problem type (check + severity) once,
 * so one pattern repeated in 40 files costs the same as in 1 file. Floor 0.
 * Content/platform issues are excluded (the theme cannot fix them).
 */
export function areaScore(findings) {
  const w = { critical: 25, high: 10, medium: 4, low: 1 };
  const types = new Set();
  for (const f of findings) if (!['content', 'platform'].includes(f.category)) types.add(`${f.check}|${f.severity}`);
  let s = 100;
  for (const t of types) s -= w[t.split('|')[1]] || 0;
  return Math.max(0, s);
}

export const SCORE_FORMULA = '100 − 25×Critical − 10×High − 4×Medium − 1×Low per area, counting each distinct problem type once (content/platform excluded); Speed = median Lighthouse mobile performance score; n/a = area not in this run.';
