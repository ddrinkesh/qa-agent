#!/usr/bin/env node
// QA dashboard: web UI for one QA session at a time, for this PC only.
//
//   qa                     http://localhost:4317/
//   npm run dashboard -- [--port 4317] [--open]
//
// Listens on 127.0.0.1 only: no other computer can reach it, so there are no accounts.
// Other web sites open in the same browser can still send requests to localhost, so:
// Host allow-list (DNS rebinding), Origin check and a per-start CSRF token on every POST,
// cross-site GETs refused. Runs, approvals and pushes are logged in .qa-state/dashboard/audit.log.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream';
import { parseArgs } from '../lib/args.js';
import { ROOT, SCOPES, listStores } from '../lib/config.js';
import { Session } from './session.js';
import { health, outdated, recentProjects, readHistory, audit, readName, saveName, saveGitName, install } from './ops.js';
import { redact } from '../lib/redact.js';
import { reapOrphans, killTree } from '../lib/procs.js';
import { STATE_DIR } from '../lib/state.js';
import { MAX_BYTES, pictureLinks, savePicture } from '../design/pictures.js';
import { cleanPages } from '../lib/pages.js';
import { parseStoreLink, resolveCustomDomain } from '../lib/intake.js';
import { here, openUrl } from '../lib/platform.js';
import { connect, connections, savedDomains } from '../lib/connections.js';
import { chooseGithubAccount } from '../lib/git-auth.js';

const args = parseArgs();
const PORT = Number(args.port || process.env.QA_DASHBOARD_PORT || 4317);
const BIND = '127.0.0.1';
const SCHEME = 'http';
const PUBLIC = path.join(here(import.meta.url), 'public');
const SERVE_ROOTS = [path.join(ROOT, 'results'), path.join(ROOT, 'reports')].map((p) => p + path.sep);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.pdf': 'application/pdf', '.svg': 'image/svg+xml', '.json': 'application/json' };
// Allowed Host headers: a DNS-rebinding page arrives with its own host name and is refused.
const HOSTS = new Set(['localhost', '127.0.0.1'].map((h) => `${h}:${PORT}`));
// The person using this PC: the name they gave (profile.json), else the system user name.
// Shown as "Started by" and written to run history and the audit log.
const SYSTEM_USER = os.userInfo().username;
const userName = () => readName() || SYSTEM_USER;
// Sent with every POST. Only this page can read it (/api/me has no CORS headers); a new one each start.
const CSRF = crypto.randomBytes(24).toString('hex');
const ACTIVE = ['running', 'fixing', 'awaiting_approval'];
const RESTORE_WITHIN = 24 * 3600_000; // after a restart, show the last run if it changed within a day
const SECURITY_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
};

let session = null;
let starting = false; // a Start request is between its 409 check and creating the Session

/** Make `s` the dashboard's session (new, or loaded from disk after a restart). */
function adopt(s) {
  session = s;
  session.on('change', broadcast);
  broadcast();
}
const clients = new Set(); // open live-update streams
const MAX_STREAMS = 16;

/** Thrown for bad input: answered with 400 and its message. Anything else is a 500. */
class UserError extends Error {}

function broadcast() {
  if (!session) return;
  const data = `data: ${JSON.stringify(session.snapshot())}\n\n`;
  for (const res of clients) res.write(data);
}

function send(res, code, body, type = 'application/json', extra = {}) {
  res.writeHead(code, { 'Content-Type': type, ...SECURITY_HEADERS, ...extra });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}

function readBody(req, max = 100_000) {
  return new Promise((resolve, reject) => {
    let b = '';
    let done = false;
    const fail = (e) => {
      if (!done) (done = true), reject(e);
    };
    req.on('data', (d) => {
      if (done) return;
      b += d;
      if (b.length > max) {
        fail(Object.assign(new UserError('Request too large'), { status: 413 }));
        req.resume(); // drain the rest so the 413 can be sent
      }
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      try {
        resolve(b ? JSON.parse(b) : {});
      } catch {
        reject(new UserError('Invalid JSON'));
      }
    });
    req.on('error', fail);
    req.on('aborted', () => fail(new Error('aborted')));
  });
}

