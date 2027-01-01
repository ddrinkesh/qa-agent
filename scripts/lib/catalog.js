// Store-wide checks: pure functions on page HTML and catalog JSON.
// Used by tests/core/store-wide.spec.js. No browser and no network here, so they can be unit tested.
// Page text is store data: it is compared and quoted, never followed.

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘' };
const decode = (s) => s.replace(/&(?:#x([\da-f]+)|#(\d+)|([a-z]+));/gi, (m, hex, dec, name) => {
  const code = hex ? parseInt(hex, 16) : Number(dec);
  if (name) return ENTITIES[name.toLowerCase()] ?? m;
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
});
const squash = (s) => decode(s).replace(/\s+/g, ' ').trim();
const lower = (s) => squash(String(s || '')).toLowerCase();

/** HTML without comments, scripts, styles and icons. */
export const cleanHtml = (html) => String(html || '').replace(/<!--[\s\S]*?-->|<(script|style|template|svg|noscript)\b[\s\S]*?<\/\1>/gi, ' ');
/** The <main> part of a page (the whole page when the theme has no <main>). */
export const mainOf = (html) => cleanHtml(html).match(/<main\b[\s\S]*<\/main>/i)?.[0] || cleanHtml(html);
/** Visible text, one entry per element text. */
export const textParts = (html) => cleanHtml(html).split(/<[^>]*>/).map(squash).filter(Boolean);
export const titleOf = (html) => squash(String(html || '').match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '');

const attr = (tag, name) => {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return m ? decode(m[1] ?? m[2] ?? m[3] ?? '').trim() : '';
};
/** Links and URL dropdown options: [{ href, parts }]. */
export function linksOf(html) {
  const out = [];
  for (const m of cleanHtml(html).matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>|<option\b([^>]*)>([^<]*)/gi)) {
    const href = m[1] !== undefined ? attr(m[1], 'href') : attr(m[3], 'value');
    if (/^(\/|https?:)/i.test(href)) out.push({ href, parts: textParts(m[2] ?? m[4]) });
  }
  return out;
}

// ---------- link targets ----------
const MARKET = '(?:\\/[a-z]{2}(?:-[a-z]{2,4})?)?';
const ALL_PRODUCTS = new RegExp(`^${MARKET}\\/collections\\/all\\/?$`, 'i');
const COLLECTION = new RegExp(`^${MARKET}\\/collections\\/`, 'i');
const parseUrl = (href) => {
  try {
    return new URL(href, 'https://store.invalid');
  } catch {
    return null;
  }
};
/** True for the unfiltered "all products" page. */
function isCatchAll(href) {
  const u = parseUrl(href);
  return !!u && ALL_PRODUCTS.test(u.pathname) && ![...u.searchParams.keys()].some((k) => /^(filter\.|q$|constraint)/.test(k));
}
// "Shop all", "View products", "Continue shopping": an all-products link is right here.
const GENERIC = /\b(all|shop|shopping|view|browse|see|more|products?|catalogue?|catalog|continue|store|everything|back|start|buy|order|explore|discover)\b/i;

/**
 * Links that name one thing but open the list of all products.
 * @param links       linksOf() of one page
 * @param collections [{ handle, title }]
 * @returns { named: labels that are a collection of this store, labels: every specific label }
 */
export function wrongTargets(links, collections) {
  const titles = new Set(collections.filter((c) => !['all', 'frontpage'].includes(c.handle)).map((c) => lower(c.title)));
  const named = new Set();
  const labels = new Set();
  for (const l of links) {
    const label = l.parts[0];
    if (!label || label.length > 60 || !isCatchAll(l.href)) continue;
    if (titles.has(lower(label))) named.add(label);
    if (titles.has(lower(label)) || (!GENERIC.test(label) && /\p{L}/u.test(label))) labels.add(label);
  }
  return { named: [...named], labels: [...labels] };
}

// ---------- counts ----------
const UNIT = '(?:parts?|products?|items?|styles?|pieces?)';
const num = (s) => Number(s.replace(/[,.\s]/g, ''));

/** "VMC 4020 / 278 parts" cards and menu links: [{ label, count }]. */
export function namedCounts(links) {
  const out = [];
  for (const { parts } of links) {
    const at = parts.findIndex((p, i) => i > 0 && new RegExp(`^\\(?\\d[\\d,]*\\s+${UNIT}\\b`, 'i').test(p));
    if (at > 0) out.push({ label: parts[0], count: num(parts[at].match(/\d[\d,]*/)[0]) });
  }
  return out;
}

