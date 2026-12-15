// QA-CHECKLIST.md §7 Search.
import { test, expect, gotoTemplate, firstVisible, snap } from '../support/fixtures.js';

test('search: predictive, results, no-results', { tag: ['@functional'] }, async ({ page, qa }) => {
  test.skip(qa.device !== 'mobile' && !qa.isPrimary, 'mobile + largest device only');

  // Predictive search API (theme-independent)
  const api = await page.request.get(`/search/suggest.json?q=${encodeURIComponent(qa.searchHit)}&resources[type]=product`);
  const apiOk = api.ok() && ((await api.json())?.resources?.results?.products?.length ?? 0) > 0;

  // Predictive search UI
  await gotoTemplate(page, qa, 'home');
  const toggle = await firstVisible(page, qa.sel('search_toggle'));
  if (toggle) await toggle.click().catch(() => {});
  const input = await firstVisible(page, qa.sel('search_input'), { timeout: 4000 });
  if (!input) {
    qa.record({ check: 'S-input', area: 'functional', severity: 'high', category: 'needs-human', title: 'No visible search input in header', page: '/', screenshot: await snap(page, qa, 'search-input') });
  } else if (apiOk) {
    await input.pressSequentially(qa.searchHit, { delay: 60 });
    const results = await firstVisible(page, qa.sel('predictive_results'), { timeout: 6000 });
    if (!results) qa.record({ check: 'S-predictive', area: 'functional', severity: 'medium', category: 'needs-human', title: 'Predictive search shows no dropdown (API returns products)', page: '/', screenshot: await snap(page, qa, 'predictive') });
  }

  // Results page
  const { path } = await gotoTemplate(page, qa, 'search');
  const products = await page.locator('main a[href*="/products/"]').count();
  if (!products) qa.record({ check: 'S-results', area: 'functional', severity: 'high', category: 'needs-human', title: `Search for "${qa.searchHit}" shows no product results`, page: path, screenshot: await snap(page, qa, 'search-results') });

  // No-results page is helpful
  const { path: empty } = await gotoTemplate(page, qa, 'search_empty');
  const txt = await page.locator('main').innerText().catch(() => '');
  const helpful = /no results|0 results|nothing found|try|check the spelling|no products/i.test(txt);
  if (!helpful) qa.record({ check: 'S-no-results', area: 'ux', severity: 'low', category: 'bug', title: 'No-results search page has no helpful message', page: empty, screenshot: await snap(page, qa, 'search-empty') });
  expect.soft(await page.locator('input[name="q"]').count(), 'search box on results page').toBeGreaterThan(0);
});
