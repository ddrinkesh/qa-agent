// Renders a QA report model to PDF with Playwright's Chromium (no extra library).
// Used by the dashboard for the initial bug report and the final before/after report.
//
// Every string is HTML-escaped and passed through redact(): store content is untrusted
// and secrets never reach a report (CLAUDE.md rules 3 and 4).
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { redact } from './lib/redact.js';
import { isUncertain } from './lib/findings.js';
import { AREA_NAMES, testName, whyNot } from './dashboard/plain.js';

const esc = (s) =>
  redact(String(s ?? ''))
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
const cap = (s) => String(s || '').charAt(0).toUpperCase() + String(s || '').slice(1);
// Same colours as the dashboard (DESIGN.md).
const C = { blue: '#23459F', ground: '#DEE4EE', tint: '#ECEFEC', ink: '#14244F', muted: '#465782', line: '#C6CEDD', edge: '#7080A8', ok: '#0A6449', amber: '#7C5000', amberMark: '#C88A14', red: '#B01C38', grey: '#465782' };
const SEV_COLOR = { critical: C.red, high: C.red, medium: C.amber, low: C.grey };
const AREAS = ['functional', 'design', 'ux', 'a11y', 'seo', 'speed', 'code', 'security'];
// The same words as on the dashboard. The exact severity stays in the line for developers.
const SEV_WORD = { critical: 'Serious', high: 'Serious', medium: 'Should fix', low: 'Small' };
/** [word, colour]. Seen once or not sure = a person has to look first: no alarm word. */
const verdict = (f) => (isUncertain(f) ? ['Check by hand', C.blue] : [SEV_WORD[f.severity] || 'Small', SEV_COLOR[f.severity] || SEV_COLOR.low]);
const badge = (f) => { const [word, color] = verdict(f); return `<b style="color:${color}">${word}</b>`; };
const STEP = { playwright: 'Store pages in the browser', static: 'Theme code', discover: 'Finding pages to test', speed: 'Page speed' };
const SCREEN = { mobile: 'phone', tablet: 'tablet', laptop: 'laptop', desktop: 'big screen' };
const screens = (list) => [...new Set((list || []).map((d) => SCREEN[String(d).split('-')[0]] || d))].join(', ');
const pageName = (p) => (p === '/' ? 'Home page' : /^\/products\//.test(p) ? 'Product page' : /^\/collections\/?$/.test(p) ? 'All collections' : /^\/collections\//.test(p) ? 'Collection page' : /^\/cart/.test(p) ? 'Cart' : /^\/search/.test(p) ? 'Search page' : /^\/pages\//.test(p) ? 'Content page' : p);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// Only raster screenshots are embedded: an svg/html path could carry script or markup.
const IMG_EXT = new Set(['png', 'jpg', 'jpeg', 'webp']);
function img(file, cls = 'shot') {
  if (!file || !fs.existsSync(file)) return '';
  const raw = path.extname(file).slice(1).toLowerCase();
  if (!IMG_EXT.has(raw)) return '';
  const st = fs.statSync(file);
  if (!st.isFile()) return '';
  if (st.size > 16 * 1024 * 1024) return `<div class="noshot">Picture too large for this PDF: ${esc(path.basename(file))}</div>`;
  const ext = raw === 'jpg' ? 'jpeg' : raw;
  return `<img class="${cls}" src="data:image/${ext};base64,${fs.readFileSync(file).toString('base64')}">`;
}

// Company logo for the report cover. Reports are client-facing, so they carry the
// Dynamic Dreamz brand; if the file is missing the cover falls back to plain text.
const LOGO_FILE = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'assets', 'dynamic-dreamz-logo.svg');
function logo() {
  try {
    return `<img class="logo" alt="Dynamic Dreamz" src="data:image/svg+xml;base64,${fs.readFileSync(LOGO_FILE).toString('base64')}">`;
  } catch {
    return '<b>Dynamic Dreamz</b>';
  }
}

