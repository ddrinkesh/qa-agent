// Child processes that can be cleaned up after a crash.
//
// Each child runs in its own process group (detached), so killing the group also ends its
// own children (npx → playwright → chromium, shopify → node, claude → tools). Every child
// is written to .qa-state/procs.json with its owner's pid. When the dashboard was killed
// (out of memory, closed window, power loss) its children keep running: reapOrphans() on
// the next start ends the groups whose owner is gone, so a resumed run does not find
// port 9292 taken or half the memory used by browsers nobody is watching.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { STATE_DIR } from './state.js';

const FILE = path.join(STATE_DIR, 'procs.json');

/** Start time of a process (clock ticks since boot, /proc/<pid>/stat field 22): tells a reused pid apart. */
function startTime(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19] || null;
  } catch {
    return null;
  }
}
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

function read() {
  try {
    const a = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return Array.isArray(a) ? a : [];
  } catch {
    return [];
  }
}
function write(list) {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    const tmp = `${FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(list, null, 1));
    fs.renameSync(tmp, FILE);
  } catch {
    /* best effort */
  }
}

/** Send a signal to the child's whole process group; falls back to the child alone. */
export function killTree(child, sig = 'SIGTERM') {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  try {
    process.kill(-child.pid, sig);
  } catch {
    try {
      child.kill(sig);
    } catch {
      /* already gone */
    }
  }
}

/** spawn() in a new process group, recorded until it exits. Same arguments as spawn(). */
export function spawnGroup(cmd, args, opts = {}, label = cmd) {
  const child = spawn(cmd, args, { ...opts, detached: process.platform !== 'win32' });
  if (child.pid) {
    const entry = { pid: child.pid, owner: process.pid, label, start: startTime(child.pid), at: new Date().toISOString() };
    write([...read().filter((e) => e.pid !== child.pid), entry]);
    child.once('close', () => write(read().filter((e) => e.pid !== child.pid)));
  }
  return child;
}

/** On dashboard start: end child groups left by a dashboard that is no longer running. */
export function reapOrphans(log = () => {}) {
  const keep = [];
  const killed = [];
  for (const e of read()) {
    if (e.owner !== process.pid && alive(e.owner)) {
      keep.push(e); // another live process (a CLI run) owns it
      continue;
    }
    if (e.owner === process.pid) {
      keep.push(e);
      continue;
    }
    if (!alive(e.pid) || (e.start && startTime(e.pid) !== e.start)) continue; // gone, or pid reused
    try {
      process.kill(-e.pid, 'SIGTERM');
    } catch {
      try {
        process.kill(e.pid, 'SIGTERM');
      } catch {
        /* gone */
      }
    }
    killed.push(e);
  }
  write(keep);
  if (killed.length) {
    log(`Ended ${killed.length} process(es) left over from the last run: ${killed.map((k) => k.label).join(', ')}`);
    setTimeout(() => {
      for (const e of killed) {
        if (!alive(e.pid) || startTime(e.pid) !== e.start) continue;
        try {
          process.kill(-e.pid, 'SIGKILL');
        } catch {
          /* gone */
        }
      }
    }, 4000).unref();
  }
  return killed;
}

/** MemAvailable in MB (Linux), or free memory elsewhere. */
export function availableMb() {
  try {
    const m = fs.readFileSync('/proc/meminfo', 'utf8').match(/MemAvailable:\s+(\d+)/);
    if (m) return Math.round(Number(m[1]) / 1024);
  } catch {
    /* not Linux */
  }
  return Math.round(os.freemem() / 1048576);
}
