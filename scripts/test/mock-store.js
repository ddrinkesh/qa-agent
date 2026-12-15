#!/usr/bin/env node
// Minimal Dawn-like mock storefront for engine self-tests (no real store needed).
// It contains DELIBERATE defects so the end-to-end test can prove detection:
//   - home hero image is lazy-loaded            → H-hero-lazy
//   - home has an <img> without alt              → axe image-alt
//   - search page reflects q without escaping   → B6-search-xss (Critical)
//   - about page: text on text, stretched image, button under a layer, cut-off button text
//                                                → L-text-overlap, L-image-stretched, L-covered-control, L-text-clipped
// Usage: node scripts/test/mock-store.js [port]
import http from 'node:http';

const PORT = Number(process.argv[2] || 4599);
const carts = new Map();
// Theme rendering like Shopify: ?preview_theme_id=<id> shows that theme, otherwise the live one.
const PREVIEW = { id: 123456789, name: 'QA Preview', role: 'unpublished' };
const LIVE = { id: 999999999, name: 'Live Dawn', role: 'main' };
let THEME = LIVE;
let beaconHits = 0; // analytics beacons that reached the "store" (must stay 0)
const PRODUCT = {
  id: 1, title: 'Test Tee', handle: 'test-tee', available: true,
  variants: [
    { id: 101, title: 'S', price: 2000, available: true, inventory_management: null },
    { id: 102, title: 'M', price: 2500, available: true, inventory_management: null },
  ],
};
const SIMPLE = { id: 2, title: 'Simple Mug', handle: 'simple-mug', available: true, variants: [{ id: 201, title: 'Default', price: 1500, available: true, inventory_management: null }] };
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

const layout = (title, body, items = []) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>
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
  if (p === '/__beacons') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ hits: beaconHits }));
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

  if (p === '/sitemap.xml') return html(200, `<sitemapindex><sitemap><loc>http://localhost:${PORT}/sitemap_products_1.xml</loc></sitemap><sitemap><loc>http://localhost:${PORT}/sitemap_collections_1.xml</loc></sitemap><sitemap><loc>http://localhost:${PORT}/sitemap_pages_1.xml</loc></sitemap></sitemapindex>`);
  if (p === '/sitemap_products_1.xml') return html(200, `<urlset><url><loc>http://localhost:${PORT}/products/test-tee</loc></url><url><loc>http://localhost:${PORT}/products/simple-mug</loc></url></urlset>`);
  if (p === '/sitemap_collections_1.xml') return html(200, `<urlset><url><loc>http://localhost:${PORT}/collections/tees</loc></url></urlset>`);
  if (p === '/sitemap_pages_1.xml') return html(200, `<urlset><url><loc>http://localhost:${PORT}/pages/about</loc></url></urlset>`);
  if (p === '/robots.txt') return html(200, 'User-agent: *');
  if (p === '/products/test-tee.js') return json(PRODUCT);
  if (p === '/products/simple-mug.js') return json(SIMPLE);
  if (p === '/products/test-tee') return html(200, layout('Test Tee', productPage(PRODUCT), items));
  if (p === '/products/simple-mug') return html(200, layout('Simple Mug', productPage(SIMPLE), items));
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
    const hits = /tee|test/i.test(q) ? '<a href="/products/test-tee">Test Tee</a>' : '<p>No results found. Try another search.</p>';
    // DELIBERATE BUG: q reflected without escaping
    return html(200, layout('Search', `<h1>Search: ${q}</h1><form action="/search"><input name="q" aria-label="Search"></form>${hits}`, items));
  }
  if (p.startsWith('/collections')) {
    const card = (pr) => `<li class="grid__item"><div class="card-wrapper product-card-wrapper"><a href="/products/${pr.handle}">${pr.title}</a><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="${pr.title}" width="100" height="100"><span class="price">$${(pr.variants[0].price / 100).toFixed(2)}</span></div></li>`;
    return html(200, layout('Collection', `<h1>Tees</h1><select name="sort_by" aria-label="Sort" onchange="location.search='?sort_by='+this.value"><option value="manual">Featured</option><option value="price-ascending">Price</option></select><ul>${card(PRODUCT)}${card(SIMPLE)}</ul>`, items));
  }
  if (p === '/pages/about') {
    // DELIBERATE LAYOUT BUGS (found by the layout sweep, not by the shopper walk)
    return html(200, layout('About', `<h1>About us</h1><p>We sell tees.</p>
<div style="position:relative;max-width:320px"><p style="margin:0;font-size:18px">Free shipping on every order</p><p style="position:absolute;top:4px;left:12px;margin:0;font-size:18px">Returns within 30 days</p></div>
<img src="${STRETCH}" width="120" height="120" alt="Team photo">
<div style="position:relative;display:inline-block;margin-top:20px"><button type="button">Contact us</button><div style="position:absolute;inset:-4px;background:rgba(255,255,255,.02)"></div></div>
<p><button type="button" style="width:90px;height:22px;overflow:hidden;font-size:16px;line-height:20px">Subscribe to our newsletter today</button></p>`, items));
  }
  if (p === '/' || p === '') {
    // DELIBERATE BUGS: lazy hero, missing alt
    return html(200, layout('Home', `<h1>Welcome</h1><img src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='800' height='400'/%3E" width="800" height="400" loading="lazy" alt="Hero"><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="10" height="10"><a href="/products/test-tee">Shop the tee</a>`, items));
  }
  if (p === '/account/login') return html(200, layout('Login', '<h1>Login</h1>', items));
  return html(404, layout('Not found', '<h1>Page not found</h1><a href="/">Home</a><form action="/search"><input name="q" aria-label="Search"></form>', items));
});
server.listen(PORT, () => console.log(`mock store on http://localhost:${PORT}`));
