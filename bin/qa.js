#!/usr/bin/env node
// Starts Narad on Windows (started by qa.cmd or the desktop icon). Linux and macOS use bin/qa:
// keep the two in step. Installs missing dependencies on first use. Safe to run twice: if Narad is
// already running, it only opens the browser. One that was started before an update is replaced.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { spawnSync, spawn } from 'node:child_process';
import { endTree, here, openUrl, powershell } from '../scripts/lib/platform.js';

const HOME = path.resolve(here(import.meta.url), '..');
process.chdir(HOME);
const PORT = Number(process.env.QA_DASHBOARD_PORT || 4317);
const URL_ = `http://localhost:${PORT}/`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Keep the window open so the message can be read. */
async function leave(message, code = 1) {
  console.error(message);
  if (process.stdin.isTTY) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    await rl.question('Press Enter to close.').catch(() => {});
    rl.close();
  }
  process.exit(code);
}
const ask = async (what) => {
  try {
    return await (await fetch(`${URL_}api/${what}`, { signal: AbortSignal.timeout(2000) })).json();
  } catch {
    return null;
  }
};
/** Pid of the Narad on our port. Any other program there is left alone. */
function naradPid() {
  const line = powershell(`$c = Get-NetTCPConnection -LocalPort ${PORT} -State Listen -ErrorAction Stop | Select-Object -First 1; $p = Get-CimInstance Win32_Process -Filter "ProcessId=$($c.OwningProcess)"; "$($p.ProcessId) $($p.CommandLine)"`);
  return /scripts[\\/]dashboard[\\/]server\.js/.test(line) ? Number(line.split(' ')[0]) : null;
}

if (Number(process.versions.node.split('.')[0]) < 20) await leave('Narad needs Node.js 20 or newer. Install it from https://nodejs.org, then run qa again.');

const me = await ask('me');
if (me?.csrf) {
  let old = null;
  if (me.outdated !== false) {
    const status = (await ask('state'))?.status;
    if (['running', 'fixing', 'awaiting_approval'].includes(status)) console.log('Narad was updated, but the open one is busy with a checkup. Finish that first, then run qa again.');
    else {
      old = naradPid();
      if (!old) console.log('Narad was updated, but an old one is still open. Close its window, then run qa again.');
    }
  }
  if (!old) {
    console.log(`Narad (QA dashboard) is already running: ${URL_}`);
    openUrl(URL_);
    await sleep(1000);
    process.exit(0);
  }
  console.log('Narad was updated. Closing the old one first…');
  endTree(old); // its state is on disk after every change
  for (let i = 0; i < 60 && (await ask('me')); i++) await sleep(250);
  if (await ask('me')) await leave('The old Narad does not close. Close its window, then run qa again.');
}

if (!fs.existsSync('node_modules')) {
  console.log('First start: installing dependencies (one time, a few minutes)…');
  // npm is a .cmd file, so it needs a shell. The command is fixed text.
  if (spawnSync('npm install --no-audit --no-fund', { stdio: 'inherit', shell: true }).status !== 0) await leave('The installation did not finish. Read the message above, then run qa again.');
}
const { chromium } = await import('@playwright/test');
if (!fs.existsSync(chromium.executablePath())) {
  console.log('Installing the test browser (one time)…');
  if (spawnSync(process.execPath, [path.join('node_modules', '@playwright', 'test', 'cli.js'), 'install', 'chromium'], { stdio: 'inherit' }).status !== 0) await leave('The test browser was not installed. Read the message above, then run qa again.');
}

// Keep Narad running. If it stops unexpectedly (out of memory, a crash), start it again after
// a few seconds: an interrupted QA run then continues from the step it was on.
// Exit 0 = closed on purpose; 3 = cannot start (port in use): no restart. 75 = updated, start again.
// Ctrl+C and closing the window also reach the dashboard, which saves and ends by itself.
let closing = false;
for (const s of ['SIGINT', 'SIGBREAK', 'SIGHUP', 'SIGTERM']) process.on(s, () => (closing = true));
let open = ['--open'];
let fast = 0;
for (;;) {
  const started = Date.now();
  const child = spawn(process.execPath, ['scripts/dashboard/server.js', ...process.argv.slice(2), ...open], { stdio: 'inherit', env: { ...process.env, QA_LAUNCHER: '1' } });
  const code = await new Promise((resolve) => {
    child.once('error', () => resolve(1));
    child.once('exit', (c) => resolve(c ?? 1));
  });
  open = [];
  if (code === 75) {
    console.log('Narad was updated. Starting again…');
    continue;
  }
  if (closing || code === 0) process.exit(0);
  if (code === 3) await leave('', 3);
  fast = Date.now() - started < 20_000 ? fast + 1 : 0;
  if (fast >= 5) await leave(`Narad stopped 5 times in a row right after starting (exit ${code}). Not starting it again.`, code);
  console.error(`Narad stopped unexpectedly (exit ${code}). Starting again in 3 seconds; a running QA continues where it stopped…`);
  await sleep(3000);
}
