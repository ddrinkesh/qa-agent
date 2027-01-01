// QA-CHECKLIST.md §19: checks over the whole store, not one page per template.
// Reads the catalog and page HTML inside the browser session (storeFetch) and stops asking at the first
// refusal. Nothing is written, except one throwaway cart in the last test.
import { test, gotoStore, snap, storeFetch, cartJson, clearCart, firstVisible, noteNotTested, pollUntil } from '../support/fixtures.js';
import { REFUSED } from '../../scripts/lib/store-fetch.js';
import { storeHosts } from '../support/safety.js';
import { baseUrl } from '../../scripts/lib/config.js';
import { sitemapLocs, toPath } from '../../scripts/discover.js';
import { linksOf, mainOf, wrongTargets, namedCounts, countMismatches, totalClaims, totalMismatches, oldLinks, searchSamples, resultHandles, titleProblems, titleOf, shownTotal, totalAbovePrice, spread } from '../../scripts/lib/catalog.js';

const PARALLEL = 3; // requests at a time: these tests run next to the others
const PER_PAGE = 250;
const list = (items, n = 12) => items.slice(0, n).join('\n') + (items.length > n ? `\nand ${items.length - n} more` : '');
const money = (c) => (c / 100).toFixed(2);

/** All entries of /products.json or /collections.json. complete = false: the store has more than we read. */
async function readAll(page, kind, maxPages = 20) {
  const all = [];
  for (let n = 1; n <= maxPages; n++) {
    const r = await storeFetch(page, `/${kind}.json?limit=${PER_PAGE}&page=${n}`);
    let batch = null;
    try {
      batch = r.ok ? JSON.parse(r.text)[kind] : null;
    } catch {
      /* not JSON: this store does not publish the list */
    }
    if (!Array.isArray(batch)) {
      noteNotTested(`/${kind}.json: ${r.refused ? REFUSED : `not available (HTTP ${r.status})`}`);
      return { all, complete: false };
    }
    all.push(...batch);
    if (batch.length < PER_PAGE) return { all, complete: true };
  }
  return { all, complete: false };
}