const scoreColor = (v) => (v >= 90 ? C.ok : v >= 50 ? C.amberMark : C.red);

/** One score as a bar. With a score from before: a tick where it was, and both numbers. */
function scoreRow(label, v, before) {
  const num = (x) => (x === null || x === undefined ? null : Math.max(0, Math.min(100, Number(x))));
  const [val, was] = [num(v), num(before)];
  const moved = val !== null && was !== null && val !== was;
  const text = val === null ? '<span class="muted">Not checked</span>' : moved ? `<span class="muted">${esc(was)}</span> to <b class="${val > was ? 'up' : 'down'}">${esc(val)}</b>` : `<b>${esc(val)}</b>`;
  return `<div class="score"><span>${esc(label)}</span><div class="meter">${val === null ? '' : `<i style="width:${val}%;background:${scoreColor(val)}"></i>`}${moved ? `<u style="left:${was}%"></u>` : ''}</div><span class="num">${text}</span></div>`;
}

// Narad's line drawing for the cover, the same one as on the dashboard. Without the file the cover has only text.
const NARAD_FILE = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'assets', 'narad-line-drawing.svg');
const narad = () => (fs.existsSync(NARAD_FILE) ? `<img class="narad" alt="" src="data:image/svg+xml;base64,${fs.readFileSync(NARAD_FILE).toString('base64')}">` : '');

/** The scale on the cover: one line for each finding, in the colour of its severity. */
function scale(counts) {
  const marks = [['critical', '#FFB0A6'], ['high', '#FFB0A6'], ['medium', '#FFD58A'], ['low', '#CED9F2'], ['check', '#FFFFFF']].flatMap(([k, c]) => Array(Number(counts[k]) || 0).fill(c));
  const shown = marks.length > 80 ? Array.from({ length: 80 }, (_, i) => marks[Math.floor((i * marks.length) / 80)]) : marks;
  return `<svg class="scale" viewBox="0 0 400 18" aria-hidden="true">${shown.map((c, i) => `<path d="M${(1.6 + i * Math.min(9, 396 / shown.length)).toFixed(1)} 18V0" stroke="${c}" stroke-width="3.2"/>`).join('')}</svg>`;
}

// The dashboard's font, inside the file: reports are read without a network.
const FONT_DIR = path.join(path.dirname(new URL(import.meta.url).pathname), 'dashboard', 'public', 'fonts');
const fonts = () => [500, 600, 700].flatMap((w) => [['latin', 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2212'], ['latin-ext', 'U+0100-02BA,U+1E00-1E9F,U+20A0-20AB']].map(([set, range]) => {
  const file = path.join(FONT_DIR, `bai-jamjuree-${w}-${set}.woff2`);
  return fs.existsSync(file) ? `@font-face{font-family:"Bai Jamjuree";font-weight:${w};src:url(data:font/woff2;base64,${fs.readFileSync(file).toString('base64')}) format("woff2");unicode-range:${range}}` : '';
})).join('');

function code(excerpt) {
  if (!excerpt?.lines?.length) return '';
  return `<pre class="code">${excerpt.lines.map((l, i) => {
    const n = excerpt.start + i;
    return `<span class="${n === excerpt.hl ? 'hl' : ''}"><i>${n}</i>${esc(l)}</span>`;
  }).join('\n')}</pre>`;
}

function diff(text, max = 160) {
  if (!text) return '';
  const lines = String(text).split('\n');
  const shown = lines.slice(0, max).map((l) => {
    const cls = l.startsWith('+++') || l.startsWith('---') ? 'meta' : l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : l.startsWith('@@') ? 'hunk' : '';
    return `<span class="${cls}">${esc(l)}</span>`;
  });
  if (lines.length > max) shown.push(`<span class="meta">… ${lines.length - max} more lines (see the git branch)</span>`);
  return `<pre class="diff">${shown.join('\n')}</pre>`;
}

