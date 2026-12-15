// QA-CHECKLIST.md §1 Global (every page) + §11 overflow. One URL per template, every device.
import { test, expect, gotoTemplate, firstVisible, snap, isThirdParty } from '../support/fixtures.js';

const TEMPLATES = ['home', 'collection', 'product', 'cart', 'search', 'blog_article', 'page', 'list_collections'];

for (const key of TEMPLATES) {
  test(`global: ${key} loads clean`, { tag: ['@functional', '@smoke'] }, async ({ page, qa, monitor }) => {
    const { res, path } = await gotoTemplate(page, qa, key);
    const status = res?.status();
    expect.soft(status, `${path} HTTP status`).toBe(200);
    if (status !== 200) {
      qa.record({ check: 'G-http-status', area: 'functional', severity: 'critical', category: 'needs-human', title: `${key} page returned HTTP ${status}`, page: path, expected: '200', actual: String(status), screenshot: await snap(page, qa, `status-${key}`) });
    }

    const body = await page.locator('body').innerText().catch(() => '');
    const liquidErr = body.match(/Liquid (syntax )?error[^\n]{0,160}/i);
    if (liquidErr) {
      qa.record({ check: 'G-liquid-error', area: 'functional', severity: 'high', category: 'bug', title: 'Liquid error text visible on page', page: path, actual: liquidErr[0], screenshot: await snap(page, qa, `liquid-${key}`) });
    }
    expect.soft(liquidErr, 'Liquid error on page').toBeNull();

    const missing = body.match(/translation missing[^\n]{0,120}/i);
    if (missing) qa.record({ check: 'G-translation-missing', area: 'functional', severity: 'medium', category: 'bug', title: '"Translation missing" text on page', page: path, actual: missing[0] });

    const placeholder = body.match(/lorem ipsum|example product|your (headline|text) here|add a description/i);
    if (placeholder) qa.record({ check: 'G-placeholder-text', area: 'design', severity: 'medium', category: 'content', title: `Placeholder text "${placeholder[0]}"`, page: path, actual: placeholder[0] });

    // Console errors, split theme vs third-party
    for (const e of monitor.pageErrors) {
      qa.record({ check: 'G-js-exception', area: 'functional', severity: 'high', category: 'needs-human', title: `Uncaught JS error: ${e.text.slice(0, 100)}`, page: path, evidence: e.stack || e.text });
    }
    for (const e of monitor.consoleErrors) {
      const third = e.url && isThirdParty(e.url, qa.cfg);
      qa.record({ check: 'G-console-error', area: 'functional', severity: 'medium', category: third ? 'app' : 'needs-human', title: `Console error${third ? ` from ${new URL(e.url).hostname}` : ''}: ${e.text.slice(0, 90)}`, page: path, evidence: `${e.url || ''} ${e.text}` });
    }
    for (const r of monitor.failedResponses) {
      const third = isThirdParty(r.url, qa.cfg);
      qa.record({ check: 'G-failed-request', area: 'functional', severity: r.type === 'document' ? 'high' : 'medium', category: third ? 'app' : 'needs-human', title: `${r.status} on ${r.type} request${third ? ` (${new URL(r.url).hostname})` : ''}`, page: path, evidence: r.url });
    }

    // Broken images
    const broken = await page.$$eval('img', (imgs) =>
      imgs.filter((i) => i.complete && i.naturalWidth === 0 && i.currentSrc && !i.currentSrc.startsWith('data:')).map((i) => i.currentSrc).slice(0, 10),
    );
    for (const src of broken) qa.record({ check: 'G-broken-image', area: 'functional', severity: 'medium', category: 'needs-human', title: 'Broken image', page: path, evidence: src });

    // Horizontal scroll / overflow (§11)
    const overflow = await page.evaluate(() => {
      const w = document.documentElement.clientWidth;
      if (document.documentElement.scrollWidth <= w + 1) return null;
      const culprits = [...document.querySelectorAll('body *')]
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.right > w + 1 && r.width > 0 && getComputedStyle(el).position !== 'fixed';
        })
        .slice(0, 5)
        .map((el) => el.tagName.toLowerCase() + (el.id ? `#${el.id}` : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : ''));
      return { scrollWidth: document.documentElement.scrollWidth, clientWidth: w, culprits };
    });
    if (overflow) {
      qa.record({ check: 'G-horizontal-scroll', area: 'design', severity: qa.device === 'mobile' ? 'high' : 'medium', category: 'bug', title: 'Horizontal scroll (content wider than viewport)', page: path, actual: `scrollWidth ${overflow.scrollWidth} > ${overflow.clientWidth}`, evidence: overflow.culprits.join(', '), screenshot: await snap(page, qa, `overflow-${key}`) });
    }

    if (monitor.blocked.length) qa.record({ check: 'G-blocked-request', area: 'functional', severity: 'low', category: 'needs-human', title: 'Safety net blocked a write request during page load', page: path, evidence: monitor.blocked });
  });
}