/** Fetch pages a few at a time and hand each HTML to `use`. Stops at the first refusal. Returns how many were read. */
async function readPages(page, qa, paths, what, use) {
  let next = 0;
  let done = 0;
  let refused = false;
  const worker = async () => {
    while (next < paths.length && !refused) {
      const p = paths[next++];
      const u = new URL(qa.url(p));
      const r = await storeFetch(page, u.pathname + u.search);
      if (r.refused) refused = true;
      else if (r.ok) {
        done++;
        use(p, r.text);
      }
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  if (refused) noteNotTested(`${what}: only ${done} of ${paths.length} checked. ${REFUSED}`);
  return done;
}

async function contentPages(page, max) {
  const idx = await storeFetch(page, '/sitemap.xml');
  const maps = idx.ok ? sitemapLocs(idx.text).map(toPath).filter((p) => /^\/sitemap_pages_\d/.test(p)) : [];
  const out = [];
  for (const m of maps) {
    const r = await storeFetch(page, m);
    if (r.ok) out.push(...sitemapLocs(r.text).map(toPath).filter((p) => /^\/pages\//.test(p)));
  }
  return spread([...new Set(out)], max);
}

test('store-wide: link targets, counts and old-domain links', { tag: ['@functional'] }, async ({ page, qa }) => {
  test.skip(!qa.isPrimary, 'largest selected device only (desktop if selected)');
  test.setTimeout(240_000);
  const collections = await readAll(page, 'collections', 4);
  const products = await readAll(page, 'products');
  const old = { storeHosts: storeHosts(qa.cfg, baseUrl(qa.cfg), qa.storeHosts), domain: qa.cfg.domain, oldDomains: qa.cfg.old_domains };

  const counts = [];
  const totals = [];
  const oldFound = []; // [where, href]
  const pages = ['/', ...(await contentPages(page, qa.cfg.store_wide.pages))];
  await readPages(page, qa, pages, 'Content pages', (p, text) => {
    // Header, menu and footer are the same everywhere: read them once, on the home page.
    const html = p === '/' ? text : mainOf(text);
    const links = linksOf(html);
    counts.push(...namedCounts(links).map((c) => ({ ...c, page: p })));
    totals.push(...totalClaims(html).map((c) => ({ ...c, page: p })));
    oldFound.push(...oldLinks(html, old).map((h) => [p, h]));

    const { named, labels } = wrongTargets(links, collections.all);
    if (named.length || labels.length >= 3) {
      qa.record({
        check: 'W-link-target', area: 'functional', severity: labels.length >= 3 ? 'high' : 'medium', category: 'bug', same: `link-target ${p}`,
        title: `${labels.length} different links on ${p} all open the full product list`, page: p,
        steps: [`Open ${p}`, `Click "${labels[0]}"`], expected: named.length ? `"${named[0]}" opens the collection "${named[0]}"` : 'Each link opens what its name says', actual: 'Every one opens /collections/all',
        evidence: list(labels, 30), fix: 'Set the right collection (or a filtered collection link) on each card or option.',
      });
    }
  });

  const names = countMismatches(counts);
  if (names.length) {
    qa.record({
      check: 'W-count-name', area: 'functional', severity: 'medium', category: 'content', title: `${names.length} name(s) are shown with different product counts`, page: names[0].seen.at(-1).page,
      evidence: list(names.map((n) => `${n.label}: ${n.seen.map((s) => `${s.count} on ${s.page}`).join(', ')}`)), fix: 'Show the live collection count instead of typed numbers.',
    });
  }
  const off = totalMismatches(totals, products.complete ? products.all.length : null);
  if (off.length) {
    qa.record({
      check: 'W-count-total', area: 'functional', severity: 'low', category: 'content', title: 'Store totals in the text do not match', page: off[0].page,
      evidence: list([...new Set(off.map((c) => `${c.page}: "${c.text}"`)), ...(off.some((c) => c.real) ? [`Products in the store: ${products.all.length}`] : [])]), fix: 'Use one correct number, or show the live count.',
    });
  }

  for (const p of products.all) oldFound.push(...oldLinks(p.body_html, old).map((h) => [`/products/${p.handle}`, h]));
  for (const c of collections.all) oldFound.push(...oldLinks(c.description, old).map((h) => [`/collections/${c.handle}`, h]));
  const hosts = [...new Set(oldFound.map(([, h]) => new URL(h).hostname.replace(/^www\./, '')))];
  for (const host of hosts) {
    const hits = oldFound.filter(([, h]) => new URL(h).hostname.replace(/^www\./, '') === host);
    const where = [...new Set(hits.map(([w]) => w))];
    qa.record({
      check: 'W-old-domain', area: 'functional', severity: 'medium', category: 'content', same: `old-domain ${host}`, title: `${where.length} page(s) link to ${host} instead of this store`, page: where[0],
      evidence: list(hits.map(([w, h]) => `${w} → ${h}`), 20), fix: 'Change each link to the matching page of this store.',
    });
  }
});

test('store-wide: an exact part number comes first in search', { tag: ['@functional'] }, async ({ page, qa }) => {
  test.skip(!qa.isPrimary, 'largest selected device only (desktop if selected)');
  const products = await readAll(page, 'products');
  const samples = searchSamples(products.all, 8);
  test.skip(!samples.length, 'No part numbers (SKUs) in this store');

  const rows = [];
  await readPages(page, qa, samples.map((s) => `/search?q=${encodeURIComponent(s.sku)}&type=product`), 'Part number searches', (p, html) => {
    const sku = new URLSearchParams(p.split('?')[1]).get('q');
    const found = resultHandles(html);
    rows.push({ sku, page: p, place: found.indexOf(samples.find((s) => s.sku === sku).handle) + 1, of: found.length });
  });
  // No product link in any result page: this theme loads its results with a script, so the HTML proves nothing.
  if (rows.length && !rows.some((r) => r.of)) return noteNotTested('The search page lists its results with a script: part number searches not checked.');
  const late = rows.filter((r) => r.place !== 1);
  if (!late.length) return;
  qa.record({
    check: 'W-sku-search', area: 'functional', severity: 'medium', category: 'content', title: `Exact part number is not the first search result (${late.length} of ${rows.length} tried)`, page: late[0].page,
    steps: [`Search for "${late[0].sku}"`], expected: 'The part with exactly this number is the first result', actual: late[0].place ? `It is number ${late[0].place} of ${late[0].of}` : 'It is not on the first results page',
    evidence: list(late.map((r) => `${r.sku}: ${r.place ? `number ${r.place} of ${r.of}` : `not among the first ${r.of}`}`)), fix: 'Search & Discovery app: boost by SKU or add synonyms. Or show an exact SKU match on top in the theme.',
  });
});

test('store-wide: product page titles, and the shown total against the cart', { tag: ['@functional', '@seo'] }, async ({ page, qa }) => {
  test.skip(!qa.isPrimary, 'largest selected device only (desktop if selected)');
  test.setTimeout(15 * 60_000);
  const { all, complete } = await readAll(page, 'products');
  if (!all.length) return;
  const sample = spread(all, qa.cfg.store_wide.product_pages);
  if (sample.length < all.length || !complete) noteNotTested(`Product pages checked store-wide: ${sample.length} of ${complete ? all.length : `more than ${all.length}`}. Duplicate titles may be missed. To check more, set store_wide.product_pages in stores/${qa.cfg.slug}.yml.`, { kind: 'setup' });

  const byPath = new Map(sample.map((p) => [`/products/${p.handle}`, p]));
  const titles = [];
  const higher = []; // pages that show a total above the price
  await readPages(page, qa, [...byPath.keys()], 'Product pages', (p, html) => {
    const product = byPath.get(p);
    titles.push({ handle: product.handle, title: titleOf(html) });
    const total = shownTotal(html);
    if (totalAbovePrice(total, product)) higher.push({ path: p, total, product });
  });

  const { duplicates, wrong } = titleProblems(titles, all);
  if (wrong.length) {
    qa.record({
      check: 'W-title-wrong', area: 'seo', severity: 'medium', category: 'content', title: `${wrong.length} product title(s) show the part number of another product`, page: `/products/${wrong[0].handle}`,
      expected: wrong[0].own, actual: wrong[0].shows, evidence: list(wrong.map((w) => `/products/${w.handle} (${w.own}): "${w.title}"`), 20), fix: 'Correct the page title under "Search engine listing" of each product.',
    });
  }
  if (duplicates.length) {
    qa.record({
      check: 'W-title-duplicate', area: 'seo', severity: 'medium', category: 'content', title: `${duplicates.length} page title(s) are used by more than one product`, page: `/products/${duplicates[0].handles[0]}`,
      evidence: list(duplicates.map((d) => `"${d.title}": ${d.handles.join(', ')}`), 20), fix: 'Give each product its own title, for example with its part number or colour.',
    });
  }

  // Buy like a shopper: the theme's own button may add the extra charge. Two tries before it is a finding.
  const buyable = higher.filter((h) => h.product.variants.some((v) => v.available));
  const tries = [];
  // A live audit is read-only: nothing goes in the cart.
  for (const h of buyable.length && !qa.isLiveAudit ? [buyable[0], buyable[1] || buyable[0]] : []) {
    await clearCart(page);
    await gotoStore(page, qa.url(h.path), { waitUntil: 'load' });
    const btn = await firstVisible(page, qa.sel('add_to_cart'), { timeout: 8000 });
    if (!btn || (await btn.isDisabled())) break;
    const shown = shownTotal(await page.content());
    await btn.click();
    const cart = await pollUntil(async () => {
      const c = await cartJson(page);
      return c?.item_count ? c : null;
    }, { timeout: 8000 });
    if (!cart || !shown) break;
    await page.waitForTimeout(1500); // a charge added by a second request
    const charged = (await cartJson(page))?.total_price ?? cart.total_price;
    tries.push({ ...h, shown, charged });
    if (charged === shown) break;
  }
  if (!qa.isLiveAudit) await clearCart(page);
  if (tries.length === 2 && tries.every((t) => t.charged < t.shown)) {
    const [t] = tries;
    await gotoStore(page, qa.url(t.path), { waitUntil: 'load' });
    qa.record({
      check: 'W-cart-total', area: 'functional', severity: 'high', category: 'needs-human', certainty: 'confirmed', title: `The product page shows a higher total than the cart charges (${higher.length} product(s))`, page: t.path,
      steps: [`Open ${t.path}`, 'Read the total', 'Click Add to cart', 'Open the cart'], expected: `Cart total ${money(t.shown)}, as on the product page`, actual: `Cart total ${money(t.charged)}`,
      evidence: list(higher.map((h) => `${h.path}: shows ${money(h.total)}`), 20), screenshot: await snap(page, qa, 'cart-total'), fix: 'Ask the client: add the extra charge in the cart, or show it as information only.',
    });
  } else if (buyable.length && !tries.length) noteNotTested(`Shown total against the cart: ${qa.isLiveAudit ? 'not compared in a read-only live audit' : `${buyable[0].path} could not be added to the cart`}.`);
});
