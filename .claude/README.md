# Shopify QA Agent

AI-assisted QA system for Dynamic Dreamz client Shopify stores. It checks functionality, design/UI, UX, accessibility, SEO, page speed, code quality and security. It produces a ranked report and applies safe fixes on a duplicate theme only.

## Files

| File | Purpose | Who reads it |
|---|---|---|
| `PLANNING.md` | Goals, architecture, dashboard screens, data model, phases | Team, Claude |
| `CLAUDE.md` | Hard rules for the agent (loaded by Claude Code from `.claude/`) | Claude Code |
| `QA-CHECKLIST.md` | Everything to test on a Shopify store | Agent, QA team |
| `REAL-DEVICE-CHECKLIST.md` | Manual checks on real phones/tablets in BrowserStack Live | QA team |
| `PAGE-SPEED.md` | Budgets, how to measure, how to fix | Agent, developers |
| `SECURITY.md` | Agent security + store security checks + security prompt | Agent, developers |
| `CODE-REVIEW.md` | Code quality rules and size limits for Liquid/JS/CSS | Agent, developers |
| `PROMPTS.md` | Reusable prompts for each QA step | Claude Code, subagents |
| `skills/qa/SKILL.md` | The `/qa` command: run → triage → review → report → fix | Claude Code |
| `agents/triage.md`, `fixer.md`, `security.md` | Subagents | Claude Code |
| `settings.json` | Permissions + hooks that enforce the hard rules | Claude Code |

## Core principles

1. **Tools measure, AI judges.** Playwright, Lighthouse, axe-core and Theme Check decide pass/fail. Claude triages, reviews visuals and writes fixes.
2. **Never touch the live theme.** All work happens on a preview or duplicate theme.
3. **One engine, many stores.** A new store needs a config file, not new code.
4. **Small fixes only.** Every fix is small, re-tested and reviewed by a human before publishing.
5. **Free stack.** Playwright, Lighthouse, axe-core, Shopify CLI, GitHub Actions, Supabase free tier, Vercel/Cloudflare Pages.

## Setup

```bash
npm install                      # also sets git hooks (pre-commit secret scan)
npx playwright install chromium firefox
sudo apt-get install libavif16   # only if you add webkit to browsers:
cp .env.example .env             # add store tokens locally, never commit
cp stores/_example.yml stores/<store>.yml   # fill in domain, preview_theme_id, env var names
npm run validate-config          # shows which secrets are set (never their values)
```

## Access modes

| | `access: admin` (default) | `access: storefront` |
|---|---|---|
| Needs | Theme Access token, or a collaborator login via `shopify theme list --store <shop>` | Nothing: only the public storefront (+ storefront password if any) |
| Domain | `<shop>.myshopify.com` | `.myshopify.com` or the public domain |
| Theme check | `guard-theme.js`: Admin role check, live = stop | `check-storefront.js`: reads `window.Shopify.theme`; the wrong theme rendered = stop |
| Live site | Never tested | Read-only audit only with `audit_live: true` (no `preview_theme_id`) |
| Code / security files | `local_theme_path` or pulled from Shopify | `local_theme_path` required |
| Fixes | Duplicate theme + `safe-push.js` | Git branch: `fix-branch.js` makes a worktree on `qa-fix/...`. A developer reviews, pushes and deploys |

Both modes:
- Analytics beacons (Shopify analytics, GA, Meta, TikTok, Klaviyo, ...) are blocked, so QA traffic never shows up in client reports.
- Contact forms, accounts, checkout and payments are blocked on non-dev stores.

Live audits also:
- use 2 workers
- skip the XSS payload test (the static checks still run)
- skip the Lighthouse preview-vs-live comparison

Storefront config:
```yaml
name: Client Y
access: storefront
domain: www.client-y.com
preview_theme_id: 123456789     # from the client's preview link (?preview_theme_id=...)
# audit_live: true              # instead of preview_theme_id: read-only audit of the live site
local_theme_path: ../client-y-theme
```