const okHost = (req) => HOSTS.has(String(req.headers.host || '').toLowerCase());
const okOrigin = (req) => !req.headers.origin || req.headers.origin.toLowerCase() === `${SCHEME}://${String(req.headers.host).toLowerCase()}`;

const userFacing = (p) => p.catch((e) => { throw e.userFacing ? new UserError(e.message) : e; });

/** connections(), for Shopify with the stores this computer knows; the last one is tried when none is given. */
async function connectionsOf(only, store) {
  if (only !== 'shopify') return connections(only);
  const domains = [...recentProjects(30).map((p) => p.domain || p.store), ...savedDomains()].flatMap((s) => {
    try {
      return [parseStoreLink(s).domain || []].flat();
    } catch {
      return [];
    }
  });
  const stores = [...new Set(domains)];
  let domain = stores[0];
  if (store) {
    let link;
    try {
      link = parseStoreLink(store);
      domain = link.domain || (await resolveCustomDomain(link.customDomain)).domain;
    } catch (e) {
      throw new UserError(link ? 'I did not find a Shopify store there. Use its .myshopify.com address.' : e.message);
    }
  }
  const { items } = await connections(only, domain);
  return { items: items.map((i) => ({ ...i, stores })) };
}

async function handle(req, res) {
  if (!okHost(req)) return send(res, 403, { error: 'Open the dashboard by its address, for example ' + [...HOSTS][0] });
  const url = new URL(req.url, `${SCHEME}://${req.headers.host}`);

  if (req.method === 'GET' && url.pathname === '/') {
    const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8').replace('__QA_SCOPES__', JSON.stringify(SCOPES));
    return send(res, 200, html, TYPES['.html'], { 'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; frame-ancestors 'none'" });
  }

  if (req.method === 'GET') {
    // Another web site can make the browser send GETs here (an <img> tag), and some GETs
    // start work (/api/connections runs Claude Code). Browsers mark those requests as cross-site.
    if (req.headers['sec-fetch-site'] === 'cross-site') return send(res, 403, { error: 'forbidden' });
    if (url.pathname === '/api/me') return send(res, 200, { user: userName(), named: !!readName(), csrf: CSRF, stores: listStores(), outdated: outdated() });
    if (url.pathname === '/api/state') return send(res, 200, session ? session.snapshot() : { status: 'idle' });
    if (url.pathname === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', ...SECURITY_HEADERS, Connection: 'keep-alive' });
      res.write(`data: ${JSON.stringify(session ? session.snapshot() : { status: 'idle' })}\n\n`);
      if (clients.size >= MAX_STREAMS) {
        const oldest = clients.values().next().value;
        clients.delete(oldest);
        oldest.end();
      }
      clients.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 20_000);
      req.on('close', () => {
        clearInterval(ping);
        clients.delete(res);
      });
      return;
    }
    if (url.pathname === '/api/health') return send(res, 200, await health());
    if (url.pathname === '/api/connections') return send(res, 200, await connectionsOf(url.searchParams.get('only'), url.searchParams.get('store')));
    if (url.pathname === '/api/recent') {
      // Unfinished runs whose saved state is still there can continue instead of starting over.
      const canGo = (h) => ['error', 'stopped', 'interrupted', 'running', 'fixing'].includes(h.status) && h.id !== session?.id && fs.existsSync(path.join(STATE_DIR, 'sessions', String(h.id).replace(/[^\w-]/g, ''), 'resume.json'));
      const mark = (h) => ({ ...h, resumable: canGo(h) });
      return send(res, 200, { projects: recentProjects().map(mark), history: readHistory().slice(0, 30).map(mark) });
    }
    const font = /^\/fonts\/([a-z0-9-]+\.woff2)$/.exec(url.pathname)?.[1];
    if (font) {
      const abs = path.join(PUBLIC, 'fonts', font);
      if (!fs.existsSync(abs)) return send(res, 404, { error: 'not found' });
      res.writeHead(200, { 'Content-Type': 'font/woff2', ...SECURITY_HEADERS, 'Cache-Control': 'max-age=604800' });
      return pipeline(fs.createReadStream(abs), res, () => {});
    }
    if (url.pathname.startsWith('/files/')) {
      const abs = path.resolve(ROOT, decodeURIComponent(url.pathname.slice('/files/'.length)));
      if (!SERVE_ROOTS.some((r) => abs.startsWith(r)) || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) return send(res, 404, { error: 'not found' });
      const type = TYPES[path.extname(abs).toLowerCase()] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': type, ...SECURITY_HEADERS, ...(type === TYPES['.html'] || type === TYPES['.svg'] ? { 'Content-Security-Policy': "default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'" } : {}), ...(url.searchParams.has('download') ? { 'Content-Disposition': `attachment; filename="${path.basename(abs)}"` } : {}) });
      // pipeline() handles a read error (file removed meanwhile) instead of crashing the server.
      return pipeline(fs.createReadStream(abs), res, () => {});
    }
    return send(res, 404, { error: 'not found' });
  }

  if (req.method !== 'POST') return send(res, 405, { error: 'method not allowed' });
  if (!okOrigin(req) || req.headers['x-qa-csrf'] !== CSRF) return send(res, 403, { error: 'forbidden' });
  const body = await readBody(req, url.pathname === '/api/design-picture' ? MAX_BYTES * 1.4 : undefined); // base64
  const who = userName();

  if (url.pathname === '/api/profile') {
    let name;
    try {
      name = saveName(body.name);
    } catch (e) {
      if (e.userFacing) throw new UserError(e.message);
      throw e;
    }
    if (name !== who) audit(name, 'name-set', `was ${who}`);
    return send(res, 200, { ok: true, user: name });
  }
  // The page is read from disk each time, this program only once: after an update they do not fit together.
  if (['/api/start', '/api/resume'].includes(url.pathname) && outdated()) return send(res, 409, { error: 'Narad was updated while it was open. Reload this page.' });
  if (url.pathname === '/api/restart') {
    // Only bin/qa starts this program again after it ends, and only when nothing is going on.
    const busy = starting || ACTIVE.includes(session?.status) || session?.pr?.state === 'working';
    if (!outdated() || busy || !process.env.QA_LAUNCHER) return send(res, 409, { error: 'Cannot restart by itself now.' });
    audit(who, 'restart', 'updated');
    setTimeout(() => shutdown('updated', 75), 200);
    return send(res, 200, { ok: true });
  }
  if (url.pathname === '/api/connect') {
    const what = String(body.what || '');
    if (!['claude', 'shopify', 'figma', 'github'].includes(what)) throw new UserError('Unknown connection');
    const another = body.another === true;
    if (another && session && ACTIVE.includes(session.status)) throw new UserError('A checkup is running with this account. Change the account when it is finished.');
    const r = await connect(what, { another });
    if (!r.done) audit(who, 'connect', what + (another ? ' (another account)' : '')); // that a login was opened, nothing about the account
    return send(res, 200, r);
  }
  if (url.pathname === '/api/install') {
    const what = String(body.what || '');
    audit(who, 'install', what.slice(0, 20));
    await userFacing(install(what));
    return send(res, 200, { ok: true });
  }
  if (url.pathname === '/api/git-name') {
    await userFacing(saveGitName(body.name, body.email));
    audit(who, 'git-name');
    return send(res, 200, { ok: true });
  }
  if (url.pathname === '/api/github-account') {
    await chooseGithubAccount(String(body.name || ''));
    return send(res, 200, { ok: true });
  }
  if (url.pathname === '/api/design-picture') return send(res, 200, savePicture({ name: body.name, data: body.data }));
  if (url.pathname === '/api/start') {
    if (starting || (session && ACTIVE.includes(session.status))) return send(res, 409, { error: 'A QA run is in progress. Wait for it or stop it first.' });
    pictureLinks(body.pictures); // a picture that is gone: say it now, not in the middle of the run
    // Hold the slot while the old session shuts down (up to 8 s): a second Start in that
    // window would otherwise create a second Session running at the same time.
    starting = true;
    try {
      if (session) await session.stop().catch(() => {});
    } finally {
      starting = false;
    }
    const reportOnly = body.reportOnly === true; // no GitHub link: look at the store, write the report, fix nothing
    session = new Session({
      user: who,
      reportOnly,
      repo: reportOnly ? '' : String(body.repo || '').trim(),
      store: String(body.store || '').trim(),
      branch: String(body.branch || '').trim(),
      config: body.config ? String(body.config) : '',
      scopes: Array.isArray(body.scopes) ? body.scopes.map(String) : [],
      devices: Array.isArray(body.devices) ? body.devices.map(String).filter((d) => ['mobile', 'tablet', 'laptop', 'desktop'].includes(d)) : [],
      pages: cleanPages(body.pages),
      triage: body.triage !== false,
      designs: String(body.designs || '').slice(0, 5000),
      pictures: pictureLinks(body.pictures).map((p) => p.id),
      requests: String(body.requests || '').slice(0, 12_000),
    });
    adopt(session);
    session.start();
    audit(who, 'run-start', `${reportOnly ? 'report only' : body.repo} · ${body.store}`);
    return send(res, 200, { ok: true, id: session.id });
  }
  if (url.pathname === '/api/resume') {
    // Continue a run where it stopped: the current one, or an unfinished one from the history.
    const id = String(body.id || session?.id || '');
    if (starting || (session && ACTIVE.includes(session.status) && session.id !== id)) return send(res, 409, { error: 'A QA run is in progress. Wait for it or stop it first.' });
    if (!session || session.id !== id) {
      const s = Session.load(id);
      if (!s) throw new UserError('That run cannot be found any more. Start a new checkup.');
      if (session) await session.stop().catch(() => {});
      adopt(s);
    }
    session.resume('user');
    audit(who, 'run-resume', session.id);
    return send(res, 200, { ok: true, id: session.id });
  }
  if (!session) return send(res, 409, { error: 'No QA run' });
  if (url.pathname === '/api/store-password') {
    const s = session;
    await s.givePassword(body.password, () => session === s && !starting);
    audit(who, 'store-password', `${s.id} ${s.domain}`); // that it was given, never the value
    return send(res, 200, { ok: true });
  }
  if (url.pathname === '/api/store-key') {
    const s = session;
    await s.giveKey({ input: body.input, signature: body.signature }, () => session === s && !starting);
    audit(who, 'store-key', `${s.id} ${s.domain}`); // that it was given, never the value
    return send(res, 200, { ok: true });
  }
  if (url.pathname === '/api/report-anyway') {
    session.reportAnyway();
    audit(who, 'report-anyway', session.id);
    return send(res, 200, { ok: true });
  }
  if (url.pathname === '/api/design-answer') {
    session.answerDesign({ action: String(body.action || ''), designs: String(body.designs || '').slice(0, 5000), pictures: body.pictures });
    audit(who, 'design-answer', `${session.id} ${body.action}`);
    return send(res, 200, { ok: true });
  }
  if (url.pathname === '/api/design-mapping') {
    session.confirmMapping(Array.isArray(body.mappings) ? body.mappings : []);
    audit(who, 'design-mapping', session.id);
    return send(res, 200, { ok: true });
  }
  if (url.pathname === '/api/preview') {
    session.previewFix(String(body.id || ''));
    return send(res, 200, { ok: true });
  }
  if (url.pathname === '/api/approve') {
    const ids = Array.isArray(body.ids) ? body.ids.map(String) : [];
    session.approve(ids, who);
    audit(who, 'approve-fixes', `${session.id}: ${ids.length} item(s)`);
    return send(res, 200, { ok: true });
  }
  if (url.pathname === '/api/skip-fixes') {
    session.skipFixes(who);
    audit(who, 'finish-without-fixes', session.id);
    return send(res, 200, { ok: true });
  }
  if (url.pathname === '/api/send-fixes') {
    if (body.confirm !== true) throw new UserError('Confirmation missing');
    session.sendToGitHub(who);
    audit(who, 'send-fixes', `${session.id} ${session.branchName}`);
    return send(res, 200, { ok: true });
  }
  if (url.pathname === '/api/stop') {
    await session.stop();
    audit(who, 'run-stop', session.id);
    return send(res, 200, { ok: true });
  }
  return send(res, 404, { error: 'not found' });
}

// Messages written for people (UserError, and the checks in Session) go back as
// 400. System failures (fs, child processes: they carry a code or syscall) are logged and
// answered with a generic 500, so paths and internals do not reach the browser.
const handler = (req, res) =>
  handle(req, res).catch((e) => {
    if (res.headersSent) return;
    if (e instanceof UserError || !(e.code || e.syscall)) return send(res, e.status || 400, { error: redact(String(e.message)) });
    console.error(`[dashboard] ${req.method} ${req.url.split('?')[0]}: ${redact(String(e.stack || e.message)).slice(0, 2000)}`);
    send(res, 500, { error: 'Something went wrong. The details are in the Narad window.' });
  });

const server = http.createServer(handler);

server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is already in use: the dashboard is probably already running. Open ${SCHEME}://localhost:${PORT}/` : e.message);
  process.exit(3); // bin/qa does not restart on 3: starting again would fail the same way
});

