// Thin wrapper around the Shopify CLI. The token is passed through env
// (SHOPIFY_CLI_THEME_TOKEN), never as a command-line argument, so it does not
// show up in process lists or logs.
import { spawn } from 'node:child_process';
import { secret } from './config.js';
import { redact } from './redact.js';

export function runShopify(args, { cfg, cwd, timeoutMs = 10 * 60_000, input } = {}) {
  const env = { ...process.env, SHOPIFY_CLI_NO_ANALYTICS: '1', NO_COLOR: '1' };
  if (cfg) {
    const token = secret(cfg, 'token');
    if (token) env.SHOPIFY_CLI_THEME_TOKEN = token;
    if (cfg.domain) env.SHOPIFY_FLAG_STORE = cfg.domain;
  }
  return new Promise((resolve) => {
    const child = spawn('shopify', [...args, '--no-color'], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGTERM'), timeoutMs);
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    if (input) child.stdin.write(input);
    child.stdin.end();
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ code: 127, stdout: '', stderr: redact(String(err)) });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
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

export async function listThemes(cfg) {
  const res = await runShopify(['theme', 'list', '--json', '--no-input'], { cfg });
  if (res.code !== 0) throw new Error(`shopify theme list failed (exit ${res.code}): ${res.stderr.trim().split('\n').slice(-3).join(' ')}`);
  return normaliseThemes(parseJsonOutput(res.stdout));
}
