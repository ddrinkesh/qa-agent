// Dashboard accounts, sessions, rate limiting, audit log.
// Users: .qa-state/dashboard/users.json — scrypt hashes only, never plain passwords.
// Sessions: in memory (a server restart logs everyone out).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { STATE_DIR } from '../lib/state.js';

export const DASH_DIR = process.env.QA_DASHBOARD_DIR || path.join(STATE_DIR, 'dashboard');
const USERS = path.join(DASH_DIR, 'users.json');
const AUDIT = path.join(DASH_DIR, 'audit.log');
const SESSION_MS = 12 * 60 * 60 * 1000;
const NAME = /^[a-z0-9][a-z0-9._-]{1,31}$/i;

// A missing file means "no accounts yet". A file that exists but does not parse is an
// error: treating it as empty would re-open first-admin setup and let anyone on the
// QA PC overwrite every account.
const readUsers = () => {
  let text;
  try {
    text = fs.readFileSync(USERS, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
  try {
    const users = JSON.parse(text);
    if (!Array.isArray(users)) throw new Error('not a list');
    return users;
  } catch {
    throw new Error(`The account file ${USERS} is damaged. Fix or restore it on the QA PC.`);
  }
};
// Write to a temp file and rename, so a crash mid-write never leaves a half-written file.
const writeUsers = (u) => {
  fs.mkdirSync(DASH_DIR, { recursive: true, mode: 0o700 });
  const tmp = `${USERS}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(u, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, USERS);
};
const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
const hash = (pw, salt) => crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');

export const hasUsers = () => readUsers().length > 0;
export const listUsers = () => readUsers().map(({ name, role, created }) => ({ name, role, created }));

export function addUser(name, password, role = 'member') {
  if (!NAME.test(name || '')) throw new Error('Name: 2–32 letters, digits, dot, dash or underscore');
  if (typeof password !== 'string' || password.length < 10) throw new Error('Password must be at least 10 characters');
  const users = readUsers();
  if (users.some((u) => u.name.toLowerCase() === name.toLowerCase())) throw new Error(`User ${name} already exists`);
  const salt = crypto.randomBytes(16).toString('hex');
  users.push({ name, role: role === 'admin' ? 'admin' : 'member', salt, hash: hash(password, salt), created: new Date().toISOString() });
  writeUsers(users);
}

export function removeUser(name) {
  const users = readUsers();
  const next = users.filter((u) => !same(u.name, name));
  if (next.length === users.length) throw new Error(`No user ${name}`);
  if (!next.some((u) => u.role === 'admin')) throw new Error('Cannot remove the last admin');
  writeUsers(next);
  for (const [t, s] of sessions) if (same(s.user, name)) sessions.delete(t);
}

export function verify(name, password) {
  const u = readUsers().find((x) => x.name.toLowerCase() === String(name || '').toLowerCase());
  // Same work whether or not the user exists (no user-name probing by timing).
  const h = Buffer.from(hash(String(password || ''), u?.salt || 'x'.repeat(32)), 'hex');
  return u && crypto.timingSafeEqual(h, Buffer.from(u.hash, 'hex')) ? { name: u.name, role: u.role } : null;
}

// ---- sessions ----
const sessions = new Map(); // token -> { user, role, csrf, exp }
export function createSession(user) {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { user: user.name, role: user.role, csrf: crypto.randomBytes(24).toString('hex'), exp: Date.now() + SESSION_MS });
  return token;
}
export function getSession(req) {
  const m = String(req.headers.cookie || '').match(/(?:^|;\s*)qa_session=([a-f0-9]{64})/);
  if (!m) return null;
  const s = sessions.get(m[1]);
  if (!s || s.exp < Date.now()) {
    sessions.delete(m?.[1]);
    return null;
  }
  return { ...s, token: m[1] };
}
export const endSession = (token) => sessions.delete(token);
/** True while the session behind this token is still valid (used to drop live-update streams). */
export const sessionAlive = (token) => {
  const s = sessions.get(token);
  return !!s && s.exp >= Date.now();
};
// Drop expired sessions every 10 minutes (in local mode every cookie-less request makes one).
setInterval(() => {
  const now = Date.now();
  for (const [t, s] of sessions) if (s.exp < now) sessions.delete(t);
}, 10 * 60_000).unref();
export const cookie = (token, secure, maxAge = SESSION_MS / 1000) => `qa_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;

// ---- login rate limit: 5 failures per IP per 10 minutes ----
const fails = new Map();
export function loginAllowed(ip) {
  const f = fails.get(ip);
  return !f || f.until < Date.now() || f.count < 5;
}
export function loginFailed(ip) {
  const f = fails.get(ip);
  if (!f || f.until < Date.now()) fails.set(ip, { count: 1, until: Date.now() + 10 * 60_000 });
  else f.count++;
}
export const loginOk = (ip) => fails.delete(ip);

// ---- audit ----
export function audit(user, ip, action, detail = '') {
  fs.mkdirSync(DASH_DIR, { recursive: true, mode: 0o700 });
  fs.appendFileSync(AUDIT, JSON.stringify({ t: new Date().toISOString(), user, ip, action, detail: String(detail).slice(0, 300) }) + '\n');
}
export function readAudit(n = 50) {
  try {
    return fs.readFileSync(AUDIT, 'utf8').trim().split('\n').slice(-n).reverse().map((l) => JSON.parse(l));
  } catch {
    return [];
  }
}
