// Renders a QA report model to PDF with Playwright's Chromium (no extra library).
// Used by the dashboard for the initial bug report and the final before/after report.
//
// Every string is HTML-escaped and passed through redact(): store content is untrusted
// and secrets never reach a report (CLAUDE.md rules 3 and 4).
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { redact } from './lib/redact.js';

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
const AREA_LABEL = { functional: 'Functional', design: 'Design', ux: 'UX', a11y: 'A11y', seo: 'SEO', speed: 'Speed', code: 'Code', security: 'Security' };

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

const CERTAIN = { confirmed: 'Seen again when the check was repeated', unstable: 'Seen once, not when repeated', once: 'Could not be repeated: check by hand', 'not-found': 'The control was not found. It may exist under another name: check by hand' };

function issueCard(f) {
  const where = [f.pages?.length ? f.pages.slice(0, 5).join(', ') : null, f.devices?.length ? f.devices.join(', ') : null].filter(Boolean).join(' · ');
  const rows = [
    where && ['Page + device', esc(where)],
    f.steps?.length && ['Steps', esc([].concat(f.steps).join(' → '))],
    (f.expected || f.actual) && ['Expected vs actual', `${esc(f.expected ?? '—')} <b>vs</b> ${esc(f.actual ?? '—')}`],
    CERTAIN[f.certainty] && ['How sure', esc(CERTAIN[f.certainty])],
    ['Cause', esc(f.cause || (f.file ? `${f.file}${f.line ? `:${f.line}` : ''}` : 'unknown'))],
    f.evidence && ['Evidence', `<code>${esc(String(f.evidence).slice(0, 420))}</code>`],
    f.wcag && ['WCAG', esc(f.wcag)],
    f.fix && ['Suggested fix', esc(f.fix)],
    f.occurrences > 1 && ['Occurrences', esc(f.occurrences)],
  ].filter(Boolean);
  const visual = img(f.screenshotAbs) || code(f.excerpt);
  return `<section class="issue">
    <div class="issue-head"><b style="color:${SEV_COLOR[f.severity] || SEV_COLOR.low}">${esc(cap(f.severity))}</b><span>${esc(f.category)}</span>${f.fix_type && f.fix_type !== 'none' ? `<span>${esc(f.fix_type)} fix</span>` : ''}<span class="id">${esc(f.id)}</span></div>
    <h3>${esc(f.title)}</h3>
    <table class="kv">${rows.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('')}</table>
    ${visual ? `<div class="visual">${visual}</div>` : ''}
  </section>`;
}

