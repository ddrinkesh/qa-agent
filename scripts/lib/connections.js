// The accounts Narad uses: Claude, Shopify (its CLI), Figma (over the MCP of Claude Code) and GitHub (the login of git).
// Logins live in those programs. This tool never sees a token: it asks those programs what is
// connected, and opens their own login in a terminal window.
import { chooseGithubAccount, githubLogin, gitAuthStatus } from './git-auth.js';
import { listStores, loadStore } from './config.js';
import { execCommand, openTerminal } from './platform.js';
import { listThemes } from './shopify-cli.js';

const FIGMA_URL = 'https://mcp.figma.com/mcp';
const KEEP_MS = 10 * 60_000;

const claude = (args, timeout = 60_000) =>
  new Promise((resolve) => {
    execCommand('claude', args, { timeout, env: { ...process.env, NO_COLOR: '1' } }, (err, stdout, stderr) => resolve({ ok: !err, out: String(stdout || ''), err: String(stderr || '') }));
  });

/** `claude mcp list` as [{ name, url, status: connected|needs-auth|failed }]. */
export function parseServers(text) {
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = line.match(/^([\w .:-]+?): (\S+)(?: \((?:HTTP|SSE)\))? - (.+)$/);
    if (!m) continue;
    const status = /needs auth/i.test(m[3]) ? 'needs-auth' : /^\S*\s*connected\b/i.test(m[3]) ? 'connected' : 'failed';
    out.push({ name: m[1], url: m[2], status });
  }
  return out;
}

const isClaudeAi = (name) => name.startsWith('claude.ai ');
/** Figma's own servers only (by address, not by name), best first: connected, then not from claude.ai. */
export function figmaServers(servers) {
  const rank = (s) => (s.status === 'connected' ? 0 : 10) + (isClaudeAi(s.name) ? 2 : s.name === 'plugin:figma:figma' ? 0 : 1);
  return servers.filter((s) => s.url.replace(/\/$/, '') === FIGMA_URL).sort((a, b) => rank(a) - rank(b));
}

let asking = null;
/** The Figma servers Claude Code knows. Calls at the same time share one answer (it takes some seconds). */
function askFigma() {
  asking ||= claude(['mcp', 'list'])
    .then((r) => {
      const found = figmaServers(parseServers(r.out));
      if (!r.ok && !found.length) throw new Error('Claude Code did not say what is connected. Check that Claude works on this computer, then try again.');
      return found;
    })
    .finally(() => (asking = null));
  return asking;
}

let known = null;
export const forgetFigma = () => (known = null);
/**
 * The connected Figma server, or null: { name, prefix, env }.
 * prefix: how its tools are called. env: headless Claude hides a local Figma server when a claude.ai
 * Figma connector also exists, so those connectors are turned off when a local server is used.
 */
export async function figmaServer() {
  if (known && Date.now() - known.at < KEEP_MS) return known.server;
  const s = (await askFigma())[0];
  if (s?.status !== 'connected') return null;
  const server = { name: s.name, prefix: `mcp__${s.name.replace(/[^\w-]/g, '_')}__`, env: isClaudeAi(s.name) ? {} : { ENABLE_CLAUDEAI_MCP_SERVERS: 'false' } };
  known = { at: Date.now(), server };
  return server;
}

/** { ok, account }: the account is the email address, shown on this computer's page only. */
async function claudeLogin() {
  try {
    const j = JSON.parse((await claude(['auth', 'status'], 20_000)).out);
    return { ok: j.loggedIn === true, account: String(j.email || '') };
  } catch {
    return { ok: false, account: '' };
  }
}

// The GitHub accounts from before "Use another account": the one that is new after it is the one to use.
let githubBefore = null;

/** The saved settings of a store (they can name a Theme Access token), else only its address. */
function storeConfig(domain) {
  for (const slug of listStores()) {
    try {
      const cfg = loadStore(slug, { scopes: [] });
      if (cfg.domain === domain) return cfg;
    } catch {
      /* settings with a mistake: the checkup says so */
    }
  }
  return { domain };
}
/** Addresses of the stores with saved settings. */
export function savedDomains() {
  return listStores().flatMap((slug) => {
    try {
      return [loadStore(slug, { scopes: [] }).domain];
    } catch {
      return [];
    }
  });
}
const SHOPIFY_SAYS = { missing: 'Shopify CLI is not installed: see "Is this computer ready?"', login: 'not logged in', access: 'logged in, but this account has no access to the store' };

