// A stand-in for an installed program (claude, shopify), made the way npm installs one on this system.
import fs from 'node:fs';
import path from 'node:path';
import { IS_WIN } from '../lib/platform.js';

/** dir/name runs `source` with Node. */
export function writeStub(dir, name, source) {
  fs.mkdirSync(dir, { recursive: true });
  if (!IS_WIN) return fs.writeFileSync(path.join(dir, name), `#!/usr/bin/env node\n${source}`, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, `${name}.cjs`), source);
  fs.writeFileSync(path.join(dir, `${name}.cmd`), `@ECHO off\r\nnode "%~dp0\\${name}.cjs" %*\r\n`);
}

/** The environment with `dir` first on PATH (Windows spells it "Path"). */
export function envWithPath(dir, env = process.env) {
  const out = { ...env };
  const key = Object.keys(out).find((k) => /^path$/i.test(k)) || 'PATH';
  out[key] = `${dir}${path.delimiter}${out[key] || ''}`;
  return out;
}