## Dashboard (repo + store link → PDF → pick fixes → final PDF)

Start it with the **Narad** desktop icon or the `qa` command. Each PC runs its own copy. One-time install on each PC:

```bash
npm run install-launcher        # adds the `qa` command and the desktop icon (Linux, macOS, Windows)
qa                              # this PC only: http://localhost:4317/
```

If the dashboard is already running, `qa` only opens the browser. If that one was started before an update (`git pull`), `qa` closes it and starts the new version, unless a checkup is open in it. On first start it installs missing npm packages and Chromium.

**This PC only:**
- The dashboard listens on `127.0.0.1` over plain HTTP. Other computers cannot reach it, so there are no accounts or logins.
- Other web sites open in the same browser can still send requests to localhost. The dashboard refuses them: Host allow-list (`localhost`, `127.0.0.1`), Origin check and a CSRF token (new on every start) on every POST, cross-site GETs refused.
- On first open the dashboard asks for your name, once. It is saved in `.qa-state/dashboard/profile.json` and shown as "Started by" on runs. Change it any time with the name button in the top bar. Until a name is set, the system user name is used.
- Every run, approval, push, stop and name change is logged in `.qa-state/dashboard/audit.log`, with that name.
- One QA run at a time.

**Blocked by Shopify's bot protection** (HTTP 429/430): after 3 refused pages the engine stops and `report.json` has `blocked: { done, total }` and no browser scores. The dashboard then makes no report and asks for the store's "Crawler access" signature (Shopify admin → Online Store → Preferences). It is saved as `<STORE>_CRAWLER_SIGNATURE_INPUT`, `<STORE>_CRAWLER_SIGNATURE` and `<STORE>_CRAWLER_DOMAIN` in the local env file, and `scripts/lib/store-key.js` adds it only to requests to the store's own address. "Report what I have" makes a report marked as not complete. Narad never tries to get around the protection in another way.

**Setup check** (the light at the top right: "Ready to check" or "1 thing to set up") shows what this PC needs: Node, Chromium, Shopify CLI, Claude login, git, optional `gh`, and Figma. The list has **Install** for the Shopify CLI (`npm install -g @shopify/cli`) and Chromium, and fields for the git name and email (`git config --global`). **Connections** (top right) shows Claude, Shopify, Figma and GitHub, each with a **Connect** button. A Shopify login is tried on one store (`shopify theme list`, read-only), because an account can open one store and not another. It opens the program's own login in a terminal window (`claude`; for GitHub, Git Credential Manager or `gh`), and the dashboard notices when it is done. **Use another account** logs in with a different one: for Figma next to a claude.ai connector this is a separate login in Claude Code, which is then used first; for GitHub the chosen account is kept in `.qa-state/github-account.json` and given to Narad's own git commands only. ChatGPT needs no connection: its designs are read from a public share link. Logins to Shopify, Claude, git and Figma happen once, on each PC.