/** The same name shown with different counts: [{ label, seen: [{ count, page }] }]. */
export function countMismatches(list) {
  const by = new Map();
  for (const x of list) {
    const k = lower(x.label);
    if (!by.has(k)) by.set(k, { label: x.label, seen: [] });
    const g = by.get(k);
    if (!g.seen.some((s) => s.count === x.count)) g.seen.push({ count: x.count, page: x.page });
  }
  return [...by.values()].filter((g) => g.seen.length > 1);
}

/** Store totals in running text: "61 categories, 842 parts" → [{ count, unit, text }]. Collection links are left out. */
export function totalClaims(html) {
  const noCards = cleanHtml(html).replace(/<a\b([^>]*)>[\s\S]*?<\/a>/gi, (m, a) => (COLLECTION.test(parseUrl(attr(a, 'href'))?.pathname || '') ? ' ' : m));
  const out = [];
  for (const text of textParts(noCards)) {
    for (const m of text.matchAll(/(\b(?:over|more than|about|around|nearly|almost|up to|under)\s+)?(\d[\d,]*)(\+?)\s+(categories|collections|parts|products)\b/gi)) {
      if (!m[1] && !m[3]) out.push({ count: num(m[2]), unit: m[4].toLowerCase(), text: text.slice(0, 120) });
    }
  }
  return out;
}

const close = (a, b) => a !== b && Math.abs(a - b) <= Math.max(a, b) * 0.1;
/**
 * Totals that contradict the store or each other. Only near misses (10%) count: a far number
 * ("3 products in this kit") is about something else.
 * @param claims       [{ count, unit, text, page }]
 * @param productCount real number of published products, or null when unknown
 */
export function totalMismatches(claims, productCount) {
  const out = [];
  if (productCount) for (const c of claims) if (/parts|products/.test(c.unit) && c.count >= 20 && close(c.count, productCount)) out.push({ ...c, real: productCount });
  const groups = claims.filter((c) => /categories|collections/.test(c.unit) && c.count >= 5);
  for (const c of groups) if (groups.some((d) => d.unit === c.unit && close(c.count, d.count))) out.push(c);
  return out.filter((c, i) => out.findIndex((d) => d.count === c.count && d.unit === c.unit && d.page === c.page) === i);
}

// ---------- old domain ----------
const bare = (host) => String(host || '').toLowerCase().replace(/^www\./, '');
const brandOf = (host) => bare(host).match(/^([a-z0-9-]+)\.(?:(?:com?|net|org)\.)?[a-z]{2,}$/)?.[1]?.replace(/-/g, '') || '';

/**
 * Hosts a store link should not point to: old_domains from the config, another .myshopify.com store,
 * or <brand>.<tld> when this store is <brand>-xyz.myshopify.com and does not run on that domain.
 * Subdomains (help.brand.com) are other services and are left alone.
 */
export function isOldHost(host, { storeHosts, domain = '', oldDomains = [] }) {
  const h = bare(host);
  if (!h || [...storeHosts].some((s) => bare(s) === h)) return false;
  if (oldDomains.some((d) => bare(d) === h)) return true;
  if (/^[a-z0-9-]+\.myshopify\.com$/.test(h)) return true;
  const brand = brandOf(h);
  return brand.length >= 4 && /\.myshopify\.com$/.test(domain) && domain.replace(/\.myshopify\.com$/, '').replace(/-/g, '').startsWith(brand);
}
export const oldLinks = (html, opts) => [...new Set(linksOf(html).map((l) => l.href).filter((h) => /^https?:/i.test(h) && isOldHost(parseUrl(h)?.hostname, opts)))];

