# QA Checklist — Shopify Store

Run on: mobile 375px, tablet 768px, desktop 1440px (plus 1024px for layout checks).
Browsers: Chromium, WebKit (Safari/iOS), Firefox via Playwright.
Real phones and tablets (manual, BrowserStack Live): see `REAL-DEVICE-CHECKLIST.md`.
Test one URL per template. Use test products from the store config.

## 1. Global (every page)
- [ ] Page loads with HTTP 200, no console errors, no failed requests (4xx/5xx)
- [ ] No "Liquid error" or "Liquid syntax error" text on the page
- [ ] Header: logo links home, menu and mega menu open/close, mobile drawer works, sticky header doesn't cover content
- [ ] Announcement bar: links work, close/rotate works
- [ ] Cart icon count updates after add to cart
- [ ] Footer: all links work, newsletter form validates email and shows success/error
- [ ] Localization: country/currency and language selectors change prices and text
- [ ] Cookie/consent banner shows where required, choices are respected
- [ ] No placeholder text (lorem ipsum, "Example product"), no broken images
- [ ] Favicon, social share image present

## 2. Home
- [ ] All sections render; slider/carousel controls work with mouse, touch, keyboard
- [ ] Hero image/video loads fast and is not lazy-loaded
- [ ] Featured products/collections link correctly
- [ ] Videos don't autoplay with sound

## 3. Collection
- [ ] Products show image, title, price, compare-at price, sold out/sale badges
- [ ] Filters (Search & Discovery) apply, combine, clear; URL updates
- [ ] Sort options work
- [ ] Pagination or load-more/infinite scroll works, no duplicates
- [ ] Empty collection and "no filter results" states are clear
- [ ] Quick add / quick view works if present

## 4. Product
- [ ] Variant selection updates price, image, availability, SKU and URL (`?variant=`)
- [ ] Sold-out variant disables add to cart with clear label
- [ ] Price, compare-at, unit price, tax/shipping note correct
- [ ] Quantity selector respects min/max/increment rules and inventory limits
- [ ] Add to cart works; errors (out of stock, limit) shown clearly
- [ ] Media gallery: thumbnails, zoom, video, 3D models
- [ ] Selling plans/subscriptions, pickup availability, gift card (if used)
- [ ] Line item properties (custom fields) are saved to cart
- [ ] Recommendations, reviews app, sticky add-to-cart work
- [ ] Product JSON-LD present and valid

## 5. Cart (drawer and page)
- [ ] Quantity change, remove item, line totals and subtotal update correctly
- [ ] Discount code field (if present) applies valid code and rejects invalid one
- [ ] Cart note and cart attributes save
- [ ] Free-shipping bar, upsells and app widgets update correctly
- [ ] Empty cart state with link to continue shopping
- [ ] Checkout button reaches checkout

## 6. Checkout
- [ ] **Live/client store:** stop when the checkout page loads. Never pay.
- [ ] **Dev store with Bogus Gateway:** full order with test card `1` (success) and `2` (failure)
- [ ] Order status page loads (dev store only)

## 7. Search
- [ ] Predictive search shows products/pages/collections
- [ ] Results page works; no-results state is helpful
- [ ] Special characters and HTML in search terms are shown as text (see SECURITY.md)

## 8. Customer accounts
- [ ] Login, register, password reset pages load (new or classic customer accounts)
- [ ] Order history and addresses (test customer only)

## 9. Other pages
- [ ] Contact form validation (submit only on dev store or with a test tag agreed with client)
- [ ] Blog list, article, comments (if enabled)
- [ ] Policy pages, 404 page (helpful, with search/home link), password page, gift card page

## 10. Markets and languages
- [ ] Prices and currency correct per market
- [ ] Translated text complete, no "Translation missing" text on any page
- [ ] `hreflang` links present for each market language

