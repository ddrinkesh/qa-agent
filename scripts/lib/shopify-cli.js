// Thin wrapper around the Shopify CLI. The token is passed through env
// (SHOPIFY_CLI_THEME_TOKEN), never as a command-line argument, so it does not
// show up in process lists or logs. The CLI asks no questions here: it has no terminal
// (its old --no-input flag is gone, and a flag it does not know ends the command).
import { secret } from './config.js';
import { redact } from './redact.js';
import { spawnCommand } from './platform.js';
import { killTree } from './procs.js';

export function runShopify(args, { cfg, cwd, timeoutMs = 10 * 60_000, input } = {}) {
  const env = { ...process.env, SHOPIFY_CLI_NO_ANALYTICS: '1', NO_COLOR: '1' };
  if (cfg) {
    const token = secret(cfg, 'token');
    if (token) env.SHOPIFY_CLI_THEME_TOKEN = token;
    if (cfg.domain) env.SHOPIFY_FLAG_STORE = cfg.domain;
  }
  return new Promise((resolve) => {
    const child = spawnCommand('shopify', [...args, '--no-color'], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    // On timeout: SIGTERM, then SIGKILL after 10 s if the CLI ignores it. The result says "timed out".
    let timedOut = false;
    let killTimer;
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
      killTimer = setTimeout(() => killTree(child, 'SIGKILL'), 10_000);
    }, timeoutMs);
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    if (input) child.stdin.write(input);
    child.stdin.end();
    child.on('error', (err) => {
      clearTimeout(timer);
      clearTimeout(killTimer);
      resolve({ code: 127, stdout: '', stderr: redact(String(err)) });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      clearTimeout(killTimer);
      if (timedOut) {
        // code is null after a signal: give callers a non-zero code and a clear last stderr line
        const msg = `shopify ${args.slice(0, 2).join(' ')} timed out after ${Math.round(timeoutMs / 1000)} s and was killed`;
        return resolve({ code: 124, timedOut: true, stdout: redact(stdout), stderr: redact(`${stderr}\n${msg}`) });
      }
      resolve({ code, stdout: redact(stdout), stderr: redact(stderr) });
    });
  });
}

/** Extract the first JSON value from CLI output (the CLI can print banners first). */
export function parseJsonOutput(text) {
  const trimmed = (text || '').trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.search(/[[{]/);
    if (start === -1) throw new Error('No JSON in CLI output');
    return JSON.parse(trimmed.slice(start));
  }
}

/** Normalise `shopify theme list --json` output into [{ id, name, role }]. */
export function normaliseThemes(data) {
  const arr = Array.isArray(data) ? data : data?.themes || data?.data?.themes || [];
  return arr.map((t) => ({
    id: String(t.id ?? '').replace(/\D/g, ''), // also handles gid://shopify/OnlineStoreTheme/123
    name: t.name,
    role: String(t.role ?? '').toLowerCase() || undefined,
  }));
}

/** Why a CLI command failed: 'missing' (not installed), 'login' (nobody is logged in), 'access' (this account may not open the store), or ''. */
export function failReason({ code, stderr = '' }) {
  const text = stderr.replace(/[\u2500-\u257f]/g, ' ').replace(/\s+/g, ' ');
  if (code === 127 || /ENOENT/.test(text)) return 'missing';
  if (/Authorization is required/i.test(text)) return 'login';
  return /not authorized to use the CLI|don.t have access to this/i.test(text) ? 'access' : '';
}

/** The themes of a store. An error has .reason (see failReason). */
export async function listThemes(cfg, { timeoutMs } = {}) {
  const res = await runShopify(['theme', 'list', '--json'], { cfg, timeoutMs });
  if (res.code !== 0) {
    const text = res.stderr.replace(/[\u2500-\u257f]/g, ' ').replace(/\s+/g, ' ').trim(); // the CLI draws a box around it
    throw Object.assign(new Error(`shopify theme list failed (exit ${res.code}): ${text.slice(-400)}`), { reason: failReason(res) });
  }
  return normaliseThemes(parseJsonOutput(res.stdout));
}
