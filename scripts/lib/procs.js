// Child processes that can be cleaned up after a crash.
//
// Each child runs in its own process group (detached), so killing the group also ends its
// own children (npx → playwright → chromium, shopify → node, claude → tools). Every child
// is written to .qa-state/procs.json with its owner's pid. When the dashboard was killed
// (out of memory, closed window, power loss) its children keep running: reapOrphans() on
// the next start ends the groups whose owner is gone, so a resumed run does not find
// port 9292 taken or half the memory used by browsers nobody is watching.
// Windows has no process groups: there the process tree is ended with taskkill.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { STATE_DIR } from './state.js';
import { IS_MAC, IS_WIN, endTree, spawnCommand, startedAt } from './platform.js';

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
/** Is this still the process we started? Pids are reused, so when in doubt the answer is no. */
function sameProcess(e) {
  if (!alive(e.pid)) return false;
  if (e.start) return startTime(e.pid) === e.start;
  const at = Date.parse(e.at);
  const started = startedAt(e.pid); // no /proc: compare with the time it was written down
  return !!started && Math.abs(started - at) < 5000;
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
  if (IS_WIN && endTree(child.pid)) return;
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
  const child = spawnCommand(cmd, args, { ...opts, detached: !IS_WIN });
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
    if (!sameProcess(e)) continue; // gone, or pid reused
    if (IS_WIN) {
      if (endTree(e.pid)) killed.push(e);
      continue;
    }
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
        if (IS_WIN || !sameProcess(e)) continue;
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

/** Memory that programs can still get, in MB. */
export function availableMb() {
  try {
    const m = fs.readFileSync('/proc/meminfo', 'utf8').match(/MemAvailable:\s+(\d+)/);
    if (m) return Math.round(Number(m[1]) / 1024);
  } catch {
    /* not Linux */
  }
  if (IS_MAC) {
    // os.freemem() leaves out memory macOS gives back when asked, so it is always close to 0.
    try {
      const s = execFileSync('vm_stat', { encoding: 'utf8' });
      const pages = ['free', 'inactive', 'speculative', 'purgeable'].reduce((n, k) => n + Number(s.match(new RegExp(`Pages ${k}:\\s+(\\d+)`))?.[1] || 0), 0);
      const size = Number(s.match(/page size of (\d+)/)?.[1] || 4096);
      if (pages) return Math.round((pages * size) / 1048576);
    } catch {
      /* fall through */
    }
  }
  return Math.round(os.freemem() / 1048576);
}
