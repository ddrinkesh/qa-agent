// Marked screenshots: a red box and a short label around the broken part, plus a
// close-up of it, side by side in one image. Used by every finding that knows which
// element is wrong, so a person sees the problem at a glance.
//
//   const shot = await markedShot(page, qa, 'atc-covered', [
//     { target: page.locator('button[name=add]'), label: "Can't tap" },
//     { target: '#chat-widget', label: 'Covers it' },
//   ]);
//
// A target is a Locator, a CSS selector, or a viewport rect { x, y, width, height }.
// Never throws: when marking fails, a plain screenshot is saved instead.
import fs from 'node:fs';
import path from 'node:path';

const RED = '#E5243B';
const COLORS = [RED, '#F28C00', '#6E56F8'];

function fileFor(qa, name) {
  const rel = path.join('screenshots', `${name}-${qa.device}-${qa.browser}.png`.replace(/[^\w.-]+/g, '_'));
  fs.mkdirSync(path.join(qa.runDir, 'screenshots'), { recursive: true });
  return { rel, abs: path.join(qa.runDir, rel) };
}

async function plain(page, abs) {
  await page.screenshot({ path: abs, fullPage: false }).catch(() => {});
}

function toLocator(page, t) {
  if (!t) return null;
  if (typeof t === 'string') return page.locator(t).first();
  if (typeof t.boundingBox === 'function') return t;
  return null;
}

/** Viewport rect of a target, or null when it is not on screen. */
async function rectOf(page, t) {
  if (t && typeof t.x === 'number' && typeof t.width === 'number' && typeof t.boundingBox !== 'function') return t;
  const loc = toLocator(page, t);
  if (!loc || !(await loc.count().catch(() => 0))) return null;
  const b = await loc.boundingBox({ timeout: 1500 }).catch(() => null);
  return b && b.width > 0 && b.height > 0 ? b : null;
}

/** Scroll the first target to the middle of the screen, the way a person would look at it. */
async function bringIntoView(page, t) {
  const loc = toLocator(page, t);
  if (!loc) return;
  await loc
    .evaluate((el) => {
      const r = el.getBoundingClientRect();
      const fixed = (() => {
        for (let n = el; n && n !== document.body; n = n.parentElement) if (['fixed', 'sticky'].includes(getComputedStyle(n).position)) return true;
        return false;
      })();
      if (!fixed && (r.top < 60 || r.bottom > innerHeight - 20)) el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    }, null, { timeout: 1500 })
    .catch(() => {});
  await page.waitForTimeout(250);
  // Themes that animate or re-render on scroll: draw only when the element stands still.
  let last = null;
  for (let i = 0; i < 8; i++) {
    const b = await loc.boundingBox({ timeout: 1500 }).catch(() => null);
    if (b && last && Math.abs(b.x - last.x) < 1 && Math.abs(b.y - last.y) < 1) break;
    last = b;
    await page.waitForTimeout(150);
  }
}

/** Draw the marks as a fixed overlay on top of the page. Returns false when nothing was drawn. */
async function drawOverlay(page, boxes) {
  return page
    .evaluate(({ boxes, colors }) => {
      document.getElementById('__qa_marks')?.remove();
      const root = document.createElement('div');
      root.id = '__qa_marks';
      Object.assign(root.style, { position: 'fixed', inset: '0', zIndex: '2147483647', pointerEvents: 'none' });
      document.documentElement.appendChild(root);
      const placed = [];
      const hits = (r) => placed.some((p) => r.left < p.right + 4 && r.right > p.left - 4 && r.top < p.bottom + 4 && r.bottom > p.top - 4);
      boxes.forEach((b, i) => {
        const c = colors[i % colors.length];
        const pad = 4;
        const box = document.createElement('div');
        Object.assign(box.style, {
          position: 'fixed', left: `${b.x - pad}px`, top: `${b.y - pad}px`, width: `${b.width + pad * 2}px`, height: `${b.height + pad * 2}px`,
          border: `3px solid ${c}`, borderRadius: '8px', boxSizing: 'border-box',
          // The first mark is a spotlight: the rest of the screen is dimmed a little.
          boxShadow: i === 0 ? `0 0 0 3px rgba(255,255,255,.9), 0 0 0 100vmax rgba(20,16,40,.12)` : '0 0 0 3px rgba(255,255,255,.9)',
        });
        root.appendChild(box);
        if (b.label) {
          const tag = document.createElement('div');
          tag.textContent = `${i + 1}  ${b.label}`;
          Object.assign(tag.style, {
            position: 'fixed', left: '0px', top: '0px',
            background: c, color: '#fff', font: '800 13px/1.2 system-ui, -apple-system, Segoe UI, Roboto, sans-serif',
            padding: '6px 10px', borderRadius: '999px', whiteSpace: 'nowrap', maxWidth: '260px', overflow: 'hidden', textOverflow: 'ellipsis',
            boxShadow: '0 4px 12px rgba(0,0,0,.3)', letterSpacing: '.2px',
          });
          root.appendChild(tag);
          // Place the label where it does not cover another label: above, below, then to the right.
          const w = tag.offsetWidth;
          const h = tag.offsetHeight;
          const x0 = Math.max(4, Math.min(b.x - pad, innerWidth - w - 4));
          const spots = [
            [x0, b.y - pad - h - 4], [x0, b.y + b.height + pad + 4],
            [Math.min(innerWidth - w - 4, b.x + b.width + pad + 6), b.y], [Math.max(4, b.x - pad - w - 6), b.y],
          ].filter(([, y]) => y > 2 && y + h < innerHeight - 2);
          let [x, y] = spots.find(([sx, sy]) => !hits({ left: sx, top: sy, right: sx + w, bottom: sy + h })) || spots[0] || [x0, Math.max(2, b.y)];
          while (hits({ left: x, top: y, right: x + w, bottom: y + h }) && y + h < innerHeight - h) y += h + 4;
          tag.style.left = `${x}px`;
          tag.style.top = `${y}px`;
          placed.push({ left: x, top: y, right: x + w, bottom: y + h });
        }
      });
      return true;
    }, { boxes, colors: COLORS })
    .catch(() => false);
}

