#!/usr/bin/env node
// Claude Code PreToolUse hook (Bash). Enforces CLAUDE.md hard rules at the harness level,
// so a rule is not only a written instruction. Exit 2 = block; stderr is shown to Claude.
import fs from 'node:fs';

export const RULES = [
  { re: /\bshopify\s+theme\s+publish\b/, why: 'Rule 1: never publish a theme. A human publishes after review.' },
  { re: /\bshopify\s+theme\s+delete\b/, why: 'Rule 6: never delete themes or theme files.' },
  { re: /\bshopify\s+theme\s+(push|dev|share|rename)\b/, why: 'Rule 1: theme writes only through scripts/safe-push.js (guard + duplicate-only + no delete).' },
  { re: /\bshopify\s+theme\s+\S+.*\s(--live|-l|--allow-live|-a|--publish|-p)\b/, why: 'Rule 1: live theme flags are never allowed.' },
  { re: /\btheme\s+check\b.*\s(-a|--auto-correct)\b/, why: 'Auto-correct rewrites files; fix by hand on a duplicate theme only.' },
  { re: /\bshopify\s+app\b/, why: 'Fix policy: never touch app code.' },
  { re: /(^|[\s;&|])(cat|less|more|head|tail|bat|grep|rg|awk|sed|cp|scp|curl|base64|xxd)\b[^|;&]*(^|[\s/'"])\.env(?![\w.-]*example)(\.[\w-]+)?\b/, why: 'Rule 3: never read or copy .env. Scripts read secrets from env themselves.' },
  { re: /(^|[\s;&|])(printenv|env)(\s*$|\s*[|;&>])/, why: 'Rule 3: printing the environment would expose tokens.' },
  { re: /\becho\b[^|;&]*\$\{?\w*(TOKEN|PASSWORD|SECRET|KEY)\w*/i, why: 'Rule 3: never print secrets.' },
  { re: /\bset\s+-x\b/, why: 'Rule 3: shell tracing can print secrets.' },
  { re: /\bgit\s+(add|commit)\b[^;&|]*(\s|\/)\.env(\s|$)/, why: 'Rule 3: never commit .env.' },
  { re: /\bgit\s+add\s+(-A|--all|\.)(\s|$)/, why: 'Stage files by name; a blanket add can commit results/ or secrets.' },
  { re: /\brm\s+(-\w*\s+)*[^;&|]*\b(work|sections|snippets|templates|layout|assets|config|locales|blocks)\//, why: 'Rule 6: never delete theme files; propose deletion in the report.' },
  { re: /\bcurl\b[^;&|]*\/admin\/api\//, why: 'Rule 5: no direct Admin API calls; store settings and content are read-only for the agent.' },
  { re: /\bnode\s+scripts\/safe-push\.js\b[^;&|]*--(live|allow-live|publish)\b/, why: 'Rule 1.' },
];

export function check(command) {
  const cmd = String(command || '');
  for (const r of RULES) if (r.re.test(cmd)) return r.why;
  return null;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let input = {};
  try {
    input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
  } catch {
    process.exit(0);
  }
  const why = check(input?.tool_input?.command);
  if (why) {
    console.error(`BLOCKED by QA agent policy: ${why}`);
    process.exit(2);
  }
  process.exit(0);
}
