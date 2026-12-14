// QA-CHECKLIST.md §5 Cart and §6 Checkout entry.
import { test, expect, firstVisible, snap, cartJson, clearCart, productJson } from '../support/fixtures.js';

async function seedCart(page, qa, quantity = 1) {
  await clearCart(page);
  const p = qa.templates.product_simple || qa.templates.product;
  test.skip(!p, 'No product URL');
  const prod = await productJson(page, p);
  const v = prod?.variants.find((x) => x.available);
  test.skip(!v, 'No available variant to add');
  const r = await page.request.post('/cart/add.js', { data: { items: [{ id: v.id, quantity }] } });
  expect(r.ok(), `/cart/add.js status ${r.status()}`).toBe(true);
  return { product: prod, variant: v };
}

const money = (s) => Number(String(s || '').replace(/[^\d]/g, '')) || null;

test('cart page: quantity, totals, remove, empty state', { tag: ['@functional', '@smoke'] }, async ({ page, qa }) => {
  test.skip(!['mobile', 'desktop'].includes(qa.device), 'mobile + desktop only');
  const { variant } = await seedCart(page, qa, 1);
  await page.goto(qa.url('/cart'));
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});

  const item = await firstVisible(page, qa.sel('cart_item'), { timeout: 6000 });
  if (!item) {
    qa.record({ check: 'K-item-missing', area: 'functional', severity: 'critical', category: 'bug', title: 'Cart page does not show the added item', page: '/cart', screenshot: await snap(page, qa, 'cart-item') });
    expect(item).not.toBeNull();
    return;
  }

  // Quantity +1 → subtotal updates
  const subtotalBefore = money(await page.locator(qa.sel('cart_subtotal')).first().innerText().catch(() => ''));
  const qty = await firstVisible(page, qa.sel('cart_item_qty'));
  if (qty) {
    const changeResp = page.waitForResponse((r) => /\/cart\/(change|update)(\.js)?/.test(r.url()), { timeout: 10_000 }).catch(() => null);
    await qty.fill('2');
    await qty.press('Tab');
    await changeResp;
    await page.waitForTimeout(1500);
    const cart = await cartJson(page);
    const line = cart?.items.find((i) => i.variant_id === variant.id);
    if (!line || line.quantity !== 2) {
      // Tracked inventory of 1 can legitimately cap the quantity: then a human must check.
      const capped = !!variant.inventory_management;
      qa.record({ check: 'K-qty-change', area: 'functional', severity: 'critical', category: capped ? 'needs-human' : 'bug', title: 'Changing quantity in cart does not update the cart', page: '/cart', expected: 'quantity 2', actual: `quantity ${line?.quantity}`, screenshot: await snap(page, qa, 'cart-qty') });
    } else {
      const subtotalAfter = money(await page.locator(qa.sel('cart_subtotal')).first().innerText().catch(() => ''));
      if (subtotalBefore && subtotalAfter && subtotalAfter <= subtotalBefore) {
        qa.record({ check: 'K-subtotal', area: 'functional', severity: 'high', category: 'bug', title: 'Subtotal on page does not update after quantity change', page: '/cart', expected: `> ${subtotalBefore}`, actual: String(subtotalAfter) });
      }
    }
  } else {
    qa.record({ check: 'K-qty-input', area: 'functional', severity: 'medium', category: 'needs-human', title: 'No quantity input found in cart', page: '/cart' });
  }

  // Checkout button present
  const checkout = await firstVisible(page, qa.sel('cart_checkout'));
  if (!checkout) qa.record({ check: 'K-checkout-btn', area: 'functional', severity: 'critical', category: 'bug', title: 'No checkout button on cart page', page: '/cart', screenshot: await snap(page, qa, 'cart-checkout') });

  // Remove → empty state with continue-shopping link
  const remove = await firstVisible(page, qa.sel('cart_remove'));
  if (remove) {
    await remove.click();
    await page.waitForTimeout(2000);
    const cart = await cartJson(page);
    if (cart?.item_count) qa.record({ check: 'K-remove', area: 'functional', severity: 'high', category: 'bug', title: 'Remove item does not empty the cart', page: '/cart', actual: `item_count ${cart.item_count}` });
    else {
      await page.reload();
      const links = await page.locator('main a[href^="/collections"], main a[href="/"]').count();
      if (!links) qa.record({ check: 'K-empty-state', area: 'ux', severity: 'low', category: 'bug', title: 'Empty cart has no continue-shopping link', page: '/cart', screenshot: await snap(page, qa, 'cart-empty') });
    }
  } else {
    qa.record({ check: 'K-remove-missing', area: 'functional', severity: 'high', category: 'needs-human', title: 'No remove control on cart line', page: '/cart' });
  }
  await clearCart(page);
});

test('cart drawer: opens after add, updates', { tag: ['@functional'] }, async ({ page, qa }) => {
  test.skip(!['mobile', 'desktop'].includes(qa.device), 'mobile + desktop only');
  await seedCart(page, qa, 1);
  await page.goto(qa.url('/'));
  const icon = await firstVisible(page, qa.sel('cart_icon'));
  test.skip(!icon, 'No cart icon');
  await icon.click();
  await page.waitForTimeout(1500);
  if (page.url().includes('/cart')) test.skip(true, 'Theme uses cart page, not drawer');
  const drawer = await firstVisible(page, qa.sel('cart_drawer'), { timeout: 4000 });
  if (!drawer) {
    qa.record({ check: 'K-drawer', area: 'functional', severity: 'high', category: 'needs-human', title: 'Cart icon click shows neither drawer nor cart page', page: '/', screenshot: await snap(page, qa, 'drawer') });
    return;
  }
  const items = await drawer.locator('[class*="cart-item"], [class*="line-item"]').count();
  if (!items) qa.record({ check: 'K-drawer-items', area: 'functional', severity: 'critical', category: 'bug', title: 'Cart drawer opens but shows no items', page: '/', screenshot: await snap(page, qa, 'drawer-items') });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(600);
  if (await drawer.isVisible().catch(() => false)) {
    const stillOpen = await drawer.evaluate((el) => el.classList.contains('active') || el.hasAttribute('open') || el.getAttribute('aria-hidden') === 'false');
    if (stillOpen) qa.record({ check: 'K-drawer-escape', area: 'a11y', severity: 'medium', category: 'bug', title: 'Esc does not close the cart drawer', page: '/', wcag: '2.1.2' });
  }
  await clearCart(page);
});

test('checkout entry: reach checkout, then STOP', { tag: ['@functional', '@smoke'] }, async ({ page, qa, monitor }) => {
  test.skip(!['mobile', 'desktop'].includes(qa.device), 'mobile + desktop only');
  await seedCart(page, qa, 1);
  await page.goto(qa.url('/cart'));
  const checkout = await firstVisible(page, qa.sel('cart_checkout'), { timeout: 6000 });
  test.skip(!checkout, 'Checkout button missing (reported by cart test)');
  await Promise.all([page.waitForURL(/\/checkouts?\//, { timeout: 30_000 }).catch(() => {}), checkout.click()]);
  const reached = /\/checkouts?\//.test(page.url());
  if (!reached) {
    qa.record({ check: 'K-checkout-reach', area: 'functional', severity: 'critical', category: 'needs-human', title: 'Checkout button does not reach checkout', page: '/cart', actual: page.url(), screenshot: await snap(page, qa, 'checkout-reach') });
  }
  expect(reached, 'reached /checkouts/').toBe(true);
  // Live/client store: stop here. Never pay. (Requests beyond this point are blocked by the safety net.)
  await page.goto(qa.url('/cart'));
  await clearCart(page);
  void monitor;
});
