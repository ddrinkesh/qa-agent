#!/usr/bin/env node
// Discover one URL per template type: store config first, then sitemap.xml.
//
//   node scripts/discover.js --store <store> [--out results/<store>/<run>/urls.json]
import path from 'node:path';
import crypto from 'node:crypto';
import { parseArgs, die } from './lib/args.js';
import { loadStore } from './lib/config.js';
import { writeJson } from './lib/state.js';
import { discoveryGet } from './lib/store-fetch.js';
import { isMain } from './lib/platform.js';

export const sitemapLocs = (xml) => [...String(xml).matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1].replace(/&amp;/g, '&'));
export const toPath = (u) => {
  try {
    const x = new URL(u);
    return x.pathname + (x.search || '');
  } catch {
    return u;
  }
};

/**
 * @param cfg store config
 * @param get async (path) => { status, text, refused }  (path relative to the store, cookies handled by caller)
 *   refused = the store did not let QA look (bot protection): noted, never read as "no such page".
 */
export async function discover(cfg, rawGet) {
  const notes = [];
  const refused = [];
  const get = async (p) => {
    const r = await rawGet(p);
    if (r.refused || r.status === 429) refused.push(p);
    return r;
  };
  const pages = { ...cfg.pages };
  const found = {};

  let sitemaps = [];
  try {
    const idx = await get('/sitemap.xml');
    if (idx.status === 200) sitemaps = sitemapLocs(idx.text);
    else notes.push(`sitemap.xml returned ${idx.status}`);
  } catch (e) {
    notes.push(`sitemap.xml failed: ${e.message}`);
  }
  // Primary-locale sitemaps only (no /fr/sitemap_...)
  // Sitemap content is store data: a malformed <loc> or a failing fetch skips that item only.
  const pathnameOf = (u) => {
    try {
      return new URL(u).pathname;
    } catch {
      return null;
    }
  };
  const pick = (kind) => sitemaps.filter((s) => new RegExp(`/sitemap_${kind}_\\d`).test(s) && pathnameOf(s) !== null && !/\/[a-z]{2}(-[a-z]{2})?\/sitemap_/i.test(pathnameOf(s)));
  const firstUrls = async (kind, n = 10) => {
    for (const sm of pick(kind)) {
      try {
        const r = await get(toPath(sm));
        if (r.status === 200) return sitemapLocs(r.text).map(toPath).filter((p) => p.startsWith('/') && !/\.(jpe?g|png|webp|gif)$/i.test(p)).slice(0, n);
      } catch (e) {
        notes.push(`sitemap ${kind} failed: ${String(e.message).slice(0, 120)}`);
      }
    }
    return [];
  };

  let productUrls = await firstUrls('products', 15);
  if (!productUrls.length && !pages.product) {
    // No product sitemap: take products from the "all" collection page instead.
    try {
      const r = await get('/collections/all');
      if (r.status === 200) productUrls = [...new Set([...String(r.text).matchAll(/href=["'][^"']*?(\/products\/[\w%-]+)/g)].map((m) => m[1]))].slice(0, 15);
      if (productUrls.length) notes.push('products taken from /collections/all (no product sitemap)');
    } catch (e) {
      notes.push(`/collections/all failed: ${String(e.message).slice(0, 120)}`);
    }
  }
  const handles = [...productUrls.map((p) => p.match(/\/products\/([^/?#]+)/)?.[1]).filter(Boolean), ...(cfg.fallback_products || [])];

  // Product with variants + simple product: inspect /products/<handle>.js
  let looked = 0;
  const lookAt = async (list) => {
    for (const h of list) {
      if (pages.product && pages.product_simple) break;
      if (found[`product:${h}`]) continue;
      try {
        const r = await get(`/products/${h}.js`);
        if (r.status !== 200) continue;
        looked++;
        const p = JSON.parse(r.text);
        found[`product:${h}`] = { variants: p.variants.length, title: p.title, available: !!p.available };
        if (!p.available) continue;
        if (p.variants.length > 1 && !pages.product) pages.product = `/products/${h}`;
        else if (p.variants.length === 1 && !pages.product_simple) pages.product_simple = `/products/${h}`;

      } catch {
        /* next */
      }
    }
  };
  await lookAt(handles);
  if (!pages.collection) {
    // The first collection that really has products: an empty one shows nothing to test.
    const cols = (await firstUrls('collections', 8)).filter((p) => !/\/collections\/(all|frontpage)$/.test(p));
    for (const p of [...cols.slice(0, 5), '/collections/all']) {
      try {
        const r = await get(p);
        if (r.status === 200 && /href=["'][^"']*\/products\/[\w%-]/.test(String(r.text))) {
          pages.collection = p;
          break;
        }
      } catch {
        /* next */
      }
    }
    if (!pages.collection) {
      pages.collection = cols[0] || '/collections/all';
      notes.push('No collection with products found: the collection checks look at an empty page.');
    }
  }
  if (!pages.product && !pages.product_simple) {
    // Nothing in stock in the sitemap's first products: try the ones on the collection page.
    try {
      const r = await get(pages.collection);
      if (r.status === 200) {
        const more = [...new Set([...String(r.text).matchAll(/href=["'][^"']*?\/products\/([\w%-]+)/g)].map((m) => m[1]))].slice(0, 10);
        handles.push(...more.filter((h) => !handles.includes(h)));
        await lookAt(more);
      }
    } catch {
      /* the note below says what is missing */
    }
    if (!pages.product && !pages.product_simple && looked) notes.push(`No product in stock among the ${looked} looked at: add to cart, cart and checkout cannot be tested. Set pages.product in the store config.`);
  }
  if (!pages.product && handles[0]) pages.product = pages.product_simple || `/products/${handles[0]}`;
  if (!pages.blog_article) {
    const arts = (await firstUrls('blogs', 20)).filter((p) => /\/blogs\/[^/]+\/[^/]+/.test(p));
    if (arts[0]) pages.blog_article = arts[0];
    else notes.push('no blog article found');
  }
  if (!pages.page) {
    const pgs = await firstUrls('pages', 5);
    if (pgs[0]) pages.page = pgs[0];
  }

  let hit = cfg.search_terms?.hit;
  if (!hit) {
    // A real word from a product (in stock first), the longest one: "The Blue Anchor" -> "Anchor".
    const known = Object.values(found).sort((a, b) => b.available - a.available).map((p) => p.title);
    const words = `${known[0] || handles[0]?.replace(/-/g, ' ') || ''}`.split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}-]/gu, '')).filter((w) => w.length > 2 && !/^\d+$/.test(w));
    hit = words.sort((a, b) => b.length - a.length)[0] || '';
    if (!hit) notes.push('No search word known: search results were not checked. Set search_terms.hit in the store config.');
  }

  const templates = {
    home: '/',
    collection: pages.collection,
    list_collections: pages.list_collections || '/collections',
    product: pages.product,
    product_simple: pages.product_simple,
    cart: '/cart',
    search: `/search?q=${encodeURIComponent(hit || 'a')}`,
    search_empty: `/search?q=${encodeURIComponent(cfg.search_terms?.miss || 'zzqqxx-no-results')}`,
    blog: pages.blog || (pages.blog_article ? pages.blog_article.split('/').slice(0, 3).join('/') : undefined),
    blog_article: pages.blog_article,
    page: pages.page,
    not_found: `/pages/qa-404-${crypto.randomBytes(3).toString('hex')}`,
    account_login: '/account/login',
    ...Object.fromEntries(Object.entries(cfg.pages || {}).filter(([k]) => !['product', 'product_simple', 'collection', 'blog_article', 'page'].includes(k))),
  };
  for (const k of Object.keys(templates)) if (!templates[k]) delete templates[k];

  return { templates, search_hit: hit, products: found, sitemaps: sitemaps.length, notes, refused };
}

if (isMain(import.meta.url)) {
  const args = parseArgs();
  if (!args.store) die('Usage: node scripts/discover.js --store <store> [--out file]');
  const cfg = loadStore(args.store, { scopes: ['functional'] });
  const { login } = await import('./lib/storefront-auth.js');
  const session = await login(cfg);
  let res;
  try {
    res = await discover(cfg, discoveryGet(session));
  } finally {
    await session.browser.close();
  }
  if (args.out) writeJson(path.resolve(args.out), res);
  console.log(JSON.stringify(res, null, 2));
}
