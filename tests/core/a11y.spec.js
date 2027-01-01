// QA-CHECKLIST.md §14 Accessibility (WCAG 2.2 AA) + §13 tap targets.
import fs from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { test, expect, gotoTemplate, snap } from '../support/fixtures.js';

const TEMPLATES = ['home', 'collection', 'product', 'cart', 'search', 'blog_article', 'page'];
const IMPACT = { critical: 'high', serious: 'high', moderate: 'medium', minor: 'low' };
// WCAG level A rules = High per CLAUDE.md; AA = Medium
const LEVEL_A = /wcag2a$|wcag21a$|wcag22a$/;

for (const key of TEMPLATES) {
  test(`a11y: axe ${key}`, { tag: ['@a11y'] }, async ({ page, qa }) => {
    test.skip(qa.device !== 'mobile' && !qa.isPrimary, 'mobile + largest device only');
    const { path: p } = await gotoTemplate(page, qa, key);
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .exclude(qa.sel('preview_bar'))
      .analyze();

    const dir = path.join(qa.runDir, 'raw', 'axe');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${key}-${qa.device}-${qa.browser}.json`), JSON.stringify(results.violations, null, 2));

    for (const v of results.violations) {
      const levelA = v.tags.some((t) => LEVEL_A.test(t));
      // Level A = High whatever axe's impact says; AA follows the impact mapping.
      const sev = levelA ? 'high' : IMPACT[v.impact] || 'medium';
      const targets = v.nodes.slice(0, 5).map((n) => n.target.join(' '));
      const thirdParty = v.nodes.every((n) => /shopify-app|app-block|jdgm|okendo|klaviyo|yotpo|loox|rebuy|privy|shopify-pc__|#shopify-section-.*__app/i.test(n.html + n.target.join(' ')));
      qa.record({
        check: `axe-${v.id}`, area: 'a11y', severity: sev, category: thirdParty ? 'app' : 'bug',
        title: `${v.help} (${v.nodes.length} element${v.nodes.length > 1 ? 's' : ''})`, page: p,
        evidence: targets.join('\n') + '\n' + (v.nodes[0]?.failureSummary || '').slice(0, 300),
        wcag: v.tags.filter((t) => /^wcag\d/.test(t)).join(', '), fix: v.helpUrl,
        safe_fix: ['image-alt', 'button-name', 'link-name', 'color-contrast', 'label'].includes(v.id),
        // Mark up to 3 of the failing elements (top-level document only; iframes/shadow DOM have multi-part targets).
        screenshot: await snap(page, qa, `axe-${v.id}-${key}`, v.nodes.filter((n) => n.target.length === 1).slice(0, 3).map((n, i) => ({ target: String(n.target[0]), label: i ? '' : v.help.slice(0, 40) })), { title: v.help }),
      });
    }
    const blocking = results.violations.filter((v) => ['critical', 'serious'].includes(v.impact));
    expect.soft(blocking.map((v) => v.id), 'axe serious/critical violations').toEqual([]);

    // One h1, lang attribute, landmarks
    const doc = await page.evaluate(() => ({
      h1: document.querySelectorAll('h1').length,
      lang: document.documentElement.getAttribute('lang'),
      main: !!document.querySelector('main, [role="main"]'),
      skip: !!document.querySelector('a[href^="#Main"], a[href="#main"], a.skip-to-content-link, a[class*="skip"]'),
    }));
    if (doc.h1 !== 1) qa.record({ check: 'A-h1-count', area: 'a11y', severity: 'medium', category: doc.h1 === 0 ? 'bug' : 'needs-human', title: `Page has ${doc.h1} <h1> elements (expected 1)`, page: p, wcag: '1.3.1' });
    if (!doc.lang) qa.record({ check: 'A-lang', area: 'a11y', severity: 'high', category: 'bug', title: '<html> has no lang attribute', page: p, wcag: '3.1.1' });
    if (!doc.main) qa.record({ check: 'A-main-landmark', area: 'a11y', severity: 'medium', category: 'bug', title: 'No <main> landmark', page: p, wcag: '1.3.1' });
    if (!doc.skip && key === 'home') qa.record({ check: 'A-skip-link', area: 'a11y', severity: 'medium', category: 'bug', title: 'No skip-to-content link', page: p, wcag: '2.4.1' });
  });
}

test('a11y: keyboard focus visible and not lost', { tag: ['@a11y'] }, async ({ page, qa }) => {
  test.skip(!qa.isPrimary, 'largest selected device only (desktop if selected)');
  for (const key of ['home', 'product'].filter(qa.wants)) {
    const { path: p } = await gotoTemplate(page, qa, key);
    // Start tabbing from the top of the document. A click at (1,1) could hit a link.
    await page.evaluate(() => {
      const b = document.body;
      const had = b.hasAttribute('tabindex');
      if (!had) b.setAttribute('tabindex', '-1');
      b.focus();
      if (!had) b.removeAttribute('tabindex');
    });
    const noFocusStyle = [];
    let lostFocus = 0;
    for (let i = 0; i < 25; i++) {
      await page.keyboard.press('Tab');
      const info = await page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return { lost: true };
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        const visibleStyle = (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) || (cs.boxShadow && cs.boxShadow !== 'none') || cs.textDecorationLine.includes('underline');
        return { lost: false, visibleStyle, offscreen: r.width === 0 || r.height === 0 || r.bottom < 0, desc: el.tagName.toLowerCase() + (el.id ? `#${el.id}` : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/)[0] : '') };
      });
      if (info.lost) lostFocus++;
      else if (!info.visibleStyle && !info.offscreen) noFocusStyle.push(info.desc);
    }
    if (noFocusStyle.length) qa.record({ check: 'A-focus-visible', area: 'a11y', severity: 'medium', category: 'needs-human', title: `${noFocusStyle.length} focused element(s) without a visible focus style`, page: p, evidence: [...new Set(noFocusStyle)].slice(0, 8).join(', '), wcag: '2.4.7', screenshot: await snap(page, qa, `focus-${key}`) });
    if (lostFocus > 3) qa.record({ check: 'A-focus-lost', area: 'a11y', severity: 'medium', category: 'needs-human', title: 'Keyboard focus returns to <body> while tabbing', page: p, wcag: '2.4.3' });
  }
});

