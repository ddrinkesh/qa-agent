# Shopify QA Agent

AI-assisted QA system for Dynamic Dreamz client Shopify stores. It checks functionality, design/UI, UX, accessibility, SEO, page speed, code quality and security. It produces a ranked report and applies safe fixes on a duplicate theme only.

## Files

| File | Purpose | Who reads it |
|---|---|---|
| `PLANNING.md` | Goals, architecture, dashboard screens, data model, phases | Team, Claude |
| `CLAUDE.md` | Hard rules for the agent (loaded by Claude Code from `.claude/`) | Claude Code |
| `QA-CHECKLIST.md` | Everything to test on a Shopify store | Agent, QA team |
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

Start it with the **Shopify QA** desktop icon or the `qa` command. One-time install on the QA PC:

```bash
npm run install-launcher        # adds `qa` (~/.local/bin) and the desktop icon
qa                              # office network: https://<qa-pc>:4317/, team logins
qa --local                      # this PC only: http://localhost:4317/, no login
```

If the dashboard is already running, `qa` only opens the browser. On first start it installs missing npm packages and Chromium.

**Office network mode** (default):
- HTTPS with a self-signed certificate (`.qa-state/dashboard/tls/`). Browsers warn once; choose Advanced → Proceed.
- Accounts are in `.qa-state/dashboard/users.json` (scrypt hashes). The first admin is created in the browser **on the QA PC itself**, or with `npm run qa-users -- add <name> --admin`. Admins add or remove people with the **Team** button, or with `npm run qa-users -- list | add <name> [--admin] | remove <name>`.
- Session cookie (HttpOnly, SameSite=Strict, 12 h) plus a CSRF header on every POST. Host and Origin allow-list (QA PC name, LAN IPs, localhost; add more with `--host-name a,b`). 5 failed logins from one IP lock logins for 10 minutes.
- Every login, run, approval and push is logged in `.qa-state/dashboard/audit.log` (Team → Activity log).
- One QA run at a time. Everyone logged in sees the same run and who started it.

**Setup check** (button at the top) shows what the QA PC needs: Node, Chromium, Shopify CLI, Claude login, git, optional `gh`, openssl, and Figma (tested on request). Logins to Shopify, Claude, git and Figma happen once, on the QA PC.

The flow has **one stop**:
1. Paste the theme repo link, the store link (`<shop>.myshopify.com`, an admin link or the public domain) and optional design links. Branch, store config, checks, screen sizes and AI review are under "More options". Recent projects have a **Run again** button.
2. The dashboard clones the repo to `work/<store>/clone-<stamp>/` on the local branch `qa-fix/<store>-<stamp>`. It runs theme dev to the CLI development theme; the guard stops the run if that theme's role is `main`. Then it runs the engine against `?preview_theme_id=<dev theme>`.
3. Claude headless triages the results (`.claude/agents/triage.md`, read-only tools). The dashboard writes **PDF 1**: `reports/<store>/<date>-<theme>-1-bug-report.pdf`, with screenshots or code excerpts per issue.
4. **The stop:** the review screen lists every issue. Quick (safe) fixes are pre-selected. "Needs a look" (risky) items have **Preview change**: Claude prepares the change and its diff is shown; that exact change is used if the item is ticked. Report-only items (content, platform, app) can't be ticked. Click **Fix selected** or **Finish without fixing**.
5. The rest is automatic. Claude fixes each ticked issue in the clone; the hooks allow edits only there. Each change is committed, but deletions and `settings_data.json` edits are reverted. The dashboard waits until theme dev has synced the changed files, re-runs the affected scopes plus `code` (and `speed` if it ran first), compares the designs again, and writes **PDF 2**: `…-2-final-report.pdf`.
6. Done screen: both PDFs, scores before → after, each fix with its outcome. **Send fixes to GitHub** (after a confirm dialog) pushes only the `qa-fix/...` branch and opens a pull request with `gh`. Without `gh`, it shows the host's "create pull request" page (GitHub, GitLab, Bitbucket). It never merges and never pushes another branch.

### Pixel-perfect design check (optional)

