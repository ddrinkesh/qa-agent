# Code Review — Theme Code Rules

Goal: clean, small, fast, readable theme code. Applies to client theme code and to every fix the agent writes.

## 1. Automated checks (must pass)

- `shopify theme check` — zero errors; no new warnings compared with the previous run.
- Prettier/ESLint/Stylelint if the project has configs. Do not add new tools to a client project without approval.

## 2. Size limits

| Item | Limit |
|---|---|
| Section `.liquid` file | ≤ 300 lines (split into snippets if bigger) |
| Snippet | ≤ 150 lines |
| JS file (unminified) | ≤ 400 lines |
| CSS per section | ≤ 300 lines |
| One agent fix | ≤ 50 changed lines, ≤ 3 files |
| New dependency | Not allowed without approval |

Over a limit = Medium issue with a suggestion to split, not an automatic rewrite.

## 3. Liquid

- `{% render %}`, never `{% include %}`.
- Escape output: `| escape` in HTML and attributes; `| json` inside `<script>`.
- Images: `image_url` + `image_tag` with `width`, `height`, `sizes`, `loading`; `alt` from the image or a translation.
- All visible text from locale files (`{{ 'key' | t }}`), no hardcoded English in sections.
- Use `limit:` on loops, no nested loops over large lists, no `all_products` in loops.
- Section schema: clear labels, sensible defaults, `presets` for sections meant to be added in the editor.
- No logic duplicated across sections; reuse snippets.
- Do not edit `settings_data.json` values by hand.

## 4. JavaScript

- `defer` or `type="module"`; no parser-blocking scripts.
- Vanilla JS or Web Components (the Dawn/Horizon pattern); no jQuery in new code.
- `textContent` instead of `innerHTML` for data; sanitize if HTML is needed.
- Use the Cart AJAX API (`/cart/add.js`, `/cart/change.js`, `/cart/update.js`) and Section Rendering API; handle errors and show them to the user.
- No `console.log` left in, no unused code, no global variables leaking.
- Event listeners cleaned up; no work inside scroll handlers without throttling/`IntersectionObserver`.

## 5. CSS

- Use existing CSS custom properties/theme settings for colours, spacing, fonts.
- Mobile-first media queries; no fixed widths that cause horizontal scroll.
- Avoid `!important` (allowed only to override app CSS, with a comment).
- Respect `prefers-reduced-motion` for animations.
- Visible `:focus-visible` styles on all interactive elements.

## 6. Accessibility in code

- Buttons are `<button>`, links are `<a href>`.
- Icon-only controls have `aria-label`.
- Modals/drawers: focus trap, `Esc` closes, focus returns to the opener.
- Form inputs have `<label>`.

## 7. Review output (per finding)

`file:line — severity — rule — problem — suggested fix`

Group by file. Count by severity. Say "Passed" for rule groups with no findings.
