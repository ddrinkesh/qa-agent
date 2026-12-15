// QA-CHECKLIST.md §2 Home.
import { test, expect, gotoTemplate, snap } from '../support/fixtures.js';

test('home: hero not lazy, videos muted, sliders usable', { tag: ['@functional', '@speed'] }, async ({ page, qa }) => {
  test.skip(qa.device !== 'mobile' && !qa.isPrimary, 'mobile + largest device only');
  await gotoTemplate(page, qa, 'home');

  const hero = await page.evaluate(() => {
    const vh = window.innerHeight;
    const imgs = [...document.querySelectorAll('main img, #MainContent img')].filter((i) => {
      const r = i.getBoundingClientRect();
      return r.top < vh && r.width * r.height > 40_000;
    });
    return imgs.slice(0, 3).map((i) => ({ src: (i.currentSrc || i.src).slice(0, 200), loading: i.getAttribute('loading'), fetchpriority: i.getAttribute('fetchpriority'), w: i.width, h: i.height }));
  });
  for (const h of hero) {
    if (h.loading === 'lazy') {
      qa.record({ check: 'H-hero-lazy', area: 'speed', severity: 'high', category: 'bug', title: 'Above-the-fold hero image is lazy-loaded (slows LCP)', page: '/', evidence: h.src, fix: "image_tag: loading: 'eager', fetchpriority: 'high' for the first section image (PAGE-SPEED.md §3).", safe_fix: true });
    }
  }

  const videos = await page.$$eval('video[autoplay]', (vs) => vs.map((v) => ({ muted: v.muted, src: (v.currentSrc || '').slice(0, 150) })));
  for (const v of videos) {
    expect.soft(v.muted, 'autoplay video must be muted').toBe(true);
    if (!v.muted) qa.record({ check: 'H-video-sound', area: 'ux', severity: 'high', category: 'bug', title: 'Video autoplays with sound', page: '/', evidence: v.src, wcag: '1.4.2' });
  }

  // Slider controls must be reachable and named
  const controls = await page.$$eval(
    'main [class*="slider"] button, main [class*="swiper"] [class*="button"], main [class*="carousel"] button, main slideshow-component button',
    (bs) =>
      bs
        .filter((b) => b.offsetParent !== null)
        .map((b) => ({ name: (b.getAttribute('aria-label') || b.textContent || '').trim(), tag: b.tagName.toLowerCase(), tabindex: b.getAttribute('tabindex') }))
        .slice(0, 20),
  );
  const unnamed = controls.filter((c) => !c.name);
  const unfocusable = controls.filter((c) => c.tag !== 'button' && c.tabindex === null);
  if (unnamed.length) qa.record({ check: 'H-slider-names', area: 'a11y', severity: 'medium', category: 'bug', title: `${unnamed.length} slider control(s) without accessible name`, page: '/', wcag: '4.1.2', safe_fix: true });
  if (unfocusable.length) qa.record({ check: 'H-slider-keyboard', area: 'a11y', severity: 'high', category: 'bug', title: `${unfocusable.length} slider control(s) not keyboard focusable`, page: '/', wcag: '2.1.1', screenshot: await snap(page, qa, 'slider') });

  // Featured product / collection links resolve
  const links = await page.$$eval('main a[href*="/products/"], main a[href*="/collections/"]', (as) => [...new Set(as.map((a) => a.getAttribute('href')))].slice(0, 15));
  for (const href of links) {
    const r = await page.request.get(href.split('#')[0], { maxRedirects: 5 }).catch(() => null);
    if (!r || r.status() >= 400) qa.record({ check: 'H-featured-link', area: 'functional', severity: 'medium', category: 'content', title: `Home link returns ${r?.status() ?? 'no response'}`, page: '/', evidence: href });
  }
});
