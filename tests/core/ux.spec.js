// QA-CHECKLIST.md §13 UX (automatable parts) + §16 analytics duplicates.
// Claude's UX review (PROMPTS.md #3) covers CTA clarity, trust info and flow judgement.
import { test, gotoTemplate, snap, clearCookiesKeepAuth } from '../support/fixtures.js';

test('ux: no intrusive pop-up on first mobile load', { tag: ['@ux'] }, async ({ page, qa }) => {
  test.skip(qa.device !== 'mobile', 'mobile only');
  // First visit, but keep the storefront password session (else every page is /password).
  await clearCookiesKeepAuth(page.context());
  const { path: p } = await gotoTemplate(page, qa, 'home');
  await page.waitForTimeout(6000);
  const cover = await page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let best = null;
    for (const el of document.querySelectorAll('body *')) {
      const cs = getComputedStyle(el);
      if (!['fixed', 'sticky'].includes(cs.position) || cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) continue;
      const r = el.getBoundingClientRect();
      const area = (Math.min(r.right, vw) - Math.max(r.left, 0)) * (Math.min(r.bottom, vh) - Math.max(r.top, 0));
      const share = area / (vw * vh);
      if (share > 0.3 && (!best || share > best.share)) best = { el, share, desc: el.tagName.toLowerCase() + (el.id ? `#${el.id}` : '') + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/)[0] : '') };
    }
    if (best) best.el.setAttribute('data-qa-popup', '1');
    return best && { share: best.share, desc: best.desc };
  });
  if (cover && !/header|menu-drawer|cookie|consent|shopify-pc/i.test(cover.desc)) {
    qa.record({ check: 'U-intrusive-popup', area: 'ux', severity: 'medium', category: 'app', title: `Pop-up covers ${Math.round(cover.share * 100)}% of the mobile screen on first load`, page: p, evidence: cover.desc, fix: 'Delay the pop-up (exit intent / scroll) or make it a small banner on mobile. Name the app.', screenshot: await snap(page, qa, 'popup', [{ target: '[data-qa-popup="1"]', label: `Covers ${Math.round(cover.share * 100)}% of the screen` }]) });
  }
});

test('ux: main CTA visible above the fold on product', { tag: ['@ux'] }, async ({ page, qa }) => {
  test.skip(qa.device !== 'mobile' && !qa.isPrimary, 'mobile + largest device only');
  const { path: p } = await gotoTemplate(page, qa, 'product');
  const btn = page.locator(qa.sel('add_to_cart')).first();
  if (!(await btn.count())) return;
  const box = await btn.boundingBox();
  const vh = page.viewportSize().height;
  if (box && box.y > vh * 1.6) qa.record({ check: 'U-atc-fold', area: 'ux', severity: 'low', category: 'needs-human', title: `Add to cart is ${Math.round(box.y)}px down (viewport ${vh}px)`, page: p, fix: 'Consider moving price/ATC up or a sticky add-to-cart on mobile.', screenshot: await snap(page, qa, 'atc-fold', [{ target: btn, label: 'Add to cart is down here' }]) });
});

test('analytics: page_view fires once per tracker', { tag: ['@ux', '@security'] }, async ({ page, qa, monitor }) => {
  test.skip(!qa.isPrimary, 'largest selected device only (desktop if selected)');
  const TRACKERS = {
    ga4: /google-analytics\.com\/g\/collect.*[?&]en=page_view/,
    meta: /facebook\.com\/tr\/?\?.*ev=PageView/,
    tiktok: /analytics\.tiktok\.com\/api\/v2\/pixel.*Pageview/i,
    pinterest: /ct\.pinterest\.com\/v3\/.*event=pagevisit/i,
  };
  const { path: p } = await gotoTemplate(page, qa, 'product');
  await page.waitForTimeout(5000);
  for (const [name, re] of Object.entries(TRACKERS)) {
    const hits = monitor.requests.filter((r) => re.test(r.url));
    const ids = new Set(hits.map((r) => (r.url.match(/[?&](tid|id)=([^&]+)/) || [])[2]));
    if (hits.length > ids.size) qa.record({ check: 'U-duplicate-pageview', area: 'ux', severity: 'medium', category: 'app', title: `${name} page_view fired ${hits.length}× for ${ids.size} id(s) (duplicate tracking)`, page: p, evidence: [...ids].join(', '), fix: 'Remove the duplicate install (theme code vs app/web pixel).' });
  }
});
