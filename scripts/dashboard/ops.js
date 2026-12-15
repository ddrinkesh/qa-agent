// Setup check (what the QA PC needs) and run history for the dashboard.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { chromium } from '@playwright/test';
import { ROOT } from '../lib/config.js';
import { DASH_DIR } from './auth.js';
import { runClaude, extractJson } from '../lib/claude-headless.js';

const run = (cmd, args, timeout = 20_000) =>
  new Promise((resolve) => {
    execFile(cmd, args, { timeout, env: { ...process.env, NO_COLOR: '1', SHOPIFY_CLI_NO_ANALYTICS: '1' } }, (err, stdout, stderr) => resolve({ ok: !err, code: err?.code, out: String(stdout || ''), err: String(stderr || '') }));
  });

/** Each item: { key, label, status: ok|warn|fail, detail, fix } — fix = what to do on the QA PC. */
export async function health({ figma = false } = {}) {
  const items = [];
  const add = (key, label, status, detail, fix = '') => items.push({ key, label, status, detail, fix });

  const major = Number(process.versions.node.split('.')[0]);
  add('node', 'Node.js', major >= 20 ? 'ok' : 'fail', `v${process.versions.node}`, 'Install Node.js 20 or newer.');

  let browserOk = false;
  try {
    browserOk = fs.existsSync(chromium.executablePath());
  } catch {
    /* not installed */
  }
  add('browser', 'Test browser (Chromium)', browserOk ? 'ok' : 'fail', browserOk ? 'installed' : 'missing', 'Run: qa (it installs it), or npx playwright install chromium');

  const [shop, claude, git, gname, gh, ssl] = await Promise.all([
    run('shopify', ['version']),
    run('claude', ['auth', 'status']),
    run('git', ['--version']),
    run('git', ['config', '--global', 'user.name']),
    run('gh', ['auth', 'status']),
    run('openssl', ['version']),
  ]);
  add('shopify', 'Shopify CLI', shop.ok ? 'ok' : 'fail', shop.ok ? shop.out.trim().split('\n').pop() : 'not found', 'Install: npm install -g @shopify/cli. Each store needs one login on the QA PC: shopify theme list --store <shop>.myshopify.com');
  let cl = null;
  try {
    cl = JSON.parse(claude.out);
  } catch {
    /* not JSON */
  }
  add('claude', 'Claude Code (AI review and fixes)', cl?.loggedIn ? 'ok' : 'fail', cl?.loggedIn ? `logged in${cl.loginExpiresAt ? `, until ${cl.loginExpiresAt.slice(0, 10)}` : ''}` : 'not logged in', 'On the QA PC run: claude auth login');
  add('git', 'Git', git.ok && gname.out.trim() ? 'ok' : git.ok ? 'warn' : 'fail', git.ok ? `${git.out.trim()}${gname.out.trim() ? `, commits as ${gname.out.trim()}` : ', no user.name'}` : 'not found', 'Set the commit name: git config --global user.name "QA Agent"; private repos need an SSH key or a credential helper on the QA PC.');
  add('github', 'GitHub CLI (optional)', gh.ok ? 'ok' : 'warn', gh.ok ? 'logged in: PRs are created directly' : 'not installed: "Send fixes" pushes the branch and opens the GitHub "Create pull request" page', 'Optional: install gh and run gh auth login');
  add('https', 'HTTPS for the office network', ssl.ok ? 'ok' : 'fail', ssl.ok ? ssl.out.trim() : 'openssl not found', 'Install openssl');

  if (figma) {
    try {
      const r = await runClaude({ prompt: 'Call mcp__plugin_figma_figma__whoami once. Reply with JSON only: {"ok":true|false,"handle":"..."}', allowedTools: ['mcp__plugin_figma_figma__whoami'], env: { ENABLE_CLAUDEAI_MCP_SERVERS: 'false' }, timeoutMs: 120_000 });
      const j = extractJson(r.text);
      add('figma', 'Figma (design checks)', j.ok ? 'ok' : 'fail', j.ok ? `connected as ${j.handle}` : 'not connected', 'On the QA PC open Claude Code, run /mcp and authenticate plugin:figma:figma');
    } catch (e) {
      add('figma', 'Figma (design checks)', 'fail', String(e.message).slice(0, 160), 'On the QA PC open Claude Code, run /mcp and authenticate plugin:figma:figma');
    }
  } else {
    add('figma', 'Figma (design checks)', 'warn', 'not tested yet (click Test Figma)', 'On the QA PC open Claude Code, run /mcp and authenticate plugin:figma:figma');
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
export const fileUrl = (p) => (p && fs.existsSync(p) ? `/files/${encodeURIComponent(path.relative(ROOT, p))}` : null);
