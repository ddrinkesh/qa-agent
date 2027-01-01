// Saves one secret in this PC's .env file, where all secrets live (CLAUDE.md rule 3).
// Used by the dashboard's store password box. Values are never printed or logged here.
import fs from 'node:fs';
import dotenv from 'dotenv';
import { ENV_FILE } from './config.js';

function read(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return '';
    throw e;
  }
}

/** The value saved in the file now (process.env has the one from when the program started). */
export function envFileValue(name, file = ENV_FILE) {
  return dotenv.parse(read(file))[name];
}

/** Add or replace one value. Every other line stays as it is; if that is not possible, nothing is written. */
export function saveEnvValue(name, value, file = ENV_FILE) {
  if (!/^[A-Z][A-Z0-9_]*$/.test(name)) throw new Error(`Not a valid setting name: ${name}`);
  const text = read(file);
  const quote = ["'", '`', '"'].find((q) => !value.includes(q)) || "'";
  const line = `${name}=${quote}${value}${quote}`;
  const old = new RegExp(`^[ \\t]*(?:export[ \\t]+)?${name}[ \\t]*=.*$`, 'gm');
  // A function as replacement: "$&" in a password must stay as typed.
  const next = old.test(text) ? text.replace(old, () => line) : `${text}${text && !text.endsWith('\n') ? '\n' : ''}${line}\n`;

  // Read it back before writing: the new value must be exact and no other value may change.
  const before = dotenv.parse(text);
  const after = dotenv.parse(next);
  const ok = Object.keys({ ...before, ...after, [name]: '' }).every((k) => after[k] === (k === name ? value : before[k]));
  if (!ok) throw new Error(`${name} cannot be saved without changing other settings`);

  // Temp file, then rename: a crash never leaves half a file. Only this user can read a new file.
  const exists = fs.existsSync(file);
  const target = exists ? fs.realpathSync(file) : file;
  const tmp = `${target}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, next, { mode: 0o600, flag: 'wx' });
    if (exists) fs.chmodSync(tmp, fs.statSync(target).mode & 0o777);
    fs.renameSync(tmp, target);
  } catch (e) {
    if (e.code !== 'EEXIST') fs.rmSync(tmp, { force: true });
    throw e;
  }
}
