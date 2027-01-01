#!/usr/bin/env node
// Lab speed per PAGE-SPEED.md §2: Lighthouse ×N (median), mobile + desktop, preview vs live,
// budgets, cause analysis (LCP element, long tasks, layout shifts, heaviest resources, apps).
// Optional field data from the PageSpeed Insights API (PSI_API_KEY in .env).
//
//   node scripts/lighthouse.js --store <store> [--run-dir <dir>] [--templates home,product] [--devices mobile,desktop] [--runs 3] [--no-live]
import fs from 'node:fs';
import path from 'node:path';
import lighthouse from 'lighthouse';
import desktopConfig from 'lighthouse/core/config/desktop-config.js';
import * as chromeLauncher from 'chrome-launcher';
import puppeteer from 'puppeteer-core';
import { chromium } from '@playwright/test';
import { parseArgs, list, die } from './lib/args.js';
import { loadStore, budgets as loadBudgets, storefrontUrl } from './lib/config.js';
import { finding } from './lib/findings.js';
import { authStatePath, newRunId, runDir as mkRunDir, writeJson } from './lib/state.js';
import { LIGHTHOUSE_BLOCKED } from './lib/tracking.js';
import { redact } from './lib/redact.js';
import { blockWritesPuppeteer } from './lib/write-block.js';
import { isMain } from './lib/platform.js';

const median = (arr) => {
  const s = [...arr].sort((a, b) => a - b);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : null;
};

function findNodes(obj, out = []) {
  if (!obj || typeof obj !== 'object') return out;
  if (obj.type === 'node' && (obj.snippet || obj.selector)) out.push({ selector: obj.selector, snippet: obj.snippet?.slice(0, 200) });
  for (const v of Object.values(obj)) if (typeof v === 'object') findNodes(v, out);
  return out;
}

const THEME_ASSET = /\/cdn\/shop\/t\/\d+\/assets\/|\/s\/files\/.*\/t\/\d+\/assets\//;

export function summariseLhr(lhr) {
  const a = lhr.audits;
  const num = (id) => a[id]?.numericValue ?? null;
  const reqs = a['network-requests']?.details?.items || [];
  const themeJs = reqs.filter((r) => r.resourceType === 'Script' && THEME_ASSET.test(r.url)).reduce((s, r) => s + (r.transferSize || 0), 0);
  const themeCss = reqs.filter((r) => r.resourceType === 'Stylesheet' && THEME_ASSET.test(r.url)).reduce((s, r) => s + (r.transferSize || 0), 0);
  const heaviest = [...reqs].sort((x, y) => (y.transferSize || 0) - (x.transferSize || 0)).slice(0, 5).map((r) => ({ url: r.url.split('?')[0].slice(0, 160), kb: Math.round((r.transferSize || 0) / 1024), type: r.resourceType }));
  const lcpInsight = a['lcp-breakdown-insight'];
  const lcpNode = findNodes(lcpInsight?.details)[0] || findNodes(a['largest-contentful-paint-element']?.details)[0] || null;
  const lcpParts = (lcpInsight?.details?.items || []).flatMap((i) => i.items || []).filter((i) => i.label && i.duration !== undefined).map((i) => `${i.label}: ${Math.round(i.duration)} ms`);
  const longTasks = (a['bootup-time']?.details?.items || []).slice(0, 5).map((i) => ({ url: String(i.url).split('?')[0].slice(0, 160), ms: Math.round(i.total || 0), scripting: Math.round(i.scripting || 0) }));
  const shifts = (a['layout-shifts']?.details?.items || []).slice(0, 5).map((i) => ({ node: i.node?.selector || i.node?.snippet?.slice(0, 120), score: Number((i.score || 0).toFixed(3)) }));
  const thirdParties = (a['third-parties-insight']?.details?.items || a['third-party-summary']?.details?.items || [])
    .map((i) => ({ entity: typeof i.entity === 'object' ? i.entity.text : i.entity, kb: Math.round((i.transferSize || 0) / 1024), main_thread_ms: Math.round(i.mainThreadTime || i.blockingTime || 0) }))
    .filter((i) => i.entity)
    .sort((x, y) => y.main_thread_ms - x.main_thread_ms)
    .slice(0, 8);
  return {
    // No score (e.g. the run could not measure the page) stays null: 0 would be a false FAIL.
    performance: typeof lhr.categories?.performance?.score === 'number' ? Math.round(lhr.categories.performance.score * 100) : null,
    lcp_ms: num('largest-contentful-paint'),
    tbt_ms: num('total-blocking-time'),
    cls: num('cumulative-layout-shift'),
    total_bytes: num('total-byte-weight'),
    theme_js_bytes: themeJs,
    theme_css_bytes: themeCss,
    lcp_element: lcpNode,
    lcp_breakdown: lcpParts,
    long_tasks: longTasks,
    layout_shifts: shifts,
    heaviest,
    third_parties: thirdParties,
    warnings: lhr.runWarnings || [],
  };
}

