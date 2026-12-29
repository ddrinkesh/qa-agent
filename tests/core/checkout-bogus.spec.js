// QA-CHECKLIST.md §6 full checkout. DEV STORES ONLY with the Bogus Gateway.
// Runs only when the store config has dev_store: true AND checkout_mode: full_bogus
// (config validation refuses full_bogus without dev_store). CLAUDE.md hard rule 2.
import { test, expect, storeFetch, stopNotTested, firstVisible, snap, clearCart, productJson, pollUntil } from '../support/fixtures.js';

const ADDRESS = { email: 'qa-bot@example.com', firstName: 'QA', lastName: 'Test', address1: '150 Elgin St', city: 'Ottawa', postalCode: 'K2P 1L4', phone: '' };

async function fillIfVisible(page, selector, value) {
  const el = await firstVisible(page, selector, { timeout: 2000 });
  if (el) await el.fill(value);
  return !!el;
}

async function fillCardField(page, name, value) {
  const frame = page.frameLocator(`iframe[id^="card-fields-${name}"], iframe[name^="card-fields-${name}"]`).first();
  await frame.locator('input').first().fill(value);
}

for (const card of [
  { number: '1', outcome: 'success' },
  { number: '2', outcome: 'failure' },
]) {
  test(`checkout (bogus gateway): card ${card.number} → ${card.outcome}`, { tag: ['@checkout'] }, async ({ page, qa }) => {
    test.skip(!(qa.cfg.dev_store === true && qa.cfg.checkout_mode === 'full_bogus'), 'Full checkout only on dev stores with checkout_mode: full_bogus');
    test.skip(!qa.isPrimary, 'largest selected device only (desktop if selected)');
    test.setTimeout(180_000);

    await clearCart(page);
    const p = qa.templates.product_simple || qa.templates.product;
    const prod = await productJson(page, p);
    const v = prod?.variants.find((x) => x.available);
    test.skip(!v, 'No available variant');
    const add = await storeFetch(page, '/cart/add.js', { method: 'POST', json: { items: [{ id: v.id, quantity: 1 }] } });
    if (add.refused) stopNotTested('Adding a product to the cart');
    await page.goto(qa.url('/checkout'));
    await page.waitForURL(/\/checkouts?\//, { timeout: 30_000 });

    const addr = { ...ADDRESS, ...(qa.cfg.test_address || {}) };
    await fillIfVisible(page, 'input[name="email"], input#email', addr.email);
    await fillIfVisible(page, 'input[name="firstName"]', addr.firstName);
    await fillIfVisible(page, 'input[name="lastName"]', addr.lastName);
    await fillIfVisible(page, 'input[name="address1"]', addr.address1);
    await fillIfVisible(page, 'input[name="city"]', addr.city);
    await fillIfVisible(page, 'input[name="postalCode"]', addr.postalCode);
    if (addr.zone) await page.locator('select[name="zone"]').selectOption(addr.zone).catch(() => {});
    await page.waitForTimeout(2000); // shipping rates

    await fillCardField(page, 'number', card.number);
    await fillCardField(page, 'name', 'Bogus Gateway');
    await fillCardField(page, 'expiry', '12 / 30');
    await fillCardField(page, 'verification_value', '123');

    const pay = page.locator('#checkout-pay-button, button[type="submit"]:has-text("Pay now"), button[type="submit"]:has-text("Complete order")').first();
    await pay.click();

    if (card.outcome === 'success') {
      await page.waitForURL(/thank[-_]?you|\/orders\//, { timeout: 60_000 }).catch(() => {});
      const ok = /thank[-_]?you|\/orders\//.test(page.url());
      if (!ok) qa.record({ check: 'X-bogus-success', area: 'functional', severity: 'critical', category: 'needs-human', title: 'Bogus card 1 did not reach the order status page', page: '/checkout', actual: page.url(), screenshot: await snap(page, qa, 'bogus-1') });
      expect(ok, 'order status page').toBe(true);
    } else {
      // Wait up to 15 s for the payment error (was a fixed 8 s sleep).
      const errorShown = async () => /declined|error|couldn.t be processed|try again|failed/i.test(await page.locator('body').innerText().catch(() => '')) && !/thank[-_]?you/.test(page.url());
      const showsError = await pollUntil(errorShown, { timeout: 15_000, interval: 500 });
      if (!showsError) qa.record({ check: 'X-bogus-failure', area: 'functional', severity: 'high', category: 'needs-human', title: 'Bogus card 2 did not show a payment error', page: '/checkout', actual: page.url(), screenshot: await snap(page, qa, 'bogus-2') });
      expect(showsError, 'payment error shown').toBe(true);
    }
  });
}
