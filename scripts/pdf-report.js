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
const SEV_COLOR = { critical: '#b42318', high: '#c4320a', medium: '#b54708', low: '#475467' };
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

const scoreColor = (v) => (v === null || v === undefined ? '#98a2b3' : v >= 90 ? '#067647' : v >= 50 ? '#b54708' : '#b42318');

function ring(label, v, before) {
  const val = v === null || v === undefined ? null : Number(v);
  const pct = val === null ? 0 : Math.max(0, Math.min(100, val));
  const c = 2 * Math.PI * 26;
  const delta = before !== undefined && before !== null && val !== null ? val - before : null;
  return `<div class="ring"><svg width="64" height="64" viewBox="0 0 64 64"><circle cx="32" cy="32" r="26" stroke="#eaecf0" stroke-width="6" fill="none"/><circle cx="32" cy="32" r="26" stroke="${scoreColor(val)}" stroke-width="6" fill="none" stroke-linecap="round" stroke-dasharray="${(pct / 100) * c} ${c}" transform="rotate(-90 32 32)"/><text x="32" y="37" text-anchor="middle" font-size="16" font-weight="700" fill="#101828">${val === null ? 'n/a' : val}</text></svg><div class="ring-label">${esc(label)}</div>${delta !== null ? `<div class="delta ${delta >= 0 ? 'up' : 'down'}">${delta >= 0 ? '+' : ''}${esc(delta)} vs ${esc(before)}</div>` : ''}</div>`;
}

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
  // Class names come from fixed lists only; everything printed is escaped.
  const sevCls = SEV_COLOR[f.severity] ? `sev-${f.severity}` : '';
  const fixCls = ['safe', 'risky'].includes(f.fix_type) ? f.fix_type : '';
  return `<section class="issue ${sevCls}">
    <div class="issue-head"><span class="pill" style="background:${SEV_COLOR[f.severity] || SEV_COLOR.low}">${esc(cap(f.severity))}</span><span class="pill cat">${esc(f.category)}</span>${f.fix_type && f.fix_type !== 'none' ? `<span class="pill ${fixCls}">${esc(f.fix_type)} fix</span>` : ''}<span class="id">${esc(f.id)}</span></div>
    <h3>${esc(f.title)}</h3>
    <table class="kv">${rows.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('')}</table>
    ${visual ? `<div class="visual">${visual}</div>` : ''}
  </section>`;
}

