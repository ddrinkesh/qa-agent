#!/usr/bin/env node
// Discover one URL per template type: store config first, then sitemap.xml.
//
//   node scripts/discover.js --store <store> [--out results/<store>/<run>/urls.json]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { parseArgs, die } from './lib/args.js';
import { loadStore } from './lib/config.js';
import { authStatePath, writeJson } from './lib/state.js';

const locs = (xml) => [...String(xml).matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1].replace(/&amp;/g, '&'));
const toPath = (u) => {
  try {
    const x = new URL(u);
    return x.pathname + (x.search || '');
  } catch {
    return u;
  }
};

/**
 * @param cfg store config
 * @param get async (path) => { status, text }  (path relative to the store, cookies handled by caller)
 */
export async function discover(cfg, get) {
  const notes = [];
  const pages = { ...cfg.pages };
  const found = {};

  let sitemaps = [];
  try {
    const idx = await get('/sitemap.xml');
    if (idx.status === 200) sitemaps = locs(idx.text);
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
        if (r.status === 200) return locs(r.text).map(toPath).filter((p) => p.startsWith('/') && !/\.(jpe?g|png|webp|gif)$/i.test(p)).slice(0, n);
      } catch (e) {
        notes.push(`sitemap ${kind} failed: ${String(e.message).slice(0, 120)}`);
      }
    }
    return [];
  };

  const productUrls = await firstUrls('products', 15);
  const handles = [...productUrls.map((p) => p.match(/\/products\/([^/?#]+)/)?.[1]).filter(Boolean), ...(cfg.fallback_products || [])];

  // Product with variants + simple product: inspect /products/<handle>.js
  if (!pages.product || !pages.product_simple) {
    for (const h of handles) {
      if (pages.product && pages.product_simple) break;
      try {
        const r = await get(`/products/${h}.js`);
        if (r.status !== 200) continue;
        const p = JSON.parse(r.text);
        if (!p.available) continue;
        if (p.variants.length > 1 && !pages.product) pages.product = `/products/${h}`;
        else if (p.variants.length === 1 && !pages.product_simple) pages.product_simple = `/products/${h}`;
        found[`product:${h}`] = { variants: p.variants.length, title: p.title };
      } catch {
        /* next */
      }
    }
    if (!pages.product && handles[0]) pages.product = `/products/${handles[0]}`;
  }
  if (!pages.collection) {
    const cols = (await firstUrls('collections', 5)).filter((p) => !/\/collections\/(all|frontpage)$/.test(p));
    pages.collection = cols[0] || '/collections/all';
  }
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
    const t = Object.values(found)[0]?.title;
    hit = (t || 'a').split(/\s+/)[0].replace(/[^\p{L}\p{N}-]/gu, '') || 'a';
  }

  const templates = {
    home: '/',
    collection: pages.collection,
    list_collections: pages.list_collections || '/collections',
    product: pages.product,
    product_simple: pages.product_simple,
    cart: '/cart',
    search: `/search?q=${encodeURIComponent(hit)}`,
    search_empty: `/search?q=${encodeURIComponent(cfg.search_terms?.miss || 'zzqqxx-no-results')}`,
    blog: pages.blog || (pages.blog_article ? pages.blog_article.split('/').slice(0, 3).join('/') : undefined),
    blog_article: pages.blog_article,
    page: pages.page,
    not_found: `/pages/qa-404-${crypto.randomBytes(3).toString('hex')}`,
    account_login: '/account/login',
    ...Object.fromEntries(Object.entries(cfg.pages || {}).filter(([k]) => !['product', 'product_simple', 'collection', 'blog_article', 'page'].includes(k))),
  };
  for (const k of Object.keys(templates)) if (!templates[k]) delete templates[k];

  return { templates, search_hit: hit, products: found, sitemaps: sitemaps.length, notes };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = parseArgs();
  if (!args.store) die('Usage: node scripts/discover.js --store <store> [--out file]');
  const cfg = loadStore(args.store, { scopes: ['functional'] });
  const { request } = await import('@playwright/test');
  const state = authStatePath(cfg.slug);
  const ctx = await request.newContext({ baseURL: `https://${cfg.domain}`, storageState: fs.existsSync(state) ? state : undefined });
  const get = async (p) => {
    const r = await ctx.get(p, { maxRedirects: 3, timeout: 30_000 });
    return { status: r.status(), text: await r.text() };
  };
  const res = await discover(cfg, get);
  await ctx.dispose();
  if (args.out) writeJson(path.resolve(args.out), res);
  console.log(JSON.stringify(res, null, 2));
}
