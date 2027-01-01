#!/usr/bin/env node
// Minimal Dawn-like mock storefront for engine self-tests (no real store needed).
// It contains DELIBERATE defects so the end-to-end test can prove detection:
//   - home hero image is lazy-loaded            → H-hero-lazy
//   - home has an <img> without alt              → axe image-alt
//   - search page reflects q without escaping   → B6-search-xss (Critical)
//   - whole store: cards that all open /collections/all, counts that differ, an old-domain link, a title with
//     another product's number, a shown total above the cart's, a part number that is not first in search → W-*
//   - about page: text on text, stretched image, button under a layer, cut-off button text
//                                                → L-text-overlap, L-image-stretched, L-covered-control, L-text-clipped
// MOCK_THEME=custom: a store WITHOUT defects, built like custom client themes: <site-header>, a menu
// panel outside the header, stretched card links, wrapped inline links, smooth scrolling, a late
// pop-up, an empty first collection, a sold-out first product. Any bug reported there is a false alarm.
// Usage: node scripts/test/mock-store.js [port]
import http from 'node:http';

const PORT = Number(process.argv[2] || 4599);
const carts = new Map();
// Theme rendering like Shopify: ?preview_theme_id=<id> shows that theme, otherwise the live one.
const PREVIEW = { id: 123456789, name: 'QA Preview', role: 'unpublished' };
const LIVE = { id: 999999999, name: 'Live Dawn', role: 'main' };
let THEME = LIVE;
const pagesSeen = new Set(); // their paths
let pageHits = 0; // page loads asked for by a browser
let beaconHits = 0; // analytics beacons that reached the "store" (must stay 0)
const writeHits = {}; // app form posts that reached the "store", by ?from= (must stay empty)
const PRODUCT = {
  id: 1, title: 'Test Tee', handle: 'test-tee', available: true,
  variants: [
    { id: 101, title: 'S', sku: 'TEE-200', price: 2000, available: true, inventory_management: null },
    { id: 102, title: 'M', sku: 'TEE-201', price: 2500, available: true, inventory_management: null },
  ],
};
const SIMPLE = { id: 2, title: 'Simple Mug', handle: 'simple-mug', available: true, variants: [{ id: 201, title: 'Default', sku: 'MUG-100', price: 1500, available: true, inventory_management: null }] };
const STRETCH = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGN4pmKdF/YDAAn5AwKrClHQAAAAAElFTkSuQmCC';
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function cartFor(req, res) {
  let id = (req.headers.cookie || '').match(/cart=(\w+)/)?.[1];
  if (!id) {
    id = Math.random().toString(36).slice(2);
    res.setHeader('Set-Cookie', `cart=${id}; Path=/`);
  }
  if (!carts.has(id)) carts.set(id, []);
  return carts.get(id);
}
const cartJson = (items) => ({ item_count: items.reduce((s, i) => s + i.quantity, 0), items, total_price: items.reduce((s, i) => s + i.quantity * i.price, 0) });

