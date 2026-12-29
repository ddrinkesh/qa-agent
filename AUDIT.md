# Narad audit (Phase 1)

Date: 2026-12-28. Plan: `.claude/NARAD-PLAN.md`. Items 1 to 19 describe the code before Phase 2. "Phase 2 status" lists what was fixed.

## Phase 2 status

All changes are local and uncommitted. The self-tests cover them unless noted.

| Item | State | What changed |
|---|---|---|
| 1 Write block on the public domain | Fixed | Applies to every address of the store, and to login, design capture, "after" pictures and Lighthouse |
| 2, 3 Refused requests, coverage | Fixed | A refused request is "not tested", never a store fault. The report lists what was not tested |
| 4 Custom themes | Fixed for known patterns | Finds menu, search and cart through the header section. A control that is not found is "please check", not a bug |
| 5, 6, 10 Repeat check, certainty | Fixed | Functional and ux findings run twice: confirmed, unstable, once or not-found |
| 7 AI review order | Fixed | What a shopper sees comes before code warnings |
| 8 Theme in a pasted link | Partly | The review screen says which theme was pasted and that it was not tested. Decision 3 below is still open |
| 9, 11 False visual findings, own errors | Fixed | Overlap is measured line by line, with a second look. Errors caused by Narad are ignored |
| 12, 17, 18 Unselected checks, duplicates, baselines | Fixed | One entry per problem, one setup note for missing baselines |
| 13, 15, 16 Theme argument, page choice, pictures | Fixed | `--theme` works without a saved theme. Narad picks pages with products in stock and scrolls instantly |
| 14 Claude limit during fixes | Fixed | The loop stops. "Continue" does the open fixes later |
| 19 Screens | Mostly | Default checks, remembered choices, measured time, steps, certainty and a "Not checked" list. Real bug, Not a bug and Test again are still missing (Phase 3) |

### More bugs found and fixed in the second review

**Guards**

- Two other spellings of the Shopify theme upload command (with a colon, and through npx) passed the live-theme hook.
- A git push from a client checkout, in-place edits of theme files from the shell, and some ways to read the secrets file also passed.
- A link inside the clone could lead out of the dashboard sandbox. Hook input that could not be read was allowed.

**Design comparison**

- A section covered by images counted as a perfect match.
- Sections were paired by position, so one extra section shifted the others.
- Phone and desktop findings of one page were merged.
- The store's password page and a dead design link were compared as if they were the page.
- `100vh` designs inside a viewer were captured with the wrong height.
- After fixes, design problems that were not compared again, or only got smaller, counted as "Fixed".

**Speed**

- The "live" run reused the preview cookie, so it measured the preview.
- The store login went to every site the page loads.

**Code and security scan**

- 143 of 143 "global variable" findings on 5bk7zy-pc were false (ES modules).
- Images written over several lines were never checked. Commented-out code was.
- Unescaped search text with a harmless filter was missed.

**Reports**

- Private keys were only partly masked. A password with a quote was not masked in JSON files.
- An old theme download was reused forever (fixed, no self-test).
- The commit shown was sometimes Narad's own.

### Real store check after the fixes

Run `results/5bk7zy-pc/2026-12-28_14-23-54` (functional, phone and big screen): 11 checks passed, 37 did not run, no Functional score. Shopify refused requests (HTTP 429) partway, so Narad stopped and listed those checks as not tested. No refusal was reported as a store fault. The phone menu, missed in both earlier runs, was found and opened.

The run showed three more faults in Narad, fixed afterwards and covered by self-tests, but not run again on this store:

- Cloudflare's own robot check was listed as three store errors.
- A working menu without collection links was reported as broken.
- Only the sitemap was searched for a product in stock, not the collection page.

### Still open

- **5bk7zy-pc cannot be tested fully while Shopify refuses Narad.** Cart and checkout are still untested there. Shopify offers signed access for a store's own test tools (admin: Online Store > Preferences > Crawler access, see https://help.shopify.com/en/manual/promoting-marketing/seo/crawling-your-store). Narad does not support it yet, and some users report 429 even with a signature.
- The Shopify connector tools that can write themes and store data are not covered by the hooks or the deny rules in `.claude/settings.json`. The owner must decide.
- The share of missed bugs is not measured. It needs a development store with 20 to 30 planted bugs.

## Result

Narad runs to the end and writes a report, but its serious findings cannot be trusted yet.

