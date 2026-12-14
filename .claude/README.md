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
| `npm run guard -- <theme_id> --store <s>` | Exit 0 only if the theme is not live |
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

Phases 1–5 (engine, reports, baselines, `/qa` skill, subagents, fixer flow) are built. Self-tests pass: 13 unit tests, plus an end-to-end run against a mock store that finds all 4 planted bugs with no false purchase-path failures.
Not yet run against a real store: the pilot needs a domain and preview theme id in `stores/lillie-lee.yml`.
Phase 6 (dashboard) has not started. `report.json` is the data contract for it.
