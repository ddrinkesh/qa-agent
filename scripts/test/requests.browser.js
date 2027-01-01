// Self-test for the browser of special requests (scripts/request-browser.js), over its real protocol, against
// the mock store: it tests like a person, and nothing leaves that QA may not send.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { ROOT } from '../lib/config.js';
import { readLog, TOOLS } from '../lib/requests.js';

const PORT = 5741;
const start = async (env, runDir, id) => {
  const child = spawn(process.execPath, [path.join(ROOT, 'scripts/request-browser.js'), '--store', 'selftest', '--run-dir', runDir, '--id', id, '--devices', 'mobile,desktop'], { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, QA_BASE_URL: `http://127.0.0.1:${PORT}`, ...env } });
  const waiting = new Map();
  readline.createInterface({ input: child.stdout }).on('line', (l) => { const m = JSON.parse(l); waiting.get(m.id)?.(m); });
  let n = 0;
  const ask = (method, params) => new Promise((r) => { const i = ++n; waiting.set(i, r); child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: i, method, params })}\n`); });
  const call = async (name, args = {}) => { const { result } = await ask('tools/call', { name, arguments: args }); return { text: result.content[0].text, error: !!result.isError, image: result.content[1]?.data }; };
  const stop = () => new Promise((r) => { child.on('close', r); child.stdin.end(); });
  return { ask, call, stop };
};
const ref = (text, re) => text.split('\n').find((l) => re.test(l)).match(/ref=(\w+)/)[1];

test('request browser: tests a preview like a shopper, only looks at the live site, sends nothing to people', async () => {
  const mock = spawn(process.execPath, [path.join(ROOT, 'scripts/test/mock-store.js'), String(PORT)], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((r) => mock.stdout.once('data', r));
  const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-requests-'));
  const preview = await start({ QA_OVERRIDE_DOMAIN: 'qa-selftest-mock.myshopify.com', QA_OVERRIDE_PREVIEW_THEME_ID: '123456789' }, runDir, 'r1');
  const live = await start({ QA_OVERRIDE_DOMAIN: 'qa-selftest-mock.myshopify.com', QA_OVERRIDE_REPORT_ONLY: '1', QA_OVERRIDE_PREVIEW_THEME_ID: '' }, runDir, 'r2');
  try {
    await Promise.all([
      (async () => {
        await preview.ask('initialize', { protocolVersion: '2025-06-18' });
        assert.deepEqual((await preview.ask('tools/list')).result.tools.map((t) => t.name).sort(), [...TOOLS].sort());
        assert.ok((await preview.call('click', { ref: 'e1' })).error, 'nothing is open yet');
        const p = await preview.call('open', { page: '/products/test-tee' });
        assert.match(p.text, /^Page: \/products\/test-tee on mobile \(375px\)/);
        assert.match((await preview.call('click', { ref: ref(p.text, /radio "M"/) })).text, /\$25\.00/, 'answers with what changed');
        await preview.call('click', { ref: ref(p.text, /"Add to cart"/) });
        assert.match((await preview.call('cart')).text, /"total": "25\.00"/);
        const sent = await preview.call('type', { ref: ref(p.text, /textbox "Email"/), text: 'a@b.co', enter: true });
        assert.match(sent.text, /Page: \/products\/test-tee[\s\S]*BLOCKED BY QA \(not a store problem\): POST .*\/contact/, 'the form stays unsent and the page stays open');

        const about = await preview.call('open', { page: '/pages/about', screen: 'desktop' });
        const covered = await preview.call('click', { ref: ref(about.text, /button "Contact us"/) });
        assert.ok(covered.error);
        assert.match(covered.text, /intercepts pointer events/, 'says why it cannot be clicked');
        const shot = await preview.call('screenshot', { ref: ref(about.text, /button "Contact us"/), label: 'Cannot tap' });
        assert.ok(shot.image.length > 1000);
        assert.match((await preview.call('restart', { screen: 'desktop' })).text, /empty cart/);
        await preview.call('open', { page: '/' });
        assert.match((await preview.call('cart')).text, /"items": 0/);
        for (const page of ['https://evil.example/', '//evil.example', 'file:///etc/passwd']) assert.ok((await preview.call('open', { page })).error, page);
        assert.ok((await preview.call('open', { page: '/', screen: 'tablet' })).error, 'a screen nobody picked');
      })(),
      (async () => {
        const p = await live.call('open', { page: '/products/test-tee' });
        assert.match((await live.call('click', { ref: ref(p.text, /"Add to cart"/) })).text, /BLOCKED BY QA.*live site is only looked at/);
        assert.match((await live.call('open', { page: '/cart/add?id=101' })).text, /live site is only looked at/);
        assert.match((await live.call('cart')).text, /"items": 0/);
      })(),
    ]);
    const log = readLog(path.join(runDir, 'raw', 'requests', 'r1.jsonl'));
    assert.deepEqual([log.visits, log.opened, log.shots.length], [{ mobile: 1, desktop: 2 }, 3, 1]);
    assert.ok(fs.existsSync(path.join(runDir, log.shots[0])));
    const writes = fs.readFileSync(path.join(runDir, 'raw', 'writes.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual([...new Set(writes.filter((w) => w.action === 'continue').map((w) => `${w.source} ${new URL(w.url).pathname}`))], ['request r1 /cart/add.js'], 'the only write that left');
  } finally {
    await Promise.all([preview.stop(), live.stop()]);
    mock.kill();
    fs.rmSync(runDir, { recursive: true, force: true });
  }
});