- **Both audit runs: none of the 17 Critical/High entries was a theme bug.** Run 1 had 9 and run 2 had 8. Fourteen were false alarms. Three described one real content fact, an empty collection.
- **Two identical runs, minutes apart, disagreed.** Run 1 tested the product page. Run 2 did not, yet it exited 0 and its Functional score rose from 31 to 41.
- **On hippy-collective, Narad reported "Add to cart does not add the item" as Critical.** The screenshot shows the item in the cart.

Three causes explain most of this:

1. Shopify answers some of Narad's own requests with HTTP 429 (too many requests), and Narad reads that as a store fault.
2. Its selectors do not recognise custom themes.
3. Most findings are recorded after one look and never repeated.

One **safety gap** needs fixing first (item 1).

## What was tested

| | |
|---|---|
| Store | `5bk7zy-pc`, theme 150406430762 `exclusive-marine/main`, chosen by the owner. Guard: role `unpublished` |
| Scope | functional, design, ux on mobile, tablet and desktop |
| Run 1 | `results/5bk7zy-pc/2026-12-28_13-22-04`: 66 passed, 48 skipped, 3.5 min |
| Run 2 | `results/5bk7zy-pc/2026-12-28_13-25-36`: 49 passed, 65 skipped, 2.7 min |
| Earlier runs read | hippy-collective, 16 December (called H1: `results/hippy-collective/2026-12-16_12-00-48`), and 5bk7zy-pc, 15 December |
| Self-tests | 17 of 17 unit tests pass. The mock store test passes and finds all 8 planted bugs |

**Limits of this audit**

- The first theme chosen (150409805866) no longer exists. The guard blocked it, and the owner chose another.
- The only product seen on 5bk7zy-pc is sold out, so add to cart, cart and checkout were **not tested** there. Cart findings below come from H1.
- The dashboard was not started. Items about its screens come from reading the code and saved sessions.
- The store has no known list of bugs, so the share of missed bugs cannot be measured.
- Theme code was read from the 15 December clone of 5bk7zy-pc, not downloaded from the tested theme.

## How a run works

1. **Input.** The dashboard asks for a store link, a GitHub repo, optional designs, checks and screens (`scripts/dashboard/public/index.html`). The command line uses `stores/<store>.yml`.
2. **Preview.** The dashboard clones the repo and uploads it to a Shopify development theme. The guard confirms that it is not live (`session.js:528`, `session.js:614`).
3. **Discovery.** `scripts/discover.js` picks one page per type from the config and `sitemap.xml`.
4. **Checks.** `scripts/run-qa.js` runs Playwright alongside the static code checks, then Lighthouse alone.
5. **Findings.** Tests call `qa.record()`, which writes to `raw/findings/*.jsonl`.
6. **Report.** `scripts/build-report.js` merges findings and calculates scores.
7. **AI review.** Claude reviews up to 80 issues, then the dashboard writes PDF 1 (`session.js:768`).
8. **Fix.** The user picks fixes. Claude edits the clone, Narad checks again and writes PDF 2.

## Findings, most serious first

**Confirmed** means shown by a run, trace, screenshot or direct test. **Suspected** means the code or evidence points to it, but it was not proven.

### 1. The write block is weaker on a store's public domain

**Critical, confirmed** (by calling the function offline; no request was sent)

- **Evidence:** 5bk7zy-pc pages load on `www.exclusivemarine.com.au`. I called `safetyDecision()` with this store's settings:

  | POST to | `5bk7zy-pc.myshopify.com` | `www.exclusivemarine.com.au` |
  |---|---|---|
  | `/apps/some-form/submit` | blocked | **allowed** |
  | `/localization` | blocked | **allowed** |
  | Storefront API mutation | blocked | **allowed** |
  | `/contact`, `/checkouts/` | blocked | blocked |

- **Cause:** `storeHosts()` (`tests/support/safety.js:44`) knows only `domain`, `public_domain` and the base URL. The dashboard never saves the public domain (`scripts/lib/intake.js:89`), so it is treated as a third party (`safety.js:84-87`).
- **Effect:** an app form on the public domain could be sent. Allowed writes are not logged, so I cannot prove from the results that none was sent. The tests I read do not submit forms.
- **Fix:** add the host the store redirects to after login to the store hosts. Log allowed writes. Add a unit test for this case.

### 2. HTTP 429 is reported as a store fault

**Critical, confirmed**

