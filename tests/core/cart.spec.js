// QA-CHECKLIST.md §5 Cart and §6 Checkout entry.
import { test, expect, gotoStore, storeFetch, stopNotTested, stopIfRefused, refusalCount, firstVisible, snap, cartJson, clearCart, productJson, isCartPage, pollUntil } from '../support/fixtures.js';

async function seedCart(page, qa, quantity = 1) {
  // Read-only live audit: no cart writes, no checkout (CLAUDE.md hard rule 1).
  test.skip(qa.isLiveAudit, 'live audit is read-only: cart tests run on preview themes only');
  await clearCart(page);
  const p = qa.templates.product_simple || qa.templates.product;
  test.skip(!p, 'No product URL');
  const prod = await productJson(page, p);
  const v = prod?.variants.find((x) => x.available);
  test.skip(!v, 'No available variant to add');
  const r = await storeFetch(page, '/cart/add.js', { method: 'POST', json: { items: [{ id: v.id, quantity }] } });
  if (r.refused) stopNotTested('Adding a product to the cart');
  expect(r.ok, `/cart/add.js status ${r.status}`).toBe(true);
  return { product: prod, variant: v };
}

const money = (s) => Number(String(s || '').replace(/[^\d]/g, '')) || null;

test('cart page: quantity, totals, remove, empty state', { tag: ['@functional', '@smoke'] }, async ({ page, qa }) => {
  test.skip(qa.device !== 'mobile' && !qa.isPrimary, 'mobile + largest device only');
  const { variant } = await seedCart(page, qa, 1);
  await gotoStore(page, qa.url('/cart'));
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
    const refusedBefore = refusalCount(page);
    const changeResp = page.waitForResponse((r) => /\/cart\/(change|update)(\.js)?/.test(r.url()), { timeout: 10_000 }).catch(() => null);
    await qty.fill('2');
    await qty.press('Tab');
    await changeResp;
    // Wait for the cart to hold 2 (not a fixed sleep); themes may still reload/re-render after.
    const lineOf = (c) => c?.items.find((i) => i.variant_id === variant.id);
    const cart = await pollUntil(async () => {
      const c = await cartJson(page);
      return lineOf(c)?.quantity === 2 ? c : null;
    }, { timeout: 5000 }) || (await cartJson(page));
    const line = lineOf(cart);
    if (!line || line.quantity !== 2) {
      stopIfRefused(page, refusedBefore, 'Changing quantity in cart');
      // Tracked inventory of 1 can legitimately cap the quantity: then a human must check.
      const capped = !!variant.inventory_management;
      qa.record({ check: 'K-qty-change', area: 'functional', severity: 'critical', category: capped ? 'needs-human' : 'bug', title: 'Changing quantity in cart does not update the cart', page: '/cart', expected: 'quantity 2', actual: `quantity ${line?.quantity}`, screenshot: await snap(page, qa, 'cart-qty', [{ target: qa.sel('cart_item_qty'), label: 'Quantity does not update' }]) });
    } else {
      const readSubtotal = async () => money(await page.locator(qa.sel('cart_subtotal')).first().innerText().catch(() => ''));
      // The page re-renders after the cart changed: give the subtotal up to 5 s to update.
      if (subtotalBefore) await pollUntil(async () => (await readSubtotal()) > subtotalBefore, { timeout: 5000 });
      const subtotalAfter = await readSubtotal();
      if (subtotalBefore && subtotalAfter && subtotalAfter <= subtotalBefore) {
        qa.record({ check: 'K-subtotal', area: 'functional', severity: 'high', category: 'bug', title: 'Subtotal on page does not update after quantity change', page: '/cart', expected: `> ${subtotalBefore}`, actual: String(subtotalAfter) });
      }
    }
    // Themes that reload or re-render the cart after a change: let that finish before the next step.
    await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
  } else {
    qa.notFound('a quantity box in the cart', { check: 'K-qty-input', page: '/cart' });
  }

  // Checkout button present
  const checkout = await firstVisible(page, qa.sel('cart_checkout'));
  if (!checkout) qa.notFound('the Check out button on the cart page', { check: 'K-checkout-btn', severity: 'high', page: '/cart', screenshot: await snap(page, qa, 'cart-checkout') });

  // Remove → empty state with continue-shopping link
  const remove = await firstVisible(page, qa.sel('cart_remove'));
  if (remove) {
    const refusedBefore = refusalCount(page);
    await remove.click();
    // Wait until the cart is empty (up to 6 s) instead of a fixed sleep.
    const cart = await pollUntil(async () => {
      const c = await cartJson(page);
      return c && !c.item_count ? c : null;
    }, { timeout: 6000 }) || (await cartJson(page));
    if (cart?.item_count) stopIfRefused(page, refusedBefore, 'Removing an item from the cart');
    if (cart?.item_count) qa.record({ check: 'K-remove', area: 'functional', severity: 'high', category: 'bug', title: 'Remove item does not empty the cart', page: '/cart', actual: `item_count ${cart.item_count}` });
    else {
      // The theme may still be reloading itself after the remove: let it settle, retry once.
      await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
      await page.reload().catch(() => page.goto(qa.url('/cart')));
      // Themes write these links as a path or a full address, and may render them late.
      const back = page.locator('main a[href*="/collections"], main a[href="/"], main a[href$=".myshopify.com/"]').first();
      if (!(await back.waitFor({ state: 'attached', timeout: 4000 }).then(() => true, () => false))) qa.record({ check: 'K-empty-state', area: 'ux', severity: 'low', category: 'bug', title: 'Empty cart has no continue-shopping link', page: '/cart', screenshot: await snap(page, qa, 'cart-empty') });
    }
  } else {
    qa.notFound('a remove button on the cart line', { check: 'K-remove-missing', page: '/cart' });
  }
  await clearCart(page);
});