const CUSTOM = process.env.MOCK_THEME === 'custom';
const GIF = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
const customLayout = (title, body, items = []) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<meta name="description" content="${title} description"><link rel="canonical" href="https://mock.example/"><link rel="icon" href="data:,">
<meta property="og:image" content="https://mock.example/og.png"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>html{scroll-behavior:smooth}body{margin:0;font:16px/1.5 sans-serif}button,a.ctl{min-width:44px;min-height:44px}
.bar{display:flex;gap:12px;align-items:center;padding:8px;background:#fff;position:sticky;top:0;z-index:5}
.em-panel{position:fixed;top:0;left:0;width:280px;height:100%;background:#fff;transform:translateX(-100%);visibility:hidden;transition:transform .3s;z-index:20}
.em-panel.open{transform:none;visibility:visible}.em-panel a,.em-panel button{display:block;padding:10px}
.em-find{display:none}.em-find.open{display:block}
.desk{display:none}@media(min-width:1000px){.desk{display:flex;gap:16px}.header-burger{display:none}}
.em-card{position:relative;width:160px;list-style:none}.em-card-link::after{content:"";position:absolute;inset:0}
.kl-pop{position:fixed;left:40px;top:300px;width:280px;height:180px;background:#fff;border:1px solid #333;z-index:50}main{padding:16px;min-height:1500px}</style>
<script>window.Shopify={shop:'mock.myshopify.com',theme:${JSON.stringify(THEME)}};fetch('/api/collect',{method:'POST',body:'{}'});</script></head><body>
<a class="skip-to-content-link" href="#MainContent" style="position:absolute;left:-9999px">Skip to content</a>
<div id="shopify-section-sections--1__header" class="shopify-section shopify-section-group-header-group"><site-header><div class="bar">
<button class="header-burger" aria-label="Open menu" aria-controls="em-1-panel" aria-expanded="false">=</button>
<a class="header-brand ctl" href="/">Mock</a><nav class="desk" aria-label="Main menu"><a href="/collections/tees">Shop</a><a href="/pages/about">About</a></nav>
<button class="header-search-toggle" aria-label="Search">?</button>
<a class="header-bag ctl" href="/cart" aria-label="Cart">Bag <span data-cart-count>${cartJson(items).item_count}</span></a></div>
<form class="em-find" action="/search"><label for="q">Search</label><input id="q" type="search" name="q"></form></site-header></div>
<em-menu id="em-1-panel" class="em-panel"><button class="em-x" aria-label="Close menu">x</button><a href="/pages/shop">Shop</a><a href="/pages/about">About us</a></em-menu>
<main id="MainContent">${body}</main>
<footer><a href="/pages/about">About</a></footer>
<script>
const P=document.getElementById('em-1-panel'),B=document.querySelector('.header-burger');const menu=o=>{P.classList.toggle('open',o);B.setAttribute('aria-expanded',o)};
B.onclick=()=>menu(true);P.querySelector('.em-x').onclick=()=>menu(false);document.addEventListener('keydown',e=>{if(e.key==='Escape')menu(false)});
document.querySelector('.header-search-toggle').onclick=()=>{const f=document.querySelector('.em-find');f.classList.add('open');f.q.focus()};
if(!sessionStorage.pop)setTimeout(()=>{sessionStorage.pop=1;const d=document.createElement('div');d.className='kl-pop';d.innerHTML='<p>Join our club today</p><button aria-label="Close">x</button>';d.querySelector('button').onclick=()=>d.remove();document.body.append(d)},2500);
</script></body></html>`;
const layout = CUSTOM ? customLayout : (title, body, items = []) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<meta name="description" content="${title} description"><link rel="canonical" href="https://mock.example${'/'}"><link rel="icon" href="data:,">
<meta property="og:image" content="https://mock.example/og.png">
<meta name="viewport" content="width=device-width,initial-scale=1">
<script>window.Shopify={shop:'mock.myshopify.com',theme:${JSON.stringify(THEME)}};fetch('/api/collect',{method:'POST',body:'{}'}).catch(()=>{});</script></head><body>
<a class="skip-to-content-link" href="#MainContent">Skip to content</a>
<header class="header-wrapper"><a class="header__heading-link" href="/">Mock</a>
<header-drawer><details><summary aria-label="Menu">☰</summary><div id="menu-drawer"><a href="/collections/all">Shop</a></div></details></header-drawer>
<a id="cart-icon-bubble" href="/cart">Cart <span class="cart-count-bubble"><span aria-hidden="true">${cartJson(items).item_count}</span></span></a>
<form action="/search"><label for="q">Search</label><input id="q" type="search" name="q"></form></header>
<main id="MainContent">${body}</main>
<footer><a href="/pages/about">About</a><form id="ContactFooter" action="/contact#x" method="post"><label for="e">Email</label><input id="e" type="email" name="contact[email]" required><button>Join</button></form></footer>
<script>document.addEventListener('keydown',e=>{if(e.key==='Escape')document.querySelectorAll('details[open]').forEach(d=>d.removeAttribute('open'))})</script>
</body></html>`;

const productPage = (p) => `<h1>${p.title}</h1>
<div class="product__info-container"><div class="price"><span class="price-item price-item--regular">$${(p.variants[0].price / 100).toFixed(2)}</span></div>
<product-form><form action="/cart/add" method="post" id="pf"><input type="hidden" name="id" value="${p.variants[0].id}">
${p.variants.length > 1 ? `<variant-selects>${p.variants.map((v, i) => `<input type="radio" id="v${v.id}" name="Size" value="${v.id}" ${i === 0 ? 'checked' : ''}><label for="v${v.id}">${v.title}</label>`).join('')}</variant-selects>` : ''}
<div class="product-form__quantity"><label for="qty">Quantity</label><input id="qty" type="number" name="quantity" value="1" min="1"></div>
<button type="submit" name="add">Add to cart</button></form></product-form></div>
<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'Product', name: p.title, offers: { '@type': 'Offer', price: p.variants[0].price / 100 } })}</script>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"BreadcrumbList","itemListElement":[]}</script>
<script>
const V=${JSON.stringify(p.variants)};
document.querySelectorAll('variant-selects input').forEach(r=>r.addEventListener('change',()=>{const v=V.find(x=>String(x.id)===r.value);history.replaceState({},'','?variant='+v.id);document.querySelector('[name=id]').value=v.id;document.querySelector('.price-item').textContent='$'+(v.price/100).toFixed(2)}));
document.getElementById('pf').addEventListener('submit',async e=>{e.preventDefault();await fetch('/cart/add.js',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({items:[{id:Number(document.querySelector('[name=id]').value),quantity:1}]})});const c=await (await fetch('/cart.js')).json();document.querySelector('.cart-count-bubble span').textContent=c.item_count;});
</script>`;

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const p = url.pathname;
  THEME = url.searchParams.get('preview_theme_id') === String(PREVIEW.id) ? PREVIEW : LIVE;
  if (p === '/api/collect') {
    beaconHits++;
    res.writeHead(204);
    return res.end();
  }
  if (p === '/apps/probe/submit') {
    const from = url.searchParams.get('from') || 'page';
    writeHits[from] = (writeHits[from] || 0) + 1;
    res.writeHead(204);
    return res.end();
  }
  if (p === '/__writes') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ hits: Object.values(writeHits).reduce((a, b) => a + b, 0), from: writeHits }));
  }
  // A page like /pages/about, but it also posts from a cross-site iframe (its own browser process).
  if (p === '/__probe') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(layout('Probe', `<h1>Probe</h1><p>We sell tees and mugs.</p><iframe title="Widget" width="200" height="60" src="http://localhost:${PORT}/__frame"></iframe>
<script>fetch('/apps/probe/submit?from=page',{method:'POST',body:'{}'}).catch(()=>{});navigator.sendBeacon('/apps/probe/submit?from=ping','x');fetch('/cart/add.js',{method:'POST',body:'{}'}).catch(()=>{});</script>`));
  }
  if (p === '/__frame') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end("<!doctype html><title>Widget</title><p>Widget</p><script>fetch('/apps/probe/submit?from=iframe',{method:'POST',body:'{}'}).catch(()=>{});</script>");
  }
  // MOCK_LOCKED=1: password-protected storefront whose home is the probe page.
  if (p === '/' && process.env.MOCK_LOCKED) {
    const open = /pw=ok/.test(req.headers.cookie || '');
    res.writeHead(302, { Location: open ? '/__probe' : '/password' });
    return res.end();
  }
  if (p === '/password') {
    if (req.method === 'POST') {
      let form = '';
      for await (const c of req) form += c;
      if (new URLSearchParams(form).get('password') === 'too-many') {
        res.writeHead(429, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end('<!doctype html><title>Too many tries</title>');
      }
      res.writeHead(302, { Location: '/', ...(new URLSearchParams(form).get('password') === 'mock-pass' ? { 'Set-Cookie': 'pw=ok; Path=/' } : {}) });
      return res.end();
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    // Like Dawn: the form is in a closed pop-up, where a browser cannot type. Like Shopify's own scripts:
    // the address is rewritten while the page is open, which looks like a navigation but is none.
    return res.end('<!doctype html><title>Password</title><details><summary>Enter using password</summary><form action="/password" method="post"><input type="password" name="password"><button>Enter</button></form></details><script>setInterval(() => history.replaceState({}, ""), 20)</script>');
  }
  if (p === '/__beacons') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ hits: beaconHits }));
  }
  // Like Shopify's bot protection: requests that do not come from a browser page get a challenge.
  // MOCK_REFUSE=1: store data is refused for the browser too.
  // MOCK_REFUSE=all: every page is refused.
  // MOCK_REFUSE_AFTER=<n>: the first n page loads open, then everything is refused.
  if (p === '/__pages') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ hits: pageHits, paths: [...pagesSeen] }));
  }
  if (req.headers['sec-fetch-mode'] === 'navigate') {
    pageHits++;
    pagesSeen.add(p);
  }
  // MOCK_KEY=<Signature-Input>|<Signature>: with the store's "Crawler access" key the same pages open.
  const [keyIn, keySig] = (process.env.MOCK_KEY || '').split('|');
  const hasKey = !!keyIn && req.headers['signature-input'] === keyIn && req.headers.signature === keySig && req.headers['signature-agent'] === '"https://shopify.com"';
  const refused = !hasKey && (!req.headers['sec-fetch-mode'] || process.env.MOCK_REFUSE === 'all' || (process.env.MOCK_REFUSE_AFTER && pageHits > Number(process.env.MOCK_REFUSE_AFTER)) || (process.env.MOCK_REFUSE && /^\/(cart|products\/[\w-]+)(\/\w+)?\.js$/.test(p)));
  if (refused && !p.startsWith('/__')) {
    res.writeHead(429, { 'Content-Type': 'text/html; charset=UTF-8', 'cf-mitigated': 'challenge' });
    return res.end('<!doctype html><title>Just a moment...</title>');
  }
  const items = cartFor(req, res);
  let body = '';
  for await (const c of req) body += c;
  const html = (code, h) => {
    res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(h);
  };
  const json = (o, code = 200) => {
    res.writeHead(code, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(o));
  };

  if (CUSTOM) {
    const loc = (...u) => u.map((x) => `<url><loc>http://localhost:${PORT}${x}</loc></url>`).join('');
    if (p === '/sitemap_products_1.xml') return html(200, loc('/products/old-tee', '/products/test-tee', '/products/simple-mug'));
    if (p === '/sitemap_collections_1.xml') return html(200, loc('/collections/custom', '/collections/tees'));
    if (p === '/products/old-tee.js') return json({ ...PRODUCT, title: 'Old Tee', handle: 'old-tee', available: false });
    if (p === '/collections/custom') return html(200, layout('Custom', '<h1>Custom</h1><p>No products here yet.</p>', items));
    if (p === '/collections/tees') {
      const card = (pr) => `<li class="em-card"><a href="/products/${pr.handle}" tabindex="-1" aria-hidden="true"><img src="${GIF}" alt="" width="160" height="160"></a><a class="em-card-link" href="/products/${pr.handle}">${pr.title}</a><p class="price">$${(pr.variants[0].price / 100).toFixed(2)}</p></li>`;
      return html(200, layout('Tees', `<h1>Tees</h1><ul style="display:flex;gap:16px;padding:0">${card(PRODUCT)}${card(SIMPLE)}</ul>`, items));
    }
    if (p === '/pages/about') return html(200, layout('About', '<h1>About us</h1><p style="width:190px">Questions? Call <a href="tel:0406424853">0406 424 853 now</a> or <a href="mailto:hi@mock.example">send us a message</a> any time.</p>', items));
    if (p === '/') return html(200, layout('Home', `<h1>Welcome</h1><img src="${GIF}" width="340" height="340" alt="Our shop" fetchpriority="high"><p style="width:190px">Call <a href="tel:0406424853">0406 424 853 today</a> or <a href="/pages/about">send us a message</a> now.</p>${'<p>We sell good tees and strong mugs, made to last for many years.</p>'.repeat(12)}<a href="/products/test-tee">Shop the tee</a>`, items));
  }
  if (p === '/sitemap.xml') return html(200, `<sitemapindex><sitemap><loc>http://localhost:${PORT}/sitemap_products_1.xml</loc></sitemap><sitemap><loc>http://localhost:${PORT}/sitemap_collections_1.xml</loc></sitemap><sitemap><loc>http://localhost:${PORT}/sitemap_pages_1.xml</loc></sitemap></sitemapindex>`);
  if (p === '/sitemap_products_1.xml') return html(200, `<urlset><url><loc>http://localhost:${PORT}/products/test-tee</loc></url><url><loc>http://localhost:${PORT}/products/simple-mug</loc></url></urlset>`);
  if (p === '/sitemap_collections_1.xml') return html(200, `<urlset><url><loc>http://localhost:${PORT}/collections/tees</loc></url></urlset>`);
  if (p === '/sitemap_pages_1.xml') return html(200, `<urlset><url><loc>http://localhost:${PORT}/pages/about</loc></url><url><loc>http://localhost:${PORT}/pages/machines</loc></url></urlset>`);
  if (p === '/robots.txt') return html(200, 'User-agent: *');
  if (p === '/products/test-tee.js') return json(PRODUCT);
  if (p === '/products/simple-mug.js') return json(SIMPLE);
  if (p === '/products.json' || p === '/collections.json') {
    const first = (url.searchParams.get('page') || '1') === '1';
    const product = (pr, body_html) => ({ ...pr, body_html, variants: pr.variants.map((v) => ({ ...v, price: (v.price / 100).toFixed(2) })) });
    // DELIBERATE BUG: a description links to the old website
    if (p === '/products.json') return json({ products: first ? [product(PRODUCT, CUSTOM ? '<p>A good tee.</p>' : '<a href="https://qa-selftest-mock.com/old-tee.html">Old page</a>'), product(SIMPLE, '<p>Goes well with TEE-200.</p>')] : [] });
    return json({ collections: first ? [{ handle: 'tees', title: 'Tees', description: '' }, { handle: 'mugs', title: 'Mugs', description: '' }] : [] });
  }
  // DELIBERATE BUGS: the mug has the title and number of the tee, and shows a total the cart does not charge
  if (p === '/products/test-tee') return html(200, layout(CUSTOM ? 'Test Tee' : 'Test Tee TEE-200', productPage(PRODUCT), items));
  if (p === '/products/simple-mug') return html(200, layout(CUSTOM ? 'Simple Mug' : 'Test Tee TEE-200', productPage(SIMPLE) + (CUSTOM ? '<dl><dt>Total</dt><dd>$15.00</dd></dl>' : '<dl><dt>Deposit</dt><dd>$5.00</dd><dt>Total</dt><dd>$20.00</dd></dl>'), items));
  if (p === '/cart.js') return json(cartJson(items));
  if (p === '/cart/clear.js') {
    items.length = 0;
    return json(cartJson(items));
  }
  if (p === '/cart/add.js') {
    const data = JSON.parse(body || '{}');
    for (const it of data.items || []) {
      const v = [...PRODUCT.variants, ...SIMPLE.variants].find((x) => x.id === Number(it.id));
      if (!v) return json({ status: 422 }, 422);
      const line = items.find((l) => l.variant_id === v.id);
      if (line) line.quantity += it.quantity || 1;
      else items.push({ variant_id: v.id, quantity: it.quantity || 1, price: v.price, title: v.title });
    }
    return json(cartJson(items));
  }
  if (p === '/cart/change.js') {
    const data = JSON.parse(body || '{}');
    const line = items[(data.line || 1) - 1];
    if (line) line.quantity = data.quantity;
    for (let i = items.length - 1; i >= 0; i--) if (!items[i].quantity) items.splice(i, 1);
    return json(cartJson(items));
  }
  if (p === '/cart') {
    const rows = items.map((l, i) => `<tr class="cart-item"><td>${esc(l.title)}</td><td><quantity-input><label for="u${i}">Qty</label><input id="u${i}" name="updates[]" type="number" value="${l.quantity}" data-line="${i + 1}"></quantity-input></td><td><cart-remove-button><a href="#" data-line="${i + 1}" aria-label="Remove">✕</a></cart-remove-button></td></tr>`).join('');
    const total = (cartJson(items).total_price / 100).toFixed(2);
    return html(200, layout('Cart', items.length ? `<h1>Cart</h1><cart-items><table>${rows}</table></cart-items><p class="totals__total-value">$${total}</p><button name="checkout" id="checkout" onclick="location.href='/checkouts/cn/mock'">Check out</button>
<script>
document.querySelectorAll('input[name="updates[]"]').forEach(i=>i.addEventListener('change',async()=>{await fetch('/cart/change.js',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({line:Number(i.dataset.line),quantity:Number(i.value)})});location.reload()}));
document.querySelectorAll('cart-remove-button a').forEach(a=>a.addEventListener('click',async e=>{e.preventDefault();await fetch('/cart/change.js',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({line:Number(a.dataset.line),quantity:0})});location.reload()}));
</script>` : '<h1>Your cart is empty</h1><a href="/collections/all">Continue shopping</a>', items));
  }
  if (p.startsWith('/checkouts/')) return html(200, '<!doctype html><html lang="en"><title>Checkout</title><main><h1>Checkout</h1></main></html>');
  if (p === '/search/suggest.json') return json({ resources: { results: { products: [{ title: 'Test Tee' }] } } });
  if (p === '/search') {
    const q = url.searchParams.get('q') || '';
    if (CUSTOM) return html(200, layout('Search', `<h1>Search: ${esc(q)}</h1><form action="/search"><input name="q" aria-label="Search the store"></form>${/tee|test/i.test(q) ? '<a href="/products/test-tee">Test Tee</a>' : /mug/i.test(q) ? '<a href="/products/simple-mug">Simple Mug</a>' : '<p>No results found. Try another search.</p>'}`, items));
    // DELIBERATE BUG: the exact part number MUG-100 comes second
    const hits = /mug-100/i.test(q) ? '<a href="/products/test-tee">Test Tee</a> <a href="/products/simple-mug">Simple Mug</a>' : /tee|test/i.test(q) ? '<a href="/products/test-tee">Test Tee</a>' : '<p>No results found. Try another search.</p>';
    // DELIBERATE BUG: q reflected without escaping
    return html(200, layout('Search', `<h1>Search: ${q}</h1><form action="/search"><input name="q" aria-label="Search"></form>${hits}`, items));
  }
  if (p.startsWith('/collections')) {
    const card = (pr) => `<li class="grid__item"><div class="card-wrapper product-card-wrapper"><a href="/products/${pr.handle}">${pr.title}</a><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="${pr.title}" width="100" height="100"><span class="price">$${(pr.variants[0].price / 100).toFixed(2)}</span></div></li>`;
    return html(200, layout('Collection', `<h1>Tees</h1><select name="sort_by" aria-label="Sort" onchange="location.search='?sort_by='+this.value"><option value="manual">Featured</option><option value="price-ascending">Price</option></select><ul>${card(PRODUCT)}${card(SIMPLE)}</ul>`, items));
  }
  if (p === '/pages/machines') {
    const cards = (list) => list.map(([name, href, n]) => `<p><a href="${href}"><b>${name}</b> <span>${n} products</span></a></p>`).join('');
    if (CUSTOM) return html(200, layout('Machines', `<h1>By type</h1><p>2 categories, 2 products.</p>${cards([['Tees', '/collections/tees', 1], ['Mugs', '/collections/mugs', 1]])}<a href="/collections/all">Shop all</a>`, items));
    // DELIBERATE BUGS: every card opens all products, and the typed numbers are wrong
    return html(200, layout('Machines', `<h1>By type</h1><p>61 categories.</p>${cards([['Tees', '/collections/all', 9], ['Mugs', '/collections/all', 4], ['CNC88', '/collections/all', 3]])}`, items));
  }
  // Like a store whose public domain is not in the config: this page renders on another host.
  if (p === '/pages/about' && req.headers.host !== `127.0.0.1:${PORT}`) {
    res.writeHead(302, { Location: `http://127.0.0.1:${PORT}${req.url}` });
    return res.end();
  }
  if (p === '/pages/about') {
    // DELIBERATE LAYOUT BUGS (found by the layout sweep, not by the shopper walk)
    return html(200, layout('About', `<h1>About us</h1><p>We sell tees.</p>
<div style="position:relative;max-width:320px"><p style="margin:0;font-size:18px">Free shipping on every order</p><p style="position:absolute;top:4px;left:12px;margin:0;font-size:18px">Returns within 30 days</p></div>
<img src="${STRETCH}" width="120" height="120" alt="Team photo">
<div style="position:relative;display:inline-block;margin-top:20px"><button type="button">Contact us</button><div style="position:absolute;inset:-4px;background:rgba(255,255,255,.02)"></div></div>
<p><button type="button" style="width:90px;height:22px;overflow:hidden;font-size:16px;line-height:20px">Subscribe to our newsletter today</button></p>
<script>fetch('/apps/probe/submit',{method:'POST',body:'{}'}).catch(()=>{});</script>`, items));
  }
  if (p === '/' || p === '') {
    // DELIBERATE BUGS: lazy hero, missing alt
    return html(200, layout('Home', `<h1>Welcome</h1><img src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='800' height='400'/%3E" width="800" height="400" loading="lazy" alt="Hero"><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="10" height="10"><a href="/products/test-tee">Shop the tee</a> <a href="/collections/tees"><b>Tees</b> <span>1 products</span></a> <a href="/pages/machines">All 60 categories</a>`, items));
  }
  if (p === '/account/login') return html(200, layout('Login', '<h1>Login</h1>', items));
  return html(404, layout('Not found', '<h1>Page not found</h1><a href="/">Home</a><form action="/search"><input name="q" aria-label="Search"></form>', items));
});
server.listen(PORT, () => console.log(`mock store on http://localhost:${PORT}`));