- **Evidence:**
  - H1 desktop trace: `POST /cart/add.js` returned 200. All 18 of Narad's `GET /cart.js` calls returned 429. Narad reported "Add to cart does not add the item", Critical. `screenshots/atc-fail-desktop-chromium.png` shows the item in the cart.
  - H1 skipped the variant test with "Product has < 2 variants", but its own `urls.json` lists 6.
  - "Footer link returns 429" is reported in both audit runs, and in H1 with 429s on `robots.txt` and `sitemap.xml` as High.
- **Cause:** `cartJson()` and `productJson()` return `null` for any failed request (`tests/support/fixtures.js:168-181`). Callers turn that into 0 items or "no variants" (`product.spec.js:80-97`, `product.spec.js:15`, `cart.spec.js:10-12`). Link checks treat 429 as broken (`global.spec.js:88-92`, `home.spec.js:43-47`).
- **Suspected:** the three "shopper walk" Add to cart failures in H1 have the same cause. They use the same function, but no trace was kept.
- **Fix:** read the cart from inside the page. On 429, wait and retry. If it persists, mark the check "Not tested". Never turn a failed request into a store finding.

### 3. A run that tests almost nothing looks successful

**Critical, confirmed**

- **Evidence:** in run 2, `sitemap.xml` returned 429. No product or content page was found, and 65 of 114 tests were skipped. The run exited 0, showed "Critical 0", and scored higher than run 1.
- **Cause:** discovery stores the failure as a note and carries on (`scripts/discover.js:33-38`). Scores only check that Playwright produced a file (`build-report.js:109-130`).
- **Fix:** retry discovery, then fall back to `/collections/all` and page links. If product, cart or checkout was not tested, say so at the top and show no Functional score.

### 4. Custom themes are not recognised

**High, confirmed**

- **Evidence:** menu, search and logo findings were wrong in both audit runs. `screenshots/menu-toggle-mobile-chromium.png` says there is no menu button, but the button is visible. The menu and search entries are 6 of the 9 High entries in run 1 and 6 of the 8 in run 2.
- **Cause:** nearly all header selectors start with `header` (`tests/selectors/base.json`).
  - 5bk7zy-pc uses a `<site-header>` element, so nothing matches, although its button is labelled "Open menu".
  - hippy-collective has a `<header>`, but its button has `aria-controls="NavDrawer"` and no `aria-label`.
- Per-store selector files are supported (`fixtures.js:22`), but none exists.
- **Fix:** find controls by role, accessible name and position at the top of the page. If a control is not found, report "Narad could not find it", not a store bug.

### 5. Most findings are never repeated

**High, confirmed**

- **Evidence:** run 1 reported 9 High entries with 0 failed tests. Playwright retries only failed tests, so none of the 9 was checked again.
- **Cause:** many checks call `qa.record()` without failing the test, for example `collection.spec.js:12-14`, `search.spec.js:16-21` and `global.spec.js:70-71`. `README.md` and `CLAUDE.md` promise a retry.
- **Fix:** repeat each candidate finding in a fresh page. Report it as Confirmed only if it repeats, else Unstable.

### 6. "Passed on retry" can be untrue

**High, confirmed**

- **Evidence:** the H1 mobile cart test failed, then its retry was **skipped**. The report says "Flaky (passed on retry)". The first attempt's Critical "Cart page does not show the added item" also stayed in the report.
- **Cause:** `build-report.js:77-78` trusts Playwright's `flaky` status without reading the attempts. Findings from every attempt are merged (`build-report.js:61-63`).
- **Fix:** read each attempt. Failed then skipped means "Not confirmed". Drop first-attempt findings that did not repeat.

### 7. AI review spends its limit on code warnings

**High, confirmed**

- **Evidence:** in H1, 71 of the first 80 issues were Theme Check errors. The menu, search and overlap findings started at QA-085 and were never reviewed. The user saw 32 High issues, mostly unreviewed.
- **Cause:** issues sort by severity, then by area name (`scripts/lib/findings.js:96`), so "code" comes before "design" and "functional". The review takes the first 80 (`session.js:65`, `session.js:771`).
- **Fix:** review visual and functional findings first. Group repeated Theme Check errors before counting.

### 8. The preview link's theme is ignored

**High, confirmed**

- **Evidence:** the hippy-collective link contained `preview_theme_id=193353646404`. Narad tested 194141585732, its own upload of the repo's default branch.
- **Cause:** `parseStoreLink()` keeps only the shop name (`scripts/lib/intake.js:15`).
- **Effect:** the user may think that a specific preview was tested. Any difference between that theme and the repo is missed.
- **Fix:** read the theme ID and test that theme read-only. Always show the name of the tested theme.

