// Captures a page for design comparison: full-page PNG at an exact CSS width (scale 1),
// plus layout data read from the DOM: top-level sections, text styles, and media rects
// (images/video are masked from the pixel diff: real store content never matches placeholders).
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { storefrontUrl } from '../lib/config.js';
import { authStatePath } from '../lib/state.js';
import { blockWrites } from '../lib/write-block.js';

const STABILISE = '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important;scroll-behavior:auto!important}#preview-bar-iframe,#PBarNextFrameWrapper,#shopify-pc__banner,.shopify-pc__banner__dialog{display:none!important}';
const MAX_HEIGHT = 16000;
const VIEW_HEIGHT = 900; // the same screen height for design and store

/** Runs in the design's iframe: vh sizes become px, so the frame can be made as tall as its content. */
function freezeVh(viewHeight) {
  const px = (v) => v.replace(/(\d*\.?\d+)[sdl]?vh\b/g, (_, n) => `${(Number(n) * viewHeight) / 100}px`);
  const fix = (style) => {
    for (const p of [...style]) {
      const v = style.getPropertyValue(p);
      if (/\d[sdl]?vh\b/.test(v)) style.setProperty(p, px(v), style.getPropertyPriority(p));
    }
  };
  const walk = (rules) => {
    for (const r of rules) {
      if (r.style) fix(r.style);
      if (r.cssRules) walk(r.cssRules);
    }
  };
  for (const s of document.styleSheets) {
    try {
      walk(s.cssRules);
    } catch {
      /* a stylesheet of another site cannot be read */
    }
  }
  for (const el of document.querySelectorAll('[style*="vh"]')) fix(el.style);
}

/** Runs in the page. `sectionSelector` null = generic HTML design: top-level blocks. */
export function extractLayout(sectionSelector) {
  const sx = window.scrollX;
  const sy = window.scrollY;
  const box = (r) => ({ x: Math.round(r.left + sx), y: Math.round(r.top + sy), w: Math.round(r.width), h: Math.round(r.height) });
  const visible = (el) => {
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.05 && r.width > 2 && r.height > 2;
  };
  const selector = (el) => {
    const parts = [];
    for (let e = el, i = 0; e && e.nodeType === 1 && e !== document.body && i < 4; e = e.parentElement, i++) {
      let p = e.tagName.toLowerCase();
      if (e.id && !/^\d/.test(e.id)) {
        parts.unshift(`${p}#${CSS.escape(e.id)}`);
        break;
      }
      const cls = [...e.classList].filter((c) => !/^(js-|is-|active|animate)/.test(c)).slice(0, 2);
      if (cls.length) p += '.' + cls.map((c) => CSS.escape(c)).join('.');
      parts.unshift(p);
    }
    return parts.join(' > ');
  };

  let secEls = sectionSelector ? [...document.querySelectorAll(sectionSelector)].filter((el) => !el.parentElement?.closest(sectionSelector)) : [];
  if (!secEls.length) {
    let root = document.body;
    while (root.children.length === 1 && root.firstElementChild.children.length) root = root.firstElementChild;
    secEls = [...root.children];
    // A single <main> among header/footer: use its children as sections.
    const main = secEls.find((e) => e.tagName === 'MAIN');
    if (main && main.children.length > 1) secEls = secEls.flatMap((e) => (e === main ? [...main.children] : [e]));
  }
  const sections = secEls
    .filter((el) => visible(el) && el.getBoundingClientRect().height > 8)
    .map((el) => {
      const label = el.id || el.getAttribute('aria-label') || el.querySelector('h1,h2,h3')?.textContent || el.getAttribute('class') || el.tagName.toLowerCase();
      return { name: String(label).replace(/^shopify-section-(template--\d+__|sections--\d+__)?/, '').replace(/\s+/g, ' ').trim().slice(0, 60), ...box(el.getBoundingClientRect()) };
    });

  const texts = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
  for (let el = walker.nextNode(); el && texts.length < 1500; el = walker.nextNode()) {
    if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'TEMPLATE'].includes(el.tagName)) continue;
    const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' ').replace(/\s+/g, ' ').trim();
    if (own.length < 2 || !visible(el)) continue;
    const range = document.createRange();
    range.selectNodeContents(el);
    const r = range.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    const cs = getComputedStyle(el);
    texts.push({
      text: own.slice(0, 120),
      fontFamily: cs.fontFamily.split(',')[0].replace(/["']/g, '').trim(),
      fontSize: parseFloat(cs.fontSize),
      fontWeight: Number(cs.fontWeight) || cs.fontWeight,
      lineHeight: cs.lineHeight === 'normal' ? null : parseFloat(cs.lineHeight),
      letterSpacing: cs.letterSpacing === 'normal' ? 0 : parseFloat(cs.letterSpacing),
      color: cs.color,
      textTransform: cs.textTransform,
      selector: selector(el),
      ...box(r),
    });
  }

  const media = [...document.querySelectorAll('img, picture, video, iframe, canvas, [style*="background-image"]')]
    .filter((el) => visible(el))
    .map((el) => box(el.getBoundingClientRect()))
    .filter((b) => b.w * b.h > 400);

  return { width: document.documentElement.clientWidth, height: Math.min(document.documentElement.scrollHeight, 16000), sections, texts, media };
}