export function budgetFindings(row, b, pagePath, device) {
  const out = [];
  const lab = b.lab[device] || {};
  const check = (metric, value, label, unit = '', fmt = (v) => v) => {
    const lim = metric === 'theme_js_bytes' || metric === 'theme_css_bytes' ? b.lab[metric] : lab[metric];
    if (!lim || value === null || value === undefined) return;
    const higherIsBetter = metric === 'performance';
    const fail = higherIsBetter ? value < lim.fail : value > lim.fail;
    const miss = higherIsBetter ? value < lim.target : value > lim.target;
    if (!miss) return;
    const coreTemplate = ['home', 'collection', 'product'].includes(row.template);
    const sev = fail ? (coreTemplate ? 'high' : 'medium') : coreTemplate ? 'medium' : 'low';
    out.push(
      finding({
        source: 'lighthouse', check: `LH-${metric}`, area: 'speed', severity: sev, category: 'needs-human',
        title: `${label} ${fmt(value)}${unit} on ${row.template} (${device}) — ${fail ? 'FAIL' : 'over target'} (target ${fmt(lim.target)}${unit})`,
        page: pagePath, device, actual: `${fmt(value)}${unit}`, expected: `${higherIsBetter ? '≥' : '≤'} ${fmt(lim.target)}${unit}`,
        evidence: JSON.stringify({ lcp_element: row.median.lcp_element, lcp_breakdown: row.median.lcp_breakdown, long_tasks: row.median.long_tasks.slice(0, 3), layout_shifts: row.median.layout_shifts.slice(0, 3), third_parties: row.median.third_parties.slice(0, 4) }),
        fix: 'See PAGE-SPEED.md §3; label cause theme | app (name it) | content | platform.',
      }),
    );
  };
  const m = row.median;
  check('performance', m.performance, 'Performance score');
  check('lcp_ms', m.lcp_ms, 'LCP', ' s', (v) => (v / 1000).toFixed(2));
  check('tbt_ms', m.tbt_ms, 'TBT', ' ms', (v) => Math.round(v));
  check('cls', m.cls, 'CLS', '', (v) => Number(v).toFixed(3));
  check('total_bytes', m.total_bytes, 'Page weight', ' MB', (v) => (v / 1048576).toFixed(2));
  check('theme_js_bytes', m.theme_js_bytes, 'Theme JS', ' KB', (v) => Math.round(v / 1024));
  check('theme_css_bytes', m.theme_css_bytes, 'Theme CSS', ' KB', (v) => Math.round(v / 1024));
  return out;
}

/** The storefront password cookie for the store's own address, or []. */
function loginCookies(cfg, url) {
  const file = authStatePath(cfg.slug);
  if (!fs.existsSync(file)) return [];
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  // Only the storefront password cookie: other session cookies can pin the preview theme,
  // which would make the "live" comparison measure the preview theme again.
  const c = (state.cookies || []).filter((x) => x.name === 'storefront_digest' && cfg.domain.endsWith(x.domain.replace(/^\./, '')));
  return c.map((x) => ({ name: x.name, value: x.value, url }));
}