function requestCard(r, i) {
  const [word, color] = { works: [r.after ? 'Works after the fix' : 'Works', C.ok], problem: [r.after ? 'Problem still there or new' : 'Problem found', C.red] }[(r.after || r).status] || ['Could not be checked', C.amber];
  const rows = [
    r.summary && ['What happened', esc(r.summary)],
    r.tested.length && ['How it was tested', esc(r.tested.join(' → '))],
    r.devices.length && ['Screens', esc(r.devices.join(', '))],
    r.question && ['Why not checked', esc(r.question)],
    r.issues.length && ['Issue', esc(r.issues.join(', '))],
    r.after?.summary && ['After the fix', esc(r.after.summary)],
  ].filter(Boolean);
  const shot = img(r.screenshotAbs);
  return `<section class="issue">
    <div class="issue-head"><b style="color:${color}">${word}</b><span class="id">Request ${i + 1}</span></div>
    <h3>${esc(r.text)}</h3>
    <table class="kv">${rows.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('')}</table>
    ${shot ? `<div class="visual small">${shot}</div>` : ''}
  </section>`;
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
.cover{background:${C.blue};color:#fff;border-radius:3px;position:relative;height:196px;overflow:hidden} .cover .narad{position:absolute;right:26px;top:12px;width:236px} .cover .in{position:absolute;left:24px;right:280px;top:26px} .cover .in .muted{margin-top:7px;color:#CED9F2} .scale{position:absolute;left:24px;bottom:0;width:400px;height:18px}
.meta-grid{display:grid;grid-template-columns:110px 1fr;margin-top:14px} .meta-grid>*{border-top:1px solid ${C.line};padding:4px 0} .meta-grid>:nth-child(-n+2){border-top:0} .meta-grid b{color:${C.muted}}
.banner{background:${C.tint};border-radius:3px;padding:8px 12px;margin:12px 0 0}
.score{display:grid;grid-template-columns:110px 1fr 92px;gap:14px;align-items:center;border-top:1px solid ${C.line};padding:5px 0;font-weight:600} .meter{height:7px;background:${C.ground};position:relative} .meter i{position:absolute;left:0;top:0;bottom:0} .meter u{position:absolute;top:-3px;bottom:-3px;width:2px;background:${C.ink}} .num{text-align:right} .num .muted{font-weight:500}
.counts{display:flex;flex-wrap:wrap;gap:4px 30px;margin:16px 0 8px;font-weight:600} .counts b{font-size:22px;line-height:1;font-weight:700;margin-right:6px}
table.list{width:100%;border-collapse:collapse;font-size:10px} table.list th,table.list td{border-bottom:1px solid ${C.line};padding:5px 8px 5px 0;text-align:left;vertical-align:top} table.list th{color:${C.muted};font-weight:600} tr{page-break-inside:avoid} table.list tr:first-child{page-break-after:avoid}
.issue{border-top:1px solid ${C.edge};padding:12px 0 16px;page-break-inside:avoid}
.issue-head{display:flex;gap:16px;align-items:baseline;color:${C.muted}} .issue-head b{font-weight:700} .id{margin-left:auto;font-weight:600}
table.kv{border-collapse:collapse;width:100%} table.kv th{width:120px;text-align:left;color:${C.muted};font-weight:600;padding:2px 8px 2px 0;vertical-align:top} table.kv td{padding:2px 0;word-break:break-word}
code{font:9.5px/1.4 ui-monospace,Menlo,Consolas,monospace;background:${C.tint};border-radius:2px;padding:1px 4px}
.visual{margin-top:9px} .visual.small .shot{max-height:260px} .shot{max-width:100%;max-height:420px;border:1px solid ${C.edge};border-radius:3px;display:block}
pre.code,pre.diff{font:9px/1.45 ui-monospace,Menlo,Consolas,monospace;background:#10245C;color:#D9E2F8;border-radius:3px;padding:9px 11px;white-space:pre-wrap;word-break:break-all;margin:9px 0 0}
pre.code i{display:inline-block;width:34px;color:#93A9DF;font-style:normal} pre.code .hl{background:#2B4A9E;display:inline-block;width:100%}
pre.diff .add{color:#7FE0B8} pre.diff .del{color:#FFA3B1} pre.diff .hunk{color:#FFD58A} pre.diff .meta{color:#A9BCEB}
.ba{display:flex;gap:12px;margin-top:9px} .ba.stack{flex-direction:column} .ba figure{flex:1} .ba img{max-width:100%;max-height:320px;border:1px solid ${C.edge};border-radius:3px} .ba figcaption{font-weight:600;margin-top:4px} .noshot{height:80px;background:${C.tint};border-radius:3px;display:flex;align-items:center;justify-content:center;color:${C.muted}}
`;

export function renderHtml(m) {
  const counts = m.counts || {};
  const L = [];
  L.push(`<div class="brandbar">${logo()}<div class="by"><b>Narad</b> Shopify QA<br>Teeno lok ki khabar. Desktop, tablet, mobile.</div></div><div class="cover">${narad()}${scale(counts)}<div class="in"><h1>${esc(m.title)}</h1><div class="muted">${esc(m.subtitle || '')}</div></div></div>
    <div class="meta-grid">
      <b>Store</b><span>${esc(m.store)} (${esc(m.domain)})</span>
      <b>Theme tested</b><span>${esc(m.themeId)}${m.themeName ? ` “${esc(m.themeName)}”` : ''} — ${m.reportOnly ? `${m.live ? 'live' : 'preview'} theme, only looked at` : 'Shopify CLI development theme'}</span>
      ${m.repo ? `<b>Repository</b><span>${esc(m.repo)}${m.baseRef ? ` @ ${esc(m.baseRef)}` : ''}</span>` : ''}
      ${m.branch ? `<b>Fix branch</b><span><code>${esc(m.branch)}</code> (local, not pushed)</span>` : ''}
      ${m.repo ? `<b>Commit</b><span>${esc(m.commit || 'n/a')}</span>` : ''}
      <b>Date</b><span>${esc(m.date)}</span>
      <b>Scopes</b><span>${esc((m.scopes || []).join(', '))} · devices ${esc((m.devices || []).join(', '))}</span>
    </div>`);
  if (m.notes?.length) L.push(m.notes.map((n) => `<div class="banner">${esc(n)}</div>`).join(''));

  if (m.requests?.length) {
    const works = m.requests.filter((r) => (r.after || r).status === 'works').length;
    L.push(`<h2>Your requests (${m.requests.length})</h2><div class="muted">Tested on request, on top of the standard checks. ${works} of ${m.requests.length} work.</div><div class="gap"></div>`);
    m.requests.forEach((r, i) => L.push(requestCard(r, i)));
  }

  L.push('<h2>Scores</h2><div class="scores">');
  for (const a of AREAS) L.push(scoreRow(AREA_LABEL[a], m.scores?.[a], m.scoresBefore?.[a]));
  L.push('</div>');
  L.push(`<div class="counts">${['critical', 'high', 'medium', 'low'].map((s) => `<div><b style="color:${SEV_COLOR[s]}">${counts[s] ?? 0}</b>${cap(s)}</div>`).join('')}${counts.check === undefined ? '' : `<div><b style="color:${C.blue}">${counts.check}</b>Check by hand</div>`}</div>`);
  L.push(`<div class="muted">${esc(m.scoreFormula || '')}</div>`);

  if (m.designRows?.length) {
    const after = m.designRows.some((r) => r.after !== null && r.after !== undefined);
    const p = (v) => (v === null || v === undefined ? '—' : `${(v * 100).toFixed(1)}%`);
    const col = (v) => (v === null || v === undefined ? C.muted : v < 0.01 ? C.ok : v < 0.08 ? C.amber : C.red);
    const hd = (v) => (v === null || v === undefined ? '—' : `${v > 0 ? '+' : ''}${v}px`);
    L.push(`<h2>Design match (pixel-perfect)</h2><div class="muted">Share of pixels that differ from the design per section, at the design's width. Images and video are masked (store content never matches placeholders). Green &lt; 1%, amber &lt; 8%, red ≥ 8%. Height Δ = store section height minus design.</div><div class="gap"></div>`);
    L.push(`<table class="list"><tr><th>Design frame</th><th>Page</th><th>Section (store ↔ design)</th><th>Mismatch${after ? ' before' : ''}</th>${after ? '<th>After</th>' : ''}<th>Height Δ${after ? ' before → after' : ''}</th></tr>`);
    for (const r of m.designRows) L.push(`<tr><td>${esc(r.frame)}</td><td>${esc(r.page)} @ ${esc(r.width)}px</td><td>${esc(r.section)}</td><td style="color:${col(r.before)};font-weight:700">${p(r.before)}</td>${after ? `<td style="color:${col(r.after)};font-weight:700">${p(r.after)}</td>` : ''}<td>${esc(hd(r.heightBefore))}${after ? ` → ${esc(hd(r.heightAfter))}` : ''}</td></tr>`);
    L.push('</table>');
  }

  if (m.fixes?.length) {
    const by = (o) => m.fixes.filter((x) => x.outcome === o).length;
    L.push(`<h2>Fixes (${m.fixes.length})</h2><div class="muted">Fixed ${by('fixed')} · still failing ${by('still_failing')} · applied, not re-tested ${by('not_retested')} · not applied ${by('rejected') + by('failed') + by('no_change') + by('blocked')}</div><div class="gap"></div>`);
    for (const x of m.fixes) L.push(fixCard(x));
  }

  if (m.incomplete?.length) L.push(`<h2>Steps that did not complete</h2><ul>${m.incomplete.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>`);

  const detailed = (m.issues || []).filter((f) => !f.grouped);
  const grouped = m.groups || [];
  L.push(`<h2>${m.fixes?.length ? 'Remaining issues' : 'Issues'} (${(m.issues || []).length})</h2>`);
  if (detailed.length) {
    L.push('<table class="list"><tr><th>ID</th><th>Severity</th><th>Category</th><th>Area</th><th>Title</th></tr>');
    for (const f of detailed) L.push(`<tr><td>${esc(f.id)}</td><td style="color:${SEV_COLOR[f.severity] || SEV_COLOR.low};font-weight:700">${esc(cap(f.severity))}</td><td>${esc(f.category)}</td><td>${esc(f.area)}</td><td>${esc(f.title)}</td></tr>`);
    L.push('</table><div class="gap"></div>');
    for (const f of detailed) L.push(issueCard(f));
  } else {
    L.push('<div class="muted">No individual issues.</div>');
  }
  if (grouped.length) {
    L.push('<h2>Repeated findings (grouped)</h2><table class="list"><tr><th>Check</th><th>Severity</th><th>Count</th><th>Examples</th><th>Suggested fix</th></tr>');
    for (const g of grouped) L.push(`<tr><td>${esc(g.check)}</td><td>${esc(cap(g.severity))}</td><td>${esc(g.count)}</td><td>${g.examples.map((e) => `<code>${esc(e)}</code>`).join(' ')}</td><td>${esc(g.fix || '')}</td></tr>`);
    L.push('</table>');
  }
  if (m.needsHuman?.length) L.push(`<h2>Needs human</h2><ul>${m.needsHuman.map((n) => `<li><b>${esc(n.id)}</b> ${esc(n.text)}</li>`).join('')}</ul>`);
  if (m.skipped?.length) L.push(`<h2>Skipped checks (not run, not passed)</h2><ul>${m.skipped.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>`);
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