const CERTAIN = { confirmed: 'Seen again when the check was repeated.', unstable: 'Seen once, not when repeated. Please look by hand.', once: 'Could not be repeated. Please look by hand.', 'not-found': 'It may be there under an unusual name. Please look by hand.' };
const rowsHtml = (rows) => `<table class="kv">${rows.filter(Boolean).map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('')}</table>`;
const steps = (list) => `<ol>${[].concat(list).map((s) => `<li>${esc(s)}</li>`).join('')}</ol>`;

/** Width / height of a PNG. A wide picture (design next to the store, big screen) goes under the text, others beside it. */
function shape(file) {
  try {
    const fd = fs.openSync(file, 'r');
    const b = Buffer.alloc(24);
    fs.readSync(fd, b, 0, 24, 0);
    fs.closeSync(fd);
    return b.toString('ascii', 1, 4) === 'PNG' ? b.readUInt32BE(16) / b.readUInt32BE(20) : 2;
  } catch {
    return 2;
  }
}
const withPicture = (text, file) => {
  const pic = img(file);
  if (!pic) return text;
  const ratio = shape(file);
  return ratio > 1.6 ? `${text}<div class="visual">${pic}</div>` : `<div class="beside${ratio < 0.9 ? ' tall' : ''}"><div>${text}</div>${pic}</div>`;
};

function issueCard(f, questions = []) {
  const where = [[...new Set((f.pages || []).slice(0, 4).map(pageName))].join(', '), screens(f.devices)].filter(Boolean).join(' · ');
  const title = f.plain || f.title;
  const text = `<div class="issue-head">${badge(f)}<span>${esc(where)}</span></div>
    <h3>${esc(title)}</h3>${f.impact ? `<p>${esc(f.impact)}</p>` : ''}
    ${rowsHtml([
      f.steps?.length && ['How to see it', steps(f.steps)],
      f.expected && ['Should be', esc(f.expected)],
      f.actual && ['Is now', esc(f.actual)],
      f.fix && ['How to fix it', esc(f.fix)],
      questions.length && ['Question for you', questions.map(esc).join('<br>')],
      f.certainty && f.certainty !== 'confirmed' && CERTAIN[f.certainty] && ['How sure', esc(CERTAIN[f.certainty])],
    ])}
    <div class="dev"><b>${esc(f.id)}</b> ${esc([f.severity, f.category, f.area, f.fix_type && f.fix_type !== 'none' ? `${f.fix_type} fix` : '', f.occurrences > 1 ? `seen ${f.occurrences} times` : '', f.wcag && `WCAG ${f.wcag}`].filter(Boolean).join(', '))}${f.pages?.length ? ` · ${esc(f.pages.slice(0, 5).join(', '))}` : ''}${f.cause && f.cause !== 'unknown' ? ` · ${esc(f.cause)}` : ''}${title !== f.title ? `<br>${esc(f.title)}` : ''}${f.evidence ? `<br>${esc(String(f.evidence).slice(0, 420))}` : ''}</div>`;
  return `<section class="issue">${withPicture(text, f.screenshotAbs)}${f.screenshotAbs ? '' : code(f.excerpt)}</section>`;
}

function requestCard(r) {
  const [word, color] = { works: [r.after ? 'Works after the fix' : 'Works', C.ok], problem: [r.after ? 'Problem still there or new' : 'Problem', C.red] }[(r.after || r).status] || ['Not checked', C.amber];
  const answer = [r.after?.summary || r.summary, r.question].filter(Boolean).join(' ');
  const text = `<h3>${esc(r.text)}</h3>${answer ? `<p>${esc(answer)}</p>` : ''}${r.after?.summary && r.summary ? `<p class="muted">Before the fix: ${esc(r.summary)}</p>` : ''}
    ${r.tested?.length ? `<div class="dev">Tested on ${esc(screens(r.devices))}: ${esc(r.tested.join(' → '))}${r.issues?.length ? ` · ${esc(r.issues.join(', '))}` : ''}</div>` : r.issues?.length ? `<div class="dev">${esc(r.issues.join(', '))}</div>` : ''}`;
  return `<section class="ask"><b style="color:${color}">${word}</b><div>${withPicture(text, r.screenshotAbs)}</div></section>`;
}

