#!/usr/bin/env node
// QA dashboard: web UI for one QA session at a time.
//
//   qa                     office mode: HTTPS on the office network, login required
//   qa --local             this PC only: http://127.0.0.1, no login
//   npm run dashboard -- [--local] [--port 4317] [--open]
//
// Office mode: self-signed HTTPS, accounts in .qa-state/dashboard/users.json (scrypt),
// HttpOnly SameSite=Strict session cookie + CSRF header on every POST, Host/Origin allow-list
// (DNS rebinding), login rate limit, audit log. The first admin can be created only from
// the QA PC itself (a request from 127.0.0.1), or with: npm run qa-users -- add <name> --admin
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import { spawn } from 'node:child_process';
import { pipeline } from 'node:stream';
import { parseArgs } from '../lib/args.js';
import { ROOT, SCOPES, listStores } from '../lib/config.js';
import { Session } from './session.js';
import * as auth from './auth.js';
import { ensureCert, lanAddresses } from './tls.js';
import { health, recentProjects, readHistory } from './ops.js';
import { redact } from '../lib/redact.js';

const args = parseArgs();
const LOCAL = !!args.local;
const PORT = Number(args.port || process.env.QA_DASHBOARD_PORT || 4317);
const BIND = LOCAL ? '127.0.0.1' : '0.0.0.0';
const SCHEME = LOCAL ? 'http' : 'https';
const PUBLIC = path.join(path.dirname(new URL(import.meta.url).pathname), 'public');
const SERVE_ROOTS = [path.join(ROOT, 'results'), path.join(ROOT, 'reports')].map((p) => p + path.sep);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.pdf': 'application/pdf', '.svg': 'image/svg+xml', '.json': 'application/json' };
const HOSTNAME = os.hostname();
// Allowed Host headers. Recomputed every minute so a new office IP (DHCP) works without a restart.
const hostList = () => new Set(['127.0.0.1', 'localhost', ...(LOCAL ? [] : [HOSTNAME, `${HOSTNAME}.local`, ...lanAddresses(), ...String(args['host-name'] || '').split(',').filter(Boolean)])].map((h) => `${h}:${PORT}`.toLowerCase()));
let HOSTS = hostList();
setInterval(() => (HOSTS = hostList()), 60_000).unref();
const ACTIVE = ['running', 'fixing', 'awaiting_approval'];
const SECURITY_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  ...(LOCAL ? {} : { 'Strict-Transport-Security': 'max-age=31536000' }),
};

let session = null;
let starting = false; // a Start request is between its 409 check and creating the Session
const clients = new Map(); // live-update stream -> session token of the user who opened it
const MAX_STREAMS_PER_TOKEN = 8;

/** Thrown for bad input: answered with 400 and its message. Anything else is a 500. */
class UserError extends Error {}

function broadcast() {
  if (!session) return;
  const data = `data: ${JSON.stringify(session.snapshot())}\n\n`;
  for (const [res, token] of clients) {
    // Streams outlive logins: stop sending once the user logged out, expired or was removed.
    if (token && !auth.sessionAlive(token)) {
      clients.delete(res);
      res.end();
    } else res.write(data);
  }
}