async function settle(page) {
  await page.addStyleTag({ content: STABILISE }).catch(() => {});
  await page.evaluate(async () => {
    const h = () => document.documentElement.scrollHeight;
    for (let y = 0; y < Math.min(h(), 16000); y += 500) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 100));
    }
    window.scrollTo(0, 0);
    await document.fonts?.ready;
  });
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
  await page.waitForTimeout(500);
}

function contextOptions(width) {
  const mobile = width < 768;
  return { viewport: { width, height: 900 }, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile };
}

/** Storefront page of the theme under test (preview_theme_id), at the design's width. */
export async function captureStore(cfg, { pagePath, width, outFile, runDir, template }) {
  const browser = await chromium.launch();
  try {
    const state = authStatePath(cfg.slug);
    const ctx = await browser.newContext({ ...contextOptions(width), baseURL: `https://${cfg.domain}`, serviceWorkers: 'block', ...(fs.existsSync(state) ? { storageState: state } : {}) });
    await blockWrites(ctx, cfg, { runDir, source: 'design-capture' });
    const page = await ctx.newPage();
    const res = await page.goto(storefrontUrl(cfg, pagePath), { waitUntil: 'domcontentloaded', timeout: 60_000 });
    if (res && res.status() >= 400 && !(res.status() === 404 && template === 'not_found')) throw new Error(`${pagePath} returned HTTP ${res.status()}`);
    if (/\/password\/?$/.test(new URL(page.url()).pathname)) throw new Error(`${pagePath} opened the store's password page`);
    await settle(page);
    const layout = await page.evaluate(extractLayout, '.shopify-section');
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    await page.screenshot({ path: outFile, fullPage: true, animations: 'disabled', caret: 'hide' });
    return { ...layout, png: outFile, url: page.url() };
  } finally {
    await browser.close();
  }
}

/**
 * Public HTML design (Claude artifact, ChatGPT canvas, prototype URL), rendered at `width`.
 * Share pages render the design inside an iframe: the largest iframe is sized to the target
 * width and its full content height, pinned at 0,0, and captured.
 */
export async function captureHtmlDesign(url, { width, outFile }) {
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ ...contextOptions(width), viewport: { width: Math.max(width, 1280), height: 1000 } });
    const page = await ctx.newPage();
    const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    if (res && res.status() >= 400) throw new Error(`${url} returned HTTP ${res.status()}: the design link is wrong or no longer shared`);
    await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => {});
    await page.waitForTimeout(2500);
    const title = await page.title();
    if (/just a moment|attention required|log in|sign in/i.test(title)) throw new Error(`${url} is not publicly viewable by an automated browser ("${title}"). Share it publicly, or export the design as an HTML page.`);

    let target = page.mainFrame();
    let iframe = null;
    let best = 0;
    // Pin an iframe only when it IS the design (Claude/ChatGPT viewers): it must cover at least half
    // the viewport. Small iframes (chat widgets, captchas, pixels) on a normal page are ignored.
    const vp = page.viewportSize();
    const minArea = vp.width * vp.height * 0.5;
    for (const el of await page.$$('iframe')) {
      const b = await el.boundingBox();
      const f = await el.contentFrame();
      if (b && f && b.width * b.height >= minArea && b.width * b.height > best) {
        best = b.width * b.height;
        iframe = el;
        target = f;
      }
    }
    if (iframe) {
      await page.setViewportSize({ width, height: VIEW_HEIGHT });
      const pin = async (h) =>
        iframe.evaluate((el, [w, hh]) => {
          el.style.cssText = `position:fixed!important;left:0!important;top:0!important;width:${w}px!important;height:${hh}px!important;max-width:none!important;max-height:none!important;z-index:2147483647!important;border:0!important;transform:none!important;background:#fff`;
          document.documentElement.style.overflow = 'hidden';
        }, [width, h]);
      await pin(VIEW_HEIGHT);
      await target.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
      await settle(target);
      await target.evaluate(freezeVh, VIEW_HEIGHT);
      let h = await target.evaluate(() => document.documentElement.scrollHeight);
      h = Math.min(h, MAX_HEIGHT);
      await pin(h);
      await page.setViewportSize({ width, height: h });
      await page.waitForTimeout(800);
      const layout = await target.evaluate(extractLayout, null);
      fs.mkdirSync(path.dirname(outFile), { recursive: true });
      await page.screenshot({ path: outFile, clip: { x: 0, y: 0, width, height: h } });
      return { ...layout, width, height: h, png: outFile, title };
    }
    await page.setViewportSize({ width, height: 900 });
    await settle(page);
    const layout = await page.evaluate(extractLayout, null);
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    await page.screenshot({ path: outFile, fullPage: true });
    return { ...layout, png: outFile, title };
  } finally {
    await browser.close();
  }
}
