// SECURITY.md part B runtime checks: 6 (search XSS), 8 (third-party script domains),
// 10 (mixed content), 12 (customer data in globals), 13 (consent).
// Only harmless alert(1)-style payloads, only on the preview theme.
import { test, expect, snap, isThirdParty, clearCookiesKeepAuth, gotoStore, storeFetch, noteNotTested } from '../support/fixtures.js';
import { REFUSED } from '../../scripts/lib/store-fetch.js';

const PAYLOADS = ['"><img src=x onerror=alert(1)>', '<script>alert(1)</script>', "'-alert(1)-'"];

test('security: search XSS payloads render as text (B6)', { tag: ['@security'] }, async ({ page, qa, monitor }) => {
  test.skip(!qa.isPrimary, 'largest selected device only (desktop if selected)');
  // SECURITY.md B: exploit-style payloads only on a preview theme, never on a live audit.
  test.skip(qa.isLiveAudit, 'live audit: payload test runs on preview themes only (static B3/B4 checks still run)');
  let predictiveFound = false;
  for (const p of PAYLOADS) {
    const path = `/search?q=${encodeURIComponent(p)}`;
    await gotoStore(page, qa.url(path));
    await page.waitForTimeout(1500);
    // Also exercise predictive search rendering: the section HTML is injected with innerHTML,
    // so a markup payload that comes back unescaped is executable (on the preview theme).
    const suggestPath = `/search/suggest?q=${encodeURIComponent(p)}&section_id=predictive-search`;
    const sr = await storeFetch(page, qa.url(suggestPath));
    if (sr.refused) noteNotTested(`Search suggestions, script injection check: ${REFUSED}`);
    const sBody = !sr.refused && /html/i.test(sr.type) ? sr.text : '';
    if (!predictiveFound && p.includes('<') && sBody.includes(p)) {
      predictiveFound = true;
      qa.record({
        check: 'B6-predictive-xss', area: 'security', severity: 'critical', category: 'bug', title: 'Predictive search reflects the search term as unescaped HTML', page: suggestPath,
        steps: ['Request /search/suggest with the payload as q and section_id=predictive-search'], expected: 'Payload escaped (&lt;…)', actual: 'payload returned as raw HTML',
        evidence: p, fix: 'Escape predictive_search.terms / search.terms with | escape in the predictive-search section.',
      });
    }
    const injected = await page.evaluate(() => !!document.querySelector('img[src="x"][onerror]'));
    if (monitor.dialogs.length || injected) {
      qa.record({
        check: 'B6-search-xss', area: 'security', severity: 'critical', category: 'bug', title: 'Search term executes as HTML/JS (reflected XSS)', page: path,
        steps: ['Open the search page with the payload as q'], expected: 'Payload shown as text', actual: monitor.dialogs.length ? `dialog: ${monitor.dialogs[0].message}` : 'payload element injected into DOM',
        evidence: p, fix: 'Escape search.terms with | escape (HTML) or | json (inside <script>).', screenshot: await snap(page, qa, 'xss'),
      });
      break;
    }
  }
  expect(monitor.dialogs, 'no alert dialogs from search payloads').toHaveLength(0);
});

test('security: third-party scripts, mixed content, customer data (B8, B10, B12)', { tag: ['@security'] }, async ({ page, qa, monitor }) => {
  test.skip(!qa.isPrimary, 'largest selected device only (desktop if selected)');
  const domains = new Map();
  for (const key of ['home', 'product', 'collection', 'cart'].filter(qa.wants)) {
    const p = qa.templates[key];
    if (!p) continue;
    monitor.requests.length = 0;
    await gotoStore(page, qa.url(p));
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
    for (const r of monitor.requests) {
      if (r.url.startsWith('http://')) qa.record({ check: 'B10-mixed-content', area: 'security', severity: 'medium', category: 'needs-human', title: 'Request over http:// (mixed content)', page: p, evidence: r.url.slice(0, 200) });
      if (r.type === 'script' && isThirdParty(r.url, qa.cfg)) {
        const host = new URL(r.url).hostname;
        if (!domains.has(host)) domains.set(host, { pages: new Set(), example: r.url.split('?')[0].slice(0, 200) });
        domains.get(host).pages.add(p);
      }
    }
    // B12: customer data exposed in globals on a logged-out page = unlikely, flag any email-looking strings in inline JSON
    const leaked = await page.evaluate(() => {
      const html = [...document.querySelectorAll('script:not([src])')].map((s) => s.textContent).join('\n');
      return (html.match(/[\w.+-]+@[\w-]+\.[\w.]+/g) || []).filter((e) => !/example\.|sentry|wixpress|shopify|@2x|@media|\.(png|jpg|svg)$/i.test(e)).slice(0, 5);
    });
    if (leaked.length) qa.record({ check: 'B12-personal-data', area: 'security', severity: 'medium', category: 'needs-human', title: 'Email address(es) in inline scripts', page: p, evidence: leaked.map((e) => e.replace(/^(.{3}).*@/, '$1…@')).join(', '), fix: 'Confirm these are store contact emails, not customer data.' });
  }
  // B8: every external script domain should belong to a known app/service
  const inventory = [...domains.entries()].map(([host, v]) => ({ host, pages: [...v.pages], example: v.example }));
  const fs = await import('node:fs');
  const path = await import('node:path');
  fs.writeFileSync(path.join(qa.runDir, 'raw', 'script-domains.json'), JSON.stringify(inventory, null, 2));
  if (inventory.length) qa.record({ check: 'B8-script-inventory', area: 'security', severity: 'low', category: 'needs-human', title: `${inventory.length} third-party script domain(s) loaded; confirm each belongs to an installed app`, page: '/', evidence: inventory.map((d) => d.host).join(', ') });
});

test('security: tracking waits for consent (B13)', { tag: ['@security'] }, async ({ page, qa, monitor }) => {
  test.skip(!qa.isPrimary || !qa.cfg.consent_required, 'only when consent_required: true');
  const TRACKERS = /(google-analytics\.com\/(g\/)?collect|googletagmanager\.com\/gtag|connect\.facebook\.net|facebook\.com\/tr|analytics\.tiktok\.com|ct\.pinterest\.com|snap\.licdn\.com|bat\.bing\.com|static\.hotjar\.com|clarity\.ms)/;
  // First visit = no consent cookie; keep the storefront password session.
  await clearCookiesKeepAuth(page.context());
  await gotoStore(page, qa.url('/'));
  await page.waitForTimeout(5000);
  const banner = await page.locator(qa.sel('consent_banner')).first().isVisible().catch(() => false);
  const fired = monitor.requests.filter((r) => TRACKERS.test(r.url)).map((r) => new URL(r.url).hostname);
  if (!banner) qa.record({ check: 'B13-consent-banner', area: 'security', severity: 'high', category: 'needs-human', title: 'Consent required but no consent banner visible on first visit', page: '/', screenshot: await snap(page, qa, 'consent') });
  if (fired.length) qa.record({ check: 'B13-tracking-before-consent', area: 'security', severity: 'high', category: 'needs-human', title: 'Tracking requests fire before consent', page: '/', evidence: [...new Set(fired)].join(', '), fix: 'Load trackers through Customer Privacy API / web pixels so they wait for consent. Name the app causing it.' });
});