function send(res, code, body, type = 'application/json', extra = {}) {
  res.writeHead(code, { 'Content-Type': type, ...SECURITY_HEADERS, ...extra });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let b = '';
    let done = false;
    const fail = (e) => {
      if (!done) (done = true), reject(e);
    };
    req.on('data', (d) => {
      if (done) return;
      b += d;
      if (b.length > 100_000) {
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

const ipOf = (req) => String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
const isLoopback = (req) => ['127.0.0.1', '::1'].includes(ipOf(req));
const okHost = (req) => HOSTS.has(String(req.headers.host || '').toLowerCase());
const okOrigin = (req) => !req.headers.origin || req.headers.origin.toLowerCase() === `${SCHEME}://${String(req.headers.host).toLowerCase()}`;

/** Local mode: whoever can reach 127.0.0.1 is the PC's own user. Office mode: cookie session. */
function currentUser(req, res) {
  const s = auth.getSession(req);
  if (s) return s;
  if (LOCAL && isLoopback(req)) {
    const user = { name: os.userInfo().username, role: 'admin' };
    const token = auth.createSession(user);
    res.setHeader('Set-Cookie', auth.cookie(token, false));
    return { ...auth.getSession({ headers: { cookie: `qa_session=${token}` } }), token };
  }
  return null;
}

async function handle(req, res) {
  if (!okHost(req)) return send(res, 403, { error: 'Open the dashboard by its address, for example ' + [...HOSTS][0] });
  const url = new URL(req.url, `${SCHEME}://${req.headers.host}`);
  const ip = ipOf(req);

  if (req.method === 'GET' && url.pathname === '/') {
    const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8').replace('__QA_SCOPES__', JSON.stringify(SCOPES));
    return send(res, 200, html, TYPES['.html'], { 'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; frame-ancestors 'none'" });
  }

  // ---- public auth endpoints ----
  if (url.pathname === '/api/me' && req.method === 'GET') {
    const u = currentUser(req, res);
    if (!u) return send(res, 200, { loggedIn: false, canBootstrap: !auth.hasUsers() && isLoopback(req), local: LOCAL });
    return send(res, 200, { loggedIn: true, user: u.user, role: u.role, csrf: u.csrf, local: LOCAL, stores: listStores() });
  }
  if (req.method === 'POST' && ['/api/login', '/api/bootstrap'].includes(url.pathname)) {
    if (!okOrigin(req)) return send(res, 403, { error: 'forbidden' });
    if (!auth.loginAllowed(ip)) return send(res, 429, { error: 'Too many failed logins. Wait 10 minutes.' });
    const body = await readBody(req);
    // Check again after the body arrived: parallel requests all passed the first check, and
    // from here to loginFailed() nothing awaits, so each guess is counted before the next.
    if (!auth.loginAllowed(ip)) return send(res, 429, { error: 'Too many failed logins. Wait 10 minutes.' });
    let user;
    if (url.pathname === '/api/bootstrap') {
      if (auth.hasUsers() || !isLoopback(req)) return send(res, 403, { error: 'The first admin can only be created on the QA PC itself' });
      auth.addUser(String(body.name || ''), String(body.password || ''), 'admin');
      user = { name: String(body.name), role: 'admin' };
      auth.audit(user.name, ip, 'bootstrap-admin');
    } else {
      user = auth.verify(body.name, body.password);
      if (!user) {
        auth.loginFailed(ip);
        auth.audit(String(body.name || '').slice(0, 40), ip, 'login-failed');
        return send(res, 401, { error: 'Wrong name or password' });
      }
      auth.loginOk(ip);
      auth.audit(user.name, ip, 'login');
    }
    return send(res, 200, { ok: true }, 'application/json', { 'Set-Cookie': auth.cookie(auth.createSession(user), !LOCAL) });
  }

  // ---- everything below needs a logged-in user ----
  const me = currentUser(req, res);
  if (!me) return send(res, 401, { error: 'Please log in' });

  if (req.method === 'GET') {
    // Another web site can make the browser send GETs here (an <img> tag), and some GETs
    // start work (?figma=1 runs Claude). Browsers mark those requests as cross-site.
    if (req.headers['sec-fetch-site'] === 'cross-site') return send(res, 403, { error: 'forbidden' });
    if (url.pathname === '/api/state') return send(res, 200, session ? session.snapshot() : { status: 'idle' });
    if (url.pathname === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', ...SECURITY_HEADERS, Connection: 'keep-alive' });
      res.write(`data: ${JSON.stringify(session ? session.snapshot() : { status: 'idle' })}\n\n`);
      const mine = [...clients].filter(([, t]) => t === me.token);
      if (mine.length >= MAX_STREAMS_PER_TOKEN) {
        clients.delete(mine[0][0]);
        mine[0][0].end();
      }
      clients.set(res, me.token);
      const ping = setInterval(() => res.write(': ping\n\n'), 20_000);
      req.on('close', () => {
        clearInterval(ping);
        clients.delete(res);
      });
      return;
    }
    if (url.pathname === '/api/health') return send(res, 200, await health({ figma: url.searchParams.get('figma') === '1' }));
    if (url.pathname === '/api/recent') return send(res, 200, { projects: recentProjects(), history: readHistory().slice(0, 30) });
    if (url.pathname === '/api/admin/users' && me.role === 'admin') return send(res, 200, { users: auth.listUsers(), audit: auth.readAudit(60) });
    if (url.pathname.startsWith('/files/')) {
      const abs = path.resolve(ROOT, decodeURIComponent(url.pathname.slice('/files/'.length)));
      if (!SERVE_ROOTS.some((r) => abs.startsWith(r)) || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) return send(res, 404, { error: 'not found' });
      const type = TYPES[path.extname(abs).toLowerCase()] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': type, ...SECURITY_HEADERS, ...(type === TYPES['.html'] || type === TYPES['.svg'] ? { 'Content-Security-Policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'" } : {}), ...(url.searchParams.has('download') ? { 'Content-Disposition': `attachment; filename="${path.basename(abs)}"` } : {}) });
      // pipeline() handles a read error (file removed meanwhile) instead of crashing the server.
      return pipeline(fs.createReadStream(abs), res, () => {});
    }
    return send(res, 404, { error: 'not found' });
  }

  if (req.method !== 'POST') return send(res, 405, { error: 'method not allowed' });
  if (!okOrigin(req) || req.headers['x-qa-csrf'] !== me.csrf) return send(res, 403, { error: 'forbidden' });
  const body = await readBody(req);
  const who = me.user;

  if (url.pathname === '/api/logout') {
    auth.endSession(me.token);
    auth.audit(who, ip, 'logout');
    return send(res, 200, { ok: true }, 'application/json', { 'Set-Cookie': auth.cookie('', !LOCAL, 0) });
  }
  if (url.pathname.startsWith('/api/admin/')) {
    if (me.role !== 'admin') return send(res, 403, { error: 'Admins only' });
    if (url.pathname === '/api/admin/users/add') {
      auth.addUser(String(body.name || ''), String(body.password || ''), body.role === 'admin' ? 'admin' : 'member');
      auth.audit(who, ip, 'user-add', `${body.name} (${body.role === 'admin' ? 'admin' : 'member'})`);
      return send(res, 200, { ok: true });
    }
    if (url.pathname === '/api/admin/users/remove') {
      if (String(body.name).toLowerCase() === who.toLowerCase()) throw new UserError('You cannot remove yourself');
      auth.removeUser(String(body.name || ''));
      auth.audit(who, ip, 'user-remove', body.name);
      return send(res, 200, { ok: true });
    }
    return send(res, 404, { error: 'not found' });
  }
  if (url.pathname === '/api/start') {
    if (starting || (session && ACTIVE.includes(session.status))) return send(res, 409, { error: `A QA run started by ${starting ? 'someone' : session.input.user || 'someone'} is in progress. Wait for it or stop it first.` });
    // Hold the slot while the old session shuts down (up to 8 s): a second Start in that
    // window would otherwise create a second Session running at the same time.
    starting = true;
    try {
      if (session) await session.stop().catch(() => {});
    } finally {
      starting = false;
    }
    session = new Session({
      user: who,
      repo: String(body.repo || '').trim(),
      store: String(body.store || '').trim(),
      branch: String(body.branch || '').trim(),
      config: body.config ? String(body.config) : '',
      scopes: Array.isArray(body.scopes) ? body.scopes.map(String) : [],
      devices: Array.isArray(body.devices) ? body.devices.map(String).filter((d) => ['mobile', 'tablet', 'laptop', 'desktop'].includes(d)) : [],
      triage: body.triage !== false,
      designs: String(body.designs || '').slice(0, 5000),
    });
    session.on('change', broadcast);
    session.start();
    auth.audit(who, ip, 'run-start', `${body.repo} · ${body.store}`);
    return send(res, 200, { ok: true, id: session.id });
  }
  if (!session) return send(res, 409, { error: 'No QA run' });
  if (url.pathname === '/api/design-mapping') {
    session.confirmMapping(Array.isArray(body.mappings) ? body.mappings : []);
    auth.audit(who, ip, 'design-mapping', session.id);
    return send(res, 200, { ok: true });
  }
  if (url.pathname === '/api/preview') {
    session.previewFix(String(body.id || ''));
    return send(res, 200, { ok: true });
  }
  if (url.pathname === '/api/approve') {
    const ids = Array.isArray(body.ids) ? body.ids.map(String) : [];
    session.approve(ids, who);
    auth.audit(who, ip, 'approve-fixes', `${session.id}: ${ids.length} item(s)`);
    return send(res, 200, { ok: true });
  }
  if (url.pathname === '/api/skip-fixes') {
    session.skipFixes(who);
    auth.audit(who, ip, 'finish-without-fixes', session.id);
    return send(res, 200, { ok: true });
  }
  if (url.pathname === '/api/send-fixes') {
    if (body.confirm !== true) throw new UserError('Confirmation missing');
    session.sendToGitHub(who);
    auth.audit(who, ip, 'send-fixes', `${session.id} ${session.branchName}`);
    return send(res, 200, { ok: true });
  }
  if (url.pathname === '/api/stop') {
    await session.stop();
    auth.audit(who, ip, 'run-stop', session.id);
    return send(res, 200, { ok: true });
  }
  return send(res, 404, { error: 'not found' });
}

// Messages written for people (UserError, and the checks in Session and auth) go back as
// 400. System failures (fs, child processes: they carry a code or syscall) are logged and
// answered with a generic 500, so paths and internals do not reach the browser.
const handler = (req, res) =>
  handle(req, res).catch((e) => {
    if (res.headersSent) return;
    if (e instanceof UserError || !(e.code || e.syscall)) return send(res, e.status || 400, { error: redact(String(e.message)) });
    console.error(`[dashboard] ${req.method} ${req.url.split('?')[0]}: ${redact(String(e.stack || e.message)).slice(0, 2000)}`);
    send(res, 500, { error: 'Something went wrong on the QA PC. The details are in its log.' });
  });

let server;
if (LOCAL) {
  server = http.createServer(handler);
} else {
  server = https.createServer(ensureCert(), handler);
}

server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is already in use: the dashboard is probably already running. Open ${SCHEME}://localhost:${PORT}/` : e.message);
  process.exit(1);
});

server.listen(PORT, BIND, () => {
  const local = `${SCHEME}://localhost:${PORT}/`;
  console.log(`\nNarad (Shopify QA dashboard) is running. Teeno lok ki khabar.\n\n  On this PC:     ${local}`);
  if (!LOCAL) {
    for (const ipAddr of lanAddresses()) console.log(`  Office network: https://${ipAddr}:${PORT}/`);
    console.log(`  (or https://${HOSTNAME}:${PORT}/)\n\n  The browser warns about the certificate once: choose "Advanced" then "Proceed".`);
    if (!auth.hasUsers()) console.log('  No accounts yet: open the link on this PC to create the first admin.');
  }
  console.log('\nKeep this window open. Ctrl+C stops the dashboard and any running QA.\n');
  if (args.open) spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [local], { stdio: 'ignore', detached: true }).unref();
});

async function shutdown() {
  console.log('\nStopping…');
  if (session) await session.stop().catch(() => {});
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