### 9. False visual findings

**High, confirmed**

| Reported | What it really is | Cause |
|---|---|---|
| "0406 424 853" overlaps "send us a message" (both audit runs) | One link wraps onto two lines | `textRect()` draws one box around all lines (`layout-sweep.js:85-97`) |
| "Product card is covered" (run 2, two High entries) | The title link covers the whole card on purpose | `covered()` does not check whether both links open the same page (`journey.spec.js:52`) |
| Page text overlaps pop-up text (H1, at least 6 of 12 overlaps) | A Klaviyo pop-up is open above the page | Text layers are not compared, and late pop-ups are not closed (`journey.spec.js:105`) |

- **Also:** in the overlap screenshot from run 1, the red boxes sit away from the text they describe. Uncertain findings also get a red "BUG" label (`tests/support/mark.js`).
- **Fix:** compare text line by line. Ignore elements under an open pop-up. Accept a cover that opens the same page. Close pop-ups when they appear, not only at the start.

### 10. Uncertain findings are counted as serious bugs

**High, confirmed**

- **Evidence:** counts include every category (`session.js:934-937`). The review screen shows the Critical and High total as "Serious: can lose sales or break things". All 17 High entries in the audit runs were `needs-human`.
- **Fix:** count only Confirmed findings. Put the rest under "Please check".

### 11. Narad reports its own blocking as store errors

**Medium, confirmed**

- **Evidence:** the "Console error … ERR_BLOCKED_BY_CLIENT" entries, marked `app`, plus "Safety net blocked a write request". Another entry comes from Shopify's preview bar.
- **Cause:** Narad blocks analytics (`fixtures.js:100`, `fixtures.js:104`), then records the resulting errors (`global.spec.js:34-37`, `global.spec.js:53`).
- **Fix:** ignore errors for addresses that Narad blocked, and errors from the preview bar.

### 12. Unselected checks still appear

**Medium, confirmed**

- **Evidence:** I ran functional, design and ux only. The reports also contain an SEO finding (`G-og-image`) and an accessibility finding (`A-target-size`).
- **Cause:** tests are chosen by tag, and one test can carry several tags or record other areas (`a11y.spec.js:90`, `global.spec.js:99-100`, `home.spec.js:18`, `product.spec.js:124`).
- **Fix:** ignore findings from unselected areas inside `qa.record()`. Then split mixed tests.

### 13. `--theme` does not work for a store without a saved theme

**Medium, confirmed**

- **Evidence:** `run-qa.js --store 5bk7zy-pc --theme 150406430762` stopped with "preview_theme_id must be a numeric theme id". I used the `QA_OVERRIDE_PREVIEW_THEME_ID` variable instead.
- **Cause:** the config is checked (`run-qa.js:40`) before `--theme` is read (`run-qa.js:46`).
- **Fix:** apply `--theme` before checking the config.

### 14. The fix step carries on after Claude's usage limit

**Medium, confirmed**

- **Evidence:** in the 16 December session, 44 fixes were approved: 3 were applied, 3 needed no change and 38 failed with "You've hit your 5-hour limit". The re-check then took 46 minutes.
- **Cause:** `fixLoop()` treats the limit as an ordinary failure and tries the next fix (`session.js:1148-1153`).
- **Fix:** pause on a usage limit and offer Continue, using the existing resume feature.

### 15. Poor choice of test pages

**Medium, confirmed**

- **Evidence:** run 1 tested `/collections/custom`, which has 0 products. `/collections/all` had one. The search term fell back to "a".
- **Cause:** the first sitemap collection is used without checking for products (`discover.js:82-85`). The search term falls back to "a" when no product is in stock (`discover.js:96-100`).
- **Fix:** choose a collection with products and an in-stock product. If there is none, tell the user before the run starts.

### 16. Full-page screenshots do not show the real page

**Medium, screenshots confirmed, cause suspected**

- **Evidence:** in run 1, `pages/home-desktop.png` has large blank sections, and the sticky header sits in the middle of both the home and product images.
- **Cause (suspected):** the theme uses `scroll-behavior: smooth`, so the page is still scrolling when the picture is taken. Scroll animations are also unfinished (`visual.spec.js:17-25`).
- **Effect:** these images feed baselines and the AI design review.
- **Fix:** scroll instantly, wait until the position is 0 and finish animations before the picture.

