// Self-tests for the static scanners, secret masking and theme download: no false alarms, no holes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scanTheme } from '../security-scan.js';
import { reviewTheme } from '../code-review.js';
import { redact, redactDeep, registerSecret } from '../lib/redact.js';
import { newWarningsOf } from '../theme-check.js';
import { ownCommit } from '../pull-theme.js';
import { here } from '../lib/platform.js';

const theme = (files) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-static-'));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  return dir;
};
const review = (files) => reviewTheme(theme(files)).map((f) => `${f.check}:${f.file}`);
const scan = (files) => scanTheme(theme(files));

test('code review: modules, named icon buttons, paginated loops and comments are fine', () => {
  assert.deepEqual(review({
    'assets/module.js': "import x from './y.js';\nvar cart = x;",
    'assets/mapped.js': 'var a = 1;',
    'layout/theme.liquid': '<script type="importmap">{"imports":{"@theme/mapped":"{{ \'mapped.js\' | asset_url }}"}}</script>',
    'snippets/a.liquid': '<button><img src="x.png" width="1" height="1" alt="Close"></button>\n<button><svg></svg>{%- liquid\n  echo "Remove"\n-%}</button>',
    'snippets/b.liquid': `{% paginate collection.products by 12 %}${'\n<p></p>'.repeat(20)}\n{% for p in collection.products %}{% endfor %}{% endpaginate %}\n{% for p in recommendations.products %}{% endfor %}`,
    'snippets/c.liquid': '{% comment %}\n<img src="old.png">\n<button><svg></svg></button>\n{% endcomment %}\n<img\n  src="{{ x | image_url: width: 10 }}"\n  {% if a %}class="b"{% endif %}\n  width="1" height="1" alt="">',
  }), []);
});

test('code review: real problems are still found, also in tags over several lines', () => {
  const got = review({
    'assets/plain.js': 'var leak = 1;',
    'snippets/a.liquid': '<img\n  src="a.png"\n>\n<button class="x"><svg></svg></button>\n{% paginate a.b by 2 %}{% endpaginate %}\n{% for p in collection.products %}{% endfor %}',
  });
  for (const c of ['js-global-var:assets/plain.js', 'img-dimensions:snippets/a.liquid', 'img-alt:snippets/a.liquid', 'a11y-icon-button:snippets/a.liquid', 'liquid-loop-limit:snippets/a.liquid']) assert.ok(got.includes(c), c);
  assert.equal(reviewTheme(theme({ 'snippets/a.liquid': '<p></p>\n\n<img\n src="a.png">' }))[0].line, 3);
});

test('security scan: harmless code is not reported', () => {
  assert.deepEqual(scan({
    'assets/a.js': "const tpl = template.dataset.html;\nel.innerHTML = tpl;",
    'assets/bootstrap.js': "/*! Bootstrap v4.6.2 */ var VERSION = '4.6.2';",
    'snippets/a.liquid': '<a href="http://partner.com/">x</a>\n{% comment %}<script>var a = "{{ shop.name }}";</script>{% endcomment %}\n<p>{{ search.terms | escape }}</p>\n<script>var a = {{- product.id -}};</script>',
  }).map((f) => `${f.check} ${f.evidence}`), []);
  assert.deepEqual(scan({ 'assets/a.js': "console.log('border width', w);" }).map((f) => f.check), ['B15-debug-code']);
});

test('security scan: filters that do not escape are not taken as safe', () => {
  const f = scan({ 'snippets/a.liquid': '<p>{{ search.terms | upcase }}</p>\n<p>{{- cart.note | strip -}}</p>', 'assets/b.js': '/*! Bootstrap v4.1.3 */', 'assets/c.js': 'window.addEventListener("message", (e) => {\n  el.innerHTML = e.data;\n});', 'snippets/d.liquid': '<img src="http://x.com/a.png">' });
  assert.deepEqual(f.map((x) => x.check).sort(), ['B10-mixed-content', 'B16-vulnerable-lib', 'B3-unescaped-output', 'B3-unescaped-output', 'B5-unsafe-js']);
  assert.match(f.find((x) => /search/.test(x.title)).fix, /\{\{ search\.terms \| upcase \| escape \}\}/);
});

test('redact: whole private keys, passwords with quotes, and numbers', () => {
  const key = ['-----BEGIN RSA PRIV', 'ATE KEY-----\nMIIabc123\nZZZ\n-----END RSA PRIV', 'ATE KEY-----'].join('');
  assert.ok(!/MIIabc123|ZZZ/.test(redact(`x ${key} y`)));
  assert.match(redact(`x ${key} y`), / y$/);
  registerSecret('pa"ss\\word');
  registerSecret('987654');
  const out = redactDeep({ a: 'login pa"ss\\word', list: [{ n: 987654, ok: 12 }], none: undefined });
  assert.deepEqual(out, { a: 'login [masked]', list: [{ n: '[masked]', ok: 12 }] });
  assert.equal(redactDeep(undefined), undefined);
});

test('theme check: a second copy of a known warning is new', () => {
  const w = (line, severity = 'warning') => ({ file: 'a.liquid', check: 'X', message: 'm', severity, line });
  assert.deepEqual(newWarningsOf([w(1), w(5), w(9)], [w(1), w(5)]).map((i) => i.line), [9]);
  assert.deepEqual(newWarningsOf([w(1)], [w(1), w(5)]), []);
});

test('commit in the report is the theme\'s own, never the commit of this tool', () => {
  const inside = path.join(here(import.meta.url), 'fixtures');
  assert.equal(ownCommit(inside), null);
});
