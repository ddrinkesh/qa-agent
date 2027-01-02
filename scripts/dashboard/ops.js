// Setup check (what this PC needs), run history and audit log for the dashboard.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { chromium } from '@playwright/test';
import { ROOT } from '../lib/config.js';
import { STATE_DIR } from '../lib/state.js';
import { gitAuthStatus } from '../lib/git-auth.js';
import { execCommand } from '../lib/platform.js';
import { redact } from '../lib/redact.js';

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

/** Each item: { key, label, status: ok|warn|fail, detail, fix } — fix = what to do on this PC. Figma: lib/connections.js. */
export async function health() {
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
  add('browser', 'Test browser (Chromium)', browserOk ? 'ok' : 'fail', browserOk ? 'installed' : 'missing', 'Press Install, or run: npx playwright install chromium');
  items.at(-1).install = 'browser';

  const [shop, claude, git, gname, gmail, gh, gauth] = await Promise.all([
    run('shopify', ['version']),
    run('claude', ['auth', 'status']),
    run('git', ['--version']),
    run('git', ['config', '--global', 'user.name']),
    run('git', ['config', '--global', 'user.email']),
    run('gh', ['auth', 'status']),
    gitAuthStatus(),
  ]);
  add('shopify', 'Shopify CLI', shop.ok ? 'ok' : 'fail', shop.ok ? shop.out.trim().split('\n').pop() : 'not found', 'Press Install, or run: npm install -g @shopify/cli. Only needed for Check and fix.');
  items.at(-1).install = 'shopify';
  let cl = null;
  try {
    cl = JSON.parse(claude.out);
  } catch {
    /* not JSON */
  }
  add('claude', 'Claude Code (AI review and fixes)', cl?.loggedIn ? 'ok' : 'fail', cl?.loggedIn ? `logged in${cl.loginExpiresAt ? `, until ${cl.loginExpiresAt.slice(0, 10)}` : ''}` : 'not logged in', 'Press Connect, or run on this PC: claude auth login');
  items.at(-1).connect = 'claude';
  const [name, email] = [gname.out.trim(), gmail.out.trim()];
  add('git', 'Git', git.ok && name && email ? 'ok' : git.ok ? 'warn' : 'fail', git.ok ? `${git.out.trim()}${name && email ? `, commits as ${name}` : ', no name for the fixes'}` : 'not found', git.ok ? 'Who makes the fixes? GitHub shows this name and email with each of them.' : 'Install Git from git-scm.com, then start Narad again.');
  if (git.ok) items.at(-1).git = { name, email };
  add(
    'gitauth',
    'GitHub login for git (private repos)',
    gauth.ok ? 'ok' : 'fail',
    gauth.ok ? `can download via ${gauth.ways.join(' and ')}` : 'git cannot log in to GitHub: no GitHub account in git or GitHub CLI, SSH key not accepted',
    'Press Connect, or add ~/.ssh/id_ed25519.pub to GitHub > Settings > SSH keys',
  );
  items.at(-1).connect = 'github';
  add('github', 'GitHub CLI (optional)', gh.ok ? 'ok' : 'warn', gh.ok ? 'logged in: PRs are created directly' : 'not installed: "Send fixes" pushes the branch and opens the GitHub "Create pull request" page', 'Optional: install gh and run gh auth login');
  return { items, ok: !items.some((i) => i.status === 'fail') };
}

const say = (message) => Object.assign(new Error(message), { userFacing: true });

/** The name and email git puts on commits of this computer's user (git config --global). */
export async function saveGitName(rawName, rawEmail) {
  const [name, email] = [rawName, rawEmail].map((v) => String(v ?? '').trim());
  if (!NAME_OK.test(name)) throw say('Name: 1–40 letters or digits (space, dot, dash, underscore and apostrophe are fine)');
  if (!/^[\w.+][\w.+-]*@[\w-]+(\.[\w-]+)+$/.test(email) || email.length > 100) throw say('That does not look like an email address.');
  for (const [key, value] of [['user.name', name], ['user.email', email]]) {
    if (!(await run('git', ['config', '--global', key, value])).ok) throw say('Git could not save it. Ask a developer to look at the git settings of this computer.');
  }
}

const INSTALLS = {
  shopify: ['npm', ['install', '-g', '@shopify/cli']],
  browser: [process.execPath, [path.join(ROOT, 'node_modules', '@playwright', 'test', 'cli.js'), 'install', 'chromium']],
};
let installing = null;
/** Install 'shopify' (the CLI) or 'browser' (Chromium). Takes minutes; one at a time. */
export async function install(what) {
  if (!Object.hasOwn(INSTALLS, what)) throw say('Unknown program');
  if (installing) throw say('I am already installing something. Wait until it is done.');
  const [cmd, args] = INSTALLS[what];
  installing = new Promise((resolve) => execCommand(cmd, args, { cwd: ROOT, timeout: 15 * 60_000, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => resolve(err ? String(stderr || stdout || err.message) : '')));
  const failed = await installing.finally(() => (installing = null));
  if (/EACCES|EPERM/.test(failed)) throw say(`This computer does not let me install it. Ask its administrator to run: ${what === 'shopify' ? 'npm install -g @shopify/cli' : 'npx playwright install chromium'}`);
  if (failed) throw say(`It was not installed: ${redact(failed).trim().split('\n').slice(-2).join(' ').slice(0, 300)}`);
  if (what === 'shopify' && !(await run('shopify', ['version'])).ok) throw say('It is installed, but I cannot find it yet. Close Narad and start it again.');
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
