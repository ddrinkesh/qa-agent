// "On which pages?": a checkup can be limited to some kinds of pages. No choice = the whole store.
// keys: the page names in urls.json (scripts/discover.js). The first one stands for the group.
export const PAGE_GROUPS = {
  home: { label: 'Home page', keys: ['home'] },
  collection: { label: 'Collection page', keys: ['collection', 'list_collections'] },
  product: { label: 'Product page', keys: ['product', 'product_simple'] },
  cart: { label: 'Cart and checkout', keys: ['cart'] },
  search: { label: 'Search page', keys: ['search', 'search_empty'] },
  page: { label: 'Content page', keys: ['page'] },
  blog: { label: 'Blog post', keys: ['blog_article', 'blog'] },
  not_found: { label: '"Page not found" page', keys: ['not_found'] },
};
const ALL = Object.keys(PAGE_GROUPS);

/** The chosen groups, in a fixed order. [] = every page (also when all are chosen, or none is known). */
export function cleanPages(list) {
  const want = ALL.filter((k) => (Array.isArray(list) ? list : String(list || '').split(',')).map((x) => String(x).trim()).includes(k));
  return want.length === ALL.length ? [] : want;
}
export const pageLabels = (pages) => cleanPages(pages).map((k) => PAGE_GROUPS[k].label);
/** Page names (urls.json) of the chosen groups, or null for every page. */
export const pageKeys = (pages) => (cleanPages(pages).length ? cleanPages(pages).flatMap((k) => PAGE_GROUPS[k].keys) : null);
export const wantsPage = (key, pages) => pageKeys(pages)?.includes(key) ?? true;
/** Pages to measure the speed of. */
export const speedPages = (templates, pages) => (pageKeys(pages) ? [...new Set(cleanPages(pages).flatMap((k) => { const own = templates.filter((t) => PAGE_GROUPS[k].keys.includes(t)); return own.length ? own : [PAGE_GROUPS[k].keys[0]]; }))] : templates);

// Which pages each browser test (tests/core) needs. all: every one of them; any: the test loops over
// these and leaves out the others itself (qa.wants); store: only in a checkup of the whole store.
// A new test needs a line here (scripts/test/engine.test.js checks that).
export const TEST_PAGES = [
  ['global: header', { all: ['home'] }], ['global: newsletter', { all: ['home'] }], ['global: localization', { all: ['home'] }],
  ['home:', { all: ['home'] }], ['collection:', { all: ['collection'] }], ['product:', { all: ['product'] }], ['search:', { all: ['search'] }],
  ['cart page:', { all: ['cart'] }], ['cart drawer:', { all: ['cart'] }], ['checkout entry:', { all: ['cart'] }], ['checkout \\(bogus', { all: ['cart'] }],
  ['shopper walk: search', { all: ['search'] }], ['shopper walk: browse', { all: ['home', 'collection', 'product', 'cart'] }],
  ['store-wide: link', { store: true }], ['store-wide: an exact part', { all: ['search'] }], ['store-wide: product', { all: ['product'] }],
  ['ux: no intrusive', { all: ['home'] }], ['ux: main CTA', { all: ['product'] }], ['analytics:', { all: ['product'] }],
  ['a11y: keyboard', { any: ['home', 'product'] }], ['a11y: tap', { any: ['home', 'product', 'cart'] }],
  ['seo: titles', { any: ['home', 'collection', 'product', 'blog', 'page'] }], ['seo: 404', { all: ['not_found'] }],
  ['security: search', { all: ['search'] }], ['security: third-party', { any: ['home', 'product', 'collection', 'cart'] }], ['security: tracking', { all: ['home'] }],
];
/** Tests made once per page: "visual: cart". */
export const PAGE_TEST = '(?:a11y: axe|visual:|global:) ';

/** The browser tests to leave out, for Playwright's grepInvert. undefined = none. */
export function otherPagesTests(pages) {
  const want = cleanPages(pages);
  if (!want.length) return undefined;
  const out = TEST_PAGES.filter(([, n]) => n.store || (n.all && !n.all.every((p) => want.includes(p))) || (n.any && !n.any.some((p) => want.includes(p)))).map(([start]) => start);
  const keys = ALL.filter((k) => !want.includes(k)).flatMap((k) => PAGE_GROUPS[k].keys);
  return new RegExp(`\\.spec\\.js (?:${out.join('|')}|${PAGE_TEST}(?:${keys.join('|')})(?= loads clean| @|$))`);
}