test('global: header, logo, menu, footer', { tag: ['@functional'] }, async ({ page, qa }) => {
  test.skip(qa.device === 'laptop' && !qa.isPrimary, 'covered by desktop + tablet');
  await gotoTemplate(page, qa, 'home');

  const logo = await firstVisible(page, qa.sel('logo_link'));
  if (!logo) qa.record({ check: 'G-logo', area: 'functional', severity: 'medium', category: 'needs-human', title: 'Logo link not found / not visible', page: '/' });
  else {
    const href = await logo.getAttribute('href');
    expect.soft(href && new URL(href, page.url()).pathname, 'logo links home').toMatch(/^\/([a-z]{2}(-[a-z]{2})?\/?)?$/i);
  }

  if (qa.device === 'mobile' || qa.device === 'tablet') {
    const toggle = await firstVisible(page, qa.sel('menu_toggle'));
    if (!toggle) {
      qa.record({ check: 'G-mobile-menu', area: 'functional', severity: 'high', category: 'needs-human', title: 'Mobile menu toggle not found', page: '/', screenshot: await snap(page, qa, 'menu-toggle') });
    } else {
      await toggle.click();
      const drawer = await firstVisible(page, qa.sel('menu_drawer'), { timeout: 4000 });
      if (!drawer) qa.record({ check: 'G-mobile-menu', area: 'functional', severity: 'high', category: 'bug', title: 'Mobile menu does not open', page: '/', screenshot: await snap(page, qa, 'menu-open') });
      else {
        const links = await drawer.locator('a[href]').count();
        expect.soft(links, 'menu drawer has links').toBeGreaterThan(0);
        await page.keyboard.press('Escape');
        await page.waitForTimeout(500);
        if (await drawer.isVisible()) qa.record({ check: 'G-menu-escape', area: 'a11y', severity: 'medium', category: 'bug', title: 'Esc does not close the mobile menu', page: '/', wcag: '2.1.2' });
      }
    }
  }

  // Footer links resolve (sample, internal only)
  const footerLinks = await page.$$eval('footer a[href]', (as) => [...new Set(as.map((a) => a.getAttribute('href')))].filter((h) => h && h.startsWith('/') && !h.startsWith('//')).slice(0, 25));
  for (const href of footerLinks) {
    const r = await page.request.get(href, { maxRedirects: 5 }).catch(() => null);
    const s = r?.status();
    if (!s || s >= 400) qa.record({ check: 'G-footer-link', area: 'functional', severity: 'medium', category: 'content', title: `Footer link returns ${s ?? 'no response'}`, page: '/', evidence: href });
  }

  // Favicon + social share image
  const meta = await page.evaluate(() => ({
    favicon: !!document.querySelector('link[rel~="icon"]'),
    ogImage: document.querySelector('meta[property="og:image"]')?.content || null,
  }));
  if (!meta.favicon) qa.record({ check: 'G-favicon', area: 'seo', severity: 'low', category: 'content', title: 'No favicon set', page: '/', fix: 'Theme settings → Logo → Favicon' });
  if (!meta.ogImage) qa.record({ check: 'G-og-image', area: 'seo', severity: 'low', category: 'content', title: 'No social share image (og:image)', page: '/', fix: 'Online Store → Preferences → Social sharing image' });
});

test('global: newsletter form validates (no submit on live)', { tag: ['@functional', '@ux'] }, async ({ page, qa }) => {
  test.skip(qa.device !== 'mobile' && !qa.isPrimary, 'mobile + largest device only');
  await gotoTemplate(page, qa, 'home');
  const form = await firstVisible(page, qa.sel('newsletter_form'));
  test.skip(!form, 'No newsletter form found');
  const email = form.locator('input[type="email"], input[name*="email"]').first();
  test.skip(!(await email.count()), 'Newsletter form has no email input');
  await email.fill('not-an-email');
  const valid = await email.evaluate((el) => el.checkValidity());
  if (valid) qa.record({ check: 'G-newsletter-validation', area: 'ux', severity: 'low', category: 'bug', title: 'Newsletter email field accepts an invalid address', page: '/', fix: 'Use type="email" and required.' });
  const type = await email.getAttribute('type');
  if (type !== 'email') qa.record({ check: 'G-input-type', area: 'ux', severity: 'low', category: 'bug', title: 'Newsletter input is not type="email" (wrong mobile keyboard)', page: '/', safe_fix: false });
});

test('global: localization selectors', { tag: ['@functional'] }, async ({ page, qa }) => {
  test.skip(!qa.isPrimary || (qa.cfg.markets || []).length < 2, 'largest device, multi-market stores only');
  await gotoTemplate(page, qa, 'home');
  const form = await firstVisible(page, qa.sel('localization'));
  if (!form) qa.record({ check: 'G-localization', area: 'functional', severity: 'high', category: 'needs-human', title: 'Store has several markets but no country/language selector found', page: '/' });
});
