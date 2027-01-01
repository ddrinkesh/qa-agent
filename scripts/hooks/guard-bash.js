#!/usr/bin/env node
// Claude Code PreToolUse hook (Bash, and PowerShell on Windows). Enforces CLAUDE.md hard rules at the harness level,
// so a rule is not only a written instruction. Exit 2 = block; stderr is shown to Claude.
import fs from 'node:fs';
import path from 'node:path';
import { check as checkFile, systemPath } from './guard-files.js';
import { IS_WIN, here, isMain } from '../lib/platform.js';

const ROOT = fs.realpathSync.native(path.resolve(here(import.meta.url), '..', '..'));
const THEME_DIRS = '(?:work|sections|snippets|templates|layout|assets|config|locales|blocks)';

// The colon form ("theme:push") and "npx @shopify/cli theme push" are the same command.
const THEME = String.raw`\bshopify(?:/cli(?:@\S+)?)?\s+theme[\s:]+`;

export const RULES = [
  { re: new RegExp(`${THEME}publish\\b`), why: 'Rule 1: never publish a theme. A human publishes after review.' },
  { re: new RegExp(`${THEME}delete\\b`), why: 'Rule 6: never delete themes or theme files.' },
  { re: new RegExp(`${THEME}(push|dev|share|rename)\\b`), why: 'Rule 1: theme writes only through scripts/safe-push.js (guard + duplicate-only + no delete).' },
  { re: new RegExp(`${THEME}\\S+.*\\s(--live|-l|--allow-live|-a|--publish|-p)\\b`), why: 'Rule 1: live theme flags are never allowed.' },
  { re: /\btheme[\s:]+check\b.*\s(-a|--auto-correct)\b/, why: 'Auto-correct rewrites files; fix by hand on a duplicate theme only.' },
  { re: /\bshopify\s+app\b/, why: 'Fix policy: never touch app code.' },
  { re: /(^|[\s;&|])(cat|less|more|head|tail|bat|grep|rg|awk|sed|cp|scp|curl|base64|xxd)\b[^|;&]*(^|[\s/'"])\.env(?![\w.-]*example)(\.[\w-]+)?\b/, why: 'Rule 3: never read or copy .env. Scripts read secrets from env themselves.' },
  { re: /(^|[\s;&|])(printenv|env)(\s+-\S+)*(\s*$|\s*[|;&>])/, why: 'Rule 3: printing the environment would expose tokens.' },
  { re: /\b(echo|printf)\b[^|;&]*\$\{?\w*(TOKEN|PASSWORD|SECRET|KEY)\w*/i, why: 'Rule 3: never print secrets.' },
  { re: /\b(export\s+-p|declare\s+-\w*[px])\b|(^|[;&|]\s*)set\s*($|[;&|])/, why: 'Rule 3: listing shell variables would expose tokens.' },
  { re: /(console\.(log|dir|error|info)|JSON\.stringify|util\.inspect|print)\s*\(\s*(process\.env|os\.environ)\s*[,)]/, why: 'Rule 3: printing the environment would expose tokens.' },
  { re: /(\bsource\s+|(^|[;&|(]\s*)\.\s+|<\s*)[^\s;&|]*\.env(?![\w.-]*example)\b/, why: 'Rule 3: never load or read .env in a shell. Scripts read secrets from env themselves.' },
  { re: /\bnode\b[^;&|]*\s(-p\w*|--print)\b[^;&|]*process\.env\b|\/proc\/[^\s/]+\/environ\b/, why: 'Rule 3: printing the environment would expose tokens.' },
  { re: /\bset\s+-x\b/, why: 'Rule 3: shell tracing can print secrets.' },
  { re: /\bgit\s+(add|commit)\b[^;&|]*(\s|\/)\.env(\s|$)/, why: 'Rule 3: never commit .env.' },
  { re: /\bgit\s+add\s+(-A|--all|\.)(\s|$)/, why: 'Stage files by name; a blanket add can commit results/ or secrets.' },
  { re: new RegExp(`\\b(?:rm|unlink|shred)\\s+(-\\w*\\s+)*[^;&|]*\\b${THEME_DIRS}(/|\\s|$)`), why: 'Rule 6: never delete theme files; propose deletion in the report.' },
  { re: new RegExp(`\\bfind\\b[^;&|]*\\b${THEME_DIRS}\\b[^;&|]*\\s-delete\\b`), why: 'Rule 6: never delete theme files; propose deletion in the report.' },
  { re: /\bfind\b[^;&|]*\.liquid\b[^;&|]*\s-(delete|exec\s+rm)\b/, why: 'Rule 6: never delete theme files; propose deletion in the report.' },
  { re: /\bgit\b[^;&|]*\bclean\b[^;&|]*\s(-\w*f|--force\b)/, why: 'Rule 6: git clean deletes files.' },
  { re: /(\bsed\s+(-\w+\s+)*-i|\b(cp|mv|tee|truncate|dd)\b|>)[^;&|]*settings_data\.json/, why: 'Fix policy: settings_data.json values are never changed by the agent.' },
  { re: /\bgh\s+pr\s+merge\b/, why: 'Rule 1: never merge. A human reviews and merges the pull request.' },
  { re: /\bcurl\b[^;&|]*\/admin\/api\//, why: 'Rule 5: no direct Admin API calls; store settings and content are read-only for the agent.' },
  { re: /\bnode\s+scripts\/safe-push\.js\b[^;&|]*--(live|allow-live|publish)\b/, why: 'Rule 1.' },
];

// The same rules in PowerShell words (any upper/lower case).
const PS_RULES = [
  { re: /\b(get-childitem|get-item|gci|gi|dir|ls)\s+([^;|&]*\s)?['"]?env:/i, why: 'Rule 3: printing the environment would expose tokens.' },
  { re: /\bGetEnvironmentVariables?\b/i, why: 'Rule 3: printing the environment would expose tokens.' },
  { re: /\$(\{env:|env:)\w*(TOKEN|PASSWORD|SECRET|KEY)\w*(?!\w*\}?\s*=)/i, why: 'Rule 3: never print secrets.' },
  { re: new RegExp(`\\b(?:remove-item|ri|del|erase|rd|rmdir|rm)\\s[^;&|]*\\b${THEME_DIRS}(/|['"\\s]|$)`, 'i'), why: 'Rule 6: never delete theme files; propose deletion in the report.' },
  { re: /\.liquid\b.*\|\s*(remove-item|ri|del|erase|rm)\b/i, why: 'Rule 6: never delete theme files; propose deletion in the report.' },
  { re: /\b(set-content|add-content|clear-content|out-file|copy-item|move-item|sc|ac|cpi|mi)\b[^;&|]*settings_data\.json/i, why: 'Fix policy: settings_data.json values are never changed by the agent.' },
  { re: /\b(invoke-webrequest|invoke-restmethod|iwr|irm)\b[^;&|]*\/admin\/api\//i, why: 'Rule 5: no direct Admin API calls; store settings and content are read-only for the agent.' },
];
const PS_WRITE = /^(set-content|add-content|clear-content|out-file|tee-object|copy-item|move-item|rename-item|new-item|sc|ac|clc|cpi|copy|mi|move|ren|rni|ni)$/i;

// Theme clones live in work/. Pushing them, or opening pull requests from them, is done only
// by the dashboard's "Send fixes to GitHub" button after a person confirms (rule 1).
const PUSH = /\bgit(\s+-[cC]\s+\S+|\s+--?[\w-]+(=\S+)?)*\s+push\b|\bgh\s+pr\s+create\b/;

/** Absolute path of a name in a command run in `cwd`. */
const at = (cwd, p) => {
  const base = systemPath(cwd || ROOT);
  const abs = IS_WIN && /^\/[a-z](\/|$)/i.test(p) ? systemPath(p) : systemPath(path.resolve(base, p));
  try {
    return fs.realpathSync.native(abs);
  } catch {
    return abs;
  }
};
const unquote = (s) => s.replace(/^['"]|['"]$/g, '');
/** Files a command writes in place: redirects, tee, sed -i, cp/mv targets. */
function writtenFiles(cmd) {
  const out = [...cmd.matchAll(/(?<![=<>-])>{1,2}\s*([^\s;&|<>()]+)/g)].map((m) => m[1]);
  for (const part of cmd.split(/[;&|\n]+/)) {
    const words = (part.match(/'[^']*'|"[^"]*"|\S+/g) || []).map(unquote);
    const ps = words.findIndex((w) => PS_WRITE.test(w));
    if (ps >= 0) out.push(...words.slice(ps + 1).filter((w) => /[\\/]/.test(w) && !w.startsWith('-')));
    const at = words.findIndex((w) => /^(sed|perl|tee|truncate|cp|mv|install)$/.test(w));
    if (at < 0) continue;
    const args = words.slice(at + 1).filter((w) => !w.startsWith('-'));
    if (/^(sed|perl)$/.test(words[at])) {
      if (words.slice(at + 1).some((w) => /^-\w*i|^--in-place/.test(w))) out.push(...args);
    } else if (words[at] === 'cp' || words[at] === 'install') out.push(args.at(-1));
    else out.push(...args);
  }
  return out.filter((f) => f && !f.startsWith('/dev/')).map(unquote);
}

export function check(command, cwd = '') {
  // shopify.cmd, GIT.EXE and shopify are the same program on Windows; macOS ignores case too.
  const cmd = String(command || '').replace(/\b(shopify|git|gh|npx|node|curl)(\.(?:cmd|exe|ps1))?(?=[\s'"]|$)/gi, (_, name) => name.toLowerCase());
  const why = checkText(cmd, cwd);
  // The rules are written with "/". On Windows a path can also be written with "\".
  return why || (IS_WIN && cmd.includes('\\') ? checkText(cmd.replaceAll('\\', '/'), cwd) : null);
}

function checkText(cmd, cwd) {
  for (const r of [...RULES, ...PS_RULES]) if (r.re.test(cmd)) return r.why;
  // Text handed to a program (<<'E' ... E) is not a command: only the lines around it are read below.
  const own = cmd.replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n\s*\2(?=\n|$)/g, '$3');
  if (/(^|[\s/'"=<@:])\.env(?![\w.-]*example)(\.[\w-]+)?(?=$|[\s'";&|)<>:])/i.test(own.replace(/--exclude(-dir)?[= ]\S+/g, ''))) return 'Rule 3: never read or copy .env. Scripts read secrets from env themselves.';
  if (PUSH.test(own)) {
    const dirs = [cwd, ...[...own.matchAll(/(?:\bcd|\s-C)\s+(\S+)/g)].map((m) => unquote(m[1]))].filter(Boolean).map((d) => at(cwd, d) + path.sep);
    if (dirs.some((d) => !d.startsWith(ROOT + path.sep) || d.startsWith(path.join(ROOT, 'work') + path.sep))) return 'Rule 1: never push a theme from a Claude session. The dashboard button does it after a person confirms.';
  }
  for (const f of writtenFiles(own)) {
    const why = checkFile('Write', { file_path: at(cwd, f) }, {});
    if (why) return why;
  }
  return null;
}

if (isMain(import.meta.url)) {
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
