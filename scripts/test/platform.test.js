// Self-test: the parts that differ between Linux, macOS and Windows. Runs on all three in CI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { IS_WIN, execCommand, here, isMain, spawnCommand, startedAt } from '../lib/platform.js';
import { availableMb, killTree, spawnGroup } from '../lib/procs.js';
import { ROOT } from '../lib/config.js';
import { check as checkBash } from '../hooks/guard-bash.js';
import { check as checkFile } from '../hooks/guard-files.js';
import { envWithPath, writeStub } from './stub.js';

const temp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), name));
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test('the agent folder is found, also with spaces in its path', () => {
  assert.ok(fs.existsSync(path.join(ROOT, 'package.json')), ROOT);
  const dir = temp('qa with space ');
  const file = path.join(dir, 'x y.js');
  fs.writeFileSync(file, '');
  assert.equal(here(pathToFileURL(file).href), dir);
  assert.ok(isMain(pathToFileURL(file).href, file));
  assert.ok(isMain(pathToFileURL(file).href, file.slice(0, -3)), 'started without .js');
  assert.ok(!isMain(pathToFileURL(file).href, path.join(ROOT, 'package.json')));
  fs.rmSync(dir, { recursive: true });
});

test('safety programs really run when started: a silent exit 0 would read as "safe"', () => {
  const run = (file, args, input) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', file), ...args], { input, encoding: 'utf8' });
  assert.notEqual(run('guard-theme.js', [], '').status, 0);
  for (const tool_name of ['Bash', 'PowerShell']) assert.equal(run('hooks/guard-bash.js', [], JSON.stringify({ tool_name, tool_input: { command: 'shopify theme publish' } })).status, 2);
  assert.equal(run('hooks/guard-files.js', [], JSON.stringify({ tool_name: 'Read', tool_input: { file_path: path.join(ROOT, '.env') } })).status, 2);
  assert.equal(run('hooks/guard-bash.js', [], JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git status' } })).status, 0);
  assert.match(fs.readFileSync(path.join(ROOT, '.claude', 'settings.json'), 'utf8'), /"matcher": "Bash\|PowerShell"/);
});

test('hook: PowerShell commands follow the same rules', () => {
  for (const c of [
    'Shopify.cmd theme push --theme 1',
    'Get-Content .ENV',
    'Get-ChildItem env:',
    'dir env:*',
    'Write-Output $env:CLIENT_X_THEME_TOKEN',
    '${env:CLIENT_X_THEME_PASSWORD}',
    '[Environment]::GetEnvironmentVariables()',
    'Remove-Item -Recurse work/client-x/123/sections/header.liquid',
    'Get-ChildItem -Filter *.liquid | Remove-Item',
    "Set-Content -Path /media/client/theme/sections/header.liquid -Value 'x'",
    "'x' | Out-File /media/client/theme/snippets/a.liquid",
    'Set-Content config/settings_data.json x',
  ]) assert.ok(checkBash(c), `should block: ${c}`);
  for (const c of ['Get-ChildItem scripts', 'Get-Content scripts/run-qa.js', "$env:QA_STORE = 'x'; npm run qa", "$env:X_TOKEN = 'x'", 'Remove-Item results/x/old-run -Recurse', 'Set-Content results/notes.txt x']) assert.equal(checkBash(c), null, `should allow: ${c}`);
});

test('hook: other spellings of a Windows path are the same file', { skip: !IS_WIN }, () => {
  for (const c of ['echo x > /d/client/theme/sections/header.liquid', String.raw`Remove-Item "D:\client\theme\sections\a.liquid"`, String.raw`Set-Content -Path D:\client\theme\sections\a.liquid -Value x`]) assert.ok(checkBash(c), `should block: ${c}`);
  for (const f of ['.ENV', '.env.', '.env ', '.env::$DATA']) assert.ok(checkFile('Read', { file_path: `${ROOT}\\${f}` }), `should block: ${f}`);
  assert.ok(checkFile('Edit', { file_path: String.raw`D:\client\theme\Sections\a.liquid`, new_string: 'x' }));
  assert.ok(checkFile('Edit', { file_path: `${ROOT.toLowerCase()}\\.qa-state\\duplicates.json`, new_string: 'x' }));
  const dir = temp('qa-roots-');
  const [a, b] = ['a', 'b'].map((d) => path.join(dir, d));
  for (const d of [a, b]) fs.mkdirSync(path.join(d, '.git'), { recursive: true });
  const env = { QA_READ_ROOTS: [a, b].join(path.delimiter), QA_EDIT_ROOT: a };
  for (const d of [a, b]) assert.equal(checkFile('Read', { file_path: path.join(d, 'x.txt') }, env), null);
  assert.ok(checkFile('Read', { file_path: path.join(dir, 'x.txt') }, env));
  assert.ok(checkFile('Edit', { file_path: path.join(a, '.GIT', 'config'), new_string: 'x' }, env));
  fs.rmSync(dir, { recursive: true });
});

test('programs installed by npm start, and arguments arrive as typed', async () => {
  const dir = temp('qa-stub-');
  writeStub(dir, 'qa-stub', 'console.log(JSON.stringify(process.argv.slice(2)))');
  const args = ['a b', '@x|@y', 'a&b', '%PATH%', '"q"', '{"a":"b c"}', '^', ''];
  const env = envWithPath(dir);
  const out = await new Promise((resolve, reject) => execCommand('qa-stub', args, { env }, (e, stdout) => (e ? reject(e) : resolve(stdout))));
  assert.deepEqual(JSON.parse(out), args);
  const missing = await new Promise((resolve) => spawnCommand('qa-no-such-program', []).once('error', resolve));
  assert.equal(missing.code, 'ENOENT');
  fs.rmSync(dir, { recursive: true });
});

test('ending a program also ends what it started', async () => {
  const child = spawnGroup(process.execPath, ['-e', "const c=require('child_process').spawn(process.execPath,['-e','setInterval(()=>{},1e3)'],{stdio:'ignore'});console.log(c.pid);setInterval(()=>{},1e3)"], { stdio: ['ignore', 'pipe', 'ignore'] }, 'selftest');
  const inner = Number(await new Promise((r) => child.stdout.once('data', r)));
  assert.ok(alive(inner));
  if (process.platform !== 'linux') assert.ok(Math.abs(startedAt(child.pid) - Date.now()) < 30_000, 'start time is known');
  const ended = new Promise((r) => child.once('exit', r));
  killTree(child);
  await ended;
  for (let i = 0; i < 50 && alive(inner); i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(!alive(inner), 'the inner program ended too');
});

test('free memory is a believable number', () => {
  const mb = availableMb();
  assert.ok(mb > 50 && mb <= os.totalmem() / 1048576, String(mb));
});