// account: what changes when another account is used.
const CHECKS = {
  claude: async () => {
    const { ok, account } = await claudeLogin();
    return { label: 'Claude', account, status: ok ? 'ok' : 'fail', detail: ok ? `logged in${account ? ` as ${account}` : ''}` : 'not logged in', fix: 'Press Connect and log in.', connect: 'claude' };
  },
  // A Shopify login can only be tried on a store (domain).
  shopify: async (domain) => {
    const say = (status, detail, more) => ({ label: 'Shopify', status, detail, fix: 'Press Connect and log in with a staff account of the store. Only needed for Check and fix.', connect: 'shopify', store: domain || '', ...more });
    if (!domain) return say('', 'give me a store to try the login on', { idle: true });
    try {
      const n = (await listThemes(storeConfig(domain), { timeoutMs: 45_000 })).length;
      return say('ok', `logged in, I can see ${n} theme${n === 1 ? '' : 's'}`);
    } catch (e) {
      return say('warn', SHOPIFY_SAYS[e.reason] || 'Shopify did not answer for this store. Is the address right?', { idle: !['login', 'access'].includes(e.reason) });
    }
  },
  figma: async () => {
    forgetFigma();
    const { s, error } = await figmaServer().then((found) => ({ s: found }), (e) => ({ error: e.message }));
    return { label: 'Figma (design checks)', account: s?.name || '', status: s ? 'ok' : 'warn', detail: s ? `connected (${s.name})` : error || 'not connected', fix: 'Press Connect and log in to Figma. Only needed to compare a store with a Figma design.', connect: 'figma' };
  },
  github: async () => {
    let g = await gitAuthStatus();
    const added = githubBefore && g.accounts.find((a) => !githubBefore.includes(a));
    if (added) {
      githubBefore = null;
      await chooseGithubAccount(added);
      g = { ...g, account: added };
    }
    const how = g.account ? `logged in as ${g.account}` : g.accounts.length > 1 ? `${g.accounts.length} accounts are saved: choose the one I use` : `connected: ${g.ways.join(' and ')}`;
    return { label: 'GitHub', account: g.account, accounts: g.accounts, status: g.ok ? 'ok' : 'warn', detail: g.ok ? how : 'not connected', fix: 'Press Connect and log in to GitHub. Only needed for Check and fix.', connect: 'github' };
  },
  chatgpt: async () => ({ label: 'ChatGPT designs', status: 'ok', detail: 'no connection needed: paste the public share link of the design', fix: '' }),
};

/** In the same form as the items of health(). only: one key, else all but Shopify, which needs a store. Asks each time; no AI is used. */
export async function connections(only, store) {
  const keys = Object.keys(CHECKS).filter((k) => (only ? k === only : k !== 'shopify'));
  return { items: await Promise.all(keys.map(async (key) => ({ key, ...(await CHECKS[key](store)) }))) };
}

/**
 * Open the login for 'claude', 'shopify', 'figma' or 'github'. Returns { done } when already connected, else { opened, command, was }.
 * another: log in with another account. It is done when the account is not `was` any more.
 */
export async function connect(what, { another = false } = {}) {
  let was = '';
  let args, program = 'claude';
  if (what === 'github') {
    const g = await gitAuthStatus();
    if (g.ok && !another) return { done: true };
    const login = await githubLogin();
    if (!login) throw new Error('This computer has no GitHub login program. Install GitHub CLI from cli.github.com, then press Connect again.');
    [program, args] = login;
    was = g.account;
    githubBefore = another ? g.accounts : null;
  } else if (what === 'shopify') {
    // With a login already there, the CLI lists the accounts in its window and offers a new one.
    [program, args] = ['shopify', ['auth', 'login']];
  } else if (what === 'claude') {
    const now = await claudeLogin();
    if (now.ok && !another) return { done: true };
    was = now.account;
    args = ['auth', 'login'];
  } else if (what === 'figma') {
    forgetFigma();
    const all = await askFigma();
    let s = all[0];
    if (s?.status === 'connected' && !another) return { done: true };
    if (another) {
      // The login of a claude.ai connector belongs to claude.ai and stays as it is. Another account gets
      // a login of its own in Claude Code, and that one is used first (figmaServers).
      if (s?.status === 'connected' && isClaudeAi(s.name)) was = s.name;
      s = all.find((x) => !isClaudeAi(x.name));
      if (s?.status === 'connected') await claude(['mcp', 'logout', s.name]);
    }
    if (!s) {
      const r = await claude(['mcp', 'add', '--scope', 'user', '--transport', 'http', 'figma', FIGMA_URL]);
      if (!r.ok) throw new Error('Could not add Figma to Claude Code. Open Claude Code and type /mcp to see what is set up.');
      s = { name: 'figma' };
    }
    args = ['mcp', 'login', s.name];
  } else throw new Error('Unknown connection');
  const command = [program, ...args].map((a) => (/[^\w.:-]/.test(a) ? `"${a}"` : a)).join(' ');
  return { opened: await openTerminal(program, args), command, was };
}
