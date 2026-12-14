# Page Speed — Budgets, Measuring, Fixing

## 1. Targets

**Field data (real users, p75, from CrUX/PageSpeed Insights if the store has enough traffic)**

| Metric | Good (target) | Fail |
|---|---|---|
| LCP | ≤ 2.5 s | > 4.0 s |
| INP | ≤ 200 ms | > 500 ms |
| CLS | ≤ 0.1 | > 0.25 |

**Lab data (Lighthouse, our budgets)**

| Check | Target | Fail |
|---|---|---|
| Performance score, mobile | ≥ 70 | < 50 |
| Performance score, desktop | ≥ 90 | < 70 |
| LCP, mobile | ≤ 2.5 s | > 4.0 s |
| TBT, mobile | ≤ 200 ms | > 600 ms |
| CLS | ≤ 0.1 | > 0.25 |
| Theme-owned JS per page (compressed) | ≤ 100 KB | > 200 KB |
| Theme-owned CSS per page (compressed) | ≤ 60 KB | > 120 KB |
| Total page weight, mobile first load | ≤ 2 MB | > 4 MB |

Per-project budgets can override these in `budgets/`. Never lower a budget without a reason written in the config.

## 2. How to measure

- Templates: home, collection, product, cart, search, blog article.
- Tool: Lighthouse CI, mobile (default throttling) and desktop.
- Run **3 times, use the median**. Single runs vary too much.
- Test the preview theme URL (`?preview_theme_id=<id>`) and compare with the live theme measured the same way. Report the difference, not only the raw score.
- Field data: PageSpeed Insights API (free key) for origin/URL CrUX data. If no field data exists, say so.
- For each failing metric, report the cause: the LCP element, the scripts with the longest tasks, the elements that shift.

## 3. Fix rules (in priority order)

**LCP**
- Hero/first image: never lazy-load. Use `loading: 'eager'` and `fetchpriority: 'high'` in `image_tag`.
- Use `image_url` with the right width plus `widths` and `sizes` so mobile doesn't download desktop images.
- Avoid sliders/videos as the LCP element on mobile where possible.

**CLS**
- Every `<img>`/`<video>`/iframe has `width` and `height` (or `aspect-ratio`).
- Reserve space for app widgets, reviews, banners and fonts.
- Fonts: `font-display: swap`, preload at most 1–2 font files.

**INP / TBT**
- All theme scripts `defer` or `type="module"`. No parser-blocking scripts in `<head>`.
- No jQuery or large libraries in new code. Split JS per section; load on interaction where possible.
- Long event handlers: keep work small, avoid layout thrashing.

**Weight and requests**
- Lazy-load images and iframes below the fold.
- YouTube/Vimeo: click-to-load facade.
- CSS per section (`{% stylesheet %}` or section asset), not one giant file.
- `preconnect` only for 1–2 critical third-party origins.
- Remove leftover code from uninstalled apps (snippets, script tags, app blocks).

**Liquid (server render time)**
- Use `limit:` on loops; avoid nested loops over large collections.
- Avoid `all_products` lookups in loops (limited to 20 unique handles per page).
- Use `{% render %}`, not `{% include %}`.
- Paginate large collections; do not loop over thousands of items.

## 4. What the agent does not fix

Report only, with evidence: third-party app scripts (name the app and its cost in ms/KB), Shopify server response time (TTFB), checkout speed, client content (very large uploaded videos/images can be reported with the recommended size).

## 5. Report format

| Template | Device | Score | LCP | TBT | CLS | Live vs preview | Main cause |
|---|---|---|---|---|---|---|---|