server.listen(PORT, BIND, () => {
  const local = `${SCHEME}://localhost:${PORT}/`;
  console.log(`\nNarad (Shopify QA dashboard) is running. Teeno lok ki khabar.\n\n  Open: ${local}  (this PC only)`);
  console.log('\nKeep this window open. Ctrl+C pauses the dashboard: a running QA continues from the same step when Narad starts again.\n');
  if (args.open) openUrl(local);
  restoreLast();
});

/**
 * After a restart (crash, out of memory, closed window, reboot): end processes the last
 * dashboard left behind, show its last run, and continue an interrupted run by itself.
 */
function restoreLast() {
  reapOrphans((m) => console.log(m));
  let s = null;
  try {
    s = Session.latest();
  } catch (e) {
    console.error(`[dashboard] could not read the last run: ${redact(String(e.message))}`);
  }
  if (!s) return;
  const recent = Date.now() - Date.parse(s.savedAt || 0) < RESTORE_WITHIN;
  if (!recent && s.status !== 'interrupted') return;
  adopt(s);
  // Saved by an older version, which waited for a choice even when there was nothing to choose.
  if (s.status === 'awaiting_approval' && !s.items.length) s.finishWithoutFixes('Nothing to fix');
  if (s.status === 'interrupted') {
    if (s.autoResumeOk() && s.canResume()) {
      console.log(`Continuing the interrupted run ${s.id} from "${s.resumePoint().label}".`);
      // A moment for open browser tabs to reconnect first, so they see it continue.
      setTimeout(() => {
        try {
          if (session === s && s.status === 'interrupted') s.resume('auto');
        } catch (e) {
          console.error(`[dashboard] could not continue ${s.id}: ${redact(String(e.message))}`);
        }
      }, 3000);
    } else console.log(`Run ${s.id} was interrupted. Open the dashboard to continue it.`);
  }
}

let closing = false;
async function shutdown(sig, code = 0) {
  if (closing) return;
  closing = true;
  console.log(`\nPausing (${sig})…`);
  // Pause, not stop: the run stays resumable and continues when the dashboard starts again.
  if (session) await session.pause().catch(() => {});
  process.exit(code);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGHUP', () => shutdown('SIGHUP')); // the terminal window was closed

// A bug must not take the dashboard down with a run's progress: save it first.
process.on('unhandledRejection', (e) => console.error(`[dashboard] unhandled: ${redact(String(e?.stack || e)).slice(0, 2000)}`));
process.on('uncaughtException', (e) => {
  console.error(`[dashboard] crashed: ${redact(String(e?.stack || e)).slice(0, 2000)}`);
  try {
    session?.saveNow();
    for (const c of session?.children || []) killTree(c);
    if (session?.dev?.child) killTree(session.dev.child);
  } catch {
    /* nothing more to save; leftovers are ended on the next start */
  }
  process.exit(1); // bin/qa starts the dashboard again, and the run continues
});
