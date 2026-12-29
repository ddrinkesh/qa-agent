// Pixel diff of design vs store, region by region, done in Chromium's canvas
// (no extra image library). Per-pixel colour distance in YIQ space, same idea as
// pixelmatch: threshold 0.1 of the max distance. Media rects (images, video, iframes)
// are excluded from the count and shown hatched.
import fs from 'node:fs';
import { chromium } from '@playwright/test';

const dataUrl = (file) => `data:image/png;base64,${fs.readFileSync(file).toString('base64')}`;

function pageScript() {
  window.__load = (src) =>
    new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error('image load failed'));
      i.src = src;
    });
  window.__diff = async ({ design, store, designScale, pairs, threshold, maxCompositeWidth }) => {
    const dImg = await window.__load(design);
    const sImg = await window.__load(store);
    const out = [];
    const yiq = (r, g, b) => [r * 0.29889531 + g * 0.58662247 + b * 0.11448223, r * 0.59597799 - g * 0.2741761 - b * 0.32180189, r * 0.21147017 - g * 0.52261711 + b * 0.31114694];
    const limit = 35215 * threshold * threshold; // pixelmatch scale: threshold 0.1 → 352
    for (const p of pairs) {
      const w = Math.max(1, Math.min(p.d.w, p.s.w));
      const h = Math.max(1, Math.min(p.d.h, p.s.h, 12000));
      const mk = () => {
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        return c;
      };
      const dc = mk();
      const sc = mk();
      const xc = mk();
      const dctx = dc.getContext('2d', { willReadFrequently: true });
      const sctx = sc.getContext('2d', { willReadFrequently: true });
      const xctx = xc.getContext('2d');
      dctx.fillStyle = sctx.fillStyle = '#fff';
      dctx.fillRect(0, 0, w, h);
      sctx.fillRect(0, 0, w, h);
      dctx.drawImage(dImg, p.d.x * designScale, p.d.y * designScale, w * designScale, h * designScale, 0, 0, w, h);
      sctx.drawImage(sImg, p.s.x, p.s.y, w, h, 0, 0, w, h);
      const D = dctx.getImageData(0, 0, w, h).data;
      const S = sctx.getImageData(0, 0, w, h).data;
      const X = xctx.createImageData(w, h);
      const mask = new Uint8Array(w * h);
      for (const m of p.masks || []) {
        const x0 = Math.max(0, m.x - p.s.x), y0 = Math.max(0, m.y - p.s.y);
        const x1 = Math.min(w, m.x - p.s.x + m.w), y1 = Math.min(h, m.y - p.s.y + m.h);
        for (let y = y0; y < y1; y++) mask.fill(1, y * w + x0, y * w + Math.max(x0, x1));
      }
      let bad = 0;
      let counted = 0;
      for (let i = 0, px = 0; i < D.length; i += 4, px++) {
        const g = 255 - (255 - (S[i] * 0.3 + S[i + 1] * 0.59 + S[i + 2] * 0.11)) * 0.25;
        if (mask[px]) {
          const stripe = ((px % w) + Math.floor(px / w)) % 12 < 2;
          X.data[i] = stripe ? 120 : 210; X.data[i + 1] = stripe ? 170 : 225; X.data[i + 2] = 255; X.data[i + 3] = 255;
          continue;
        }
        counted++;
        const [y1, i1, q1] = yiq(D[i], D[i + 1], D[i + 2]);
        const [y2, i2, q2] = yiq(S[i], S[i + 1], S[i + 2]);
        const delta = 0.5053 * (y1 - y2) ** 2 + 0.299 * (i1 - i2) ** 2 + 0.1957 * (q1 - q2) ** 2;
        if (delta > limit) {
          bad++;
          X.data[i] = 235; X.data[i + 1] = 30; X.data[i + 2] = 60; X.data[i + 3] = 255;
        } else {
          X.data[i] = X.data[i + 1] = X.data[i + 2] = g; X.data[i + 3] = 255;
        }
      }
      xctx.putImageData(X, 0, 0);
      // Composite: Design | Store | Diff, scaled to fit.
      const gap = 12;
      const fullW = w * 3 + gap * 2;
      const scale = Math.min(1, maxCompositeWidth / fullW, 2400 / (h + 30));
      const head = Math.round(26 / scale);
      const cc = document.createElement('canvas');
      cc.width = Math.round(fullW * scale);
      cc.height = Math.round((h + head) * scale);
      const cx = cc.getContext('2d');
      cx.fillStyle = '#fff';
      cx.fillRect(0, 0, cc.width, cc.height);
      cx.scale(scale, scale);
      [['Design', dc], ['Store', sc], ['Diff (red = different, blue = masked media)', xc]].forEach(([label, c], k) => {
        const x = k * (w + gap);
        cx.fillStyle = '#101828';
        cx.font = `bold ${Math.round(14 / scale)}px sans-serif`;
        cx.fillText(label, x + 4, head - 8);
        cx.drawImage(c, x, head);
        cx.strokeStyle = '#d0d5dd';
        cx.strokeRect(x + 0.5, head + 0.5, w - 1, h - 1);
      });
      // ratio null = nearly all masked: not compared
      out.push({ key: p.key, ratio: counted >= w * h * 0.05 ? bad / counted : null, compared: { w, h }, composite: cc.toDataURL('image/png') });
    }
    return out;
  };
}

/**
 * @param {string} designPng  design screenshot (may be scaled vs CSS px: pass designScale)
 * @param {string} storePng   store screenshot at scale 1
 * @param {Array<{key:string,d:{x,y,w,h},s:{x,y,w,h},masks?:Array}>} pairs
 * @returns {Promise<Array<{key, ratio, compared, compositeFile}>>}
 */
export async function diffRegions({ designPng, storePng, designScale = 1, pairs, threshold = 0.1, outPrefix }) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route('**/*', (r) => r.abort());
    await page.setContent('<!DOCTYPE html><html><body></body></html>');
    await page.evaluate(pageScript);
    const res = await page.evaluate((a) => window.__diff(a), { design: dataUrl(designPng), store: dataUrl(storePng), designScale, pairs, threshold, maxCompositeWidth: 1800 });
    return res.map((r) => {
      const compositeFile = `${outPrefix}-${r.key.replace(/[^\w-]+/g, '_')}.png`;
      fs.writeFileSync(compositeFile, Buffer.from(r.composite.split(',')[1], 'base64'));
      return { key: r.key, ratio: r.ratio, compared: r.compared, compositeFile };
    });
  } finally {
    await browser.close();
  }
}

/** PNG width/height from the IHDR chunk. */
export function pngSize(file) {
  const b = fs.readFileSync(file);
  if (b.toString('ascii', 1, 4) !== 'PNG') throw new Error(`${file} is not a PNG`);
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}