function fixCard(x) {
  const status = { fixed: ['Fixed', C.ok], still_failing: ['Still failing', C.red], not_retested: ['Applied, not re-tested', C.amber], rejected: ['Not applied (rejected)', C.grey], failed: ['Fix failed', C.red], no_change: ['No change made', C.grey], blocked: ['Blocked by policy', C.red] }[x.outcome] || [x.outcome, C.grey];
  return `<section class="issue">
    <div class="issue-head"><b style="color:${status[1]}">${esc(status[0])}</b><span>${esc(x.kind || 'safe')}</span><span class="id">${esc(x.ids.join(', '))}</span></div>
    <h3>${esc(x.title)}</h3>
    <table class="kv">
      ${x.summary ? `<tr><th>Change</th><td>${esc(x.summary)}</td></tr>` : ''}
      ${x.files?.length ? `<tr><th>Files</th><td>${x.files.map((f) => `<code>${esc(f)}</code>`).join(' ')}</td></tr>` : ''}
      ${x.commit ? `<tr><th>Commit</th><td><code>${esc(x.commit)}</code></td></tr>` : ''}
      ${x.note ? `<tr><th>Note</th><td>${esc(x.note)}</td></tr>` : ''}
    </table>
    ${x.beforeShot || x.afterShot ? `<div class="ba${x.stack ? ' stack' : ''}"><figure>${img(x.beforeShot) || '<div class="noshot">no screenshot</div>'}<figcaption>Before</figcaption></figure><figure>${img(x.afterShot) || '<div class="noshot">no screenshot</div>'}<figcaption>After</figcaption></figure></div>` : ''}
    ${diff(x.diff)}
  </section>`;
}