### 17. The same problem is listed several times

**Medium, confirmed**

- **Evidence:** one missing menu button gave 3 High entries: `G-mobile-menu`, and `J-menu-nav` for touch and for mouse. Search also gave 3.
- **Cause:** merging uses the exact check and title (`findings.js:47-50`), and walk titles include "touch" or "mouse" (`journey.spec.js:94`).
- **Fix:** merge by the control and the failure, then list pages and devices.

### 18. Missing baselines fill the report

**Low, confirmed**

- **Evidence:** 21 of 42 entries in run 1 and 15 of 33 in run 2 are "No visual baseline yet". The `baselines/` folder is empty, so no visual comparison takes place.
- **Fix:** show one setup note instead of one finding per page and device.

### 19. Confusing screens and wording

**Medium, confirmed in code, screens not opened**

- All 8 checks are on by default (`index.html:560`), and choices are not remembered per store. "Run again" restores the links but not the checks or screens (`index.html:1106`).
- The wizard says "about 20–40 minutes". The H1 scan alone took 54 minutes.
- Findings from the shopper walk and layout sweep mostly have no plain-language text (`plain.js:36`), so users see titles such as "Shopper walk (touch): could not…".
- Cards do not show the steps to reproduce, although Narad records them for some findings (`session.js:941` leaves them out).
- There are no Real bug, Not a bug or Test again buttons.

## Which proposals already exist

| Proposal | State |
|---|---|
| Detect sideways scroll, overlap, cut-off text, broken images | Exists. Needs fewer false alarms (item 9) |
| AI rejects false findings | Partly. It misses most visual findings (item 7) |
| Verify add to cart through `/cart.js` | Partly. Quantity only, not variant or price, and unreliable (item 2) |
| Search, menu and variant checks | Exist. They fail on custom themes (item 4) |
| Screenshot and steps for every bug | Partly. Many entries have neither |
| Repeat each failure | Partly. Only failed tests (item 5) |
| Confirmed and Please check | Missing. `needs-human` is similar but counted as serious |
| State what was not tested | Partly. One line at the end of the report |
| Report duplicates once | Partly (item 17) |
| Figma comparison | Exists, and is off without design links |
| Detect theme, pages and a test product from a link | Partly. Theme ID ignored (item 8), weak page choice (item 15) |
| Purpose choice, remembered options, new defaults | Missing |
| Turn checks on or off | Exists, but leaks (item 12) |
| Live progress, technical details hidden | Exists |
| Worst bugs first | Exists. Order is only as good as the severities |
| Real bug, Not a bug, Test again | Missing |

**Proposals that do not fit the code as written**

- **"Paste a link" only.** The dashboard also requires a GitHub repo, because it uploads its own copy and can fix code. A link-only run needs a new read-only path. The storefront mode in `run-qa.js` is a starting point.
- **"Live store check" in the dashboard.** The dashboard always sets admin mode and a development theme (`session.js:595`). Live audits work only from the command line.
- **"Only Confirmed counts as a bug".** Scores and counts use severity and category. They need a new certainty field first.

## How far Narad is from the plan's targets

| Target | Now |
|---|---|
| 9 of 10 Confirmed bugs are real | No Confirmed label yet. 0 of 17 High entries were theme bugs |
| 90% of deliberate bugs found | Not measurable. The mock store finds 8 of 8, but it is built like the themes Narad already knows |
| Near zero false alarms on a clean theme | Not measured. No clean theme is available |
| Same functional result in 3 runs | Not met. Two runs already differed |

## Suggested order for Phase 2

1. Write block on the public domain (item 1).
2. 429 handling and honest coverage (items 2, 3, 6).
3. Repeat check, then Confirmed and Please check (items 5, 10).
4. Finding controls on custom themes (item 4).
5. False visual findings and self-made errors (items 9, 11).
6. AI review order, duplicates and unselected checks (items 7, 12, 17).
7. The remaining items, then the Phase 3 screens.

Extend the mock store first with 429 answers, a public domain, a `<site-header>` theme, a late pop-up, a wrapped link and a full-card link. Each fix then has a test that fails before and passes after.

## Decisions needed

1. Do you approve this order, starting with item 1?
2. Which development store can hold the 20 to 30 deliberate bugs? It needs in-stock products with variants.
3. Should a pasted preview link test that exact theme, or keep testing a fresh copy of the repo?
