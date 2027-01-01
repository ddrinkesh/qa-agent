// Setup check (what this PC needs), run history and audit log for the dashboard.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { chromium } from '@playwright/test';
import { ROOT } from '../lib/config.js';
import { STATE_DIR } from '../lib/state.js';
import { runClaude, extractJson } from '../lib/claude-headless.js';
import { gitAuthStatus } from '../lib/git-auth.js';
import { execCommand } from '../lib/platform.js';

export const DASH_DIR = process.env.QA_DASHBOARD_DIR || path.join(STATE_DIR, 'dashboard');

const run = (cmd, args, timeout = 20_000) =>
  new Promise((resolve) => {
    execCommand(cmd, args, { timeout, env: { ...process.env, NO_COLOR: '1', SHOPIFY_CLI_NO_ANALYTICS: '1' } }, (err, stdout, stderr) => resolve({ ok: !err, code: err?.code, out: String(stdout || ''), err: String(stderr || '') }));
  });

/** One value for the code in a folder (tests left out). It changes when a file changes. */
export function codeStamp(dir = path.join(ROOT, 'scripts')) {
  const hash = createHash('sha1');
  for (const f of fs.readdirSync(dir, { recursive: true }).map(String).sort()) {
    if (/\.(js|html)$/.test(f) && !/^test[\\/]/.test(f)) hash.update(f).update(fs.readFileSync(path.join(dir, f)));
  }
  return hash.digest('hex');
}
const STARTED_WITH = codeStamp();
/** True when Narad was updated while it was open: the page is then new and this program old, and they do not fit together. */
export const outdated = () => codeStamp() !== STARTED_WITH;

/** Each item: { key, label, status: ok|warn|fail, detail, fix } — fix = what to do on this PC. */
export async function health({ figma = false } = {}) {
  const items = [];
  const add = (key, label, status, detail, fix = '') => items.push({ key, label, status, detail, fix });

  if (outdated()) add('narad', 'Narad', 'fail', 'updated while it was open', 'Reload this page.');
  const major = Number(process.versions.node.split('.')[0]);
  add('node', 'Node.js', major >= 20 ? 'ok' : 'fail', `v${process.versions.node}`, 'Install Node.js 20 or newer.');

  let browserOk = false;
  try {
    browserOk = fs.existsSync(chromium.executablePath());
  } catch {
    /* not installed */
  }
  add('browser', 'Test browser (Chromium)', browserOk ? 'ok' : 'fail', browserOk ? 'installed' : 'missing', 'Run: qa (it installs it), or npx playwright install chromium');

  const [shop, claude, git, gname, gh, gauth] = await Promise.all([
    run('shopify', ['version']),
    run('claude', ['auth', 'status']),
    run('git', ['--version']),
    run('git', ['config', '--global', 'user.name']),
    run('gh', ['auth', 'status']),
    gitAuthStatus(),
  ]);
  add('shopify', 'Shopify CLI', shop.ok ? 'ok' : 'fail', shop.ok ? shop.out.trim().split('\n').pop() : 'not found', 'Install: npm install -g @shopify/cli. Each store needs one login on this PC: shopify theme list --store <shop>.myshopify.com');
  let cl = null;
  try {
    cl = JSON.parse(claude.out);
  } catch {
    /* not JSON */
  }
  add('claude', 'Claude Code (AI review and fixes)', cl?.loggedIn ? 'ok' : 'fail', cl?.loggedIn ? `logged in${cl.loginExpiresAt ? `, until ${cl.loginExpiresAt.slice(0, 10)}` : ''}` : 'not logged in', 'On this PC run: claude auth login');
  add('git', 'Git', git.ok && gname.out.trim() ? 'ok' : git.ok ? 'warn' : 'fail', git.ok ? `${git.out.trim()}${gname.out.trim() ? `, commits as ${gname.out.trim()}` : ', no user.name'}` : 'not found', 'Set the commit name: git config --global user.name "QA Agent"; private repos need an SSH key or a credential helper on this PC.');
  add(
    'gitauth',
    'GitHub login for git (private repos)',
    gauth.ok ? 'ok' : 'fail',
    gauth.ok ? `can download via ${gauth.ways.join(' and ')}` : 'git cannot log in to GitHub: no credential helper, GitHub CLI not logged in, SSH key not accepted',
    'On this PC run: gh auth login (Narad then uses that login), or add ~/.ssh/id_ed25519.pub to GitHub > Settings > SSH keys',
  );
  add('github', 'GitHub CLI (optional)', gh.ok ? 'ok' : 'warn', gh.ok ? 'logged in: PRs are created directly' : 'not installed: "Send fixes" pushes the branch and opens the GitHub "Create pull request" page', 'Optional: install gh and run gh auth login');

  if (figma) {
    try {
      const r = await runClaude({ prompt: 'Call mcp__plugin_figma_figma__whoami once. Reply with JSON only: {"ok":true|false,"handle":"..."}', allowedTools: ['mcp__plugin_figma_figma__whoami'], env: { ENABLE_CLAUDEAI_MCP_SERVERS: 'false' }, timeoutMs: 120_000 });
      const j = extractJson(r.text);
      add('figma', 'Figma (design checks)', j.ok ? 'ok' : 'fail', j.ok ? `connected as ${j.handle}` : 'not connected', 'On this PC open Claude Code, run /mcp and authenticate plugin:figma:figma');
    } catch (e) {
      add('figma', 'Figma (design checks)', 'fail', String(e.message).slice(0, 160), 'On this PC open Claude Code, run /mcp and authenticate plugin:figma:figma');
    }
  } else {
    add('figma', 'Figma (design checks)', 'warn', 'not tested yet (click Test Figma)', 'On this PC open Claude Code, run /mcp and authenticate plugin:figma:figma');
  }
  return { items, ok: !items.some((i) => i.status === 'fail') };
}

