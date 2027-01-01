#!/usr/bin/env node
// Claude Code PreToolUse hook (Read / Edit / Write / MultiEdit / NotebookEdit).
// - never read .env files (rule 3)
// - never edit settings_data.json (fix policy "Never")
// - theme edits only inside work/<store>/<duplicate_theme_id>/ (rule 1: fixes on a duplicate)
// - never write secrets into files
// - dashboard sandbox: when the dashboard runs Claude headless it sets QA_EDIT_ROOT (the only
//   folder Claude may change) and QA_READ_ROOTS (the only folders it may read, separated like PATH).
//   Store text reaches those prompts, so a prompt injection must not be able to edit the
//   agent's own scripts or the clone's .git/ (hooks, config), or read login state.
import fs from 'node:fs';
import path from 'node:path';
import { SECRET_PATTERNS } from '../lib/redact.js';
import { IS_WIN, here, isMain, toPosix } from '../lib/platform.js';

const ROOT = fs.realpathSync.native(path.resolve(here(import.meta.url), '..', '..'));
const THEME_DIR = /(^|\/)(layout|sections|snippets|blocks|templates|assets|config|locales)\//i;

function registeredDuplicates() {
  try {
    // Only well-formed entries count: a store like "../.." would otherwise unlock any folder.
    return JSON.parse(fs.readFileSync(path.join(ROOT, '.qa-state', 'duplicates.json'), 'utf8'))
      .filter((d) => /^[a-z0-9][a-z0-9-]*$/.test(String(d?.store)) && /^\d{6,}$|^(git|clone)-[\w-]+$/.test(String(d?.theme_id)))
      .map((d) => real(path.join(ROOT, 'work', d.store, String(d.theme_id))) + path.sep);
  } catch {
    return [];
  }
}

const inside = (abs, dir) => abs === dir || abs.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);

/** The path with every link followed; parts that do not exist yet are kept as written. */
function real(p) {
  try {
    return fs.realpathSync.native(p); // also gives the real upper/lower case: Windows and macOS ignore case
  } catch {
    const up = path.dirname(p);
    return up === p ? p : path.join(real(up), path.basename(p));
  }
}

/** Windows: Git Bash writes D:\x as /d/x, and "name." or "name " open the same file as "name". */
export function systemPath(p) {
  if (!IS_WIN) return path.resolve(p);
  const abs = path.resolve(String(p).replace(/^\/([a-z])(?=\/|$)/i, '$1:/'));
  return abs.split(path.sep).map((part, i) => (i ? part.replace(/[. ]+$/, '') : part)).join(path.sep);
}

/** Extra limits for headless runs started by the dashboard (see QA_EDIT_ROOT above). */
function sandbox(tool, abs, env) {
  const reading = ['Read', 'Grep', 'Glob'].includes(tool);
  if (reading) {
    if (!env.QA_READ_ROOTS) return null;
    const roots = env.QA_READ_ROOTS.split(path.delimiter).filter(Boolean).map((r) => real(path.resolve(r)));
    if (!abs) return 'Dashboard sandbox: give Grep/Glob a path inside the theme clone or the run folder.';
    return roots.some((r) => inside(abs, r)) ? null : `Dashboard sandbox: reading is limited to ${roots.join(', ')}.`;
  }
  if (!env.QA_EDIT_ROOT) return null;
  const root = real(path.resolve(env.QA_EDIT_ROOT));
  if (!abs || !inside(abs, root)) return `Dashboard sandbox: edit only files inside ${root}.`;
  if (path.relative(root, abs).split(path.sep).some((d) => d.toLowerCase() === '.git')) return 'Dashboard sandbox: never edit .git/ (hooks and config run code).';
  return null;
}

export function check(tool, input, env = process.env) {
  const file = input?.file_path || input?.notebook_path || input?.path;
  const abs0 = file ? real(systemPath(file)) : null; // a link must not lead out of an allowed folder
  // "file:stream" is a second name for a file on Windows.
  if (IS_WIN && abs0 && abs0.slice(2).includes(':')) return 'Rule 3: file streams (name:stream) are not allowed.';
  // Grep/Glob name files by pattern.
  for (const p of [input?.glob, tool === 'Glob' && input?.pattern]) if (p && /(^|[/\\{,*])\.env(?!\.example)/i.test(p)) return 'Rule 3: .env holds secrets; never search it from the agent.';
  const boxed = sandbox(tool, abs0, env);
  if (boxed) return boxed;
  if (!file) return null;
  const abs = abs0;
  const base = path.basename(abs);

  if ([base, path.basename(file)].some((b) => /^\.env(\..+)?$/i.test(b) && b.toLowerCase() !== '.env.example')) return 'Rule 3: .env holds secrets; never read or write it from the agent.';
  if (['Read', 'Grep', 'Glob'].includes(tool)) return null;

  if (base.toLowerCase() === 'settings_data.json') return 'Fix policy: settings_data.json values are never changed by the agent.';

  // .qa-state/ is the agent's trust anchor (registered duplicates, logins): only scripts write it.
  if (abs.startsWith(path.join(ROOT, '.qa-state') + path.sep)) return 'Rule 1: .qa-state/ is written only by the agent scripts, never edited directly.';

  const content = [input.content, input.new_string, input.new_source, ...(input.edits || []).map((e) => e.new_string)].filter(Boolean).join('\n');
  for (const { id, re } of SECRET_PATTERNS) {
    re.lastIndex = 0;
    if (re.test(content)) return `Rule 3: content contains a secret (${id}). Reference an env var name instead.`;
  }

  const insideRepo = abs.startsWith(ROOT + path.sep);
  const rel = insideRepo ? path.relative(ROOT, abs) : abs;
  // Any file in a theme folder counts (images and fonts too), not only code files.
  const looksLikeTheme = THEME_DIR.test(toPosix(rel));
  if (looksLikeTheme && !(insideRepo && rel.startsWith('tests' + path.sep))) {
    const dups = registeredDuplicates();
    if (!dups.some((d) => abs.startsWith(d))) {
      return 'Rule 1: theme files are edited only in work/<store>/<duplicate_id>/ created by scripts/duplicate-theme.js (never the client checkout or live theme).';
    }
  }
  return null;
}

if (isMain(import.meta.url)) {
  let input = {};
  try {
    input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
  } catch {
    // Unreadable hook input: refuse rather than let an unchecked file access through.
    console.error('BLOCKED by QA agent policy: could not read the file request to check it.');
    process.exit(2);
  }
  const why = check(input.tool_name, input.tool_input || {});
  if (why) {
    console.error(`BLOCKED by QA agent policy: ${why}`);
    process.exit(2);
  }
  process.exit(0);
}