async function clearOverlay(page) {
  await page.evaluate(() => document.getElementById('__qa_marks')?.remove()).catch(() => {});
}

/** One image: the marked screen on the left, the close-up on the right. */
async function compose(page, full, close, { title, device }) {
  const browser = page.context().browser?.();
  if (!browser) return null;
  const vp = page.viewportSize() || { width: 1280, height: 800 };
  const leftH = vp.width < 900 ? 720 : 600;
  const leftW = Math.round((vp.width / vp.height) * leftH);
  // Fixed width so the title never widens the page; the close-up gets the rest.
  const W = Math.max(900, leftW + (close ? 460 : 0) + 72);
  const rightW = close ? W - leftW - 72 : 0;
  const H = leftH + 110;
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, javaScriptEnabled: false });
  try {
    const p = await ctx.newPage();
    const b64 = (buf) => `data:image/png;base64,${buf.toString('base64')}`;
    const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
    await p.setContent(`<!doctype html><html><body style="margin:0;width:${W}px;overflow:hidden;background:#F4F1FB;font:600 14px/1.3 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#2A2250">
      <div style="padding:16px 24px 10px;display:flex;align-items:center;gap:10px">
        <span style="background:${RED};color:#fff;border-radius:999px;padding:4px 10px;font-weight:800;font-size:12px">LOOK HERE</span>
        <span style="font-weight:800;font-size:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;flex:1">${esc(title || '')}</span>
        <span style="margin-left:auto;color:#6B6585;font-size:12px;white-space:nowrap">${esc(device)}</span></div>
      <div style="display:flex;gap:24px;padding:0 24px;align-items:flex-start">
        <figure style="margin:0"><img src="${b64(full)}" style="display:block;width:${leftW}px;height:${leftH}px;border-radius:12px;box-shadow:0 6px 20px rgba(42,34,80,.18)">
          <figcaption style="margin-top:6px;color:#6B6585;font-size:12px">What the shopper sees</figcaption></figure>
        ${close ? `<figure style="margin:0"><img src="${b64(close.buf)}" style="display:block;width:${Math.min(rightW, close.w * 3)}px;max-height:${leftH}px;object-fit:contain;border-radius:12px;border:3px solid ${RED};box-shadow:0 6px 20px rgba(42,34,80,.18);background:#fff">
          <figcaption style="margin-top:6px;color:#6B6585;font-size:12px">Close-up</figcaption></figure>` : ''}
      </div></body></html>`);
    const h = await p.evaluate(() => document.body.scrollHeight);
    return await p.screenshot({ clip: { x: 0, y: 0, width: W, height: Math.min(Math.max(h + 16, 200), H + 400) } });
  } finally {
    await ctx.close().catch(() => {});
  }
}

/**
 * Screenshot with the broken part marked. Returns the run-relative path for findings.
 * @param marks [{ target, label }]
 * @param opts.title one-line bug title shown on the image
 */
export async function markedShot(page, qa, name, marks = [], opts = {}) {
  const { rel, abs } = fileFor(qa, name);
  try {
    const list = (marks || []).filter((m) => m && m.target);
    if (!list.length) {
      await plain(page, abs);
      return rel;
    }
    await bringIntoView(page, list[0].target);
    const boxes = [];
    for (const m of list.slice(0, 3)) {
      const r = await rectOf(page, m.target);
      if (r) boxes.push({ x: r.x, y: r.y, width: r.width, height: r.height, label: m.label || '' });
    }
    if (!boxes.length) {
      await plain(page, abs);
      return rel;
    }
    const vp = page.viewportSize() || { width: 1280, height: 800 };
    // Close-up around the first mark (before the spotlight dims the page).
    const f = boxes[0];
    const padX = Math.max(40, f.width * 0.5);
    const padY = Math.max(40, f.height * 0.8);
    const x = Math.max(0, f.x - padX);
    const y = Math.max(0, f.y - padY);
    const clip = { x, y, width: Math.min(vp.width - x, f.width + padX * 2), height: Math.min(vp.height - y, f.height + padY * 2) };
    const drawn = await drawOverlay(page, boxes);
    const full = await page.screenshot({ fullPage: false }).catch(() => null);
    let close = null;
    if (drawn && clip.width > 20 && clip.height > 20 && (clip.width < vp.width * 0.85 || clip.height < vp.height * 0.85)) {
      await page.evaluate(() => {
        const root = document.getElementById('__qa_marks');
        if (root?.firstChild) root.firstChild.style.boxShadow = '0 0 0 3px rgba(255,255,255,.9)';
      }).catch(() => {});
      const buf = await page.screenshot({ clip }).catch(() => null);
      close = buf && { buf, w: clip.width };
    }
    await clearOverlay(page);
    if (!full) {
      await plain(page, abs);
      return rel;
    }
    const composed = await compose(page, full, close, { title: opts.title || boxes.map((b) => b.label).filter(Boolean).join(' · '), device: `${qa.device} ${vp.width}px · ${qa.browser}` }).catch(() => null);
    fs.writeFileSync(abs, composed || full);
    return rel;
  } catch {
    await clearOverlay(page);
    await plain(page, abs);
    return rel;
  }
}
