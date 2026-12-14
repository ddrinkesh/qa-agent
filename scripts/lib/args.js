// Tiny argv parser: positional args plus --key value / --key=value / --flag.
export function parseArgs(argv = process.argv.slice(2)) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) {
      // Also accept key=value (used by the /qa skill: store=x scope=all)
      const m = a.match(/^([a-z_][\w-]*)=(.*)$/i);
      if (m) out[m[1]] = m[2];
      else out._.push(a);
      continue;
    }
    const eq = a.indexOf('=');
    if (eq > -1) {
      out[a.slice(2, eq)] = a.slice(eq + 1);
    } else {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        out[key] = next;
        i++;
      } else {
        out[key] = true;
      }
    }
  }
  return out;
}

export function list(value, fallback = []) {
  if (value === undefined || value === true) return fallback;
  return String(value)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function die(message, code = 1) {
  console.error(message);
  process.exit(code);
}
