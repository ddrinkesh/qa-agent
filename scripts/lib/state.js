// Local agent state (gitignored): duplicate themes the agent created, auth state, run index.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './config.js';

export const STATE_DIR = path.join(ROOT, '.qa-state');
const DUP_FILE = path.join(STATE_DIR, 'duplicates.json');

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

export function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
}

/** Themes this agent created by duplicating: the only themes the fixer may write to. */
export function listDuplicates(store) {
  return readJson(DUP_FILE, []).filter((d) => !store || d.store === store);
}

export function registerDuplicate(entry) {
  const all = readJson(DUP_FILE, []);
  all.push({ ...entry, created_at: new Date().toISOString() });
  writeJson(DUP_FILE, all);
}

export function isAgentDuplicate(store, themeId) {
  return listDuplicates(store).some((d) => String(d.theme_id) === String(themeId));
}

export function authStatePath(store) {
  return path.join(STATE_DIR, 'auth', `${store}.json`);
}

export function runDir(store, runId) {
  return path.join(ROOT, 'results', store, runId);
}

export function newRunId() {
  return new Date().toISOString().replace(/[:.]/g, '-').replace('T', '_').slice(0, 19);
}

export function latestRunDir(store) {
  const dir = path.join(ROOT, 'results', store);
  if (!fs.existsSync(dir)) return null;
  const runs = fs.readdirSync(dir).filter((d) => /^\d{4}-/.test(d)).sort();
  return runs.length ? path.join(dir, runs[runs.length - 1]) : null;
}

export function workThemeDir(store, themeId) {
  return path.join(ROOT, 'work', store, String(themeId));
}
