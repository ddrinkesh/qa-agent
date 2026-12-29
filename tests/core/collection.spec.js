// QA-CHECKLIST.md §3 Collection.
import { test, expect, gotoTemplate, firstVisible, snap, gotoStore } from '../support/fixtures.js';

const handlesOnPage = (page) =>
  page.$$eval('main a[href*="/products/"]', (as) => [...new Set(as.map((a) => (a.getAttribute('href').match(/\/products\/([^/?#]+)/) || [])[1]).filter(Boolean))]);

test('collection: cards, sort, filters, pagination', { tag: ['@functional'] }, async ({ page, qa }) => {
  test.skip(qa.device !== 'mobile' && !qa.isPrimary, 'mobile + largest device only');
  const { path } = await gotoTemplate(page, qa, 'collection');

  const handles = await handlesOnPage(page);
  if (handles.length === 0) {
    qa.record({ check: 'C-empty', area: 'functional', severity: 'high', category: 'needs-human', title: 'Collection shows no products', page: path, screenshot: await snap(page, qa, 'collection-empty') });
    return;
  }

  // Cards show title + price
  const cardsOk = await page.$$eval(qa.sel('product_card'), (cards) =>
    cards.slice(0, 8).map((c) => ({ price: /\d/.test(c.querySelector('[class*="price"]')?.textContent || ''), img: !!c.querySelector('img'), text: (c.textContent || '').trim().length > 0 })),
  );
  const noPrice = cardsOk.filter((c) => !c.price).length;
  if (cardsOk.length && noPrice) qa.record({ check: 'C-card-price', area: 'functional', severity: 'medium', category: 'needs-human', title: `${noPrice}/${cardsOk.length} product cards show no price`, page: path });
  const noImg = cardsOk.filter((c) => !c.img).length;
  if (cardsOk.length && noImg) qa.record({ check: 'C-card-image', area: 'design', severity: 'low', category: 'content', title: `${noImg}/${cardsOk.length} product cards have no image`, page: path });

  // Sort
  const sort = await firstVisible(page, qa.sel('sort_select'));
  if (sort) {
    const options = await sort.locator('option').evaluateAll((os) => os.map((o) => o.value));
    const target = options.find((v) => /price-ascending/.test(v)) || options[1];
    if (target) {
      await Promise.all([page.waitForURL(/sort_by=/, { timeout: 10_000 }).catch(() => {}), sort.selectOption(target)]);
      await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
      const ok = page.url().includes(`sort_by=${target}`);
      expect.soft(ok, 'sort updates URL').toBe(true);
      if (!ok) qa.record({ check: 'C-sort', area: 'functional', severity: 'high', category: 'bug', title: 'Sort does not update URL / results', page: path, expected: `sort_by=${target} in URL`, actual: page.url() });
      await gotoStore(page, qa.url(path));
    }
  }

  // Filters (Search & Discovery): first checkbox
  if (qa.isPrimary) {
    const filter = page.locator(`${qa.sel('facets_form')} input[type="checkbox"]:not([disabled])`).first();
    if (await filter.count()) {
      const label = await filter.evaluate((el) => (el.closest('label') || document.querySelector(`label[for="${el.id}"]`))?.textContent?.trim().slice(0, 40));
      // Facet lists are often collapsed in <details>; open them first.
      await filter.evaluate((el) => el.closest('details')?.setAttribute('open', ''));
      await filter.check({ force: true }).catch(() => {});
      await page.waitForURL(/filter\./, { timeout: 10_000 }).catch(() => {});
      await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
      if (!/filter\./.test(page.url())) qa.record({ check: 'C-filter', area: 'functional', severity: 'high', category: 'bug', title: `Filter "${label}" does not update URL`, page: path, screenshot: await snap(page, qa, 'filter') });
      else {
        const after = await handlesOnPage(page);
        const empty = await page.locator('main').innerText();
        if (after.length === 0 && !/no products|no results|0 products|remove all|clear/i.test(empty)) {
          qa.record({ check: 'C-filter-empty-state', area: 'ux', severity: 'medium', category: 'bug', title: 'Filter returns no products without a clear empty state', page: path });
        }
      }
      await gotoStore(page, qa.url(path));
    }
  }

  // Pagination: page 2 has no duplicates of page 1
  const next = page.locator(qa.sel('pagination')).filter({ hasText: /2|next|›|→/i }).first();
  if (await next.count()) {
    const href = await next.getAttribute('href');
    if (href) {
      await gotoStore(page, qa.url(href));
      const p2 = await handlesOnPage(page);
      const dup = p2.filter((h) => handles.includes(h));
      if (dup.length > 2) qa.record({ check: 'C-pagination-dupes', area: 'functional', severity: 'medium', category: 'bug', title: `Page 2 repeats ${dup.length} products from page 1`, page: path, evidence: dup.slice(0, 5).join(', ') });
    }
  }
});

test('collection: empty filter / no results state', { tag: ['@ux'] }, async ({ page, qa }) => {
  test.skip(!qa.isPrimary, 'largest selected device only (desktop if selected)');
  const p = qa.templates.collection;
  test.skip(!p, 'no collection');
  await gotoStore(page, qa.url(`${p}${p.includes('?') ? '&' : '?'}filter.v.price.gte=99999999`));
  const txt = await page.locator('main').innerText().catch(() => '');
  // Products still listed: the filter is not set up in this store, so there is no empty state to judge.
  if (!(await handlesOnPage(page)).length && !/no products|no results|not found|0 (products|results)|try|clear|remove/i.test(txt)) {
    qa.record({ check: 'C-no-results-state', area: 'ux', severity: 'low', category: 'needs-human', title: 'No clear "no results" message for impossible filter', page: p, screenshot: await snap(page, qa, 'no-results') });
  }
});
