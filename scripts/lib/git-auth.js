// How git on this PC can log in to GitHub, and a fallback to the GitHub CLI login.
// Git does not use `gh auth login` unless `gh auth setup-git` was run. When git has no
// credential helper but gh is logged in, the dashboard passes gh as the helper for
// github.com, for that one git command only (nothing is written to git config).
import fs from 'node:fs';
import path from 'node:path';
import { execCommand } from './platform.js';
import { STATE_DIR } from './state.js';

const run = (cmd, args, timeout = 15_000) =>
  new Promise((resolve) => {
    execCommand(cmd, args, { timeout, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1' } }, (err, stdout, stderr) =>
      resolve({ ok: !err, out: String(stdout || ''), err: String(stderr || '') }),
    );
  });

/** True when `gh auth status` says a github.com account is logged in. */
export async function ghLoggedIn() {
  const r = await run('gh', ['auth', 'status', '--hostname', 'github.com']);
  return r.ok;
}

/** Credential helpers git already has for https://github.com (global, system or url-scoped). */
export async function gitHelpers() {
  const r = await run('git', ['config', '--get-urlmatch', 'credential.helper', 'https://github.com']);
  return r.out.split('\n').map((s) => s.trim()).filter(Boolean);
}

/** `-c` args that let one git command use the chosen GitHub account, or the gh login. Empty when not needed or not possible. */
export async function ghCredentialArgs() {
  const helpers = await gitHelpers();
  if (helpers.length) {
    const name = isManager(helpers) ? chosenAccount(await managerAccounts()) : '';
    return name ? ['-c', `credential.https://github.com.username=${name}`] : [];
  }
  if (!(await ghLoggedIn())) return [];
  return ['-c', 'credential.https://github.com.helper=!gh auth git-credential'];
}

/** True when the SSH key on this PC is accepted by GitHub. */
export async function sshWorks() {
  const r = await run('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', '-o', 'StrictHostKeyChecking=accept-new', '-T', 'git@github.com']);
  return /successfully authenticated/i.test(r.err + r.out);
}

/** Git Credential Manager (comes with Git for Windows) can be set up without any login in it. */
const isManager = (helpers) => helpers.some((h) => /manager/i.test(h));
const NAME = /^[\w-]{1,100}$/;
/** The names of the GitHub accounts it has, or null when it does not say (older versions). */
async function managerAccounts() {
  const r = await run('git', ['credential-manager', 'github', 'list']);
  return r.ok ? r.out.split('\n').map((l) => l.trim()).filter((l) => NAME.test(l)) : null;
}

// Which of several accounts Narad uses. Kept here and given to Narad's own git commands only:
// the git settings of this PC are not changed.
const CHOICE = path.join(STATE_DIR, 'github-account.json');
function chosenAccount(accounts) {
  try {
    const { name } = JSON.parse(fs.readFileSync(CHOICE, 'utf8'));
    return accounts?.includes(name) ? name : '';
  } catch {
    return '';
  }
}
/** name: one of the saved accounts, or '' to let git ask. */
export async function chooseGithubAccount(name) {
  if (name && !(await managerAccounts())?.includes(name)) throw new Error('That GitHub account is not saved on this computer.');
  fs.mkdirSync(STATE_DIR, { recursive: true });
  fs.writeFileSync(CHOICE, JSON.stringify({ name }));
}

/** The account gh uses for github.com, or ''. */
async function ghAccount() {
  const r = await run('gh', ['auth', 'status', '--hostname', 'github.com']);
  const all = (r.out + r.err).split(/(?=Logged in to )/).filter((t) => /^Logged in to/.test(t));
  return (all.find((t) => /Active account: true/.test(t)) || all[0] || '').match(/account ([\w-]+)/)?.[1] || '';
}

/** The command that logs this PC in to GitHub, as [program, args], or null when nothing here can do it. */
export async function githubLogin() {
  if (isManager(await gitHelpers())) return ['git', ['credential-manager', 'github', 'login', '--browser']];
  if ((await run('gh', ['--version'])).ok) return ['gh', ['auth', 'login', '--hostname', 'github.com', '--git-protocol', 'https', '--web']];
  return null;
}

/** Setup-check summary: can git download a private GitHub repo on this PC? */
export async function gitAuthStatus() {
  const [helpers, gh, ssh] = await Promise.all([gitHelpers(), ghLoggedIn(), sshWorks()]);
  const accounts = isManager(helpers) ? await managerAccounts() : null;
  const empty = accounts?.length === 0;
  const ways = [];
  if (helpers.length) { if (!empty) ways.push('HTTPS (git credential helper)'); }
  else if (gh) ways.push('HTTPS (GitHub CLI login)');
  if (ssh) ways.push('SSH key');
  return { ok: ways.length > 0, ways, helpers: helpers.length, gh, ssh, accounts: accounts || [], account: accounts?.length === 1 ? accounts[0] : accounts ? chosenAccount(accounts) : !helpers.length && gh ? await ghAccount() : '' };
}
