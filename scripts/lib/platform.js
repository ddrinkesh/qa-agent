// Everything that differs between Linux, macOS and Windows lives here.
// Node built-ins only: the safety hooks load this file, so it must work before `npm install`.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync, execFile, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const IS_WIN = process.platform === 'win32';
export const IS_MAC = process.platform === 'darwin';

/** Folder of a module. URL.pathname is wrong on Windows ("/D:/x") and for folders with spaces ("%20"). */
export const here = (metaUrl) => path.dirname(fileURLToPath(metaUrl));

/** True when the module is the program that was started, not imported by another one. */
export function isMain(metaUrl, entry = process.argv[1]) {
  if (!entry) return false;
  const own = fs.realpathSync.native(fileURLToPath(metaUrl));
  for (const f of [entry, `${entry}.js`]) {
    try {
      if (fs.realpathSync.native(f) === own) return true;
    } catch {
      /* no such file */
    }
  }
  return false;
}

/** Paths in reports, JSON and git always use "/". */
export const toPosix = (p) => (IS_WIN && typeof p === 'string' ? p.replaceAll('\\', '/') : p);

const isFile = (f) => {
  try {
    return fs.statSync(f).isFile();
  } catch {
    return false;
  }
};

/** What an npm .cmd shim starts: { file, args } or null when it is not an npm shim. */
export function readShim(shim) {
  const dir = path.dirname(shim);
  const targets = [...fs.readFileSync(shim, 'utf8').matchAll(/"%(?:~dp0|dp0%)[\\/]?([^"%]+)"/g)].map((m) => m[1]).filter((t) => !/^node(\.exe)?$/i.test(t));
  const target = targets.length ? path.join(dir, targets.at(-1)) : null;
  if (!target || !isFile(target)) return null;
  if (/\.exe$/i.test(target)) return { file: target, args: [] };
  if (!/\.[cm]?js$/i.test(target)) return null;
  const own = path.join(dir, 'node.exe');
  return { file: isFile(own) ? own : process.execPath, args: [target] };
}

/**
 * The program to start for a command name. On Windows, npm installs `shopify` and `claude` as .cmd
 * files, which spawn() cannot start without a shell. A shell would read characters like & | % in
 * arguments as commands, so the program behind the .cmd file is started directly instead.
 */
export function resolveCommand(cmd, args = [], env = process.env) {
  if (!IS_WIN || /[\\/]/.test(cmd) || path.extname(cmd)) return { file: cmd, args };
  // Two spellings (Path and PATH) in one env: Node passes on the first in sort order.
  const key = Object.keys(env).filter((k) => /^path$/i.test(k)).sort()[0];
  for (const raw of String(env[key] || '').split(path.delimiter)) {
    const dir = raw.replace(/^"|"$/g, '');
    if (!dir) continue;
    const exe = path.join(dir, `${cmd}.exe`);
    if (isFile(exe)) return { file: exe, args };
    const shim = path.join(dir, `${cmd}.cmd`);
    const real = isFile(shim) ? readShim(shim) : null;
    if (real) return { file: real.file, args: [...real.args, ...args] };
  }
  return { file: cmd, args }; // spawn() then reports ENOENT
}

/** spawn() by command name, on every system. */
export function spawnCommand(cmd, args = [], opts = {}) {
  const r = resolveCommand(cmd, args, opts.env);
  return spawn(r.file, r.args, { windowsHide: true, ...opts });
}

/** execFile() by command name, on every system. */
export function execCommand(cmd, args, opts, done) {
  const r = resolveCommand(cmd, args, opts?.env);
  return execFile(r.file, r.args, { windowsHide: true, ...opts }, done);
}

const system32 = (...p) => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', ...p);

/** Output of a short PowerShell command, '' when it fails (Windows only). */
export function powershell(script, env = {}) {
  const r = spawnSync(system32('WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', timeout: 20_000, windowsHide: true, env: { ...process.env, ...env } });
  return r.status === 0 ? String(r.stdout).trim() : '';
}

/** End a process and everything it started. Windows has no process groups and no polite signal. */
export function endTree(pid) {
  return spawnSync(system32('taskkill.exe'), ['/PID', String(Number(pid)), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 15_000 }).status === 0;
}

/** When a process started (ms since 1970), or null when unknown. For macOS and Windows. */
export function startedAt(pid) {
  try {
    const text = IS_WIN
      ? powershell(`(Get-Process -Id ${Number(pid)} -ErrorAction Stop).StartTime.ToUniversalTime().ToString('o')`)
      : execFileSync('ps', ['-o', 'lstart=', '-p', String(Number(pid))], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' }, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return Date.parse(text) || null;
  } catch {
    return null;
  }
}

/**
 * Run a program in a terminal window of its own, for logins that refuse to work without one.
 * Resolves false when no window could be opened. Arguments: plain words only, checked here.
 */
export function openTerminal(cmd, args) {
  if (![cmd, ...args].every((a) => /^[\w .:/-]+$/.test(a))) throw new Error('Unsafe terminal command');
  const quoted = (list) => list.map((a) => `"${a}"`).join(' ');
  const line = quoted([cmd, ...args]);
  const r = resolveCommand(cmd, args);
  const [file, argv, opts] = IS_WIN
    ? [system32('cmd.exe'), ['/d', '/s', '/c', `"start "Narad login" ${quoted([r.file, ...r.args])}"`], { windowsVerbatimArguments: true, windowsHide: true }]
    : IS_MAC
      ? ['osascript', ['-e', `tell application "Terminal" to do script "${line.replace(/"/g, '\\"')}"`, '-e', 'tell application "Terminal" to activate'], {}]
      : ['x-terminal-emulator', ['-e', cmd, ...args], { detached: true }];
  return new Promise((resolve) => {
    const child = spawn(file, argv, { stdio: 'ignore', ...opts });
    child.on('error', () => resolve(false));
    // Windows and macOS: the helper ends at once. Linux: the terminal itself stays open.
    if (IS_WIN || IS_MAC) child.on('exit', (code) => resolve(code === 0));
    else child.on('spawn', () => (child.unref(), resolve(true)));
  });
}

/** Open a web page in the person's browser. Never throws: a PC without a browser only misses this. */
export function openUrl(url) {
  if (process.env.QA_NO_BROWSER) return; // self-tests
  const [cmd, args] = IS_WIN ? [system32('rundll32.exe'), ['url.dll,FileProtocolHandler', url]] : [IS_MAC ? 'open' : 'xdg-open', [url]];
  const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
  child.on('error', () => console.log(`Open ${url} in your browser`));
  child.unref();
}
