# Planning — Shopify QA Agent

## 1. Goal

One system to QA any client Shopify store before handover and after every theme change.

**Success metrics**
- New store setup: ≤ 30 minutes (config + baseline approval)
- Full QA run: ≤ 15 minutes per store
- False failures: < 5% of reported issues
- Every Critical/High issue has a screenshot, steps to reproduce and a cause

## 2. Scope

**In scope:** storefront functionality, design/UI vs Figma, UX, accessibility (WCAG 2.2 AA), SEO basics, page speed, theme code quality, theme security, analytics/consent checks.

**Out of scope (report only, never change):** Shopify checkout internals, third-party app code, Shopify server response time (TTFB), product/content data owned by the client, store admin settings.

## 3. Users and roles

| Role | Can do |
|---|---|
| Admin | Everything, manage users, tokens, budgets |
| Developer | Add/edit projects, run QA, approve fixes for own projects |
| QA | Run QA, approve baselines, comment on issues |
| Client (open decision) | View-only reports for own store |

## 4. Architecture

```
Dashboard (Next.js)  ──trigger──▶  Runner (GitHub Actions / local Claude Code)
   │  Supabase: DB, auth, storage      │  Playwright · Lighthouse CI · axe-core
   │                                   │  Shopify CLI (theme check / pull / push)
   ◀───────── results + report ────────┘  Claude: triage · review · fix
```

- **Dashboard:** Next.js on Vercel or Cloudflare Pages (free)
- **Data:** Supabase free tier (Postgres, auth, screenshot storage)
- **Runner:** GitHub Actions (`workflow_dispatch` from dashboard). Claude steps run locally in Claude Code at first; running Claude inside CI needs an Anthropic API key (usage-billed).

## 5. Dashboard screens

1. **Projects** — store cards: last score, status, last run, developer. Search, filter by theme.
2. **Add/Edit project** — store URL, preview theme ID, storefront password, theme type, Figma link, key URLs, test product handles, apps, developer.
3. **Project detail** — run history, score trends (speed, a11y, issues), baselines.
4. **Run QA** — theme, scope (functional / design / speed / security / all), devices.
5. **Report** — summary scores, issues Critical → Low, screenshots, steps, cause, file:line, before/after.
6. **Fix approval** — diff per fix, Approve / Reject.
7. **Baselines** — old vs new screenshot, approve as new baseline.
8. **Settings** — team, roles, budgets, safe-fix list, token status (never show token values).

**UI rules:** clean, fast (dashboard must pass its own speed budget), mobile-friendly, status colours with text labels (not colour only), WCAG 2.2 AA.

## 6. Data model

| Table | Key fields |
|---|---|
| `projects` | id, name, store_domain, theme_type, preview_theme_id, figma_url, config (json), developer_id |
| `runs` | id, project_id, theme_id, scope, status, commit, started_at, finished_at, scores (json) |
| `issues` | id, run_id, category, severity, title, steps, cause, file, line, screenshot_url, status |
| `fixes` | id, issue_id, diff, status (proposed/approved/rejected/applied), verified (bool) |
| `baselines` | id, project_id, page, device, image_url, approved_by, approved_at |
| `users` | id, email, role |

Secrets (tokens, passwords) are **not** stored in these tables. See `SECURITY.md`.

## 7. Store config (one file per store)

```yaml
# stores/client-x.yml
name: Client X
domain: client-x.myshopify.com
theme_type: dawn            # dawn | horizon | custom
preview_theme_id: 123456789
password_env: CLIENT_X_STOREFRONT_PASSWORD   # name of secret, not the value
token_env: CLIENT_X_THEME_TOKEN
figma_url: https://www.figma.com/design/...
pages:
  product: /products/test-product-variants
  product_simple: /products/test-product-simple
  collection: /collections/all
  blog_article: /blogs/news/sample
fallback_products: [test-product-a, test-product-b]
apps: [judge-me, klaviyo]
markets: [en-US, fr-FR]
checkout_mode: reach_only   # reach_only (live/client store) | full_bogus (dev store)
budgets: default            # or a file in budgets/
```

## 8. Run pipeline

1. Load config, resolve secrets from env.
2. **Guard:** confirm target theme role is not `main` (live). Stop if it is.
3. Discover pages: sitemap + config, one URL per template type.
4. Run in parallel: functional (Playwright), visual + a11y (screenshots, axe-core), speed (Lighthouse ×3, median), code (Theme Check + code review), security scan.
5. Claude triage: real bug / flaky / app issue / content issue; assign severity.
6. Build report; save to dashboard.
7. Fixes (optional): safe fixes auto on duplicate theme, risky fixes proposed; re-run checks; developer approves and publishes.

## 9. Repo structure

```
qa-agent/
  .claude/                # CLAUDE.md, these docs, settings.json (permissions + hooks)
    skills/qa/SKILL.md    # /qa command
    agents/               # triage.md, fixer.md, security.md
  stores/                 # one .yml per client (_example.yml = template)
  tests/core/             # Playwright specs: global, home, collection, product, cart, checkout-bogus,
                          #   search, a11y, seo, security, ux, visual
  tests/selectors/        # base.json, dawn.json, horizon.json, custom-<store>.json
  tests/support/          # fixtures (safety net, monitor, recorder), global setup
  budgets/                # default.json + per-project overrides (with "reason")
  baselines/<store>/      # approved screenshots + APPROVALS.md
  scripts/                # run-qa, guard-theme, discover, lighthouse, theme-check, security-scan,
                          #   code-review, build-report, duplicate-theme, safe-push, pull-theme,
                          #   approve-baseline, validate-config
  scripts/hooks/          # Claude Code PreToolUse hooks enforcing the hard rules
  scripts/test/           # unit tests, mock store, end-to-end self-test
  .github/workflows/      # qa.yml (workflow_dispatch), ci.yml (secret scan, tests, audit)
  results/ work/ reports/ .qa-state/   # gitignored run output, duplicate checkouts, final reports, local state
  dashboard/              # Phase 6 (not started)
```

## 10. Phases

| Phase | Deliverable | Done when |
|---|---|---|
| 0 | These docs approved | Team signs off |
| 1 | Repo + 5 smoke tests on 1 store, run locally | Green run on real store — **built; real-store run pending (pilot config)** |
| 2 | Lighthouse, axe, Theme Check, security scan, HTML report | Report shows all categories — **built** |
| 3 | Visual baselines + Figma review | Baselines approved for 1 store — **built; approval pending** |
| 4 | `/qa` skill + triage subagent | False failures < 10% on 3 stores — **built; measurement pending** |
| 5 | Fixer subagent (duplicate theme only) | 10 safe fixes verified by re-run — **built; verification pending** |
| 6 | Dashboard (screens 1–8) | Team runs QA from dashboard |
| 7 | CI + rollout to 5 → 20 → all stores | False failures < 5% |

## 11. Open decisions

- [ ] Client access to dashboard: yes / no
- [ ] Run Claude in CI (API cost) or locally only
- [ ] Report retention period (default 90 days)
- [ ] Which stores join the pilot (pick 3 with different themes)