test('cart drawer: opens after add, updates', { tag: ['@functional'] }, async ({ page, qa }) => {
  test.skip(qa.device !== 'mobile' && !qa.isPrimary, 'mobile + largest device only');
  await seedCart(page, qa, 1);
  await gotoStore(page, qa.url('/'));
  const icon = await firstVisible(page, qa.sel('cart_icon'));
  test.skip(!icon, 'No cart icon');
  await icon.click();
  await page.waitForTimeout(1500);
  if (isCartPage(page)) test.skip(true, 'Theme uses cart page, not drawer');
  const drawer = await firstVisible(page, qa.sel('cart_drawer'), { timeout: 4000 });
  if (!drawer) {
    qa.record({ check: 'K-drawer', area: 'functional', severity: 'high', category: 'needs-human', title: 'Cart icon click shows neither drawer nor cart page', page: '/', screenshot: await snap(page, qa, 'drawer') });
    return;
  }
  const items = await drawer.locator(qa.sel('cart_item')).count();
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
  test.skip(qa.device !== 'mobile' && !qa.isPrimary, 'mobile + largest device only');
  await seedCart(page, qa, 1);
  await gotoStore(page, qa.url('/cart'));
  const checkout = await firstVisible(page, qa.sel('cart_checkout'), { timeout: 6000 });
  test.skip(!checkout, 'Checkout button missing (reported by cart test)');
  const refusedBefore = refusalCount(page);
  await Promise.all([page.waitForURL(/\/checkouts?\//, { timeout: 30_000 }).catch(() => {}), checkout.click()]);
  const reached = /\/checkouts?\//.test(page.url());
  if (!reached) {
    stopIfRefused(page, refusedBefore, 'Opening checkout');
    qa.record({ check: 'K-checkout-reach', area: 'functional', severity: 'critical', category: 'needs-human', title: 'Checkout button does not reach checkout', page: '/cart', actual: page.url(), screenshot: await snap(page, qa, 'checkout-reach', [{ target: qa.sel('cart_checkout'), label: 'Does not reach checkout' }]) });
  }
  expect(reached, 'reached /checkouts/').toBe(true);
  // Live/client store: stop here. Never pay. (Requests beyond this point are blocked by the safety net.)
  await gotoStore(page, qa.url('/cart'));
  await clearCart(page);
  void monitor;
});
