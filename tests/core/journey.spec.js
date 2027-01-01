// Shopper walks: Narad goes through the store the way a person does, on every device.
// Phones and tablets tap, desktops click and hover. After each step the layout sweep
// looks for visual bugs in that exact state (menu open, drawer open, variant picked...).
// A step that fails is reported with the steps to repeat it and a marked screenshot.
//
// Safety: live audits stop before Add to cart (read-only). Preview themes go on to
// checkout and STOP there: no form is filled, nothing is paid (safety net in fixtures).
import { test, expect, gotoTemplate, gotoStore, stopIfRefused, refusalCount, firstVisible, openMenu, cartJson, clearCart, isCartPage, pollUntil } from '../support/fixtures.js';
import { markedShot } from '../support/mark.js';
import { sweepLayout } from '../support/layout-sweep.js';

/** A walk keeps the steps a person took, so any failure comes with steps to reproduce. */
class Walk {
  constructor(page, qa, name) {
    this.page = page;
    this.qa = qa;
    this.name = name;
    this.steps = [];
    this.touch = !!test.info().project.use.hasTouch;
    this.failed = [];
  }

  get path() {
    try {
      return new URL(this.page.url()).pathname;
    } catch {
      return '';
    }
  }

  /** Tap on touch devices, click on desktop. A control hidden under something else is a bug. */
  async act(loc, label, again = false) {
    const { page } = this;
    await loc.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
    try {
      await loc.click({ trial: true, timeout: 4000 });
    } catch (e) {
      const msg = String(e?.message || e);
      if (/intercepts pointer events/.test(msg)) {
        const cover = await this.whatCovers(loc);
        if (cover === 'same link') {
          // A link stretched over its whole card: the tap still opens the right page.
          const b = await loc.boundingBox();
          if (this.touch) await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
          else await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
          await page.waitForLoadState('domcontentloaded').catch(() => {});
          return;
        }
        if (cover === 'pop-up' && !again) {
          // A pop-up that opened late: close it like a person, then try once more.
          await dismissPopups(page);
          return this.act(loc, label, true);
        }
        await this.covered(loc, label, msg);
        await loc.dispatchEvent('click').catch(() => {}); // carry on so later steps still run
        return;
      }
      throw e;
    }
    if (this.touch) await loc.tap({ timeout: 5000 }).catch(() => loc.click({ timeout: 5000 }));
    else await loc.click({ timeout: 5000 });
    await page.waitForLoadState('domcontentloaded').catch(() => {});
  }

  /** What a tap on this control would hit: 'same link' | 'pop-up' | 'other'. */
  async whatCovers(loc) {
    return loc
      .evaluate((el) => {
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (!hit) return 'other';
        const [a, b] = [el.closest('a[href]'), hit.closest('a[href]')];
        if (a && b && a.origin === b.origin && a.pathname === b.pathname) return 'same link';
        for (let n = hit; n && n !== document.body; n = n.parentElement) {
          const name = `${n.id} ${typeof n.className === 'string' ? n.className : ''} ${n.getAttribute('role') || ''}`;
          if (n.contains(el)) break;
          if (getComputedStyle(n).position === 'fixed' && (/pop-?up|modal|dialog|klaviyo|privy|newsletter|consent|cookie|overlay/i.test(name) || n.querySelector('[aria-label*="close" i], [role=dialog]'))) return 'pop-up';
        }
        return 'other';
      })
      .catch(() => 'other');
  }

  /** End of the walk, also when it stops early: serious steps that failed fail the test. */
  end() {
    expect(this.failed, 'shopper walk steps that failed').toEqual([]);
  }

