#!/usr/bin/env node
// Run Shopify Theme Check and compare against the previous run for this store.
// CODE-REVIEW.md: zero errors; no new warnings compared with the previous run.
//
//   node scripts/theme-check.js --path <theme_dir> [--store <store>] [--out file.json]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { parseArgs, die } from './lib/args.js';
import { ROOT } from './lib/config.js';
import { runShopify, parseJsonOutput } from './lib/shopify-cli.js';
import { finding } from './lib/findings.js';
import { writeJson } from './lib/state.js';
import { isMain } from './lib/platform.js';

const SEV = { error: 'high', warning: 'low', suggestion: 'low', info: 'low', style: 'low' };
// Theme Check errors by real impact (CLAUDE.md severity). Unlisted errors stay High.
const ERROR_SEV = {
  MatchingTranslations: 'medium', ValidSchemaTranslations: 'medium', TranslationKeyExists: 'medium',
  ImgWidthAndHeight: 'medium', ParserBlockingScript: 'medium', RemoteAsset: 'low', DeprecatedTag: 'low',
};

/** Warnings that were not there before; a second copy of a known warning in the same file is new too. */
export function newWarningsOf(now, before) {
  const sig = (i) => `${i.file}|${i.check}|${i.message}`;
  const known = new Map();
  for (const i of before) known.set(sig(i), (known.get(sig(i)) || 0) + 1);
  return now.filter((i) => {
    if (i.severity === 'error') return false;
    const left = known.get(sig(i)) || 0;
    known.set(sig(i), left - 1);
    return left <= 0;
  });
}

export async function themeCheck(themePath, { store } = {}) {
  const res = await runShopify(['theme', 'check', '--path', themePath, '--output', 'json', '--fail-level', 'crash'], { timeoutMs: 15 * 60_000 });
  let data;
  try {
    data = parseJsonOutput(res.stdout);
  } catch {
    throw new Error(`Theme Check did not return JSON (exit ${res.code}): ${res.stderr.trim().split('\n').slice(-3).join(' ')}`);
  }
  // CLI 3.x+ returns { valid, issues: [...] }; older versions return [{ path, offenses }]
  const issues = Array.isArray(data)
    ? data.flatMap((f) => (f.offenses || []).map((o) => ({ filePath: f.path, check: o.check, severity: ['error', 'warning', 'info'][o.severity] || o.severity, startRow: o.start_row, message: o.message })))
    : data.issues || [];

  const norm = issues.map((i) => ({
    file: path.relative(themePath, path.resolve(themePath, i.filePath)).split(path.sep).join('/'),
    line: (i.startRow ?? 0) + 1,
    check: i.check,
    severity: String(i.severity).toLowerCase(),
    message: i.message,
  }));

  // Baseline comparison (per store + theme path): two themes of one store never share a baseline.
  const pathHash = crypto.createHash('sha1').update(path.resolve(themePath)).digest('hex').slice(0, 10);
  const baseFile = store ? path.join(ROOT, '.qa-state', 'theme-check', `${store}-${pathHash}.json`) : null;
  let previous = null;
  if (baseFile && fs.existsSync(baseFile)) previous = JSON.parse(fs.readFileSync(baseFile, 'utf8'));
  const newWarnings = previous ? newWarningsOf(norm, previous.issues || []) : [];

  const errors = norm.filter((i) => i.severity === 'error');
  const findings = [
    ...errors.map((i) => finding({ source: 'theme-check', check: `TC-${i.check}`, area: 'code', severity: ERROR_SEV[i.check] || 'high', category: 'bug', title: `Theme Check error: ${i.check}`, file: i.file, line: i.line, evidence: i.message, fix: 'Fix the Theme Check error.' })),
    ...newWarnings.map((i) => finding({ source: 'theme-check', check: `TC-${i.check}`, area: 'code', severity: 'medium', category: 'bug', title: `New Theme Check warning: ${i.check}`, file: i.file, line: i.line, evidence: i.message, fix: 'Fix the new warning (no new warnings allowed).' })),
  ];
  // First run for this store (no baseline): list existing warnings grouped by check, as Low.
  // Later runs report only new warnings, so the report is not flooded with known debt.
  const byCheck = {};
  if (!previous) for (const i of norm) if (i.severity !== 'error') (byCheck[i.check] ||= []).push(i);
  for (const [check, list] of Object.entries(byCheck)) {
    findings.push(finding({ source: 'theme-check', check: `TC-${check}`, area: 'code', severity: SEV[list[0].severity] || 'low', category: 'bug', title: `Theme Check ${list[0].severity}: ${check} (${list.length}×)`, file: list[0].file, line: list[0].line, evidence: list.slice(0, 5).map((i) => `${i.file}:${i.line} ${i.message}`).join('\n'), fix: 'See Theme Check docs for this check.' }));
  }

  const summary = {
    total: norm.length,
    errors: errors.length,
    warnings: norm.length - errors.length,
    new_warnings: previous ? newWarnings.length : null,
    baseline: previous ? previous.date : null,
  };
  // Writes only when no baseline exists yet, unless force (--save-baseline) is given.
  const saveBaseline = ({ force = false } = {}) => {
    if (!baseFile || (fs.existsSync(baseFile) && !force)) return false;
    writeJson(baseFile, { date: new Date().toISOString(), theme_path: path.resolve(themePath), issues: norm });
    return true;
  };
  return { summary, issues: norm, findings, saveBaseline };
}

if (isMain(import.meta.url)) {
  const args = parseArgs();
  if (!args.path) die('Usage: node scripts/theme-check.js --path <theme_dir> [--store <store>] [--out file.json] [--save-baseline]');
  const r = await themeCheck(path.resolve(args.path), { store: args.store });
  if (args.out) writeJson(args.out, { summary: r.summary, issues: r.issues, findings: r.findings });
  if (args['save-baseline']) r.saveBaseline({ force: true });
  console.log(`Theme Check: ${JSON.stringify(r.summary)}`);
  process.exit(r.summary.errors ? 1 : 0);
}
