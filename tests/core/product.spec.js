// QA-CHECKLIST.md §4 Product. Critical path: add to cart.
import { test, expect, gotoTemplate, stopIfRefused, refusalCount, firstVisible, snap, cartJson, clearCart, productJson, isCartPage, pollUntil } from '../support/fixtures.js';

/** Amounts shown in a price text, as digit strings: "$1,234.50 $25" → ["123450", "25"]. */
const shownAmounts = (text) => (text.match(/\d+(?:[.,\s\u00a0\u202f']\d{3})*(?:[.,]\d{1,2})?/g) || []).map((n) => n.replace(/\D/g, '').replace(/^0+(?=\d)/, ''));
/** Exact match of a displayed price with a variant price in cents ($25.00 = 2500, or $25 = 25 when whole). */
const priceShown = (text, cents) => shownAmounts(text).some((d) => d === String(cents) || (cents % 100 === 0 && d === String(cents / 100)));

// Each test has its own browser context, so its own cart.

test('product: variant selection updates URL, price, availability', { tag: ['@functional'] }, async ({ page, qa }) => {
  test.skip(qa.device !== 'mobile' && !qa.isPrimary, 'mobile + largest device only');
  const { path } = await gotoTemplate(page, qa, 'product');
  const product = await productJson(page, path);
  test.skip(!product || product.variants.length < 2, 'Product has < 2 variants');

  const inputs = page.locator(qa.sel('variant_inputs'));
  const n = await inputs.count();
  if (n === 0) {
    qa.notFound('the option picker (the product has several options)', { check: 'P-variant-picker', severity: 'high', page: path, screenshot: await snap(page, qa, 'variant-picker') });
    return;
  }
  const startUrl = page.url();
  // Pick a different option value: the first unchecked radio whose value differs from its
  // group's current selection, or a select with another option (single-value groups are skipped).
  const pick = await inputs.evaluateAll((els) => {
    for (let i = 0; i < els.length; i++) {
      const el = els[i];
      if (el.tagName === 'SELECT') {
        const other = [...el.options].find((o) => !o.disabled && o.value !== el.value);
        if (other) return { i, kind: 'select', value: other.value };
      } else if (el.type === 'radio' && !el.checked && !el.disabled) {
        const group = el.name ? els.filter((x) => x.type === 'radio' && x.name === el.name) : [];
        const current = group.find((x) => x.checked)?.value;
        if (el.value !== current) return { i, kind: 'radio' };
      }
    }
    return null;
  });
  test.skip(!pick, 'Variant picker has no other option value to select');
  const target = inputs.nth(pick.i);
  if (pick.kind === 'select') await target.selectOption(pick.value);
  else {
    const id = await target.getAttribute('id');
    const label = id ? page.locator(`label[for="${id}"]`) : null;
    if (label && (await label.count())) await label.first().click();
    else await target.check({ force: true });
  }
  // Wait for ?variant= to change (up to 5 s) instead of a fixed sleep.
  await page.waitForURL((u) => u.href !== startUrl && /[?&]variant=\d+/.test(u.href), { timeout: 5000 }).catch(() => {});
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
    if (v.available && disabled) qa.record({ check: 'P-available-disabled', area: 'functional', severity: 'critical', category: 'bug', title: 'Available variant has a disabled Add to cart button', page: path, evidence: `variant ${v.id}`, screenshot: await snap(page, qa, 'atc-disabled', [{ target: qa.sel('add_to_cart'), label: 'Disabled but in stock' }]) });
    // Price shows the variant price (exact amount; the theme may re-render it after the URL change)
    const readPrice = async () => (await page.locator(qa.sel('price')).first().innerText().catch(() => '')).replace(/\s+/g, ' ');
    await pollUntil(async () => priceShown(await readPrice(), v.price), { timeout: 5000 });
    const priceText = await readPrice();
    if (/\d/.test(priceText) && !priceShown(priceText, v.price)) {
      qa.record({ check: 'P-variant-price', area: 'functional', severity: 'high', category: 'needs-human', title: 'Displayed price may not match selected variant', page: path, expected: `${v.price} (cents)`, actual: priceText.slice(0, 60) });
    }
  }
});

test('product: add to cart (critical path)', { tag: ['@functional', '@smoke'] }, async ({ page, qa }) => {
  test.skip(qa.isLiveAudit, 'live audit is read-only: cart tests run on preview themes only');
  test.skip(qa.device !== 'mobile' && !qa.isPrimary, 'mobile + largest device only');
  await clearCart(page);
  const key = qa.templates.product_simple ? 'product_simple' : 'product';
  const { path } = await gotoTemplate(page, qa, key);
  const before = (await cartJson(page))?.item_count ?? 0;

  const btn = await firstVisible(page, qa.sel('add_to_cart'), { timeout: 8000 });
  if (!btn) {
    qa.notFound('the Add to cart button', { check: 'P-atc-missing', severity: 'high', page: path, screenshot: await snap(page, qa, 'atc-missing') });
    return;
  }
  test.skip(await btn.isDisabled(), 'Product sold out; set pages.product_simple to an in-stock product');

  const addResp = page.waitForResponse((r) => /\/cart\/add(\.js)?/.test(r.url()) && r.request().method() === 'POST', { timeout: 15_000 }).catch(() => null);
  const refusedBefore = refusalCount(page);
  // What the page says it will add: the hidden variant id and the quantity box.
  const wanted = await btn.evaluate((el) => {
    const form = el.form || el.closest('form') || document.querySelector('form[action*="/cart/add"]');
    const data = form ? new FormData(form) : null;
    return { id: Number(data?.get('id')) || null, qty: Number(data?.get('quantity')) || 1 };
  }).catch(() => ({ id: null, qty: 1 }));
  await btn.click();
  const resp = await addResp;
  // Wait for the cart to grow (up to 5 s) instead of a fixed sleep.
  const after = (await pollUntil(async () => {
    const c = (await cartJson(page))?.item_count ?? 0;
    return c > before ? c : 0;
  }, { timeout: 5000 })) || ((await cartJson(page))?.item_count ?? 0);

  const ok = after > before;
  if (!ok) {
    stopIfRefused(page, refusedBefore, 'Add to cart');
    qa.record({
      check: 'P-atc', area: 'functional', severity: 'critical', category: 'bug', title: 'Add to cart does not add the item',
      page: path, steps: ['Open product', 'Click Add to cart'], expected: `cart item_count > ${before}`, actual: `item_count ${after}; /cart/add status ${resp?.status() ?? 'no request'}`,
      screenshot: await snap(page, qa, 'atc-fail', [{ target: btn, label: 'Adds nothing' }], { title: 'Add to cart does not add the item' }),
    });
  }
  expect(after, 'cart count after add to cart').toBeGreaterThan(before);

  // The right thing was added: same option, same quantity.
  if (ok && wanted.id) {
    const items = (await cartJson(page))?.items || [];
    const line = items.find((i) => i.variant_id === wanted.id);
    if (!line || line.quantity !== wanted.qty) qa.record({ check: 'P-atc-wrong-item', area: 'functional', severity: 'critical', category: 'bug', title: 'Add to cart adds another option or quantity than the one picked', page: path, steps: ['Open product', 'Click Add to cart', 'Open /cart.js'], expected: `variant ${wanted.id}, quantity ${wanted.qty}`, actual: items.map((i) => `variant ${i.variant_id}, quantity ${i.quantity}`).join('; ') || 'empty cart' });
  }

  // UI feedback: drawer / notification / redirect / count bubble
  // Polled for up to 3 s: drawers and notifications open after the add response.
  const feedback = await pollUntil(async () => isCartPage(page) || !!(await firstVisible(page, `${qa.sel('cart_drawer')}, ${qa.sel('cart_notification')}`, { timeout: 500 })) || !!(await firstVisible(page, qa.sel('cart_count'), { timeout: 500 })), { timeout: 3000 });
  if (!feedback) qa.record({ check: 'P-atc-feedback', area: 'ux', severity: 'high', category: 'bug', title: 'No visible feedback after Add to cart', page: path, screenshot: await snap(page, qa, 'atc-feedback', [{ target: btn, label: 'No feedback after tap' }]) });

  const countEl = await firstVisible(page, qa.sel('cart_count'), { timeout: 1000 });
  if (countEl) {
    const readCount = async () => Number((await countEl.innerText().catch(() => '')).replace(/\D/g, ''));
    await pollUntil(async () => (await readCount()) === after, { timeout: 3000 });
    const shown = await readCount();
    if (shown && shown !== after) qa.record({ check: 'P-cart-count', area: 'functional', severity: 'medium', category: 'bug', title: 'Header cart count does not match cart', page: path, expected: String(after), actual: String(shown) });
  }
  await clearCart(page);
});

test('product: quantity rules, media, structured data', { tag: ['@functional', '@seo'] }, async ({ page, qa }) => {
  test.skip(!qa.isPrimary, 'largest selected device only (desktop if selected)');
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
