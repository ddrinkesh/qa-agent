// QA-CHECKLIST.md §4 Product. Critical path: add to cart.
import { test, expect, gotoTemplate, firstVisible, snap, cartJson, clearCart, productJson } from '../support/fixtures.js';

// Each test has its own browser context, so its own cart.

test('product: variant selection updates URL, price, availability', { tag: ['@functional'] }, async ({ page, qa }) => {
  test.skip(!['mobile', 'desktop'].includes(qa.device), 'mobile + desktop only');
  const { path } = await gotoTemplate(page, qa, 'product');
  const product = await productJson(page, path);
  test.skip(!product || product.variants.length < 2, 'Product has < 2 variants');

  const inputs = page.locator(qa.sel('variant_inputs'));
  const n = await inputs.count();
  if (n === 0) {
    qa.record({ check: 'P-variant-picker', area: 'functional', severity: 'critical', category: 'needs-human', title: 'Multi-variant product has no visible variant picker', page: path, screenshot: await snap(page, qa, 'variant-picker') });
    expect.soft(n).toBeGreaterThan(0);
    return;
  }
  const startUrl = page.url();
  // Pick a different option value: last radio, or 2nd option of the first select
  const first = inputs.first();
  const tag = await first.evaluate((el) => el.tagName.toLowerCase());
  if (tag === 'select') {
    const vals = await first.locator('option').evaluateAll((os) => os.map((o) => o.value));
    await first.selectOption(vals[vals.length - 1]);
  } else {
    const target = inputs.nth(n - 1);
    const id = await target.getAttribute('id');
    const label = id ? page.locator(`label[for="${id}"]`) : null;
    if (label && (await label.count())) await label.first().click();
    else await target.check({ force: true });
  }
  await page.waitForTimeout(1500);
  const url = page.url();
  const changed = url !== startUrl && /[?&]variant=\d+/.test(url);
  expect.soft(changed, 'variant change updates ?variant=').toBe(true);
  if (!changed) qa.record({ check: 'P-variant-url', area: 'functional', severity: 'high', category: 'bug', title: 'Variant change does not update ?variant= in URL', page: path, expected: '?variant=<id>', actual: url, steps: ['Open product', 'Pick another option value'], screenshot: await snap(page, qa, 'variant-url') });

  // Selected variant availability matches add-to-cart button state
  const vid = Number((url.match(/variant=(\d+)/) || [])[1]);
  const v = product.variants.find((x) => x.id === vid);
  const btn = await firstVisible(page, qa.sel('add_to_cart'));
  if (v && btn) {
    const disabled = await btn.isDisabled();
    if (!v.available && !disabled) qa.record({ check: 'P-soldout-enabled', area: 'functional', severity: 'high', category: 'bug', title: 'Sold-out variant still has an enabled Add to cart button', page: path, evidence: `variant ${v.id}` });
    if (v.available && disabled) qa.record({ check: 'P-available-disabled', area: 'functional', severity: 'critical', category: 'bug', title: 'Available variant has a disabled Add to cart button', page: path, evidence: `variant ${v.id}`, screenshot: await snap(page, qa, 'atc-disabled') });
    // Price shows the variant price
    const priceText = (await page.locator(qa.sel('price')).first().innerText().catch(() => '')).replace(/\s+/g, ' ');
    const digits = priceText.replace(/[^\d]/g, '');
    const expectCents = String(v.price);
    if (digits && !digits.includes(expectCents.replace(/0+$/, '')) && !expectCents.includes(digits.replace(/0+$/, ''))) {
      qa.record({ check: 'P-variant-price', area: 'functional', severity: 'high', category: 'needs-human', title: 'Displayed price may not match selected variant', page: path, expected: `${v.price} (cents)`, actual: priceText.slice(0, 60) });
    }
  }
});