const CSS = `
*{box-sizing:border-box;margin:0} body{font:500 11px/1.5 "Bai Jamjuree",system-ui,"Noto Sans",sans-serif;color:${C.ink};font-variant-numeric:tabular-nums}
h1{font-size:27px;line-height:1.1;font-weight:700;letter-spacing:-.02em;text-wrap:balance} h2{font-size:16px;font-weight:600;line-height:1.25;margin:26px 0 9px;page-break-after:avoid} h3{font-size:13.5px;font-weight:600;line-height:1.3;margin:2px 0 7px}
b{font-weight:600} .muted{color:${C.muted}} .up{color:${C.ok}} .down{color:${C.red}} ul{padding:0 0 0 16px} li+li{margin-top:3px} .gap{height:12px}
.brandbar{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px} .brandbar .logo{height:28px;width:auto;display:block} .brandbar .by{text-align:right;color:${C.muted};font-size:10px;line-height:1.35} .brandbar .by b{color:${C.blue};font-size:13px;font-weight:700}
.cover{background:${C.blue};color:#fff;border-radius:3px;position:relative;min-height:158px;overflow:hidden;padding:26px 24px 30px} .cover.part{background:${C.amber};min-height:0;padding:22px 24px} .cover .narad{position:absolute;right:26px;top:8px;width:200px} .cover .in{max-width:440px} .cover p{margin-top:9px;font-size:14px;line-height:1.4} .cover .sub{font-size:11px;color:#CED9F2} .cover.part .sub{color:#fff} .scale{position:absolute;left:24px;bottom:0;width:400px;height:18px}
.facts{display:grid;grid-template-columns:1.2fr 1.3fr 1fr .7fr 1.4fr;gap:0 18px;margin-top:12px} .facts b{display:block;color:${C.muted}}
.head{break-after:avoid;break-inside:avoid;margin:22px 0 8px} .head h2{margin:0} .notes li{margin-top:3px}
.top{list-style:none;padding:0} .top li{display:grid;grid-template-columns:96px 1fr 130px;gap:12px;border-top:1px solid ${C.line};padding:5px 0;margin:0;break-inside:avoid} .top b{font-weight:700}
.ask{display:grid;grid-template-columns:96px 1fr;gap:12px;border-top:1px solid ${C.edge};padding:9px 0 11px;break-inside:avoid} .ask>b{font-weight:700} .ask h3{margin:0 0 2px}
.beside{display:grid;grid-template-columns:1fr auto;gap:20px;align-items:start} .beside .shot{max-width:235px;max-height:235px} .beside.tall .shot{max-width:150px;max-height:270px} .dev{margin-top:7px;color:${C.muted};font-size:9.5px;line-height:1.45;word-break:break-word} table.kv ol{padding-left:15px} table.kv li+li{margin-top:0}
.score{display:grid;grid-template-columns:110px 1fr 92px;gap:14px;align-items:center;border-top:1px solid ${C.line};padding:5px 0;font-weight:600} .meter{height:7px;background:${C.ground};position:relative} .meter i{position:absolute;left:0;top:0;bottom:0} .meter u{position:absolute;top:-3px;bottom:-3px;width:2px;background:${C.ink}} .num{text-align:right} .num .muted{font-weight:500}
.counts{display:flex;flex-wrap:wrap;gap:4px 30px;margin:16px 0 8px;font-weight:600} .counts b{font-size:22px;line-height:1;font-weight:700;margin-right:6px}
table.list{width:100%;border-collapse:collapse;font-size:10px} table.list th,table.list td{border-bottom:1px solid ${C.line};padding:5px 8px 5px 0;text-align:left;vertical-align:top} table.list th{color:${C.muted};font-weight:600} tr{page-break-inside:avoid} table.list tr:first-child{page-break-after:avoid}
.issue{border-top:1px solid ${C.edge};padding:12px 0 16px;page-break-inside:avoid}
.issue-head{display:flex;gap:16px;align-items:baseline;color:${C.muted}} .issue-head b{font-weight:700} .id{margin-left:auto;font-weight:600}
table.kv{border-collapse:collapse;width:100%} table.kv th{width:104px;text-align:left;color:${C.muted};font-weight:600;padding:2px 8px 2px 0;vertical-align:top} table.kv td{padding:2px 0;word-break:break-word}
code{font:9.5px/1.4 ui-monospace,Menlo,Consolas,monospace;background:${C.tint};border-radius:2px;padding:1px 4px}
.visual{margin-top:9px} .shot{max-width:100%;max-height:235px;border:1px solid ${C.edge};border-radius:3px;display:block}
pre.code,pre.diff{font:9px/1.45 ui-monospace,Menlo,Consolas,monospace;background:#10245C;color:#D9E2F8;border-radius:3px;padding:9px 11px;white-space:pre-wrap;word-break:break-all;margin:9px 0 0}
pre.code i{display:inline-block;width:34px;color:#93A9DF;font-style:normal} pre.code .hl{background:#2B4A9E;display:inline-block;width:100%}
pre.diff .add{color:#7FE0B8} pre.diff .del{color:#FFA3B1} pre.diff .hunk{color:#FFD58A} pre.diff .meta{color:#A9BCEB}
.ba{display:flex;gap:12px;margin-top:9px} .ba.stack{flex-direction:column} .ba figure{flex:1} .ba img{max-width:100%;max-height:320px;border:1px solid ${C.edge};border-radius:3px} .ba figcaption{font-weight:600;margin-top:4px} .noshot{height:80px;background:${C.tint};border-radius:3px;display:flex;align-items:center;justify-content:center;color:${C.muted}}
`;