Paste design links in the start form, one per line:
- **Figma:** a page or frame link with `node-id` (right-click → Copy link to selection). It is read through the Figma MCP of your Claude Code login (`plugin:figma`). Headless Claude runs with `ENABLE_CLAUDEAI_MCP_SERVERS=false`: otherwise a claude.ai Figma connector that is not authorized hides the plugin server. Claude lists the frames and returns, per frame, a screenshot URL, the sections (direct children with y and height) and text styles. The dashboard downloads the PNG itself.
- **Claude artifact / ChatGPT canvas / any public prototype URL:** rendered in Chromium at 1440px and 375px. The design iframe is pinned to the target width and its full height. Layout and text styles come from the DOM.

Steps:
1. Frames are fetched while theme dev and the scan run. When every frame name says its page ("Home", "Product", "Cart"…), frames are matched automatically. Otherwise the dashboard asks only about the unclear frames, and the checks keep running meanwhile.
2. Each page is captured at the frame's exact width (scale 1, animations off, preview bar hidden, lazy images loaded).
3. Comparison, in `scripts/design/`:
   - Section pixel diff: Shopify `.shopify-section` blocks are aligned in order to the design's top-level frames. Images, video and iframes are masked. Green < 1%, amber < 8%, red ≥ 8%. Section height deltas are reported too.
   - Spec check: texts are matched by content. Tolerances: font family exact, size ±1px, weight ±100, line height ±2px, letter spacing ±0.5px, colour distance > 12. One issue per property/value pair, with CSS selectors.
   - Claude vision review: sections that differ by 1% or more (max 8) get a verdict: match (raw finding dropped), content-only (→ `content`), or specific differences (→ `bug`).
4. Findings go to `raw/findings/design.jsonl` and into PDF 1 with Design | Store | Diff composites, plus a per-section match table. Design fixes are CSS changes, so they are **risky**: use Preview change to see the diff before approving.
5. Re-test: pages are captured and compared again. A design issue counts as fixed when its section mismatch drops below 1% or to a quarter of its first-run value. PDF 2 shows the before → after mismatch per section.

Nothing is pushed until someone clicks **Send fixes to GitHub** and confirms. Nothing is ever published on Shopify.
The development theme stays on the store after `theme dev` stops (Shopify CLI default). It is never published.

## Run

In Claude Code (full flow with triage, Figma/UX review and final report):
```
/qa store=<store> scope=all
/qa store=<store> scope=a11y,speed fix=safe
```

Engine only (no Claude):
```bash
npm run qa -- --store <store> [--scope all|functional,design,ux,a11y,seo,speed,code,security] [--theme <id>] [--devices mobile,desktop]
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

## How the rules are enforced (not only written)

| Rule | Enforcement |
|---|---|
| Never write to the live theme | `guard-theme.js` (fails closed). `safe-push.js` writes only to themes made by `duplicate-theme.js`. Hooks block `shopify theme push/publish/delete` and live flags. |
| No real orders, payments, emails | Playwright safety net aborts contact, account, checkout and payment requests unless `dev_store: true`. `full_bogus` is refused without `dev_store: true`. Checkout tests stop at the checkout page. |
| No secrets in output | Secrets only from `.env`. `redact()` on every log, finding and report. Hooks block reading `.env`, `printenv`, `echo $..TOKEN`. Pre-commit and CI secret scans. Traces off in CI. |
| Store content is untrusted | Stated in every prompt/agent. Prompt-injection text in theme content is flagged as `needs-human`. |
| No client content/settings changes | Hooks block `settings_data.json` edits and Admin API calls. |
| Never delete files | `--nodelete` on every push. Hooks block `rm` on theme dirs and `theme delete`. |
| Retry once before calling it a bug | Playwright `retries: 1`. Pass on retry is reported as `flaky`. |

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

Phases 1–5 (engine, reports, baselines, `/qa` skill, subagents, fixer flow) are built. Self-tests pass: 16 unit tests, plus an end-to-end run against a mock store (storefront mode) that finds all 4 planted bugs, has no false purchase-path failures, and lets 0 analytics beacons through.
`window.Shopify.theme.role` is not yet confirmed on a real store. Without `role`, the storefront check still matches the theme id, but it labels the role `unknown`.
Not yet run against a real store: the pilot needs a domain and preview theme id in `stores/lillie-lee.yml`.
Phase 6 (dashboard) has not started. `report.json` is the data contract for it.
