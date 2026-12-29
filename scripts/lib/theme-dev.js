// Runs `shopify theme dev` for a dashboard session.
//
// Safety (CLAUDE.md rule 1):
// - never passes --theme or --allow-live, and strips SHOPIFY_FLAG_THEME_ID / SHOPIFY_FLAG_ALLOW_LIVE
//   from the environment, so the CLI can only use its own development theme;
// - --nodelete: files deleted locally are never deleted remotely;
// - the caller must run guard() on the reported theme id and stop() on anything but a non-main role;
// - tokens and storefront passwords go through env, never argv.
import { spawnGroup, killTree } from './procs.js';
import { secret } from './config.js';
import { redact } from './redact.js';

const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/g;

export function startThemeDev(cfg, { dir, port = 9292, onLine = () => {} } = {}) {
  const env = { ...process.env, SHOPIFY_CLI_NO_ANALYTICS: '1', NO_COLOR: '1', FORCE_COLOR: '0' };
  // Drop every SHOPIFY_FLAG_* from the parent environment (theme id, live, environment, …):
  // only the flags passed below may steer the CLI. The store password is set again below.
  for (const k of Object.keys(env)) if (/^SHOPIFY_FLAG_/.test(k)) delete env[k];
  const token = secret(cfg, 'token');
  if (token) env.SHOPIFY_CLI_THEME_TOKEN = token;
  else delete env.SHOPIFY_CLI_THEME_TOKEN;
  const pw = secret(cfg, 'password');
  if (pw) env.SHOPIFY_FLAG_STORE_PASSWORD = pw;

  const args = ['theme', 'dev', '--store', cfg.domain, '--path', dir, '--port', String(port), '--nodelete', '--no-color', '--no-input', '--live-reload', 'off', '--error-overlay', 'silent'];
  const child = spawnGroup('shopify', args, { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] }, 'theme dev');

  const lines = []; // { t, text }
  const listeners = new Set();
  let themeId = null;
  let localUrl = null;
  let exited = null;
  let buf = '';

  const handle = (chunk) => {
    buf += String(chunk);
    const parts = buf.split(/\r?\n/);
    buf = parts.pop();
    for (const raw of parts) {
      const text = redact(raw.replace(ANSI, '')).trimEnd();
      if (!text.trim()) continue;
      lines.push({ t: Date.now(), text });
      if (lines.length > 3000) lines.splice(0, 1000);
      const id = text.match(/preview_theme_id=(\d{6,})/);
      if (id && !themeId) themeId = id[1];
      const local = text.match(/https?:\/\/127\.0\.0\.1:\d+/);
      if (local && !localUrl) localUrl = local[0];
      onLine(text);
      for (const l of listeners) l(text);
    }
  };
  child.stdout.on('data', handle);
  child.stderr.on('data', handle);
  child.on('error', (e) => {
    exited = { code: 127, error: e.message };
    for (const l of listeners) l(null);
  });
  child.on('close', (code) => {
    exited = { code };
    for (const l of listeners) l(null);
  });

  /** Resolves once the CLI reported the development theme id and output went quiet (initial upload done). */
  const ready = ({ timeoutMs = 15 * 60_000, quietMs = 8000 } = {}) =>
    new Promise((resolve, reject) => {
      const t0 = Date.now();
      const tick = setInterval(() => {
        if (exited) {
          clearInterval(tick);
          const tail = lines.slice(-8).map((l) => l.text).join(' | ');
          return reject(new Error(`shopify theme dev exited (code ${exited.code}). ${tail || exited.error || ''}`.trim()));
        }
        const last = lines.length ? lines[lines.length - 1].t : t0;
        if (themeId && Date.now() - last > quietMs) {
          clearInterval(tick);
          return resolve({ themeId, localUrl, previewUrl: `https://${cfg.domain}/?preview_theme_id=${themeId}` });
        }
        if (Date.now() - t0 > timeoutMs) {
          clearInterval(tick);
          reject(new Error('shopify theme dev did not report a development theme in time'));
        }
      }, 500);
    });

  /** Wait until every file name appears in CLI output after `since` (the CLI logs each synced file). */
  const waitForSync = (files, { since = 0, timeoutMs = 120_000 } = {}) =>
    new Promise((resolve) => {
      const pending = new Set(files);
      const seen = (text) => {
        for (const f of [...pending]) if (text.includes(f)) pending.delete(f);
      };
      for (const l of lines) if (l.t >= since) seen(l.text);
      if (!pending.size) return resolve({ ok: true, missing: [] });
      const on = (text) => {
        if (text) seen(text);
        if (!pending.size || text === null) done();
      };
      const timer = setTimeout(() => done(), timeoutMs);
      const done = () => {
        clearTimeout(timer);
        listeners.delete(on);
        // Quiet period so the last upload finishes on Shopify's side.
        setTimeout(() => resolve({ ok: pending.size === 0, missing: [...pending] }), 4000);
      };
      listeners.add(on);
    });

  const stop = () =>
    new Promise((resolve) => {
      if (exited) return resolve();
      child.once('close', () => resolve());
      killTree(child, 'SIGINT');
      setTimeout(() => !exited && killTree(child, 'SIGKILL'), 8000);
    });

  return { child, ready, waitForSync, stop, get themeId() { return themeId; }, get exited() { return exited; }, tail: (n = 20) => lines.slice(-n).map((l) => l.text) };
}