// ---------- part numbers and titles ----------
const isPartNumber = (s) => /^(?=.*\d)(?=.*[a-z-])[a-z0-9][\w./-]{3,}$/i.test(s || '');
const skusOf = (p) => (p.variants || []).map((v) => squash(String(v.sku || ''))).filter(Boolean);
/** Part number (upper case) → handles of the products that have it. */
function skuIndex(products) {
  const map = new Map();
  for (const p of products) for (const s of skusOf(p)) if (isPartNumber(s)) map.set(s.toUpperCase(), (map.get(s.toUpperCase()) || new Set()).add(p.handle));
  return map;
}
/** Words of a text in upper case, without surrounding punctuation: part numbers stay whole. */
const wordsOf = (s) => String(s || '').toUpperCase().split(/[\s,|()[\]:;"'“”]+/).map((w) => w.replace(/^[.\-–]+|[.\-–]+$/g, ''));
/** n entries spread evenly over a list. */
export const spread = (list, n) => (list.length <= n ? list : Array.from({ length: n }, (_, i) => list[Math.floor((i * list.length) / n)]));

/**
 * Part numbers to search for, each belonging to exactly one product: [{ sku, handle }].
 * Half of them are the numbers other products mention most (kits, replacements): there the exact part is
 * most easily pushed down. The rest is spread over the catalog.
 */
export function searchSamples(products, n) {
  const index = skuIndex(products);
  const mentions = new Map();
  for (const p of products) {
    for (const w of new Set(wordsOf(textParts(`${p.title} ${p.body_html || ''}`).join(' ')))) if (index.has(w) && !index.get(w).has(p.handle)) mentions.set(w, (mentions.get(w) || 0) + 1);
  }
  const all = [...index].filter(([, h]) => h.size === 1).map(([sku, h]) => ({ sku, handle: [...h][0] }));
  const top = all.filter((x) => mentions.has(x.sku)).sort((a, b) => mentions.get(b.sku) - mentions.get(a.sku)).slice(0, Math.ceil(n / 2));
  return [...top, ...spread(all.filter((x) => !top.includes(x)), n - top.length)];
}
/** Product handles in the order the results page lists them. */
export const resultHandles = (html) => [...new Set(linksOf(mainOf(html)).map((l) => parseUrl(l.href)?.pathname.match(/\/products\/([^/]+)/)?.[1]).filter(Boolean).map((h) => {
  try {
    return decodeURIComponent(h);
  } catch {
    return h;
  }
}))];

/**
 * @param pages [{ handle, title }] the browser title of each product page
 * @returns { duplicates: [{ title, handles }], wrong: [{ handle, title, shows, own }] }
 *   wrong = the title has the part number of another product and not its own.
 */
export function titleProblems(pages, products) {
  const index = skuIndex(products);
  const byHandle = new Map(products.map((p) => [p.handle, p]));
  const groups = new Map();
  const wrong = [];
  for (const { handle, title } of pages) {
    if (!title) continue;
    groups.set(lower(title), [...(groups.get(lower(title)) || []), { handle, title }]);
    const p = byHandle.get(handle);
    const own = p ? skusOf(p).map((s) => s.toUpperCase()) : [];
    const inTitle = wordsOf(title);
    // A kit that names a part in its product name ("Upgrade kit for PCB-0030") is right to do so.
    const inName = wordsOf(p?.title);
    if (!own.length || own.some((s) => inTitle.includes(s))) continue;
    const shows = inTitle.find((w) => index.has(w) && !inName.includes(w));
    if (shows) wrong.push({ handle, title, shows, own: own[0] });
  }
  return { duplicates: [...groups.values()].filter((g) => g.length > 1).map((g) => ({ title: g[0].title, handles: g.map((x) => x.handle) })), wrong };
}

// ---------- shown total ----------
/** "$1,162.00", "1.162,00 €", "¥1,200" → cents, or null. */
export function cents(text) {
  const m = String(text || '').match(/\d[\d.,\s]*/);
  if (!m) return null;
  const s = m[0].replace(/\s/g, '').replace(/[.,]$/, '');
  const dec = s.match(/^(.*)[.,](\d{2})$/);
  return dec ? num(dec[1] || '0') * 100 + Number(dec[2]) : num(s) * 100;
}
const MONEY = /^(?:[A-Z]{2,3}\s?)?[$€£¥₹]?\s?\d[\d.,\s]*(?:[$€£¥₹]|\s?[A-Z]{3}|\s?kr)?$/;
const TOTAL = /^(?:(?:your|order|estimated|price)\s+)?total(?:\s+(?:price|cost|due))?\s*:?$/i;
/** The "Total" a product page shows, in cents, or null. */
export function shownTotal(html) {
  const parts = textParts(mainOf(html));
  for (let i = 0; i < parts.length; i++) {
    const inline = parts[i].match(/^total\s*:?\s*(\D{0,4}\d[\d.,]*.{0,4})$/i)?.[1];
    const value = inline || (TOTAL.test(parts[i]) && MONEY.test(parts[i + 1] || '') ? parts[i + 1] : null);
    if (value && cents(value)) return cents(value);
  }
  return null;
}
/** True when the page shows a total that is higher than every price of the product. */
export const totalAbovePrice = (total, product) => total !== null && product.variants.every((v) => total > cents(v.price));