The flow has **one stop**:
1. Paste the store link (`<shop>.myshopify.com`, an admin link or the public domain), the theme repo link, optional design links and optional **special requests** (see below). Without a repo link, choose **Report only** (see below). The last step picks the checks and the screens; branch, saved store settings and the AI double-check are under "Developer options". Recent checkups have a **Check again** button.
2. The dashboard clones the repo to `work/<store>/clone-<stamp>/` on the local branch `qa-fix/<store>-<stamp>`. It runs theme dev to the CLI development theme; the guard stops the run if that theme's role is `main`. Then it runs the engine against `?preview_theme_id=<dev theme>`.
3. Claude headless triages the results (`.claude/agents/triage.md`, read-only tools). The dashboard writes **PDF 1**: `reports/<store>/<date>-<theme>-1-bug-report.pdf`, with screenshots or code excerpts per issue.
4. **The stop:** the review screen lists every issue. **Easy fix** (safe) items are already switched on. **Careful fix** (risky) items have **Show me the change**: Claude prepares the change and its diff is shown; that exact change is used if the item is switched on. **Can't fix in code** items (content, platform, app) have no switch. Press **Fix** or **Just the report, no fixes**.
5. The rest is automatic. Claude fixes each picked issue in the clone; the hooks allow edits only there. Each change is committed, but deletions and `settings_data.json` edits are reverted. The dashboard waits until theme dev has synced the changed files, re-runs the affected scopes plus `code` (and `speed` if it ran first), compares the designs again, and writes **PDF 2**: `…-2-final-report.pdf`.
6. Done screen: both PDFs, scores before → after, each fix with its outcome. **Send to GitHub** (after a confirm dialog) pushes only the `qa-fix/...` branch and opens a pull request with `gh`. Without `gh`, it shows the host's "create pull request" page (GitHub, GitLab, Bitbucket). It never merges and never pushes another branch.

### Report only (no GitHub link)

For a store where nobody has the GitHub link, a report to share with someone, or fixes made by hand. In the second wizard step choose **Report only** instead of **Check and fix**.

- **What is tested:** the link you paste decides. A normal store address = the **live site**. A preview link (`?preview_theme_id=...`) or a theme editor link (`admin.shopify.com/store/<shop>/themes/<id>/editor`) = **that theme**. If the store shows another theme than the one in the link, the run stops.
- **What is needed:** only the store address, and the storefront password if there is one. No Shopify login, no GitHub access.
- **What happens:** open the store, storefront guard (`checkStorefront`), checks, design comparison, AI review, one PDF (`reports/<store>/<date>-<theme>-<run>-report.pdf`). Nothing is cloned, uploaded or fixed, and there is no review stop.
- **Live site:** the read-only audit of storefront mode (`audit_live`), which the person confirms by choosing Report only. Nothing is put in the cart, so Add to cart, the cart and the way to checkout are not tested. The report says so.
- **Not checked without the theme code:** Code health and the code part of Safety. The Security score stays "Not checked"; findings from the browser checks are still listed.
- **Fixed by hand?** Press **Check again** on the same card to get a new report.
- **Settings:** `asReportOnly()` in `scripts/lib/config.js` forces `access: storefront`, `checkout_mode: reach_only` and `dev_store: false` for the run, whatever the store file says.

### Special requests (what this client asked for)

The fixed checks are the same for every store. The wizard step **Requests** takes what is special for this one, in plain words, one request per line (at most 20), for example "Buy 2 shirts: the 10% discount shows in the cart". Say what should happen: without that, the answer is a question.

- **How it is tested:** after the scan and the design comparison, headless Claude tests each request in its own browser, on the screens picked for the checkup. It opens pages, clicks, types and takes screenshots, like a person. Two requests run at a time; one on the live site or when memory is low.
- **Answers:** **Works**, **Problem** or **Not checked** (with the reason or a question), each with the steps and, when the AI took one, a screenshot. They have their own part in both PDFs and on the running, review and done screens. A problem is also a normal issue: the AI review looks for its cause but cannot drop it, and it can be ticked for a fix. After the fix that request is tested again.
- **Checked against the browser's log, not only the AI's word:** no page opened = not checked; a problem seen on one visit only = "check by hand", not a bug; screens and screenshots come from the log (`scripts/lib/requests.js`, `settleAnswer`).
- **What the AI cannot do:** it has no tools except this browser (`scripts/request-browser.js`), and `agentDecision()` in `tests/support/safety.js` decides every request the browser sends. No order, payment, customer login, form or review, also not on a dev store. Nothing in the cart on the live site. After text was typed on a page, nothing more goes to other services (chat, review and signup apps). Links out of the store are reported, not opened.
- **Logs:** `raw/requests/<id>.jsonl` (each step) and `raw/writes.jsonl` (each write, sent or blocked) in the run folder.
- **Kept per store:** the requests are filled in again at the next checkup of that store. Do not write passwords in them: they are saved on this PC and shown in the report.
- **Cost:** each request is one Claude call. If the usage limit is reached, the remaining requests are listed as not checked.

