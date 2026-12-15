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
  [/^G-logo/, () => ['The logo is missing or doesn’t link home', 'Shoppers expect to click the logo to go back to the home page.']],
  [/mobile-menu/, () => ['The phone menu button wasn’t found', 'On phones, shoppers may not be able to open the menu.']],
  [/^S-input/, () => ['There’s no search box in the header', 'Shoppers who want to search can’t find where to type.']],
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
  for (const [re, fn] of RULES) {
    if (re.test(key)) {
      const [title, impact] = fn(f);
      return { title, impact };
    }
  }
  return { title: simplify(f.title), impact: f.category === 'content' ? 'This is about the store’s content, which is changed in Shopify admin, not in code.' : '' };
}

export const pageLabel = (key) => (PAGE_NAMES[key] ? PAGE_NAMES[key][0].toUpperCase() + PAGE_NAMES[key].slice(1) : key);