  /** Report a control a shopper cannot reach because another element sits on top of it. */
  async covered(loc, label, msg) {
    const cover = await loc
      .evaluate((el) => {
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (!hit || el.contains(hit)) return null;
        hit.setAttribute('data-qa-cover', '1');
        return hit.tagName.toLowerCase() + (hit.id ? `#${hit.id}` : '') + (typeof hit.className === 'string' && hit.className ? '.' + hit.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
      })
      .catch(() => null);
    const shot = await markedShot(this.page, this.qa, `walk-covered-${label}`, [{ target: loc, label: "Can't tap" }, { target: '[data-qa-cover="1"]', label: 'Covers it' }], { title: `${label} is covered and can't be tapped` });
    await this.page.evaluate(() => document.querySelectorAll('[data-qa-cover]').forEach((el) => el.removeAttribute('data-qa-cover'))).catch(() => {});
    const key = /add to cart|checkout|menu|cart/i.test(label);
    this.qa.record({
      check: 'J-covered', same: `J-covered ${label}`, area: 'functional', severity: key ? 'critical' : 'high', category: 'needs-human',
      title: `${label} is covered by another element and can't be ${this.touch ? 'tapped' : 'clicked'}`,
      page: this.path, steps: [...this.steps, `${this.touch ? 'Tap' : 'Click'} ${label}`], evidence: `${cover || 'unknown element'} sits on top. ${msg.split('\n').find((l) => /intercepts/.test(l)) || ''}`.slice(0, 600),
      screenshot: shot,
    });
  }

  /** Look for layout bugs in the current state. */
  async sweep(where) {
    await sweepLayout(this.page, this.qa, { where, steps: this.steps });
  }

  /**
   * Run one step. On failure: record it with the steps so far and a marked screenshot, return false.
   * fn may set ctx.target (Locator) and ctx.label to mark what went wrong.
   */
  async step(text, fn, { check, severity = 'high', area = 'functional', fix } = {}) {
    const ctx = { target: null, label: '' };
    this.steps.push(text);
    const refusedBefore = refusalCount(this.page);
    try {
      const r = await fn(ctx);
      if (r === false) throw new Error(ctx.reason || 'step did not work');
      return true;
    } catch (e) {
      if (e?.qaNotTested) throw e;
      stopIfRefused(this.page, refusedBefore, `Shopper walk, "${text}"`);
      const reason = ctx.reason || String(e?.message || e).split('\n')[0].slice(0, 300);
      const shot = await markedShot(this.page, this.qa, `walk-${check || 'step'}-${this.steps.length}`, ctx.target ? [{ target: ctx.target, label: ctx.label || 'Here' }] : [], { title: `Shopper walk stopped: ${text}` });
      if (ctx.notFound) {
        // Not knowing where a control is proves nothing about the store.
        this.qa.notFound(ctx.notFound, { check: check || 'J-step', same: check, page: this.path, steps: [...this.steps], actual: reason, screenshot: shot });
        return false;
      }
      this.qa.record({
        check: check || 'J-step', same: check, area, severity, category: 'needs-human',
        title: `Shopper walk: ${ctx.title || `could not ${text.charAt(0).toLowerCase()}${text.slice(1)}`}`,
        page: this.path, steps: [...this.steps], expected: ctx.expected, actual: reason, screenshot: shot, fix,
      });
      // Only serious steps fail the test (Playwright retries it once: pass on retry = flaky).
      if (['critical', 'high'].includes(severity)) this.failed.push(text);
      return false;
    }
  }
}

/** Close pop-ups the way a person does: the X button, "No thanks", or Escape. */
async function dismissPopups(page) {
  for (let round = 0; round < 2; round++) {
    await page.waitForTimeout(round ? 600 : 1500);
    const close = await firstVisible(
      page,
      ['[role=dialog] [aria-label*="close" i]', '[aria-modal=true] [aria-label*="close" i]', '[class*="popup" i] [aria-label*="close" i]', '[class*="modal" i] [aria-label*="close" i]',
        '[class*="popup" i] [class*="close" i]', '[class*="modal" i] [class*="close" i]', 'button:has-text("No thanks")', 'button:has-text("No, thanks")', 'a:has-text("No thanks")'].join(', '),
      { timeout: 500 },
    );
    if (close) await close.click({ timeout: 2000 }).catch(() => {});
    else {
      await page.keyboard.press('Escape').catch(() => {});
      return;
    }
  }
}

/** Scroll through the page in a few moves, like a person reading it. */
async function scrollLikeReader(page, touch) {
  const h = await page.evaluate(() => document.documentElement.scrollHeight).catch(() => 0);
  const vh = page.viewportSize()?.height || 800;
  const moves = Math.min(5, Math.ceil(h / vh));
  for (let i = 0; i < moves; i++) {
    if (touch) await page.evaluate((d) => window.scrollBy({ top: d, behavior: 'instant' }), Math.round(vh * 0.8)).catch(() => {});
    else await page.mouse.wheel(0, Math.round(vh * 0.8)).catch(() => {});
    await page.waitForTimeout(350);
  }
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' })).catch(() => {});
  await page.waitForTimeout(300);
}

/** First visible match. selector is a CSS string or a Locator. */
async function visibleIn(scope, selector) {
  const loc = typeof selector === 'string' ? scope.locator(selector) : selector;
  const n = Math.min(await loc.count().catch(() => 0), 30);
  for (let i = 0; i < n; i++) if (await loc.nth(i).isVisible().catch(() => false)) return loc.nth(i);
  return null;
}

test('shopper walk: browse, add to cart, reach checkout', { tag: ['@functional', '@ux'] }, async ({ page, qa }) => {
  test.setTimeout(240_000);
  const w = new Walk(page, qa, 'browse');
  if (!qa.isLiveAudit) await clearCart(page);

  // 1. Home page
  await w.step('Open the home page', async (ctx) => {
    const { res } = await gotoTemplate(page, qa, 'home');
    ctx.reason = `HTTP ${res?.status()}`;
    await dismissPopups(page);
    return !res || res.status() < 400;
  }, { check: 'J-home', severity: 'critical' });
  await scrollLikeReader(page, w.touch);
  await w.sweep('Home page');

  // 2. Menu to a collection
  let inCollection = false;
  // A store may link its menu to other pages only. The menu works then: that is no fault.
  const linksElsewhere = async (area) => {
    if (!(await visibleIn(page, area.locator('a[href]:not([href^="#"])')))) return false;
    w.steps.push('(The menu works, but has no direct link to a collection)');
    return true;
  };
  await w.step(w.touch ? 'Tap the menu button and pick a collection' : 'Open the main menu and pick a collection', async (ctx) => {
    const toggle = await firstVisible(page, qa.sel('menu_toggle'), { timeout: 2000 });
    const navLink = !w.touch ? await visibleIn(page, qa.sel('nav_links')) : null;
    if (navLink) {
      // Desktop: hover the first menu item that has a dropdown, then click a collection link.
      const header = page.locator(qa.sel('header'));
      const parent = await visibleIn(page, header.locator('nav details > summary, nav [aria-haspopup], nav li:has(ul) > a, nav li:has(ul) > button'));
      if (parent) {
        await parent.hover().catch(() => {});
        await page.waitForTimeout(500);
        const tag = await parent.evaluate((el) => el.tagName).catch(() => '');
        if (tag === 'SUMMARY') await parent.click().catch(() => {});
        await page.waitForTimeout(400);
        await w.sweep('Main menu open');
      }
      const link = await visibleIn(page, header.locator('a[href*="/collections/"]'));
      if (!link) {
        if (await linksElsewhere(page.locator(qa.sel('nav_links')).locator('xpath=self::*'))) return true;
        ctx.reason = 'No visible link to a collection in the header menu';
        return false;
      }
      ctx.target = link;
      ctx.label = 'Clicked this';
      await Promise.all([page.waitForURL(/\/collections\//, { timeout: 15_000 }).catch(() => {}), w.act(link, 'menu link')]);
    } else {
      if (!toggle) {
        ctx.reason = 'No menu button found in the header';
        ctx.notFound = 'the menu button';
        ctx.target = page.locator(qa.sel('header')).first();
        ctx.label = 'Menu button not found';
        return false;
      }
      ctx.target = toggle;
      ctx.label = 'Menu button';
      const drawer = await openMenu(page, qa, toggle, () => w.act(toggle, 'menu button'));
      if (!drawer) {
        ctx.reason = 'The menu did not open after tapping the menu button';
        return false;
      }
      await page.waitForTimeout(400);
      await w.sweep('Menu open');
      let link = await visibleIn(drawer, 'a[href*="/collections/"]');
      if (!link) {
        // Nested menu: open the first group, like a person looking for "Shop".
        const group = await visibleIn(drawer, 'summary, button[aria-expanded="false"]');
        if (group) {
          await w.act(group, 'menu group');
          await page.waitForTimeout(500);
          link = await visibleIn(drawer, 'a[href*="/collections/"]');
        }
      }
      if (!link) {
        if (await linksElsewhere(drawer)) return true;
        ctx.reason = 'Menu opened but shows no link';
        ctx.target = drawer;
        ctx.label = 'No link in the menu';
        return false;
      }
      ctx.target = link;
      ctx.label = 'Tapped this';
      await Promise.all([page.waitForURL(/\/collections\//, { timeout: 15_000 }).catch(() => {}), w.act(link, 'menu link')]);
    }
    if (!/\/collections\//.test(page.url())) {
      ctx.reason = `Still on ${w.path} after choosing the menu link`;
      return false;
    }
    inCollection = true;
    return true;
  }, { check: 'J-menu-nav', severity: 'high' });
  if (!inCollection) {
    w.steps.push('(Opened a collection directly to continue)');
    await gotoTemplate(page, qa, 'collection');
  }
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
  await scrollLikeReader(page, w.touch);
  await w.sweep('Collection page');

  // 3. Open a product from the grid
  let onProduct = false;
  await w.step('Open a product from the collection', async (ctx) => {
    // Locator chain, not string concat: the card selector is a comma list.
    const card = (await visibleIn(page, page.locator(qa.sel('product_card')).locator('a[href*="/products/"]'))) || (await visibleIn(page, 'main a[href*="/products/"]'));
    if (!card) {
      ctx.reason = 'No product link visible on the collection page';
      return false;
    }
    ctx.target = card;
    ctx.label = w.touch ? 'Tapped this' : 'Clicked this';
    await Promise.all([page.waitForURL(/\/products\//, { timeout: 15_000 }).catch(() => {}), w.act(card, 'product card')]);
    onProduct = /\/products\//.test(page.url());
    ctx.reason = `Still on ${w.path}`;
    return onProduct;
  }, { check: 'J-card-open', severity: 'high' });
  if (!onProduct) {
    w.steps.push('(Opened a product directly to continue)');
    await gotoTemplate(page, qa, 'product');
  }
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
  await w.sweep('Product page');

  // 4. Photos and options
  const next = await visibleIn(page, 'main [class*="media" i] button[name="next"], main [class*="gallery" i] button[aria-label*="next" i], main [class*="slider" i] button[aria-label*="next" i], main .swiper-button-next');
  if (next) {
    await w.step('Look at the next product photo', async () => {
      await w.act(next, 'next photo button');
      await page.waitForTimeout(600);
      return true;
    }, { check: 'J-gallery', severity: 'medium', area: 'ux' });
  }
  const inputs = page.locator(qa.sel('variant_inputs'));
  if ((await inputs.count().catch(() => 0)) > 1) {
    await w.step('Pick another size or colour', async (ctx) => {
      const radios = page.locator('variant-selects input[type=radio], variant-radios input[type=radio], form[action*="/cart/add"] input[type=radio]');
      const n = await radios.count();
      let picked = false;
      for (let i = 1; i < Math.min(n, 12) && !picked; i++) {
        const r = radios.nth(i);
        if (await r.isChecked().catch(() => true)) continue;
        if (await r.isDisabled().catch(() => true)) continue;
        const id = await r.getAttribute('id');
        const label = id ? page.locator(`label[for="${id}"]`).first() : null;
        const target = label && (await label.isVisible().catch(() => false)) ? label : r;
        ctx.target = target;
        ctx.label = 'Picked this';
        await w.act(target, 'option button');
        picked = true;
      }
      if (!picked) {
        const sel = await visibleIn(page, 'form[action*="/cart/add"] select[name*="ption" i], variant-selects select, select[name*="ption" i]');
        if (sel) {
          const values = await sel.locator('option').evaluateAll((os) => os.filter((o) => !o.disabled && !o.selected).map((o) => o.value));
          if (values[0]) {
            ctx.target = sel;
            ctx.label = 'Changed this';
            await sel.selectOption(values[0]);
            picked = true;
          }
        }
      }
      if (!picked) return true; // nothing else to pick
      await page.waitForTimeout(800);
      const priceAfter = await (await visibleIn(page, qa.sel('price')))?.innerText().catch(() => '');
      const atc = await firstVisible(page, qa.sel('add_to_cart'), { timeout: 1500 });
      if (!priceAfter && !atc) {
        ctx.reason = 'After picking an option the price and the Add to cart button disappeared';
        return false;
      }
      return true;
    }, { check: 'J-variant', severity: 'high' });
    await w.sweep('Product page, option picked');
  }

  if (qa.isLiveAudit) {
    w.steps.push('Stopped before Add to cart: live site, read-only audit');
    return w.end();
  }

  // 5. Add to cart
  let added = false;
  const before = (await cartJson(page))?.item_count ?? 0;
  await w.step(w.touch ? 'Tap Add to cart' : 'Click Add to cart', async (ctx) => {
    const atc = await firstVisible(page, qa.sel('add_to_cart'), { timeout: 5000 });
    if (!atc) {
      ctx.reason = 'No Add to cart button';
      ctx.notFound = 'the Add to cart button';
      return false;
    }
    if (await atc.isDisabled()) {
      w.steps.push('(This option is sold out: walk stops here)');
      return true;
    }
    ctx.target = atc;
    ctx.label = 'Add to cart';
    const resp = page.waitForResponse((r) => /\/cart\/add(\.js)?/.test(r.url()) && r.request().method() === 'POST', { timeout: 15_000 }).catch(() => null);
    await w.act(atc, 'Add to cart');
    await resp;
    const after = await pollUntil(async () => ((await cartJson(page))?.item_count ?? 0) > before, { timeout: 6000 });
    if (!after) {
      ctx.reason = 'The cart did not change after Add to cart';
      ctx.expected = `cart has more than ${before} item(s)`;
      return false;
    }
    added = true;
    return true;
  }, { check: 'J-add-to-cart', severity: 'critical' });
  if (!added) return w.end();
  await page.waitForTimeout(1200);

  // 6. Cart: drawer or cart page
  const drawer = await firstVisible(page, `${qa.sel('cart_drawer')}, ${qa.sel('cart_notification')}`, { timeout: 2500 });
  if (drawer) await w.sweep('Cart drawer open');
  let onCart = isCartPage(page);
  if (!onCart) {
    await w.step(w.touch ? 'Tap the cart icon' : 'Click the cart icon', async (ctx) => {
      await page.keyboard.press('Escape').catch(() => {});
      await page.waitForTimeout(400);
      const viewCart = drawer ? await visibleIn(drawer, 'a[href$="/cart"], a[href*="/cart?"]') : null;
      const icon = viewCart || (await firstVisible(page, qa.sel('cart_icon'), { timeout: 3000 }));
      if (!icon) {
        ctx.reason = 'No cart icon or "View cart" link';
        ctx.notFound = 'the cart icon';
        return false;
      }
      ctx.target = icon;
      ctx.label = w.touch ? 'Tapped this' : 'Clicked this';
      await w.act(icon, 'cart icon');
      await page.waitForTimeout(1200);
      if (!isCartPage(page)) {
        // Drawer theme: the walk carries on in the drawer.
        const d = await firstVisible(page, qa.sel('cart_drawer'), { timeout: 3000 });
        if (d) {
          await w.sweep('Cart drawer open');
          await gotoStore(page, qa.url('/cart'));
          w.steps.push('(Opened the cart page to continue)');
        } else {
          ctx.reason = 'Neither the cart page nor a cart drawer opened';
          return false;
        }
      }
      return true;
    }, { check: 'J-cart-open', severity: 'critical' });
    onCart = isCartPage(page);
    if (!onCart) {
      await gotoStore(page, qa.url('/cart'));
      onCart = true;
    }
  }
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
  await w.sweep('Cart page');

  // 7. Change quantity like a person: the + button, else type in the box
  await w.step('Add one more of the same item in the cart', async (ctx) => {
    const start = (await cartJson(page))?.item_count ?? 0;
    const plus = await visibleIn(page, 'main button[name="plus"], main [class*="quantity" i] button[aria-label*="increase" i], main [class*="quantity" i] button:has-text("+")');
    const box = await visibleIn(page, qa.sel('cart_item_qty'));
    if (plus) {
      ctx.target = plus;
      ctx.label = '+ button';
      await w.act(plus, 'quantity + button');
    } else if (box) {
      ctx.target = box;
      ctx.label = 'Quantity box';
      await box.fill(String(Number((await box.inputValue()) || 1) + 1));
      await box.press('Tab');
    } else {
      ctx.reason = 'No quantity control in the cart';
      ctx.notFound = 'a quantity control in the cart';
      return false;
    }
    const grew = await pollUntil(async () => ((await cartJson(page))?.item_count ?? 0) > start, { timeout: 8000 });
    if (!grew) {
      ctx.reason = 'The cart quantity did not change';
      return false;
    }
    await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
    return true;
  }, { check: 'J-cart-qty', severity: 'critical' });
  await w.sweep('Cart page, quantity changed');

  // 8. Checkout, then STOP
  if (qa.cfg.checkout_mode !== 'none') {
    await w.step(w.touch ? 'Tap Check out' : 'Click Check out', async (ctx) => {
      // Polled: the cart may still be reloading after the quantity change.
      const btn = await pollUntil(() => firstVisible(page, qa.sel('cart_checkout'), { timeout: 1000 }), { timeout: 8000 });
      if (!btn) {
        ctx.reason = 'No Check out button';
        ctx.notFound = 'the Check out button';
        return false;
      }
      ctx.target = btn;
      ctx.label = 'Check out';
      await Promise.all([page.waitForURL(/\/checkouts?\//, { timeout: 30_000 }).catch(() => {}), w.act(btn, 'Check out')]);
      ctx.reason = `Still on ${w.path}`;
      return /\/checkouts?\//.test(page.url());
    }, { check: 'J-checkout', severity: 'critical' });
    // Reached checkout: stop. Never type into checkout, never pay.
    await page.goto(qa.url('/cart')).catch(() => {});
  }
  await clearCart(page);
  w.end();
});

test('shopper walk: search for a product', { tag: ['@functional', '@ux'] }, async ({ page, qa }) => {
  test.setTimeout(120_000);
  test.skip(!qa.searchHit, 'No search term known for this store');
  const w = new Walk(page, qa, 'search');
  await w.step('Open the home page', async () => {
    await gotoTemplate(page, qa, 'home');
    await dismissPopups(page);
    return true;
  }, { check: 'J-home', severity: 'critical' });

  let typed = false;
  await w.step(`${w.touch ? 'Tap' : 'Click'} search and type "${qa.searchHit}"`, async (ctx) => {
    let input = await firstVisible(page, qa.sel('search_input'), { timeout: 1000 });
    if (!input) {
      const toggle = await firstVisible(page, qa.sel('search_toggle'), { timeout: 2000 });
      if (!toggle) {
        ctx.reason = 'No search box or search icon in the header';
        ctx.notFound = 'a search box or search icon';
        ctx.target = page.locator(qa.sel('header')).first();
        ctx.label = 'Search not found';
        return false;
      }
      ctx.target = toggle;
      ctx.label = 'Search icon';
      await w.act(toggle, 'search icon');
      if (/\/search/.test(page.url())) await page.waitForLoadState('domcontentloaded');
      input = await pollUntil(() => firstVisible(page, qa.sel('search_input'), { timeout: 300 }), { timeout: 4000 });
    }
    if (!input) {
      ctx.reason = 'The search box did not appear';
      return false;
    }
    ctx.target = input;
    ctx.label = 'Search box';
    if (w.touch) await input.tap().catch(() => input.click());
    else await input.click();
    await input.pressSequentially(qa.searchHit, { delay: 70 });
    typed = true;
    return true;
  }, { check: 'J-search-open', severity: 'high' });
  if (!typed) return w.end();
  await page.waitForTimeout(1500);
  await w.sweep('Search suggestions open');

  await w.step('Press Enter to see all results', async (ctx) => {
    await Promise.all([page.waitForURL(/\/search/, { timeout: 15_000 }).catch(() => {}), page.keyboard.press('Enter')]);
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
    ctx.reason = `Still on ${w.path}`;
    return /\/search/.test(page.url());
  }, { check: 'J-search-submit', severity: 'high' });
  await w.sweep('Search results');

  await w.step('Open the first result', async (ctx) => {
    const hit = await visibleIn(page, 'main a[href*="/products/"]');
    if (!hit) {
      ctx.reason = `No product results for "${qa.searchHit}"`;
      return false;
    }
    ctx.target = hit;
    ctx.label = w.touch ? 'Tapped this' : 'Clicked this';
    await Promise.all([page.waitForURL(/\/products\//, { timeout: 15_000 }).catch(() => {}), w.act(hit, 'search result')]);
    ctx.reason = `Still on ${w.path}`;
    return /\/products\//.test(page.url());
  }, { check: 'J-search-result', severity: 'high' });
  w.end();
});