**Runs continue where they stopped.** A run is saved after every change in `.qa-state/sessions/<id>/resume.json`. When the run is cut off, it continues from the step it was on. Finished steps are kept.
- **What cuts a run off:** the dashboard crashes, the PC runs out of memory, the Narad window is closed, Ctrl+C is pressed, the PC restarts, the Stop button is pressed, or a step fails.
- **Crash or out of memory:** `qa` starts the dashboard again after 3 seconds, and the run continues by itself. It does this at most 3 times in the same step. After that it waits for a person.
- **Ctrl+C or closed window:** this pauses the run. The next `qa` shows "Your checkup was paused" with **Continue from "<step>"**. If the pause was less than 12 hours ago, the run continues by itself.
- **A step failed or Stop was pressed:** the error screen has **Continue from "<step>"** next to **Redo all steps**. Unfinished runs in "Recent checkups" also have **Continue**.
- **What a resumed run keeps:**
  - It uses the same clone and the same `qa-fix/...` branch.
  - The engine continues the same `results/` run (`run-qa.js --resume`): finished steps are kept, and partial Playwright output is moved to `raw/stale-*`.
  - Triage and the bug report are kept.
  - Fixes that were already committed are not redone.
  - theme dev starts again, and the guard checks the theme role again, before any page is visited.
- **Left-over processes:** child processes run in their own process groups and are listed in `.qa-state/procs.json`. On the next start, groups left by a dead dashboard are ended (theme dev, Playwright/Chromium, Claude), so port 9292 and memory are free again.
- **Low memory:** if less than 5 GB is free, browser tests run 2 at a time; under 2.5 GB, 1 at a time. The "Under the hood" panel shows this.
- **Shopify hiccup:** if Shopify does not answer the guard's theme-role check, the engine is tried once more after 20 seconds. The guard still runs on that try.

While a run is working, the **Under the hood** panel shows:
- every step, with its duration and its live detail (for example `Browser tests 61/120 · 2 failing`);
- what is happening this second;
- the live log;
- free memory;
- when progress was last saved.

If the browser loses the dashboard, a banner says it is reconnecting, and that progress is saved.

### Pixel-perfect design check (optional)

Paste design links in the start form, one per line:
- **Figma:** a page or frame link with `node-id` (right-click → Copy link to selection). It is read through any connected Figma MCP server of your Claude Code (claude.ai connector, plugin, or one added by **Connect**; `scripts/lib/connections.js`). For a server that is not from claude.ai, headless Claude runs with `ENABLE_CLAUDEAI_MCP_SERVERS=false`: otherwise a claude.ai Figma connector hides it. Claude lists the frames and returns, per frame, a screenshot URL, the sections (direct children with y and height) and text styles. The dashboard downloads the PNG itself.
- **Pictures:** PNG, JPG or WebP (the page turns them into PNG), at most 10, kept in `.qa-state/designs` for 7 days. Size and screen come from the width (`pictureScale` in `scripts/design/pictures.js`). Claude reads where the sections start, so each section is compared on its own. Fonts and sizes are not checked from a picture.
- **Design cannot be read:** the checkup opens the design before the tests. When nothing opens, the status is `unreadable` and the page asks: pictures, another link, or go on without (`/api/design-answer`). A design that takes longer than 90 seconds to open does not hold the tests; the question then comes during the run.
- **Some pages only:** "On which pages?" on the last step, also set by a request like "Home page only". The engine gets `--pages home,cart`; `scripts/lib/pages.js` says which tests need which pages. A new test needs a line there (the self-test checks it). Code checks always read the whole theme.
- **Claude artifact / ChatGPT canvas / any public prototype URL:** rendered in Chromium at 1440px and 375px. The design iframe is pinned to the target width and its full height. Layout and text styles come from the DOM.