// ---- history ----
const HISTORY = path.join(DASH_DIR, 'history.json');
export function readHistory() {
  try {
    return JSON.parse(fs.readFileSync(HISTORY, 'utf8'));
  } catch {
    return [];
  }
}
export function recordHistory(entry) {
  const all = readHistory().filter((h) => h.id !== entry.id);
  all.unshift(entry);
  fs.mkdirSync(DASH_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(HISTORY, JSON.stringify(all.slice(0, 200), null, 2) + '\n');
}
/** Latest run per repo+store, for "Run again" cards. */
export function recentProjects(n = 8) {
  const seen = new Set();
  const out = [];
  for (const h of readHistory()) {
    const k = `${h.repo}|${h.store}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(h);
    if (out.length >= n) break;
  }
  return out;
}
// ---- profile: the name of the person who uses this PC (asked once, changeable) ----
const PROFILE = path.join(DASH_DIR, 'profile.json');
// Letters in any script, digits, space, dot, dash, underscore, apostrophe: 1–40 characters.
const NAME_OK = /^[\p{L}\p{N}][\p{L}\p{N} ._'-]{0,39}$/u;
export function readName() {
  try {
    const n = String(JSON.parse(fs.readFileSync(PROFILE, 'utf8')).name || '').trim();
    return NAME_OK.test(n) ? n : '';
  } catch {
    return '';
  }
}
export function saveName(raw) {
  const name = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!NAME_OK.test(name)) {
    const e = new Error('Name: 1–40 letters or digits (space, dot, dash, underscore and apostrophe are fine)');
    e.userFacing = true;
    throw e;
  }
  fs.mkdirSync(DASH_DIR, { recursive: true, mode: 0o700 });
  const tmp = `${PROFILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ name, updated: new Date().toISOString() }, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, PROFILE);
  return name;
}

// ---- audit: who started, approved, pushed or stopped what ----
export function audit(user, action, detail = '') {
  fs.mkdirSync(DASH_DIR, { recursive: true, mode: 0o700 });
  fs.appendFileSync(path.join(DASH_DIR, 'audit.log'), JSON.stringify({ t: new Date().toISOString(), user, action, detail: String(detail).slice(0, 300) }) + '\n');
}
export const fileUrl = (p) => (p && fs.existsSync(p) ? `/files/${encodeURIComponent(path.relative(ROOT, p))}` : null);