test('product: add to cart (critical path)', { tag: ['@functional', '@smoke'] }, async ({ page, qa }) => {
  test.skip(!['mobile', 'desktop'].includes(qa.device), 'mobile + desktop only');
  await clearCart(page);
  const key = qa.templates.product_simple ? 'product_simple' : 'product';
  const { path } = await gotoTemplate(page, qa, key);
  const before = (await cartJson(page))?.item_count ?? 0;

  const btn = await firstVisible(page, qa.sel('add_to_cart'), { timeout: 8000 });
  if (!btn) {
    qa.record({ check: 'P-atc-missing', area: 'functional', severity: 'critical', category: 'needs-human', title: 'Add to cart button not found', page: path, screenshot: await snap(page, qa, 'atc-missing') });
    expect(btn, 'Add to cart button').not.toBeNull();
    return;
  }
  test.skip(await btn.isDisabled(), 'Product sold out; set pages.product_simple to an in-stock product');

  const addResp = page.waitForResponse((r) => /\/cart\/add(\.js)?/.test(r.url()) && r.request().method() === 'POST', { timeout: 15_000 }).catch(() => null);
  await btn.click();
  const resp = await addResp;
  await page.waitForTimeout(1500);
  const after = (await cartJson(page))?.item_count ?? 0;

  const ok = after > before;
  if (!ok) {
    qa.record({
      check: 'P-atc', area: 'functional', severity: 'critical', category: 'bug', title: 'Add to cart does not add the item',
      page: path, steps: ['Open product', 'Click Add to cart'], expected: `cart item_count > ${before}`, actual: `item_count ${after}; /cart/add status ${resp?.status() ?? 'no request'}`,
      screenshot: await snap(page, qa, 'atc-fail'),
    });
  }
  expect(after, 'cart count after add to cart').toBeGreaterThan(before);

  // UI feedback: drawer / notification / redirect / count bubble
  const feedback = page.url().includes('/cart') || !!(await firstVisible(page, `${qa.sel('cart_drawer')}, ${qa.sel('cart_notification')}`, { timeout: 2000 })) || !!(await firstVisible(page, qa.sel('cart_count'), { timeout: 1000 }));
  if (!feedback) qa.record({ check: 'P-atc-feedback', area: 'ux', severity: 'high', category: 'bug', title: 'No visible feedback after Add to cart', page: path, screenshot: await snap(page, qa, 'atc-feedback') });

  const countEl = await firstVisible(page, qa.sel('cart_count'), { timeout: 1000 });
  if (countEl) {
    const shown = Number((await countEl.innerText()).replace(/\D/g, ''));
    if (shown && shown !== after) qa.record({ check: 'P-cart-count', area: 'functional', severity: 'medium', category: 'bug', title: 'Header cart count does not match cart', page: path, expected: String(after), actual: String(shown) });
  }
  await clearCart(page);
});

test('product: quantity rules, media, structured data', { tag: ['@functional', '@seo'] }, async ({ page, qa }) => {
  test.skip(qa.device !== 'desktop', 'desktop only');
  const { path } = await gotoTemplate(page, qa, 'product');

  const qty = await firstVisible(page, qa.sel('quantity_input'));
  if (qty) {
    const attrs = await qty.evaluate((el) => ({ min: el.min, type: el.type, label: !!(el.labels?.length || el.getAttribute('aria-label')) }));
    if (!attrs.label) qa.record({ check: 'P-qty-label', area: 'a11y', severity: 'medium', category: 'bug', title: 'Quantity input has no label', page: path, wcag: '1.3.1', safe_fix: true });
    if (attrs.type !== 'number') qa.record({ check: 'P-qty-type', area: 'ux', severity: 'low', category: 'bug', title: 'Quantity input is not type="number"', page: path });
  }

  // JSON-LD Product
  const ld = await page.$$eval('script[type="application/ld+json"]', (ss) => ss.map((s) => s.textContent));
  const parsed = [];
  for (const t of ld) {
    try {
      const j = JSON.parse(t);
      parsed.push(...(Array.isArray(j) ? j : j['@graph'] || [j]));
    } catch {
      qa.record({ check: 'P-jsonld-invalid', area: 'seo', severity: 'medium', category: 'bug', title: 'Invalid JSON-LD block', page: path, evidence: t.slice(0, 200) });
    }
  }
  const prod = parsed.find((x) => /Product|ProductGroup/.test(x['@type']));
  if (!prod) qa.record({ check: 'P-jsonld-missing', area: 'seo', severity: 'medium', category: 'bug', title: 'No Product structured data', page: path, fix: "Add {{ product | structured_data }} in a JSON-LD script." });
  else {
    const offers = prod.offers || prod.hasVariant?.[0]?.offers;
    if (!prod.name || !offers) qa.record({ check: 'P-jsonld-fields', area: 'seo', severity: 'low', category: 'bug', title: 'Product JSON-LD missing name or offers', page: path });
  }

  // Media: images have alt, gallery thumbnails are buttons
  const media = await page.$$eval('main [class*="media"] img, main [class*="gallery"] img', (imgs) => imgs.slice(0, 20).map((i) => i.getAttribute('alt')));
  const noAlt = media.filter((a) => a === null).length;
  if (noAlt) qa.record({ check: 'P-media-alt', area: 'a11y', severity: 'medium', category: 'bug', title: `${noAlt} product media image(s) without alt attribute`, page: path, wcag: '1.1.1', safe_fix: true });
});
