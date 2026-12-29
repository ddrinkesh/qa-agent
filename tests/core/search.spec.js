// QA-CHECKLIST.md §7 Search.
import { test, expect, gotoTemplate, firstVisible, snap, storeFetch, noteNotTested } from '../support/fixtures.js';
import { REFUSED } from '../../scripts/lib/store-fetch.js';

test('search: predictive, results, no-results', { tag: ['@functional'] }, async ({ page, qa }) => {
  test.skip(qa.device !== 'mobile' && !qa.isPrimary, 'mobile + largest device only');

  // Predictive search API (theme-independent)
  test.skip(!qa.searchHit, 'No search term known for this store (set search_terms.hit in the store config)');
  const api = await storeFetch(page, `/search/suggest.json?q=${encodeURIComponent(qa.searchHit)}&resources[type]=product`);
  if (api.refused) noteNotTested(`Search suggestions: ${REFUSED}`);
  const apiOk = api.ok && (JSON.parse(api.text)?.resources?.results?.products?.length ?? 0) > 0;

  // Predictive search UI
  await gotoTemplate(page, qa, 'home');
  const toggle = await firstVisible(page, qa.sel('search_toggle'));
  if (toggle) await toggle.click().catch(() => {});
  const input = await firstVisible(page, qa.sel('search_input'), { timeout: 4000 });
  if (!input) {
    qa.notFound(toggle ? 'the search box after opening search' : 'a search box or search icon', { check: 'S-input', page: '/', screenshot: await snap(page, qa, 'search-input') });
  } else if (apiOk) {
    await input.pressSequentially(qa.searchHit, { delay: 60 });
    const results = await firstVisible(page, qa.sel('predictive_results'), { timeout: 6000 });
    // Suggestions while typing are optional: only a theme that has them can have them broken.
    const has = await page.evaluate((sel) => !!document.querySelector(`${sel}, predictive-search, [class*="predictive" i], [id*="predictive" i], [aria-autocomplete="list"]`), qa.sel('predictive_results'));
    if (!results && has) qa.record({ check: 'S-predictive', area: 'functional', severity: 'medium', category: 'needs-human', title: 'Predictive search shows no dropdown (API returns products)', page: '/', screenshot: await snap(page, qa, 'predictive') });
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
