// How git on this PC can log in to GitHub, and a fallback to the GitHub CLI login.
// Git does not use `gh auth login` unless `gh auth setup-git` was run. When git has no
// credential helper but gh is logged in, the dashboard passes gh as the helper for
// github.com, for that one git command only (nothing is written to git config).
import { execCommand } from './platform.js';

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

/** `-c` args that let one git command use the gh login for github.com. Empty when not needed or not possible. */
export async function ghCredentialArgs() {
  if ((await gitHelpers()).length) return [];
  if (!(await ghLoggedIn())) return [];
  return ['-c', 'credential.https://github.com.helper=!gh auth git-credential'];
}

/** True when the SSH key on this PC is accepted by GitHub. */
export async function sshWorks() {
  const r = await run('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', '-o', 'StrictHostKeyChecking=accept-new', '-T', 'git@github.com']);
  return /successfully authenticated/i.test(r.err + r.out);
}

/** Setup-check summary: can git download a private GitHub repo on this PC? */
export async function gitAuthStatus() {
  const [helpers, gh, ssh] = await Promise.all([gitHelpers(), ghLoggedIn(), sshWorks()]);
  const ways = [];
  if (helpers.length) ways.push('HTTPS (git credential helper)');
  else if (gh) ways.push('HTTPS (GitHub CLI login)');
  if (ssh) ways.push('SSH key');
  return { ok: ways.length > 0, ways, helpers: helpers.length, gh, ssh };
}