test('a11y: tap targets ≥ 24×24 on mobile', { tag: ['@a11y', '@ux'] }, async ({ page, qa }) => {
  test.skip(qa.device !== 'mobile', 'mobile only');
  for (const key of ['home', 'product', 'cart'].filter(qa.wants)) {
    const { path: p } = await gotoTemplate(page, qa, key);
    const small = await page.evaluate(() => {
      const out = [];
      for (const el of document.querySelectorAll('a[href], button, input:not([type=hidden]), select, summary, [role=button]')) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0 || getComputedStyle(el).visibility === 'hidden') continue;
        // WCAG 2.5.8 exception: inline links inside a sentence
        if (el.tagName === 'A' && getComputedStyle(el).display === 'inline' && el.parentElement && /P|LI|SPAN/.test(el.parentElement.tagName)) continue;
        if ((r.width < 24 || r.height < 24) && out.length < 3) el.setAttribute('data-qa-small', String(out.length));
        if (r.width < 24 || r.height < 24) out.push(`${el.tagName.toLowerCase()}${el.getAttribute('aria-label') ? `[${el.getAttribute('aria-label').slice(0, 20)}]` : ''} ${Math.round(r.width)}×${Math.round(r.height)}`);
      }
      return out;
    });
    if (small.length) qa.record({ check: 'A-target-size', area: 'a11y', severity: 'medium', category: 'bug', title: `${small.length} tap target(s) smaller than 24×24px`, page: p, evidence: small.slice(0, 10).join('\n'), wcag: '2.5.8', screenshot: await snap(page, qa, `small-targets-${key}`, [0, 1, 2].map((i) => ({ target: `[data-qa-small="${i}"]`, label: i ? '' : 'Too small to tap' }))) });
  }
});
