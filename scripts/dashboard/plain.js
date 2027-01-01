// Plain-language titles for people who are not developers.
// plain(f) -> { title, impact } from an engine finding { check, area, title, page, count }.
// AI triage may supply better ones (plain_title / impact); these are the fallback.

export const AREA_NAMES = {
  functional: 'Works properly',
  design: 'Looks right',
  ux: 'Easy to use',
  a11y: 'Works for everyone',
  seo: 'Found on Google',
  speed: 'Loads fast',
  code: 'Code health',
  security: 'Safety',
};

const PAGE_NAMES = {
  home: 'home page',
  collection: 'collection page',
  list_collections: 'collections list',
  product: 'product page',
  cart: 'cart',
  search: 'search page',
  search_empty: 'search page',
  page: 'content page',
  blog_article: 'blog article',
  not_found: '"page not found" page',
  account_login: 'login page',
};

const n = (f, one, many) => {
  const c = Number(f.count || String(f.title || '').match(/\((\d+)[×x ]/)?.[1] || 0);
  return c > 1 ? many.replace('{n}', c) : one;
};

// Checks found in the browser: check id -> [title, impact]. Tried before the patterns below.
const HANDS = 'I could not find it by myself. It may be there under an unusual name, so please look by hand.';
const EXACT = {
  // Shopper walk
  'J-home': ['The home page doesn’t open', 'Shoppers can’t enter the store.'],
  'J-menu-nav': ['The menu doesn’t lead to a collection', 'Shoppers can’t browse the products from the menu.'],
  'J-card-open': ['A product can’t be opened from the collection', 'Shoppers click a product and don’t get to its page.'],
  'J-gallery': ['The next product photo doesn’t show', 'Shoppers can’t look at all the photos.'],
  'J-variant': ['Picking a size or colour breaks the product page', 'Shoppers can’t choose the option they want.'],
  'J-add-to-cart': ['Add to cart doesn’t work', 'Shoppers can’t buy. This directly loses sales.'],
  'J-cart-open': ['The cart doesn’t open', 'Shoppers can’t see what they picked or go on to pay.'],
  'J-cart-qty': ['The quantity in the cart can’t be changed', 'Shoppers who want more than one can’t order it.'],
  'J-checkout': ['The Check out button doesn’t reach checkout', 'Shoppers can’t pay. This directly loses sales.'],
  'J-search-open': ['Search can’t be used', 'Shoppers who know what they want can’t look for it.'],
  'J-search-submit': ['Pressing Enter in search shows no results page', 'Shoppers can’t see the search results.'],
  'J-search-result': ['Search shows no product to open', 'Shoppers think the store doesn’t sell it.'],
  'J-covered': ['Something sits on top of a button', 'Shoppers tap the button and something else happens, or nothing.'],
  'J-step': ['A step of the shopping trip failed', 'Shoppers may get stuck here.'],
  // What the eye sees
  'G-horizontal-scroll': ['The page slides sideways', 'Content is wider than the screen, so the page wobbles on phones.'],
  'L-text-overlap': ['Text sits on top of other text', 'Shoppers can’t read it.'],
  'L-text-clipped': ['Some text is cut off', 'Shoppers can’t read the whole text.'],
  'L-cut-off-screen': ['Something is cut off at the edge of the screen', 'Shoppers can’t see or reach all of it.'],
  'L-image-stretched': ['An image is stretched out of shape', 'Pictures look wrong and less trustworthy.'],
  'L-covered-control': ['A button is hidden under something', 'Shoppers can’t tap it.'],
  'L-sticky-cover': ['Fixed bars hide much of the phone screen', 'Shoppers see little of the page while scrolling.'],
  'G-broken-image': ['A picture doesn’t load', 'Shoppers see an empty or broken picture.'],
  // Every page
  'G-http-status': ['A page doesn’t open', 'Shoppers get an error instead of the page.'],
  'G-liquid-error': ['An error message shows on the page', 'Shoppers see technical text that belongs in the code.'],
  'G-translation-missing': ['“Translation missing” shows on the page', 'Shoppers see a technical note instead of real text.'],
  'G-placeholder-text': ['Sample text is still on the page', 'The store looks unfinished.'],
  'G-js-exception': ['Something on the page crashes in the background', 'A feature of the page may not work.'],
  'G-failed-request': ['Part of the page failed to load', 'A picture, style or feature may be missing.'],
  'G-mobile-menu': ['The phone menu doesn’t open', 'Shoppers on phones can’t browse the store.'],
  'G-menu-escape': ['The phone menu doesn’t close with the Esc key', 'Keyboard users can get stuck in the menu.'],
  'G-favicon': ['The browser tab has no store icon', 'The tab is harder to find again.'],
  'G-newsletter-validation': ['The newsletter form accepts a wrong email', 'Sign-ups with typing mistakes are lost.'],
  'G-input-type': ['Phones show the wrong keyboard for the email box', 'Typing an email takes longer.'],
  'H-hero-lazy': ['The top picture loads too late', 'The first thing shoppers see appears slowly.'],
  'H-video-sound': ['A video starts with sound', 'Unexpected sound makes people close the page.'],
  'H-slider-names': ['Slider buttons have no name', 'Screen readers announce just “button”.'],
  'H-slider-keyboard': ['A slider can’t be used with the keyboard', 'Keyboard users can’t see the other slides.'],
  'H-featured-link': ['A link on the home page doesn’t work', 'Shoppers who click it get an error.'],
  // Collection
  'C-card-price': ['Some products show no price', 'Shoppers must open each product to see what it costs.'],
  'C-card-image': ['Some products have no picture', 'Products without a picture sell less.'],
  'C-sort': ['Sorting the products doesn’t work', 'Shoppers can’t sort by price or newest.'],
  'C-filter': ['A product filter does nothing', 'Shoppers can’t narrow down a long list.'],
  'C-filter-empty-state': ['A filter gives an empty page without an explanation', 'Shoppers think the store is broken.'],
  'C-no-results-state': ['An empty collection has no message', 'Shoppers think the store is broken.'],
  'C-pagination-dupes': ['Page 2 repeats products from page 1', 'Shoppers see the same products again and miss others.'],
  // Product
  'P-variant-url': ['Picking an option isn’t saved in the link', 'A shared or reloaded link shows another option.'],
  'P-soldout-enabled': ['A sold-out option can still be added', 'Shoppers get an error after pressing Add to cart.'],
  'P-available-disabled': ['An option in stock can’t be bought', 'Shoppers can’t buy a product you have. This loses sales.'],
  'P-variant-price': ['The price may not match the picked option', 'Shoppers may see a wrong price.'],
  'P-atc-wrong-item': ['Add to cart adds the wrong option or amount', 'Shoppers order something they didn’t pick.'],
  'P-atc-feedback': ['Nothing shows after Add to cart', 'Shoppers don’t know if it worked and may give up.'],
  'P-cart-count': ['The number on the cart icon is wrong', 'Shoppers don’t trust what is in the cart.'],
  'P-qty-label': ['The quantity box has no label', 'People using screen readers don’t know what it is for.'],
  'P-qty-type': ['Phones show the wrong keyboard for the quantity', 'Typing a number takes longer.'],
  'P-jsonld-invalid': ['Product information for Google is broken', 'Google may not show price and stock.'],
  'P-jsonld-missing': ['Product information for Google is missing', 'Google may not show price and stock.'],
  'P-jsonld-fields': ['Product information for Google is incomplete', 'Google may not show price and stock.'],
  'P-media-alt': ['Product photos have no description', 'Blind shoppers can’t tell what the photo shows.'],
  // Cart and checkout
  'K-item-missing': ['The cart doesn’t show the added product', 'Shoppers think nothing was added.'],
  'K-qty-change': ['The quantity in the cart can’t be changed', 'Shoppers who want more than one can’t order it.'],
  'K-subtotal': ['The cart total doesn’t update', 'Shoppers see a wrong amount.'],
  'K-remove': ['A product can’t be removed from the cart', 'Shoppers get stuck with something they don’t want.'],
  'K-empty-state': ['The empty cart has no link back to the shop', 'Shoppers reach a dead end.'],
  'K-drawer': ['Clicking the cart icon shows nothing', 'Shoppers can’t see what they picked.'],
  'K-drawer-items': ['The cart panel opens empty', 'Shoppers think nothing was added.'],
  'K-drawer-escape': ['The cart panel doesn’t close with the Esc key', 'Keyboard users can get stuck in it.'],
  'K-checkout-reach': ['The Check out button doesn’t reach checkout', 'Shoppers can’t pay. This directly loses sales.'],
  'X-bogus-success': ['A test payment didn’t finish', 'Check checkout before launch.'],
  'X-bogus-failure': ['A failed test payment shows no message', 'Shoppers don’t learn why the payment failed.'],
  // Search and first impression
  'S-predictive': ['Search shows no suggestions while typing', 'Shoppers must finish typing to see products.'],
  'S-results': ['Search doesn’t find a product that exists', 'Shoppers think the store doesn’t sell it.'],
  'S-no-results': ['A search without results has no helpful message', 'Shoppers don’t know what to do next.'],
  'U-intrusive-popup': ['A pop-up covers the phone screen at once', 'Shoppers must close it before they see the store.'],
  'U-atc-fold': ['Add to cart is far down on phones', 'Shoppers must scroll to find the button.'],
  'U-duplicate-pageview': ['Visits are counted twice', 'Visitor numbers and ad results are wrong.'],
  // Whole store
  'W-link-target': ['Links with different names all open the same full product list', 'Shoppers pick one thing and get every product instead.'],
  'W-count-name': ['The number of products differs from page to page', 'Shoppers see two different numbers for the same thing.'],
  'W-count-total': ['The store’s total numbers don’t match', 'Small, but it looks careless.'],
  'W-old-domain': ['Some links lead to the old website', 'Shoppers leave the store or reach a page that no longer exists.'],
  'W-sku-search': ['Searching an exact part number doesn’t show that part first', 'Shoppers who know the number must look through other products.'],
  'W-title-wrong': ['Some products show another product’s number on Google', 'People click the wrong product or don’t find the right one.'],
  'W-title-duplicate': ['Several products share the same Google title', 'Google and shoppers can’t tell them apart.'],
  'W-cart-total': ['The product page shows a higher total than the cart', 'Either the extra charge is never collected, or shoppers see a wrong price.'],
  // Accessibility
  'A-h1-count': ['The page doesn’t have one clear main heading', 'Screen readers and Google can’t tell what the page is about.'],
  'A-lang': ['The page doesn’t say which language it is in', 'Screen readers may read it with the wrong voice.'],
  'A-focus-visible': ['Keyboard users can’t see where they are', 'Nothing shows which button or link is selected.'],
  'A-focus-lost': ['Keyboard users lose their place', 'The selection jumps back to the start of the page.'],
};
// Controls Narad could not find: a question for a person, not a bug of the store.
const NOT_FOUND = {
  'G-logo': 'the logo link', 'G-mobile-menu': 'the phone menu button', 'S-input': 'the search box', 'P-atc-missing': 'the Add to cart button', 'P-variant-picker': 'the size or colour choice',
  'K-checkout-btn': 'the Check out button', 'K-qty-input': 'the quantity box in the cart', 'K-remove-missing': 'the remove button in the cart', 'G-localization': 'the country or language chooser',
  'J-menu-nav': 'the menu', 'J-search-open': 'the search', 'J-add-to-cart': 'the Add to cart button', 'J-cart-open': 'the cart icon', 'J-cart-qty': 'the quantity box in the cart', 'J-checkout': 'the Check out button',
};

// [match on check, (finding) => [title, impact]]
const RULES = [
  [/^axe-color-contrast|contrast/, () => ['Some text is hard to read', 'Light text on a light background (or dark on dark) is hard to read, especially on phones outdoors.']],
  [/^axe-label|a11y-input-label/, () => ['A form box has no label', 'People using screen readers don’t know what to type in this box.']],
  [/^axe-image-alt|^img-alt/, (f) => [n(f, 'An image has no description', 'Images have no description ({n} places)'), 'Blind shoppers using screen readers can’t tell what the image shows. Google also uses these descriptions.']],
  [/^axe-/, (f) => [`Accessibility problem: ${simplify(f.title)}`, 'Some shoppers with disabilities may struggle to use this part of the store.']],
  [/target-size/, () => ['A button is too small to tap', 'On phones, small buttons are easy to miss and frustrating to tap.']],
  [/link-no-href/, (f) => [n(f, 'A link goes nowhere', 'Links that go nowhere ({n} places)'), 'Keyboard and screen-reader users can’t use links without a destination.']],
  [/main-landmark/, () => ['Page structure is missing a “main” area', 'Screen readers can’t jump straight to the page content.']],
  [/skip-link/, () => ['No “skip to content” shortcut', 'Keyboard users must tab through the whole menu on every page.']],
  [/reduced-motion/, () => ['Animations can’t be turned down', 'Shoppers sensitive to motion (it can cause dizziness) can’t reduce the animations.']],
  [/focus-removed/, () => ['Keyboard users can’t see where they are', 'The highlight that shows the selected button or link was removed.']],
  [/icon-button/, (f) => [n(f, 'An icon button has no name', 'Icon buttons have no name ({n} places)'), 'Screen readers announce just “button”, so shoppers don’t know what it does.']],
  [/^C-empty/, () => ['A collection shows no products', 'Shoppers land on an empty page and may leave the store.']],
  [/footer-link|broken-link/, () => ['A link doesn’t work', 'Shoppers who click it get an error instead of the page.']],
  [/console-error/, () => ['The page shows a technical error in the background', 'Something on the page failed to load. It may break a feature.']],
  [/add-to-cart|atc|cart-add/i, () => ['Adding to cart doesn’t work properly', 'Shoppers can’t buy. This directly loses sales.']],
  [/test-failed/, (f) => [`A check kept failing: ${simplify(f.title).replace(/^Test failed twice:\s*/, '')}`, 'This part of the store didn’t behave as expected twice in a row.']],
  [/^visual|design-visual/, () => ['The page looks different from before', 'Layout or styling changed compared with the approved version.']],
  [/^design-section-missing/, () => ['A section from the design is missing', 'Part of the design isn’t on the store page.']],
  [/^design-section-extra/, () => ['The store has a section the design doesn’t', 'The page has extra content that isn’t in the design.']],
  [/^design-height/, () => ['A section is taller or shorter than the design', 'Spacing differs from the design, so the page looks off.']],
  [/^design-spec-font-size/, () => ['Text size differs from the design', 'Headings or text are bigger or smaller than designed.']],
  [/^design-spec-color/, () => ['A colour differs from the design', 'Text colour doesn’t match the design.']],
  [/^design-spec-font-family/, () => ['A font differs from the design', 'The store uses a different typeface than designed.']],
  [/^design-spec-/, () => ['Text style differs from the design', 'Font weight, spacing or line height doesn’t match the design.']],
  [/^design-text-missing/, () => ['Some design text isn’t on the page', 'Copy from the design is missing or different on the store.']],
  [/^design-section/, () => ['A section doesn’t match the design', 'This part of the page looks different from the design.']],
  [/SEO-description/, () => ['The page has no Google description', 'Google shows a random snippet instead of a clear summary, so fewer people click.']],
  [/SEO-title-length/, () => ['The page title is too long for Google', 'Google cuts off long titles in search results.']],
  [/breadcrumb-schema|org-schema|schema/i, () => ['Google is missing extra information about the page', 'Search results can show less detail (like breadcrumbs or the store name).']],
  [/og-image/, () => ['No picture when the page is shared', 'Links shared on Facebook, WhatsApp etc. show without an image.']],
  [/robots|sitemap/, () => ['Google can’t read the store’s map', 'Google may find fewer of the store’s pages.']],
  [/^LH-lcp|LCP/, (f) => [`The ${pageName(f)} loads slowly`, 'The main content takes too long to appear. Slow pages lose shoppers and rank lower on Google.']],
  [/^LH-total_bytes/, (f) => [`The ${pageName(f)} is heavy to download`, 'Large pages are slow on mobile data.']],
  [/^LH-cls|CLS/, () => ['The page jumps around while loading', 'Shoppers may tap the wrong thing when the layout shifts.']],
  [/^LH-tbt|^LH-inp|TBT|INP/, () => ['The page reacts slowly to taps', 'Buttons feel laggy after the page loads.']],
  [/^LH-variance/, () => ['Speed results were inconsistent', 'The speed score changed a lot between tests; a developer should double-check.']],
  [/^LH-|^FIELD-/, (f) => [`Speed: ${simplify(f.title)}`, 'This makes pages slower for shoppers.']],
  [/loop-limit|all-products-loop/, () => ['A list can grow without limit and slow the page', 'As content grows, the page gets slower.']],
  [/scroll-handler/, () => ['Scrolling may feel heavy', 'Code runs too often while scrolling, which can make phones stutter.']],
  [/script-blocking/, () => ['A script delays the page', 'The page waits for a script before showing content.']],
  [/image-tag-sizes|img-dimensions|img-url/, () => ['Images aren’t sized efficiently', 'Phones may download bigger images than needed, or the page may jump while loading.']],
  [/noopener/, (f) => [n(f, 'A link to another site is set up unsafely', 'Links to other sites are set up unsafely ({n} places)'), 'The other site could take control of the store’s browser tab. Easy to fix.']],
  [/unescaped-output/, () => ['Search text is shown without a safety filter', 'Someone could craft a link that injects content into the page.']],
  [/liquid-in-script/, () => ['Store text inside a script can break it', 'A quote mark in a product name could break a feature.']],
  [/script-inventory/, () => ['Outside scripts are loading on the store', 'Check that each one belongs to an app you installed.']],
  [/debug-code|console-log/, (f) => [n(f, 'Leftover developer notes in the code', 'Leftover developer notes in the code ({n} places)'), 'Harmless for shoppers, but untidy and can reveal internal details.']],
  [/^TC-/, (f) => [`Code tidiness: ${simplify(f.title).replace(/^Theme Check warning:\s*/, '')}`, 'Shopify’s own code checker flagged this. It matters to developers, not shoppers.']],
  [/size-limit/, () => ['A code file is very long', 'Hard for developers to maintain. No effect on shoppers.']],
  [/global-var/, () => ['Code may clash with apps', 'Theme code uses shared names that an app could overwrite.']],
  [/css-important/, () => ['Styles are hard to override', 'Makes future design changes harder for developers.']],
  [/hardcoded-text/, () => ['Some text can’t be translated or edited', 'This text is fixed in the code instead of editable in Shopify.']],
  [/schema-presets/, () => ['A section can’t be added in the theme editor', 'The client can’t add this section from Shopify’s editor.']],
  [/jquery/, () => ['An old, heavy code library is used', 'Adds download weight to every page.']],
];

function simplify(t) {
  return String(t || '')
    .replace(/<[^>]+>/g, (m) => m.replace(/[<>]/g, ''))
    .replace(/\s*\(\d+ elements?\)\s*$/, '')
    .slice(0, 90);
}

function pageName(f) {
  const t = String(f.title || '').match(/on (\w+)/)?.[1];
  return PAGE_NAMES[t] || 'page';
}

export function plain(f) {
  const key = `${f.check || ''}`;
  if (NOT_FOUND[key] && (f.certainty === 'not-found' || !EXACT[key])) return { title: `I couldn’t find ${NOT_FOUND[key]}`, impact: HANDS };
  if (EXACT[key]) return { title: EXACT[key][0], impact: EXACT[key][1] };
  for (const [re, fn] of RULES) {
    if (re.test(key)) {
      const [title, impact] = fn(f);
      return { title, impact };
    }
  }
  return { title: simplify(f.title), impact: f.category === 'content' ? 'This is about the store’s content, which is changed in Shopify admin, not in code.' : '' };
}

export const pageLabel = (key) => (PAGE_NAMES[key] ? PAGE_NAMES[key][0].toUpperCase() + PAGE_NAMES[key].slice(1) : key);

// Names of the browser tests (tests/core) for people: what was not checked is listed with these.
const TEST_NAMES = [
  [/^shopper walk: search/, 'Searching for a product'], [/^shopper walk/, 'A whole shopping trip, up to checkout'],
  [/^product: add to cart/, 'Add to cart'], [/^product: variant/, 'Choosing a size or colour'], [/^product:/, 'Product page details'],
  [/^cart page/, 'Cart page'], [/^cart drawer/, 'Cart drawer'], [/^checkout/, 'The way to checkout'], [/^collection:/, 'Sorting and filters'], [/^search:/, 'Search'],
  [/^global: header/, 'Menu, header and footer'], [/^global: newsletter/, 'Newsletter form'], [/^global: locali/, 'Language and currency choice'], [/^global:/, 'Errors while pages load'],
  [/^home:/, 'Home page banner and sliders'], [/^visual:/, 'Layout of every page'], [/^ux: no intrusive/, 'Pop-ups on phones'], [/^ux:/, 'Buttons that are easy to find'],
  [/^a11y/, 'Keyboard, contrast and screen readers'], [/^seo/, 'Basics for Google'], [/^security/, 'Safety'], [/^analytics/, 'Visitor tracking'],
  [/^store-wide: link/, 'Links in the store'], [/^store-wide: an exact/, 'Search by part number'], [/^store-wide/, 'Product titles and prices'],
];
export const testName = (title) => { const t = String(title || '').split(' › ').pop(); return TEST_NAMES.find(([re]) => re.test(t))?.[1] || t; };
/** Why a test did not run, without codes. */
export const whyNot = (reason) => (/HTTP 4(29|30)|request\(s\) refused|Shopify blocked Narad/.test(reason || '') ? 'Shopify blocked Narad' : /read-only live audit/.test(reason || '') ? 'Not done on the live site, to keep it safe' : String(reason || 'No reason given'));