Steps:
1. Frames are fetched while theme dev and the scan run. When every frame name says its page ("Home", "Product", "Cart"…), frames are matched automatically. Otherwise the dashboard asks only about the unclear frames, and the checks keep running meanwhile.
2. Each page is captured at the frame's exact width (scale 1, animations off, preview bar hidden, lazy images loaded).
3. Comparison, in `scripts/design/`:
   - Section pixel diff: Shopify `.shopify-section` blocks are aligned in order to the design's top-level frames. Images, video and iframes are masked. Green < 1%, amber < 8%, red ≥ 8%. Section height deltas are reported too.
   - Spec check: texts are matched by content. Tolerances: font family exact, size ±1px, weight ±100, line height ±2px, letter spacing ±0.5px, colour distance > 12. One issue per property/value pair, with CSS selectors.
   - Claude vision review: sections that differ by 1% or more (max 8) get a verdict: match (raw finding dropped), content-only (→ `content`), or specific differences (→ `bug`).
4. Findings go to `raw/findings/design.jsonl` and into PDF 1 with Design | Store | Diff composites, plus a per-section match table. Design fixes are CSS changes, so they are **risky**: use **Show me the change** to see the diff before approving.
5. Re-test: pages are captured and compared again. A design issue counts as fixed when its section mismatch drops below 1% or to a quarter of its first-run value. PDF 2 shows the before → after mismatch per section.

Nothing is pushed until someone clicks **Send to GitHub** and confirms. Nothing is ever published on Shopify.
The development theme stays on the store after `theme dev` stops (Shopify CLI default). It is never published.

## Run

In Claude Code (full flow with triage, Figma/UX review and final report):
```
/qa store=<store> scope=all
/qa store=<store> scope=a11y,speed fix=safe
```

Engine only (no Claude):
```bash
npm run qa -- --store <store> [--scope all|functional,design,ux,a11y,seo,speed,code,security] [--theme <id>] [--devices mobile,desktop] [--pages home,product]
```
Output: `results/<store>/<run>/report.md` (draft), `report.json`, `raw/`, `screenshots/`, `playwright-report/`.

Single tools:

| Command | What |
|---|---|
| `npm run guard -- <theme_id> --store <s>` | Admin mode: exit 0 only if the theme is not live |
| `npm run check-storefront -- --store <s>` | Storefront mode: which theme renders, preview or live |
| `npm run fix-branch -- --store <s>` | Storefront mode: git worktree on a new `qa-fix/...` branch for fixes |
| `npm run security -- --path <theme_dir>` | Static security scan (SECURITY.md B) |
| `npm run code-review -- --path <theme_dir>` | CODE-REVIEW.md rules |
| `npm run theme-check -- --path <theme_dir> --store <s>` | Theme Check + "no new warnings" baseline |
| `npm run speed -- --store <s> [--templates home,product]` | Lighthouse ×3 median, preview vs live |
| `npm run report -- --store <s>` | Rebuild report for the latest run |
| `npm run baseline -- --store <s> --yes` | Approve current screenshots as visual baseline (human step) |
| `npm run duplicate -- --store <s>` | Duplicate the preview theme for fixes |
| `npm run safe-push -- --store <s> --theme <dup> --only <file>` | The only allowed theme upload |
| `npm run selftest` / `npm run selftest:e2e` | Unit tests / mock store with planted bugs |
| `npm run selftest:browser` | Design compare, dashboard screens, special requests and speed runs in a real browser |
| `npm run selftest:clean` | A correct custom theme gives no functional, design or ux finding |
| `npm run selftest:refused` | A store that answers 429 gives "not tested" and `blocked` in `report.json`, never a finding about the store or a score |
| `npm run selftest:writes` | Login, design capture, "after" screenshots and Lighthouse never write to the store |

