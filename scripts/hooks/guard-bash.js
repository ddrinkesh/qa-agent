#!/usr/bin/env node
// Claude Code PreToolUse hook (Bash). Enforces CLAUDE.md hard rules at the harness level,
// so a rule is not only a written instruction. Exit 2 = block; stderr is shown to Claude.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
const THEME_DIRS = '(?:work|sections|snippets|templates|layout|assets|config|locales|blocks)';

export const RULES = [
  { re: /\bshopify\s+theme\s+publish\b/, why: 'Rule 1: never publish a theme. A human publishes after review.' },
  { re: /\bshopify\s+theme\s+delete\b/, why: 'Rule 6: never delete themes or theme files.' },
  { re: /\bshopify\s+theme\s+(push|dev|share|rename)\b/, why: 'Rule 1: theme writes only through scripts/safe-push.js (guard + duplicate-only + no delete).' },
  { re: /\bshopify\s+theme\s+\S+.*\s(--live|-l|--allow-live|-a|--publish|-p)\b/, why: 'Rule 1: live theme flags are never allowed.' },
  { re: /\btheme\s+check\b.*\s(-a|--auto-correct)\b/, why: 'Auto-correct rewrites files; fix by hand on a duplicate theme only.' },
  { re: /\bshopify\s+app\b/, why: 'Fix policy: never touch app code.' },
  { re: /(^|[\s;&|])(cat|less|more|head|tail|bat|grep|rg|awk|sed|cp|scp|curl|base64|xxd)\b[^|;&]*(^|[\s/'"])\.env(?![\w.-]*example)(\.[\w-]+)?\b/, why: 'Rule 3: never read or copy .env. Scripts read secrets from env themselves.' },
  { re: /(^|[\s;&|])(printenv|env)(\s*$|\s*[|;&>])/, why: 'Rule 3: printing the environment would expose tokens.' },
  { re: /\b(echo|printf)\b[^|;&]*\$\{?\w*(TOKEN|PASSWORD|SECRET|KEY)\w*/i, why: 'Rule 3: never print secrets.' },
  { re: /\b(export\s+-p|declare\s+-\w*[px])\b|(^|[;&|]\s*)set\s*($|[;&|])/, why: 'Rule 3: listing shell variables would expose tokens.' },
  { re: /(console\.(log|dir|error|info)|JSON\.stringify|util\.inspect|print)\s*\(\s*(process\.env|os\.environ)\s*[,)]/, why: 'Rule 3: printing the environment would expose tokens.' },
  { re: /(\bsource\s+|(^|[;&|(]\s*)\.\s+|<\s*)[^\s;&|]*\.env(?![\w.-]*example)\b/, why: 'Rule 3: never load or read .env in a shell. Scripts read secrets from env themselves.' },
  { re: /\bset\s+-x\b/, why: 'Rule 3: shell tracing can print secrets.' },
  { re: /\bgit\s+(add|commit)\b[^;&|]*(\s|\/)\.env(\s|$)/, why: 'Rule 3: never commit .env.' },
  { re: /\bgit\s+add\s+(-A|--all|\.)(\s|$)/, why: 'Stage files by name; a blanket add can commit results/ or secrets.' },
  { re: new RegExp(`\\brm\\s+(-\\w*\\s+)*[^;&|]*\\b${THEME_DIRS}(/|\\s|$)`), why: 'Rule 6: never delete theme files; propose deletion in the report.' },
  { re: new RegExp(`\\bfind\\b[^;&|]*\\b${THEME_DIRS}\\b[^;&|]*\\s-delete\\b`), why: 'Rule 6: never delete theme files; propose deletion in the report.' },
  { re: /\bgit\b[^;&|]*\bclean\s+-\w*f/, why: 'Rule 6: git clean deletes files.' },
  { re: /(\bsed\s+(-\w+\s+)*-i|\b(cp|mv|tee|truncate|dd)\b|>)[^;&|]*settings_data\.json/, why: 'Fix policy: settings_data.json values are never changed by the agent.' },
  { re: /\bgh\s+pr\s+merge\b/, why: 'Rule 1: never merge. A human reviews and merges the pull request.' },
  { re: /\bcurl\b[^;&|]*\/admin\/api\//, why: 'Rule 5: no direct Admin API calls; store settings and content are read-only for the agent.' },
  { re: /\bnode\s+scripts\/safe-push\.js\b[^;&|]*--(live|allow-live|publish)\b/, why: 'Rule 1.' },
];

// Theme clones live in work/. Pushing them, or opening pull requests from them, is done only
// by the dashboard's "Send fixes to GitHub" button after a person confirms (rule 1).
const PUSH = /\bgit\b[^;&|]*\bpush\b|\bgh\s+pr\s+create\b/;

export function check(command, cwd = '') {
  const cmd = String(command || '');
  for (const r of RULES) if (r.re.test(cmd)) return r.why;
  const inWork = /(^|[\s'"=/])work\//.test(cmd) || (cwd && path.resolve(cwd).startsWith(path.join(ROOT, 'work') + path.sep));
  if (PUSH.test(cmd) && inWork) return 'Rule 1: never push a theme clone from a Claude session. The dashboard button does it after a person confirms.';
  return null;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let input = {};
  try {
    input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
  } catch {
    // Unreadable hook input: refuse rather than let an unchecked command run.
    console.error('BLOCKED by QA agent policy: could not read the command to check it.');
    process.exit(2);
  }
  const why = check(input?.tool_input?.command, input?.cwd);
  if (why) {
    console.error(`BLOCKED by QA agent policy: ${why}`);
    process.exit(2);
  }
  process.exit(0);
}