/** The result in one sentence. Not complete comes first: nothing else on the page may hide it. */
function headline(m, c) {
  if (m.blocked) return `Not complete. Shopify stopped the checkup after ${m.blocked.done} of ${m.blocked.total} tests.`;
  const serious = (c.critical || 0) + (c.high || 0);
  const rest = [c.medium && `${plural(c.medium, 'thing')} to fix`, c.low && plural(c.low, 'small thing'), c.check && `${plural(c.check, 'thing')} to check by hand`].filter(Boolean).join(', ');
  const left = m.fixes?.length ? ' left' : '';
  if (serious) return `${plural(serious, 'serious problem')}${left}${rest ? `, ${rest}` : ''}.`;
  return rest ? `No serious problems${left}. ${rest[0].toUpperCase()}${rest.slice(1)}.` : m.notTested?.length ? 'No problems in what was checked. Some checks did not run.' : 'No problems found.';
}

/** Tests that did not run, by reason: [reason, [names]]. */
function notChecked(m) {
  const by = new Map();
  const add = (why, name) => by.set(why, (by.get(why) || new Set()).add(name));
  for (const n of m.notTested || []) if (!n.request) add(whyNot(n.reason), testName(n.test));
  // "Skipped" in the test log: one device is enough for some tests, and refusals are in the list above.
  for (const s of m.skipped || []) {
    const [, test, reason] = /^(.*?) — (?:Not tested\. )?(.*)$/.exec(s) || [null, s, ''];
    if (!/largest selected device|HTTP 4(29|30)|dev stores with checkout_mode/.test(reason)) add(reason || 'Skipped', testName(test));
  }
  return [...by].map(([why, names]) => [why, [...names]]);
}