## 11. Design / UI
- [ ] Matches Figma: spacing, fonts, sizes, colours, alignment (tolerance agreed per project)
- [ ] No overflow, overlap, cut text or horizontal scroll at any breakpoint
- [ ] Consistent buttons, inputs, states (hover, focus, active, disabled, loading)
- [ ] Visual regression vs approved baseline

## 12. Theme editor (customizer)
- [ ] Sections and blocks can be added, removed and reordered without errors
- [ ] Setting changes show in the preview; defaults look correct on a fresh section
- [ ] App blocks/app embeds load in the right places

## 13. UX
- [ ] Main CTA clear on every template
- [ ] Tap targets at least 24×24px (aim 44×44px on mobile)
- [ ] Clear feedback after every action (added to cart, form sent, error)
- [ ] Forms: labels, helpful errors, correct mobile keyboard types
- [ ] No intrusive pop-ups on first load on mobile

## 14. Accessibility (WCAG 2.2 AA)
- [ ] axe-core: zero serious/critical violations
- [ ] Contrast: 4.5:1 text, 3:1 large text and UI parts
- [ ] Full keyboard use: menu, drawer, variant picker, cart, modals; focus visible and trapped in modals
- [ ] Images have useful `alt` (empty `alt=""` for decorative)
- [ ] One `h1`, logical heading order, landmarks, `lang` attribute
- [ ] Icon buttons have accessible names

## 15. SEO
- [ ] Unique `title` and meta description per template
- [ ] Canonical URL correct; no `noindex` on live pages by mistake
- [ ] Structured data: Product, BreadcrumbList, Organization valid
- [ ] `robots.txt` and `sitemap.xml` reachable
- [ ] No broken internal links

## 16. Analytics and tracking
- [ ] Web pixels / tags fire once per event (no duplicates)
- [ ] Tracking waits for consent where required (Customer Privacy API)

## 17. Speed, code, security
- [ ] `PAGE-SPEED.md` budgets pass
- [ ] `CODE-REVIEW.md` rules pass, Theme Check has no errors
- [ ] `SECURITY.md` checks pass

## 18. Shopper walks and layout sweep (automated)
Run on every device in the functional and UX scopes (`tests/core/journey.spec.js`). Phones and tablets tap; desktops click and hover.
- [ ] Browse walk: home → close pop-up → menu → collection → product → next photo → pick an option → Add to cart → cart → + quantity → Check out (STOP). Live audits stop before Add to cart.
- [ ] Search walk: search icon → type like a person → suggestions → Enter → first result
- [ ] Each failed step is reported with the steps to repeat it (`J-*` checks)
- [ ] A control hidden under another element is reported (`J-covered`, `L-covered-control`)
- [ ] Layout sweep after every step and on every template (`tests/support/layout-sweep.js`): sideways scroll with the element that causes it, text on text, cut-off text, content cut at the screen edge, broken or stretched images, sticky bars covering more than 35% of a phone screen
- [ ] Bug screenshots are marked (`tests/support/mark.js`): red box and label on the broken part, plus a close-up, in one image

## 19. Whole store (automated)
Runs once, on the largest selected device (`tests/core/store-wide.spec.js`, logic in `scripts/lib/catalog.js`). It reads the product and collection lists, up to 40 content pages and up to 1000 product pages. It stops at the first refused request and lists the rest as not checked. Limits: `store_wide` in the store config.
- [ ] Links with different names do not all open `/collections/all` (`W-link-target`)
- [ ] The same name shows the same product count everywhere, and store totals match (`W-count-name`, `W-count-total`)
- [ ] No links to the old domain or to another `.myshopify.com` store (`W-old-domain`; extra domains: `old_domains` in the store config)
- [ ] An exact part number (SKU) is the first search result (`W-sku-search`, 8 samples)
- [ ] No product title shows another product's number, and no two products share a title (`W-title-wrong`, `W-title-duplicate`)
- [ ] The total on the product page is what the cart charges (`W-cart-total`; not in live audits)