async function psiField(url) {
  const key = process.env.PSI_API_KEY;
  if (!key) return { available: false, reason: 'PSI_API_KEY not set' };
  const api = `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=${encodeURIComponent(url)}&strategy=mobile&category=performance&key=${key}`;
  try {
    const r = await fetch(api);
    if (!r.ok) return { available: false, reason: `PSI HTTP ${r.status}` };
    const j = await r.json();
    const pick = (le) => {
      const m = le?.metrics;
      if (!m) return null;
      return {
        lcp_ms: m.LARGEST_CONTENTFUL_PAINT_MS?.percentile ?? null,
        inp_ms: m.INTERACTION_TO_NEXT_PAINT?.percentile ?? null,
        cls: m.CUMULATIVE_LAYOUT_SHIFT_SCORE ? m.CUMULATIVE_LAYOUT_SHIFT_SCORE.percentile / 100 : null,
        overall: le.overall_category,
      };
    };
    const urlData = pick(j.loadingExperience?.id === url ? j.loadingExperience : null) || null;
    return { available: !!(urlData || j.originLoadingExperience?.metrics), url: urlData, origin: pick(j.originLoadingExperience) };
  } catch (e) {
    return { available: false, reason: e.message };
  }
}

export async function runSpeed(cfg, { runDir, templates, devices = ['mobile', 'desktop'], runs, compareLive } = {}) {
  const b = loadBudgets(cfg);
  runs = Number(runs || cfg.speed.runs || 3);
  // Without a preview theme the 'preview' URL already is the live site: nothing to compare.
  compareLive = cfg.preview_theme_id ? compareLive ?? cfg.speed.compare_live : false;
  const found = fs.existsSync(path.join(runDir, 'urls.json')) ? JSON.parse(fs.readFileSync(path.join(runDir, 'urls.json'), 'utf8')) : null;
  const urls = found ? found.templates : { home: '/', ...cfg.pages, cart: '/cart' };
  templates = (templates || cfg.speed.templates).filter((t) => urls[t]);
  const lhDir = path.join(runDir, 'raw', 'lighthouse');
  fs.mkdirSync(lhDir, { recursive: true });

  const chrome = await chromeLauncher.launch({ chromePath: chromium.executablePath(), chromeFlags: ['--headless=new', '--disable-gpu', ...(process.env.QA_CHROME_SANDBOX === '1' ? [] : ['--no-sandbox'])] });
  // --no-sandbox matches Playwright's own default (chromiumSandbox: false); many Linux hosts and CI
  // runners have no usable user-namespace sandbox. Set QA_CHROME_SANDBOX=1 where the sandbox works.
  const rows = [];
  const findings = [];
  let browser;
  try {
    browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${chrome.port}`, defaultViewport: null });
    for (const template of templates) {
      for (const device of devices) {
        const variants = [{ label: 'preview', url: storefrontUrl(cfg, urls[template]) }];
        // Live comparison: same path on the live theme, mobile only (keeps a full run under ~15 min)
        if (compareLive && device === 'mobile') variants.push({ label: 'live', url: storefrontUrl(cfg, urls[template], { preview: false }) });
        const row = { template, device, path: urls[template] };
        for (const v of variants) {
          const results = [];
          for (let i = 0; i < runs; i++) {
            const flags = { port: chrome.port, output: 'json', logLevel: 'error', onlyCategories: ['performance'], blockedUrlPatterns: LIGHTHOUSE_BLOCKED };
            // One throwing run (Chrome crash, protocol timeout) must not lose every other row.
            let res;
            let context;
            try {
              // A clean visitor per run: the preview cookie of an earlier run would turn "live" into the preview.
              context = await browser.createBrowserContext();
              const page = await context.newPage();
              // Set on the store's address only: a header would also go to every other site the page loads.
              const cookies = loginCookies(cfg, v.url);
              if (cookies.length) await page.setCookie(...cookies);
              // blockedUrlPatterns cannot tell a POST from a GET, so writes are blocked on the page itself.
              await blockWritesPuppeteer(page, cfg, { runDir, source: 'lighthouse', hosts: found?.store_hosts });
              res = await lighthouse(v.url, flags, device === 'desktop' ? desktopConfig : undefined, page);
            } catch (e) {
              results.push({ error: `Lighthouse threw: ${redact(String(e?.message || e))}` });
              continue;
            } finally {
              await context?.close().catch(() => {});
            }
            if (!res?.lhr || res.lhr.runtimeError) {
              results.push({ error: res?.lhr?.runtimeError?.message || 'no result' });
              continue;
            }
            if (/\/password\/?$/.test(new URL(res.lhr.finalDisplayedUrl || res.lhr.finalUrl || v.url).pathname)) {
              results.push({ error: 'the store showed its password page: log in first' });
              continue;
            }
            const summary = summariseLhr(res.lhr);
            if (summary.performance === null) {
              results.push({ error: 'no performance score in Lighthouse result' });
              continue;
            }
            results.push({ summary, lhr: res.lhr });
          }
          const ok = results.filter((r) => r.summary);
          if (!ok.length) {
            row[v.label] = { error: results[0]?.error };
            findings.push(finding({ source: 'lighthouse', check: 'LH-error', area: 'speed', severity: 'medium', category: 'needs-human', title: `Lighthouse failed on ${template} (${device}, ${v.label})`, page: urls[template], evidence: results[0]?.error }));
            continue;
          }
          // Median run by performance score (as Lighthouse CI does)
          const scores = ok.map((r) => r.summary.performance);
          const med = median(scores);
          const pick = ok.find((r) => r.summary.performance === med);
          fs.writeFileSync(path.join(lhDir, `${template}-${device}-${v.label}.json`), JSON.stringify(pick.lhr));
          row[v.label] = { ...pick.summary, runs: scores, spread: Math.max(...scores) - Math.min(...scores) };
        }
        if (row.preview && !row.preview.error) {
          row.median = row.preview;
          findings.push(...budgetFindings(row, b, row.path, device));
          if (row.live && !row.live.error) {
            row.delta = { performance: row.preview.performance - row.live.performance, lcp_ms: Math.round(row.preview.lcp_ms - row.live.lcp_ms) };
            if (row.delta.performance <= -10) {
              findings.push(finding({ source: 'lighthouse', check: 'LH-regression', area: 'speed', severity: 'high', category: 'bug', title: `Preview is ${-row.delta.performance} points slower than live on ${template} (mobile)`, page: row.path, expected: `≈ live (${row.live.performance})`, actual: String(row.preview.performance) }));
            }
          }
          if (row.preview.spread > 15) findings.push(finding({ source: 'lighthouse', check: 'LH-variance', area: 'speed', severity: 'low', category: 'flaky', title: `High score variance on ${template} (${device}): ${row.preview.runs.join('/')}`, page: row.path }));
        }
        delete row.median;
        rows.push(row);
        console.log(`  speed ${template}/${device}: ${row.preview?.performance ?? 'err'}${row.live ? ` (live ${row.live.performance ?? 'err'})` : ''}`);
      }
    }
  } finally {
    await browser?.disconnect().catch(() => {});
    await chrome.kill();
  }

  // Field data (CrUX via PSI), live URLs only
  const field = {};
  for (const t of ['home', 'product', 'collection']) if (urls[t]) field[t] = await psiField(storefrontUrl({ ...cfg, domain: cfg.public_domain || cfg.domain }, urls[t], { preview: false }));
  for (const [t, f] of Object.entries(field)) {
    const d = f.url || f.origin;
    if (!d) continue;
    for (const [k, lim] of Object.entries(b.field)) {
      if (d[k] !== null && d[k] !== undefined && d[k] > lim.target) {
        findings.push(finding({ source: 'psi', check: `FIELD-${k}`, area: 'speed', severity: d[k] > lim.fail ? 'high' : 'medium', category: 'needs-human', title: `Field ${k.replace('_ms', '').toUpperCase()} p75 ${d[k]} on ${f.url ? t : 'origin'} (target ${lim.target})`, page: urls[t] }));
      }
    }
  }

  const out = { date: new Date().toISOString(), runs, budgets: cfg.budgets, rows, field, findings };
  writeJson(path.join(runDir, 'raw', 'speed.json'), out);
  return out;
}

if (isMain(import.meta.url)) {
  const args = parseArgs();
  if (!args.store) die('Usage: node scripts/lighthouse.js --store <store> [--run-dir dir] [--templates a,b] [--devices mobile,desktop] [--runs 3] [--no-live]');
  const cfg = loadStore(args.store, { scopes: ['speed'] });
  if (args.theme) cfg.preview_theme_id = String(args.theme);
  const runDir = args['run-dir'] ? path.resolve(args['run-dir']) : mkRunDir(cfg.slug, newRunId());
  const r = await runSpeed(cfg, { runDir, templates: args.templates ? list(args.templates) : undefined, devices: list(args.devices, ['mobile', 'desktop']), runs: args.runs, compareLive: args['no-live'] ? false : undefined });
  console.log(`Speed: ${r.rows.length} template/device rows, ${r.findings.length} finding(s). ${path.join(runDir, 'raw', 'speed.json')}`);
}
