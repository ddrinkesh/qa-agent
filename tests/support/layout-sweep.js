// Layout bug sweep: the problems a person spots by eye, found in the live page.
//   - page scrolls sideways (and which element causes it)
//   - text on top of other text
//   - text cut off by its box
//   - control or text cut off at the screen edge (body overflow hides it)
//   - broken or stretched images
//   - button covered by other content, so a tap hits something else
//   - sticky bars that hide too much of a phone screen
// Every finding gets a marked screenshot of the element(s).
//
//   await sweepLayout(page, qa, { where: 'Product page', steps });
import { markedShot } from './mark.js';
import { noteNotTested } from './fixtures.js';

const MAX_PER_CHECK = 2;
// Findings already recorded by this worker: the same element on the same page is reported once.
const seen = new Set();

/** Runs in the page. Returns issues; each element involved gets data-qa-mark="<id>". */
function detect({ token, isPhone, consentSel, skipSel }) {
  const vw = document.documentElement.clientWidth;
  const vh = window.innerHeight;
  const out = [];
  let n = 0;
  const tag = (el) => {
    const id = `${token}-${n++}`;
    el.setAttribute('data-qa-mark', id);
    return id;
  };
  const desc = (el) => {
    const t = el.tagName.toLowerCase();
    const id = el.id ? `#${el.id}` : '';
    const cls = typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '';
    const txt = (el.innerText || el.getAttribute('aria-label') || el.getAttribute('alt') || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    return `${t}${id}${cls}${txt ? ` "${txt}"` : ''}`;
  };
  const skip = (el) => !!el.closest(`#__qa_marks, ${skipSel}`);
  const shown = (el) => {
    if (typeof el.checkVisibility === 'function') {
      if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })) return false;
    } else {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
    }
    for (let a = el; a && a !== document.body; a = a.parentElement) {
      if (a.getAttribute('aria-hidden') === 'true' || a.hasAttribute('inert')) return false;
      if (Number(getComputedStyle(a).opacity) < 0.05) return false;
    }
    return true;
  };
  const SLIDER = /slider|swiper|carousel|slick|flickity|splide|glide|marquee|ticker|scroll|slideshow|announcement|scrolling/i;
  const isSliderish = (el) => {
    for (let a = el; a && a !== document.body; a = a.parentElement) {
      const c = (typeof a.className === 'string' ? a.className : '') + ' ' + a.tagName + ' ' + (a.getAttribute('aria-roledescription') || '');
      if (SLIDER.test(c)) return true;
      const cs = getComputedStyle(a);
      if (/(auto|scroll)/.test(cs.overflowX) || /(auto|scroll)/.test(cs.overflowY)) return true;
    }
    return false;
  };
  const clips = (cs) => /(hidden|clip|auto|scroll)/.test(cs.overflowX + cs.overflowY);
  /**
   * Rect after clipping by every ancestor that hides overflow. Also returns the clipping ancestor.
   * self: the rect is the element's own text, so the element's own overflow clips it too.
   */
  const visibleRect = (el, r, self = false) => {
    let { left, top, right, bottom } = r;
    let by = null;
    for (let a = self ? el : el.parentElement; a; a = a.parentElement) {
      const cs = getComputedStyle(a);
      if (cs.position === 'fixed') break;
      if (!clips(cs)) continue;
      const ar = a === document.documentElement || a === document.body ? { left: 0, top: -1e7, right: vw, bottom: 1e7 } : a.getBoundingClientRect();
      const hide = /(hidden|clip)/;
      const nl = hide.test(cs.overflowX) || a === document.body || a === document.documentElement ? Math.max(left, ar.left) : left;
      const nr = hide.test(cs.overflowX) || a === document.body || a === document.documentElement ? Math.min(right, ar.right) : right;
      const nt = hide.test(cs.overflowY) && a !== document.body && a !== document.documentElement ? Math.max(top, ar.top) : top;
      const nb = hide.test(cs.overflowY) && a !== document.body && a !== document.documentElement ? Math.min(bottom, ar.bottom) : bottom;
      if (nl !== left || nr !== right || nt !== top || nb !== bottom) by = by || a;
      left = nl; right = nr; top = nt; bottom = nb;
    }
    return { left, top, right, bottom, width: Math.max(0, right - left), height: Math.max(0, bottom - top), by };
  };
  const area = (r) => Math.max(0, r.right - r.left) * Math.max(0, r.bottom - r.top);
  const inter = (a, b) => ({ left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) });
  /** Page text and text in a pop-up, open menu or sticky bar lie on different layers: no overlap bug. */
  const layerOf = (el) => {
    for (let a = el; a && a !== document.body; a = a.parentElement) {
      if (['fixed', 'sticky'].includes(getComputedStyle(a).position) || a.matches('dialog, [role=dialog], [aria-modal=true]')) return a;
    }
    return null;
  };
  /** Both open the same page: a link stretched over its whole card covers the card's other links on purpose. */
  const sameTarget = (el, hit) => {
    const [a, b] = [el.closest('a[href]'), hit.closest('a[href]')];
    return !!a && !!b && a.origin === b.origin && a.pathname === b.pathname;
  };
  const textRect = (el) => {
    let box = null;
    const lines = [];
    for (const node of el.childNodes) {
      if (node.nodeType !== 3 || !node.textContent.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) {
        if (r.width < 1 || r.height < 1) continue;
        lines.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
        box = box ? { left: Math.min(box.left, r.left), top: Math.min(box.top, r.top), right: Math.max(box.right, r.right), bottom: Math.max(box.bottom, r.bottom) } : { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
      }
    }
    if (box) box.lines = lines;
    return box;
  };
  const isKey = (el) => !!el.closest('form[action*="/cart/add"], [class*="price" i], button, [role=button], a[href*="/cart"], [name=checkout]');

  const all = [...document.body.querySelectorAll('*')].filter((el) => !skip(el));

  // 1. Page scrolls sideways: the outermost elements that stick out on the right.
  if (document.documentElement.scrollWidth > vw + 1) {
    const culprits = all.filter((el) => {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.right <= vw + 1 || getComputedStyle(el).position === 'fixed' || !shown(el)) return false;
      const p = el.parentElement?.getBoundingClientRect();
      return !p || p.right <= vw + 1; // the parent fits: this element is the cause
    });
    if (!culprits.length) out.push({ check: 'G-horizontal-scroll', kind: 'overflow', marks: [], detail: 'no single element found (inline content)', scrollWidth: document.documentElement.scrollWidth, clientWidth: vw });
    else {
      out.push({ check: 'G-horizontal-scroll', kind: 'overflow', marks: culprits.slice(0, 2).map((el) => ({ id: tag(el), label: `Sticks out ${Math.round(el.getBoundingClientRect().right - vw)}px` })), detail: culprits.slice(0, 5).map(desc).join(', '), scrollWidth: document.documentElement.scrollWidth, clientWidth: vw });
    }
  }

  // Text elements: own text, shown, real size.
  const texts = [];
  for (const el of all) {
    if (texts.length > 900) break;
    if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'OPTION', 'svg'].includes(el.tagName)) continue;
    const tr = textRect(el);
    if (!tr || tr.right - tr.left < 4 || tr.bottom - tr.top < 6) continue;
    if (!shown(el)) continue;
    const vr = visibleRect(el, tr, true);
    if (vr.width < 2 || vr.height < 2) continue; // hidden slide, visually-hidden text
    texts.push({ el, tr, vr });
  }

  // 2. Text on top of other text.
  const overlaps = [];
  const sorted = texts.slice().sort((a, b) => a.vr.top - b.vr.top);
  for (let i = 0; i < sorted.length && overlaps.length < 6; i++) {
    const a = sorted[i];
    for (let j = i + 1; j < sorted.length; j++) {
      const b = sorted[j];
      if (b.vr.top >= a.vr.bottom) break;
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      // Line by line: one box around a wrapped link also covers its neighbours on the same line.
      let hit = false;
      for (const la of a.tr.lines) {
        for (const lb of b.tr.lines) {
          const ca = inter(la, a.vr);
          const cb = inter(lb, b.vr);
          const ov = area(inter(ca, cb));
          if (ov >= 40 && ov >= Math.min(area(ca), area(cb)) * 0.25) hit = true;
        }
      }
      if (!hit) continue;
      if (layerOf(a.el) !== layerOf(b.el)) continue;
      // Same position and same text = a duplicate layer (marquee copy, sticky clone), not an overlap.
      if (a.el.textContent.trim() === b.el.textContent.trim()) continue;
      overlaps.push([a, b]);
      break;
    }
  }
  for (const [a, b] of overlaps.slice(0, 3)) {
    out.push({ check: 'L-text-overlap', kind: 'overlap', key: isKey(a.el) || isKey(b.el), marks: [{ id: tag(a.el), label: 'Overlaps' }, { id: tag(b.el), label: 'this text' }], detail: `${desc(a.el)} overlaps ${desc(b.el)}` });
  }

  // 3. Text cut off by its own box (not an intended "…" or line clamp).
  let cut = 0;
  for (const t of texts) {
    if (cut >= 3) break;
    const { el, tr, vr } = t;
    const full = area(tr);
    const seen2 = area(vr);
    if (!(full > 0 && seen2 / full < 0.85 && seen2 / full > 0.08)) continue;
    const by = vr.by;
    if (!by || isSliderish(el)) continue;
    const cs = getComputedStyle(el);
    if (cs.textOverflow === 'ellipsis' || (cs.webkitLineClamp && cs.webkitLineClamp !== 'none')) continue;
    const byCs = getComputedStyle(by);
    if (byCs.textOverflow === 'ellipsis' || (byCs.webkitLineClamp && byCs.webkitLineClamp !== 'none')) continue;
    const root = by === document.body || by === document.documentElement;
    const vertical = tr.top < vr.top - 1 || tr.bottom > vr.bottom + 1;
    const br = by.getBoundingClientRect();
    // Horizontal cuts only count in small boxes (buttons, badges) or at the screen edge.
    if (!vertical && !root && br.width > vw * 0.6) continue;
    cut++;
    out.push({ check: root ? 'L-cut-off-screen' : 'L-text-clipped', kind: root ? 'edge' : 'clipped', key: isKey(el), marks: [{ id: tag(el), label: root ? 'Cut off at screen edge' : 'Text cut off' }], detail: `${desc(el)}: ${Math.round((1 - seen2 / full) * 100)}% hidden by ${root ? 'the screen edge' : by === el ? 'its own box (fixed size, overflow hidden)' : desc(by)}` });
  }

  // 4. Broken and stretched images.
  let imgs = 0;
  for (const img of document.images) {
    if (imgs >= 3 || skip(img) || !shown(img)) continue;
    const r = img.getBoundingClientRect();
    if (r.width < 24 || r.height < 24) continue;
    const src = img.currentSrc || img.src || '';
    if (img.complete && img.naturalWidth === 0 && src && !src.startsWith('data:')) {
      imgs++;
      out.push({ check: 'G-broken-image', kind: 'broken', marks: [{ id: tag(img), label: 'Broken image' }], detail: src.slice(0, 200) });
      continue;
    }
    if (!img.naturalWidth || /\.svg(\?|$)/i.test(src) || src.startsWith('data:image/svg')) continue;
    const fit = getComputedStyle(img).objectFit;
    if (fit && fit !== 'fill') continue;
    const want = img.naturalWidth / img.naturalHeight;
    const got = r.width / r.height;
    const off = Math.abs(got - want) / want;
    if (off > 0.12) {
      imgs++;
      out.push({ check: 'L-image-stretched', kind: 'stretched', marks: [{ id: tag(img), label: off > 0 && got > want ? 'Stretched wide' : 'Squashed' }], detail: `${src.split('?')[0].slice(-80)}: shown ${Math.round(r.width)}×${Math.round(r.height)}, picture is ${img.naturalWidth}×${img.naturalHeight} (${Math.round(off * 100)}% out of shape)` });
    }
  }

  // 5. Buttons covered by other content in the current screen (not by sticky bars: that depends on scroll).
  let covered = 0;
  for (const el of document.querySelectorAll('button, input:not([type=hidden]), select, summary, [role=button], a[class*="button" i], a[class*="btn" i]')) {
    if (covered >= 2 || skip(el) || !shown(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 8 || r.top < 0 || r.left < 0 || r.bottom > vh || r.right > vw) continue;
    if (el.disabled) continue;
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const hit = document.elementFromPoint(cx, cy);
    if (!hit || el.contains(hit) || hit.contains(el) || skip(hit)) continue;
    if (el.labels && [...el.labels].some((l) => l.contains(hit))) continue; // styled checkbox/radio: its label is on top on purpose
    let pinned = false;
    for (let a = hit; a && a !== document.body; a = a.parentElement) if (['fixed', 'sticky'].includes(getComputedStyle(a).position)) pinned = true;
    if (pinned) continue;
    if (!shown(hit) || sameTarget(el, hit)) continue;
    covered++;
    out.push({ check: 'L-covered-control', kind: 'covered', key: isKey(el), marks: [{ id: tag(el), label: "Can't tap" }, { id: tag(hit), label: 'Covers it' }], detail: `${desc(el)} is under ${desc(hit)}` });
  }

  // 6. Phones: sticky bars that hide too much of the screen.
  if (isPhone) {
    const bars = [];
    for (const el of all) {
      const cs = getComputedStyle(el);
      if (!['fixed', 'sticky'].includes(cs.position) || !shown(el)) continue;
      if (el.closest('[role=dialog][aria-modal=true], details[open], [open]') || (consentSel && el.matches(consentSel))) continue;
      const r = el.getBoundingClientRect();
      const h = Math.min(r.bottom, vh) - Math.max(r.top, 0);
      if (h <= 0 || r.width < vw * 0.6) continue;
      if (bars.some((b) => b.el.contains(el))) continue;
      bars.push({ el, h });
    }
    const total = bars.reduce((s, b) => s + b.h, 0);
    if (total > vh * 0.35 && total < vh * 0.95) {
      out.push({ check: 'L-sticky-cover', kind: 'sticky', marks: bars.slice(0, 3).map((b) => ({ id: tag(b.el), label: `Sticky ${Math.round(b.h)}px` })), detail: `Sticky bars cover ${Math.round((total / vh) * 100)}% of the screen: ${bars.map((b) => desc(b.el)).join(', ')}` });
    }
  }
  return out;
}

