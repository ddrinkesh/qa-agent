#!/usr/bin/env node
// Claude Code PreToolUse hook (Read / Edit / Write / MultiEdit / NotebookEdit).
// - never read .env files (rule 3)
// - never edit settings_data.json (fix policy "Never")
// - theme edits only inside work/<store>/<duplicate_theme_id>/ (rule 1: fixes on a duplicate)
// - never write secrets into files
import fs from 'node:fs';
import path from 'node:path';
import { SECRET_PATTERNS } from '../lib/redact.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
const THEME_DIR = /(^|\/)(layout|sections|snippets|blocks|templates|assets|config|locales)\//;

function registeredDuplicates() {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, '.qa-state', 'duplicates.json'), 'utf8')).map((d) => path.join(ROOT, 'work', d.store, String(d.theme_id)) + path.sep);
  } catch {
    return [];
  }
}

export function check(tool, input) {
  const file = input?.file_path || input?.notebook_path || input?.path;
  if (!file) return null;
  const abs = path.resolve(file);
  const base = path.basename(abs);

  if (/^\.env(\..+)?$/.test(base) && base !== '.env.example') return 'Rule 3: .env holds secrets; never read or write it from the agent.';
  if (tool === 'Read') return null;

  if (base === 'settings_data.json') return 'Fix policy: settings_data.json values are never changed by the agent.';

  const content = [input.content, input.new_string, ...(input.edits || []).map((e) => e.new_string)].filter(Boolean).join('\n');
  for (const { id, re } of SECRET_PATTERNS) {
    re.lastIndex = 0;
    if (re.test(content)) return `Rule 3: content contains a secret (${id}). Reference an env var name instead.`;
  }

  const insideRepo = abs.startsWith(ROOT + path.sep);
  const rel = insideRepo ? path.relative(ROOT, abs) : abs;
  const looksLikeTheme = THEME_DIR.test(rel) && /\.(liquid|json|js|css|scss|svg)$/.test(base);
  if (looksLikeTheme && !(insideRepo && rel.startsWith('tests' + path.sep))) {
    const dups = registeredDuplicates();
    if (!dups.some((d) => abs.startsWith(d))) {
      return 'Rule 1: theme files are edited only in work/<store>/<duplicate_id>/ created by scripts/duplicate-theme.js (never the client checkout or live theme).';
    }
  }
  return null;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let input = {};
  try {
    input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
  } catch {
    process.exit(0);
  }
  const why = check(input.tool_name, input.tool_input || {});
  if (why) {
    console.error(`BLOCKED by QA agent policy: ${why}`);
    process.exit(2);
  }
  process.exit(0);
}