## How the rules are enforced (not only written)

| Rule | Enforcement |
|---|---|
| Never write to the live theme | `guard-theme.js` (fails closed). `safe-push.js` writes only to themes made by `duplicate-theme.js`. Hooks block `shopify theme push/publish/delete` and live flags. |
| No real orders, payments, emails | Playwright safety net aborts contact, account, checkout and payment requests unless `dev_store: true`. `full_bogus` is refused without `dev_store: true`. Checkout tests stop at the checkout page. |
| No secrets in output | Secrets only from `.env`. `redact()` on every log, finding and report. Hooks block reading `.env`, `printenv`, `echo $..TOKEN`. Pre-commit and CI secret scans. Traces off in CI. |
| Store content is untrusted | Stated in every prompt/agent. Prompt-injection text in theme content is flagged as `needs-human`. |
| No client content/settings changes | Hooks block `settings_data.json` edits and Admin API calls. |
| Never delete files | `--nodelete` on every push. Hooks block `rm` on theme dirs and `theme delete`. |
| Retry once before calling it a bug | Playwright `retries: 1`. A functional or ux finding makes its test run a second time. Seen both times = `certainty: confirmed`. Not seen again = `unstable`, category `flaky`. Not repeated = `once`. A control Narad could not find = `not-found`. Only confirmed problems count as bugs; the rest are counted as "check by hand". |

## Checklist coverage

| QA-CHECKLIST § | Automated (engine) | Claude / human |
|---|---|---|
| 1 Global | status, Liquid errors, console/network errors, broken images, overflow, logo, mobile menu, footer links, favicon, og:image, newsletter validation, localization | announcement bar behaviour, consent choices |
| 2 Home | hero not lazy, autoplay sound, slider names/keyboard, featured links | content quality |
| 3 Collection | cards, sort, filter, pagination dupes, empty states | quick view |
| 4 Product | variant URL/price/availability, add to cart, cart count, qty label, JSON-LD, media alt | selling plans, pickup, gift card, line item properties |
| 5 Cart | qty change, subtotal, remove, empty state, drawer, checkout button | discount codes, cart note, upsells |
| 6 Checkout | reach checkout then stop. Full Bogus Gateway run on dev stores only | — |
| 7 Search | predictive API + UI, results, no-results, XSS payloads | — |
| 8 Customer accounts | login page loads (global) | order history (test customer) |
| 9 Other pages | 404 status + helpful, blog article, page | contact form (dev store) |
| 10 Markets | hreflang, selector present | prices per market, translations |
| 11 Design | overflow, visual regression vs baseline, full-page shots | Figma comparison (PROMPTS #2) |
| 12 Theme editor | — | manual |
| 13 UX | tap targets, intrusive pop-up, ATC position, form keyboard types | UX review (PROMPTS #3) |
| 14 A11y | axe WCAG 2.2 AA, h1/lang/landmarks/skip link, focus visible, Esc closes menu/drawer | screen reader pass |
| 15 SEO | title/description/canonical/noindex/JSON-LD, robots, sitemap, broken internal links | — |
| 16 Analytics | duplicate page_view, tracking before consent | pixel event accuracy |
| 17 Speed/code/security | Lighthouse budgets, Theme Check, code review, security scan | triage of leads |

## Status

Phases 1–5 (engine, reports, baselines, `/qa` skill, subagents, fixer flow) are built. The self-tests in the table above cover planted bugs, a correct custom theme, refused requests and the write block.
`window.Shopify.theme.role` is not yet confirmed on a real store. Without `role`, the storefront check still matches the theme id, but it labels the role `unknown`.
Not yet run against a real store: the pilot needs a domain and preview theme id in `stores/lillie-lee.yml`.
Phase 6 (dashboard) is built: `npm run dashboard`. `report.json` is its data contract.