const TITLES = {
  overflow: () => 'Page scrolls sideways: content is wider than the screen',
  overlap: () => 'Text overlaps other text',
  clipped: () => 'Text is cut off',
  edge: () => 'Content is cut off at the edge of the screen',
  broken: () => 'Broken image',
  stretched: () => 'Image is stretched out of shape',
  covered: () => 'A button is covered by other content and cannot be tapped',
  sticky: () => 'Sticky bars hide a large part of the phone screen',
};

function severityFor(i, qa) {
  const phone = qa.device === 'mobile';
  switch (i.kind) {
    case 'overflow': return phone ? 'high' : 'medium';
    case 'covered': return i.key ? 'critical' : 'high';
    case 'edge': return phone ? 'high' : 'medium';
    case 'overlap': case 'clipped': return i.key ? 'high' : 'medium';
    case 'sticky': case 'broken': return 'medium';
    default: return 'low';
  }
}

/**
 * Sweep the current page state for layout bugs and record each one with a marked screenshot.
 * @param opts.where  human name of the page/state, e.g. "Product page, menu open"
 * @param opts.steps  steps a person takes to get here (for "steps to reproduce")
 * @param opts.page   storefront path for the finding (defaults to the current URL path)
 */
export async function sweepLayout(page, qa, { where = '', steps = [], page: pagePath } = {}) {
  const mark = () => `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  let token = mark();
  let issues = [];
  const look = (consentSel) => page.evaluate(detect, { token, isPhone: qa.device === 'mobile', consentSel, skipSel: qa.sel('preview_bar') });
  const unmark = (t) => page.evaluate((x) => document.querySelectorAll(`[data-qa-mark^="${x}-"]`).forEach((el) => el.removeAttribute('data-qa-mark')), t).catch(() => {});
  const sigOf = (i) => `${i.check}|${i.detail.replace(/\d+/g, '#').slice(0, 120)}`;
  // The page may reload itself while it is looked at (a cart after a change): then look again.
  for (let tryNo = 0; tryNo < 3; tryNo++) try {
    let consentSel = '';
    try {
      consentSel = qa.sel('consent_banner');
    } catch {
      consentSel = '';
    }
    issues = await look(consentSel);
    if (issues.length) {
      // Second look: an animation or a late font is gone by then, a real bug is not.
      const before = new Set(issues.map(sigOf));
      await unmark(token);
      await page.waitForTimeout(1200);
      token = mark();
      issues = (await look(consentSel)).filter((i) => before.has(sigOf(i)));
    }
    break;
  } catch (e) {
    issues = [];
    if (tryNo < 2 && /context was destroyed|navigation/i.test(String(e?.message))) {
      await page.waitForLoadState('load', { timeout: 10_000 }).catch(() => {});
      await page.waitForTimeout(500);
      continue;
    }
    noteNotTested(`Visual check of ${where || 'the page'} did not run: ${String(e?.message || e).split('\n')[0].slice(0, 160)}`);
    return [];
  }
  const p = pagePath || (() => {
    try {
      return new URL(page.url()).pathname;
    } catch {
      return '';
    }
  })();
  const counts = {};
  const recorded = [];
  for (const i of issues) {
    counts[i.check] = (counts[i.check] || 0) + 1;
    if (counts[i.check] > MAX_PER_CHECK) continue;
    const more = issues.filter((x) => x.check === i.check).length - MAX_PER_CHECK;
    const sig = `${qa.device}|${qa.browser}|${p}|${sigOf(i)}`;
    if (seen.has(sig)) continue;
    seen.add(sig);
    // Title names the element (merges the same bug across devices and steps, keeps different elements apart).
    const subject = i.kind === 'overflow' || i.kind === 'sticky' ? '' : (i.detail.match(/"([^"]{2,40})"/)?.[1] || '');
    const title = `${TITLES[i.kind]?.() || 'Layout problem'}${subject ? `: "${subject}"` : ''}`;
    const marks = i.marks.map((m) => ({ target: page.locator(`[data-qa-mark="${m.id}"]`).first(), label: m.label }));
    const shot = await markedShot(page, qa, `layout-${i.check}-${counts[i.check]}-${p.replace(/\W+/g, '-').slice(0, 40)}-${where.replace(/\W+/g, '-').slice(0, 30)}`, marks, { title: `${title}${where ? ` · ${where}` : ''}` });
    const f = {
      check: i.check, area: ['covered', 'broken'].includes(i.kind) ? 'functional' : i.kind === 'sticky' ? 'ux' : 'design', severity: severityFor(i, qa),
      category: ['overflow', 'broken'].includes(i.kind) ? 'bug' : 'needs-human',
      title,
      page: p, evidence: `${where ? `Seen on: ${where}. ` : ''}${i.detail}${more > 0 && counts[i.check] === MAX_PER_CHECK ? ` (and ${more} more like this on the page)` : ''}`,
      certainty: 'confirmed', // looked at twice above screenshot: shot,
      steps: steps.length ? [...steps, 'Look at the marked part of the screen'] : undefined,
    };
    if (i.kind === 'overflow') f.actual = `scrollWidth ${i.scrollWidth} > ${i.clientWidth}`;
    qa.record(f);
    recorded.push(f);
  }
  await unmark(token);
  return recorded;
}