export function renderHtml(m) {
  const counts = m.counts || {};
  const L = [];
  const head = (title, intro = '') => L.push(`<div class="head"><h2>${title}</h2>${intro ? `<p class="muted">${intro}</p>` : ''}</div>`);
  const host = m.host || m.domain;
  L.push(`<div class="brandbar">${logo()}<div class="by"><b>Narad</b> Shopify QA<br>Teeno lok ki khabar. Desktop, tablet, mobile.</div></div>
    <div class="cover${m.blocked ? ' part' : ''}">${m.blocked ? '' : narad() + scale(counts)}<div class="in"><h1>${esc(m.title)}</h1><p>${esc(headline(m, counts))}</p>${m.subtitle ? `<p class="sub">${esc(m.subtitle)}</p>` : ''}</div></div>
    <div class="facts">
      <div><b>Store</b>${esc(host)}</div>
      <div><b>Theme</b>${esc(m.themeName || m.themeId)}${m.reportOnly ? (m.live ? ' (live)' : ' (preview)') : ''}</div>
      <div><b>Pages</b>${esc(m.pages?.length ? `Only: ${m.pages.join(', ')}` : 'All')}</div>
      <div><b>Date</b>${esc(String(m.date || '').slice(0, 10))}</div>
      <div><b>Screens</b>${esc(screens(m.devices)) || '—'}</div>
    </div>`);

  // What is sure comes first, each part still from serious to small.
  const single = (m.issues || []).filter((f) => !f.grouped);
  const detailed = [...single.filter((f) => !isUncertain(f)), ...single.filter(isUncertain)];
  const grouped = m.groups || [];
  const ids = new Set(detailed.map((f) => f.id));
  // An issue that needs a person has its own card: only real questions are left, next to their issue.
  const titles = new Set((m.issues || []).map((f) => f.title));
  const asked = (m.needsHuman || []).filter((n) => !titles.has(n.text));
  const security = (n) => /^security note/i.test(n.text); // about text found in the store: for developers
  const questions = asked.filter((n) => !security(n));

  const scored = AREAS.filter((a) => typeof m.scores?.[a] === 'number');
  if (scored.length) {
    head('Results', 'Out of 100.');
    L.push(`<div class="scores">${scored.map((a) => scoreRow(AREA_NAMES[a], m.scores[a], m.scoresBefore?.[a])).join('')}</div>`);
  }
  const names = (list) => list.map((a) => AREA_NAMES[a]).join(', ');
  const missing = AREAS.filter((a) => !scored.includes(a));
  const unfinished = missing.filter((a) => m.scopes?.includes(a));
  const unpicked = missing.filter((a) => !unfinished.includes(a));
  const notes = [
    ...(unfinished.length ? [`Not finished, so no result: ${names(unfinished)}.`] : []),
    ...(unpicked.length ? [`Not part of this checkup: ${names(unpicked)}.`] : []),
    ...(m.notes || []).filter((n) => !/^Engine step /.test(n)), // listed under "Not checked"
  ];
  if (notes.length) {
    head('Good to know');
    L.push(`<ul class="notes">${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>`);
  }
  // The same problem in several files is one line here; each has its own card below.
  const lines = new Map();
  for (const f of detailed) {
    const k = `${verdict(f)[0]}|${f.plain || f.title}`;
    lines.set(k, [...(lines.get(k) || []), f]);
  }
  if (detailed.length > 1) {
    const list = [...lines.values()];
    const shown = list.slice(0, 10);
    const more = detailed.length - shown.flat().length;
    const where = (same) => [...new Set(same.flatMap((f) => f.pages || []).map(pageName))].slice(0, 2).join(', ');
    head('The list');
    L.push(`<ol class="top">${shown.map((same) => `<li>${badge(same[0])}<span>${esc(same[0].plain || same[0].title)}${same.length > 1 ? ` (${same.length} times)` : ''}</span><span class="muted">${esc(where(same))}</span></li>`).join('')}</ol>${more ? `<p class="muted">and ${more} more, all described below.</p>` : ''}`);
  }

  if (m.requests?.length) {
    const works = m.requests.filter((r) => (r.after || r).status === 'works').length;
    const open = m.requests.filter((r) => !['works', 'problem'].includes((r.after || r).status)).length;
    const bad = m.requests.length - works - open;
    head('Your requests', `${[works && `${works} ${works === 1 ? 'works' : 'work'}`, bad && `${bad} with problems`, open && `${open} not checked`].filter(Boolean).join(', ')}.`);
    m.requests.forEach((r) => L.push(requestCard(r)));
  }

  if (m.designRows?.length) {
    const after = m.designRows.some((r) => r.after !== null && r.after !== undefined);
    const p = (v) => (v === null || v === undefined ? '—' : `${(v * 100).toFixed(1)}%`);
    const col = (v) => (v === null || v === undefined ? C.muted : v < 0.01 ? C.ok : v < 0.08 ? C.amber : C.red);
    const hd = (v) => (v === null || v === undefined ? '—' : `${v > 0 ? '+' : ''}${v}px`);
    head('Compared with your design', 'How much of each section looks different from the design. Pictures and videos are left out. Green: under 1%. Amber: under 8%. Red: 8% or more.');
    L.push(`<table class="list"><tr><th>Design</th><th>Page</th><th>Section</th><th>Different${after ? ' before' : ''}</th>${after ? '<th>After</th>' : ''}<th>Height${after ? ' before → after' : ''}</th></tr>`);
    for (const r of m.designRows) L.push(`<tr><td>${esc(r.frame)}</td><td>${esc(r.page)} @ ${esc(r.width)}px</td><td>${esc(r.section)}</td><td style="color:${col(r.before)};font-weight:700">${p(r.before)}</td>${after ? `<td style="color:${col(r.after)};font-weight:700">${p(r.after)}</td>` : ''}<td>${esc(hd(r.heightBefore))}${after ? ` → ${esc(hd(r.heightAfter))}` : ''}</td></tr>`);
    L.push('</table>');
  }

  if (m.fixes?.length) {
    const by = (o) => m.fixes.filter((x) => x.outcome === o).length;
    const said = [[by('fixed'), 'fixed'], [by('still_failing'), 'still a problem'], [by('not_retested'), 'changed but not tested again'], [by('rejected') + by('failed') + by('no_change') + by('blocked'), 'not changed']].filter(([n]) => n).map(([n, w]) => `${n} ${w}`).join(', ');
    head('What was fixed', `${said}.`);
    for (const x of m.fixes) L.push(fixCard(x));
  }

  head(m.fixes?.length ? 'What is left' : 'What I found', detailed.length || grouped.length ? '' : m.blocked ? 'Nothing in the few tests that ran. That says nothing about the rest.' : 'Nothing.');
  for (const f of detailed) L.push(issueCard(f, questions.filter((q) => q.id === f.id).map((q) => q.text)));
  if (grouped.length) {
    head('Found in many places');
    L.push('<table class="list"><tr><th>What</th><th>How bad</th><th>Places</th><th>Examples</th><th>How to fix it</th></tr>');
    for (const g of grouped) L.push(`<tr><td>${esc(g.plain || g.check)}</td><td>${SEV_WORD[g.severity] || 'Small'}</td><td>${esc(g.count)}</td><td>${g.examples.map((e) => `<code>${esc(e)}</code>`).join(' ')}</td><td>${esc(g.fix || '')}</td></tr>`);
    L.push('</table>');
  }
  const loose = questions.filter((q) => !ids.has(q.id));
  if (loose.length) {
    head('Questions for you');
    L.push(`<ul>${loose.map((n) => `<li>${esc(n.text)}</li>`).join('')}</ul>`);
  }

  const gaps = notChecked(m);
  if (m.incomplete?.length) gaps.push(['A step did not finish', m.incomplete.map((s) => s.replace(/^[\w-]+(?=:)/, (k) => STEP[k] || k))]);
  if (gaps.length) {
    head('Not checked', 'These may still have problems.');
    L.push(rowsHtml(gaps.map(([why, names]) => [esc(why), esc(names.join(', '))])));
  }

  head('Details for developers');
  L.push(rowsHtml([
    ['Theme', `${esc(m.themeId)}${m.themeName ? ` “${esc(m.themeName)}”` : ''}, ${m.reportOnly ? 'only looked at, nothing was changed' : 'Shopify CLI development theme'}`],
    ['Shop', esc(m.domain)],
    m.repo && ['Repository', `${esc(m.repo)}${m.baseRef ? ` @ ${esc(m.baseRef)}` : ''}${m.commit ? `, commit ${esc(m.commit)}` : ''}`],
    m.branch && ['Fix branch', `<code>${esc(m.branch)}</code> (on this computer, not pushed)`],
    ['Run', esc([m.date, (m.scopes || []).join(', '), m.triageNote].filter(Boolean).join(' · '))],
    m.scoreFormula && ['Scores', esc(m.scoreFormula)],
    asked.some(security) && ['Security note', asked.filter(security).map((n) => esc(n.text.replace(/^security note[,:]?\s*/i, ''))).join('<br>')],
  ]));
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${fonts()}${CSS}</style></head><body>${L.join('\n')}</body></html>`;
}

export async function renderPdf(model, outFile) {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const html = renderHtml(model);
  fs.writeFileSync(outFile.replace(/\.pdf$/, '.html'), html);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    // Offline render: block every network request (the HTML is self-contained).
    await page.route('**/*', (r) => (r.request().url().startsWith('data:') ? r.continue() : r.abort()));
    await page.setContent(html, { waitUntil: 'load' });
    await page.pdf({
      path: outFile,
      format: 'A4',
      printBackground: true,
      margin: { top: '16mm', bottom: '16mm', left: '12mm', right: '12mm' },
      displayHeaderFooter: true,
      headerTemplate: `<div style="font-size:8px;color:#42607A;width:100%;padding:0 12mm">${esc(model.title)}</div>`,
      footerTemplate: '<div style="font-size:8px;color:#42607A;width:100%;padding:0 12mm;display:flex;justify-content:space-between"><span>Dynamic Dreamz, QA by Narad</span><span>Page <span class="pageNumber"></span> / <span class="totalPages"></span></span></div>',
    });
  } finally {
    await browser.close();
  }
  return outFile;
}