function fixCard(x) {
  const status = { fixed: ['Fixed', '#067647'], still_failing: ['Still failing', '#b42318'], not_retested: ['Applied, not re-tested', '#b54708'], rejected: ['Not applied (rejected)', '#475467'], failed: ['Fix failed', '#b42318'], no_change: ['No change made', '#475467'], blocked: ['Blocked by policy', '#b42318'] }[x.outcome] || [x.outcome, '#475467'];
  return `<section class="issue">
    <div class="issue-head"><span class="pill" style="background:${status[1]}">${esc(status[0])}</span><span class="pill cat">${esc(x.kind || 'safe')}</span><span class="id">${esc(x.ids.join(', '))}</span></div>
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
*{box-sizing:border-box} body{font:11px/1.5 -apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#101828;margin:0}
h1{font-size:24px;margin:0 0 4px} h2{font-size:16px;margin:22px 0 10px;padding-bottom:6px;border-bottom:2px solid #eaecf0;page-break-after:avoid} h3{font-size:13px;margin:6px 0 8px}
.cover{padding:6px 0 4px} .brandbar{display:flex;align-items:center;justify-content:space-between;gap:12px;padding-bottom:12px;margin-bottom:14px;border-bottom:2px solid #eaecf0} .brandbar .logo{height:28px;width:auto;display:block} .brandbar .by{text-align:right;color:#667085;font-size:10px;line-height:1.35} .brandbar .by b{color:#6E56F8;font-size:12px} .muted{color:#667085} .meta-grid{display:grid;grid-template-columns:110px 1fr;gap:3px 10px;margin-top:12px} .meta-grid b{color:#475467;font-weight:600}
.banner{background:#fef6ee;border:1px solid #f9dbaf;color:#93370d;border-radius:8px;padding:8px 12px;margin:12px 0}
.rings{display:flex;flex-wrap:wrap;gap:12px;margin:10px 0} .ring{width:82px;text-align:center} .ring-label{font-weight:600;color:#344054} .delta{font-size:10px} .delta.up{color:#067647} .delta.down{color:#b42318}
.counts{display:flex;gap:10px;margin:8px 0} .count{flex:1;border-radius:8px;padding:8px 10px;color:#fff} .count b{display:block;font-size:20px}
table.list{width:100%;border-collapse:collapse;font-size:10px} table.list th,table.list td{border-bottom:1px solid #eaecf0;padding:4px 6px;text-align:left;vertical-align:top} table.list th{background:#f9fafb}
.issue{border:1px solid #eaecf0;border-left:4px solid #d0d5dd;border-radius:8px;padding:10px 12px;margin:0 0 12px;page-break-inside:avoid}
.sev-critical{border-left-color:${SEV_COLOR.critical}} .sev-high{border-left-color:${SEV_COLOR.high}} .sev-medium{border-left-color:${SEV_COLOR.medium}} .sev-low{border-left-color:${SEV_COLOR.low}}
.issue-head{display:flex;gap:6px;align-items:center} .id{margin-left:auto;color:#667085;font-weight:600}
.pill{display:inline-block;color:#fff;border-radius:999px;padding:1px 8px;font-size:9.5px;font-weight:700;text-transform:uppercase;letter-spacing:.3px} .pill.cat{background:#eef4ff;color:#3538cd} .pill.safe{background:#ecfdf3;color:#067647} .pill.risky{background:#fef6ee;color:#b93815}
table.kv{border-collapse:collapse;width:100%} table.kv th{width:120px;text-align:left;color:#475467;font-weight:600;padding:2px 8px 2px 0;vertical-align:top} table.kv td{padding:2px 0;word-break:break-word}
code{font:9.5px/1.4 ui-monospace,Menlo,Consolas,monospace;background:#f2f4f7;border-radius:4px;padding:1px 4px}
.visual{margin-top:8px} .shot{max-width:100%;max-height:420px;border:1px solid #eaecf0;border-radius:6px;display:block}
pre.code,pre.diff{font:9px/1.45 ui-monospace,Menlo,Consolas,monospace;background:#0c111d;color:#d0d5dd;border-radius:6px;padding:8px 10px;white-space:pre-wrap;word-break:break-all;margin:8px 0 0}
pre.code i{display:inline-block;width:34px;color:#667085;font-style:normal} pre.code .hl{background:#7a2e0e;display:inline-block;width:100%}
pre.diff .add{color:#75e0a7} pre.diff .del{color:#fda29b} pre.diff .hunk{color:#84caff} pre.diff .meta{color:#98a2b3}
.ba{display:flex;gap:10px;margin-top:8px} .ba.stack{flex-direction:column} .ba figure{flex:1;margin:0} .ba img{max-width:100%;max-height:320px;border:1px solid #eaecf0;border-radius:6px} .ba figcaption{text-align:center;font-weight:600;color:#475467} .noshot{height:80px;border:1px dashed #d0d5dd;border-radius:6px;display:flex;align-items:center;justify-content:center;color:#98a2b3}
ul{margin:4px 0 0 16px;padding:0}
`;

export function renderHtml(m) {
  const counts = m.counts || {};
  const L = [];
  L.push(`<div class="cover"><div class="brandbar">${logo()}<div class="by"><b>Narad</b> · Shopify QA<br>Teeno lok ki khabar. Desktop, tablet, mobile.</div></div><h1>${esc(m.title)}</h1><div class="muted">${esc(m.subtitle || '')}</div>
    <div class="meta-grid">
      <b>Store</b><span>${esc(m.store)} (${esc(m.domain)})</span>
      <b>Theme tested</b><span>${esc(m.themeId)}${m.themeName ? ` “${esc(m.themeName)}”` : ''} — Shopify CLI development theme</span>
      <b>Repository</b><span>${esc(m.repo)}${m.baseRef ? ` @ ${esc(m.baseRef)}` : ''}</span>
      ${m.branch ? `<b>Fix branch</b><span><code>${esc(m.branch)}</code> (local, not pushed)</span>` : ''}
      <b>Commit</b><span>${esc(m.commit || 'n/a')}</span>
      <b>Date</b><span>${esc(m.date)}</span>
      <b>Scopes</b><span>${esc((m.scopes || []).join(', '))} · devices ${esc((m.devices || []).join(', '))}</span>
    </div></div>`);
  if (m.notes?.length) L.push(m.notes.map((n) => `<div class="banner">${esc(n)}</div>`).join(''));

  L.push('<h2>Scores</h2><div class="rings">');
  for (const a of AREAS) L.push(ring(AREA_LABEL[a], m.scores?.[a], m.scoresBefore?.[a]));
  L.push('</div>');
  L.push(`<div class="counts">${['critical', 'high', 'medium', 'low'].map((s) => `<div class="count" style="background:${SEV_COLOR[s]}"><b>${counts[s] ?? 0}</b>${cap(s)}</div>`).join('')}${counts.check === undefined ? '' : `<div class="count" style="background:#5925dc"><b>${counts.check}</b>Check by hand</div>`}</div>`);
  L.push(`<div class="muted">${esc(m.scoreFormula || '')}</div>`);

  if (m.designRows?.length) {
    const after = m.designRows.some((r) => r.after !== null && r.after !== undefined);
    const p = (v) => (v === null || v === undefined ? '—' : `${(v * 100).toFixed(1)}%`);
    const col = (v) => (v === null || v === undefined ? '#667085' : v < 0.01 ? '#067647' : v < 0.08 ? '#b54708' : '#b42318');
    const hd = (v) => (v === null || v === undefined ? '—' : `${v > 0 ? '+' : ''}${v}px`);
    L.push(`<h2>Design match (pixel-perfect)</h2><div class="muted">Share of pixels that differ from the design per section, at the design's width. Images and video are masked (store content never matches placeholders). Green &lt; 1%, amber &lt; 8%, red ≥ 8%. Height Δ = store section height minus design.</div><br>`);
    L.push(`<table class="list"><tr><th>Design frame</th><th>Page</th><th>Section (store ↔ design)</th><th>Mismatch${after ? ' before' : ''}</th>${after ? '<th>After</th>' : ''}<th>Height Δ${after ? ' before → after' : ''}</th></tr>`);
    for (const r of m.designRows) L.push(`<tr><td>${esc(r.frame)}</td><td>${esc(r.page)} @ ${esc(r.width)}px</td><td>${esc(r.section)}</td><td style="color:${col(r.before)};font-weight:700">${p(r.before)}</td>${after ? `<td style="color:${col(r.after)};font-weight:700">${p(r.after)}</td>` : ''}<td>${esc(hd(r.heightBefore))}${after ? ` → ${esc(hd(r.heightAfter))}` : ''}</td></tr>`);
    L.push('</table>');
  }

  if (m.fixes?.length) {
    const by = (o) => m.fixes.filter((x) => x.outcome === o).length;
    L.push(`<h2>Fixes (${m.fixes.length})</h2><div class="muted">Fixed ${by('fixed')} · still failing ${by('still_failing')} · applied, not re-tested ${by('not_retested')} · not applied ${by('rejected') + by('failed') + by('no_change') + by('blocked')}</div><br>`);
    for (const x of m.fixes) L.push(fixCard(x));
  }

  if (m.incomplete?.length) L.push(`<h2>Steps that did not complete</h2><ul>${m.incomplete.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>`);

  const detailed = (m.issues || []).filter((f) => !f.grouped);
  const grouped = m.groups || [];
  L.push(`<h2>${m.fixes?.length ? 'Remaining issues' : 'Issues'} (${(m.issues || []).length})</h2>`);
  if (detailed.length) {
    L.push('<table class="list"><tr><th>ID</th><th>Severity</th><th>Category</th><th>Area</th><th>Title</th></tr>');
    for (const f of detailed) L.push(`<tr><td>${esc(f.id)}</td><td style="color:${SEV_COLOR[f.severity] || SEV_COLOR.low};font-weight:700">${esc(cap(f.severity))}</td><td>${esc(f.category)}</td><td>${esc(f.area)}</td><td>${esc(f.title)}</td></tr>`);
    L.push('</table><br>');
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
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${CSS}</style></head><body>${L.join('\n')}</body></html>`;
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
      headerTemplate: `<div style="font-size:8px;color:#98a2b3;width:100%;padding:0 12mm">${esc(model.title)}</div>`,
      footerTemplate: '<div style="font-size:8px;color:#98a2b3;width:100%;padding:0 12mm;display:flex;justify-content:space-between"><span>Dynamic Dreamz · QA by Narad</span><span>Page <span class="pageNumber"></span> / <span class="totalPages"></span></span></div>',
    });
  } finally {
    await browser.close();
  }
  return outFile;
}
