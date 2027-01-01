#!/usr/bin/env node
// Static security scan of theme files: SECURITY.md part B checks that can be
// decided from code. Runtime checks (6 search XSS, 8 script domains, 13 consent)
// run in tests/core/security.spec.js.
//
//   node scripts/security-scan.js --path <theme_dir> [--apps judge-me,klaviyo] [--out file.json]
//   node scripts/security-scan.js --repo            # scan this repo for committed secrets (pre-commit / CI)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseArgs, list, die } from './lib/args.js';
import { SECRET_PATTERNS, mask } from './lib/redact.js';
import { finding } from './lib/findings.js';
import { themeFiles, isMinified, lineAt, scriptBlocks, activeCode } from './lib/theme-files.js';
import { ROOT } from './lib/config.js';
import { isMain } from './lib/platform.js';

const GENERIC_SECRET = /\b(api[_-]?key|secret|password|private[_-]?key|access[_-]?token)\b["']?\s*[:=]\s*["']([A-Za-z0-9_\-]{12,})["']/i;

// Values a merchant, customer or URL controls. Printed raw = XSS risk (check 3).
const TAINTED_OUTPUT = [
  { re: /\{\{-?\s*search\.terms\s*(?:\|[^}]*)?\}\}/g, sev: 'high', cat: 'bug', what: 'search.terms (URL-controlled)' },
  { re: /\{\{-?\s*request\.path\s*(?:\|[^}]*)?\}\}/g, sev: 'high', cat: 'bug', what: 'request.path (URL-controlled)' },
  { re: /\{\{-?\s*[\w.]*\.(?:query|search_params?)\b[^}]*\}\}/g, sev: 'high', cat: 'bug', what: 'URL parameter' },
  // Customer-entered data: mostly shown back to the same customer (self-XSS), still must be escaped
  { re: /\{\{-?\s*(?:[\w.]*properties\[[^\]]+\]|property\.(?:first|last))\s*(?:\|[^}]*)?\}\}/g, sev: 'medium', cat: 'needs-human', what: 'line item property' },
  { re: /\{\{-?\s*cart\.note\s*(?:\|[^}]*)?\}\}/g, sev: 'medium', cat: 'needs-human', what: 'cart.note' },
  { re: /\{\{-?\s*customer\.(?:note|first_name|last_name|name|email)\s*(?:\|[^}]*)?\}\}/g, sev: 'low', cat: 'needs-human', what: 'customer data' },
  // Shopify-generated messages: low risk, escape for consistency
  { re: /\{\{-?\s*form\.errors[^}]*\}\}/g, sev: 'low', cat: 'needs-human', what: 'form.errors' },
];
// Filters that make a value safe in HTML. "upcase" or "strip" do not.
const SAFE_FILTER = /\|\s*(escape|escape_once|json|url_encode|url_escape|url_param_escape|handle|handleize|size|default_errors|money\w*|date|times|plus|minus)\b/;
const ATTR_METAFIELD = /=\s*"[^"]*\{\{\s*[\w.]*metafields?[\w.[\]'"-]*\.value\s*\}\}[^"]*"/g;

const SINKS = /(\.innerHTML\s*[+]?=|\.outerHTML\s*=|insertAdjacentHTML\s*\(|document\.write(ln)?\s*\(|\beval\s*\(|new\s+Function\s*\()/;
const UNTRUSTED_SOURCES = /(location\.(search|hash|href)|URLSearchParams|document\.cookie|postMessage|\b(?:event|evt|e|msg)\.data\b|document\.referrer|window\.name)/;

const VULN_LIBS = [
  { name: 'jQuery', re: /jQuery (?:JavaScript Library )?v?(\d+\.\d+\.\d+)|jquery[.-](\d+\.\d+\.\d+)/i, below: '3.5.0', cve: 'CVE-2020-11022/11023 (XSS)' },
  { name: 'lodash', re: /lodash(?:\.js)? (?:v|<https:\/\/lodash\.com\/>\s*\*\s*)?(\d+\.\d+\.\d+)|VERSION\s*=\s*'(4\.\d+\.\d+)'/i, below: '4.17.21', only: /lodash/i, cve: 'CVE-2021-23337 (command injection)' },
  { name: 'Swiper', re: /Swiper (\d+\.\d+\.\d+)/, below: '6.5.1', cve: 'CVE-2021-23370 (prototype pollution)' },
  { name: 'Bootstrap', re: /Bootstrap v(\d+\.\d+\.\d+)/, below: (v) => (/^4\./.test(v) ? '4.3.1' : '3.4.1'), cve: 'CVE-2019-8331 (XSS)' },
  { name: 'Moment.js', re: /moment(?:\.js)? ?(?:version ?:)? ?(\d+\.\d+\.\d+)|version\s*=\s*'(2\.\d+\.\d+)'[^]*?moment/i, below: '2.29.4', cve: 'CVE-2022-31129 (ReDoS)' },
  { name: 'Handlebars', re: /handlebars v(\d+\.\d+\.\d+)/i, below: '4.7.7', cve: 'CVE-2021-23369 (RCE)' },
];

// Snippet/asset name prefixes of common Shopify apps (check 9 leftover app code).
const APP_PREFIXES = {
  'judge-me': /^(judgeme|jdgm)/i, okendo: /^okendo/i, yotpo: /^yotpo/i, loox: /^loox/i, stamped: /^stamped/i,
  klaviyo: /^klaviyo/i, recharge: /^(recharge|subscription-product)/i, bold: /^bold[-_]/i, pagefly: /^pagefly/i,
  shogun: /^shogun/i, gempages: /^gp[-_]|^gempages/i, avada: /^avada/i, zipify: /^zipify|^ocu[-_]/i, rebuy: /^rebuy/i,
  vitals: /^vitals/i, privy: /^privy/i, smile: /^smile[-_]/i, 'swym': /^swym/i, 'searchanise': /^searchanise/i,
  'boost': /^boost[-_]/i, 'globo': /^globo/i, 'hulk': /^hulk/i, 'zapiet': /^zapiet/i, 'route': /^route[-_]/i,
};

const PROMPT_INJECTION = /(ignore (all |any )?(previous|prior|above) (instructions|prompts)|you are (an? )?(ai|assistant|language model)|system prompt|as an ai (agent|assistant)|disregard (your|the) (rules|instructions))/i;

// Evidence lines can carry a raw token (e.g. a legacy 32-hex Admin API token in a header
// that no SECRET_PATTERN knows): mask every 20+ char token-like run before it is stored.
// Runs without a digit (and under 32 chars) are identifiers such as X-Shopify-Access-Token: kept.
const maskLong = (s) => s.replace(/[A-Za-z0-9_-]{20,}/g, (m) => (/\d/.test(m) || m.length >= 32 ? mask(m) : m));

function cmpVer(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  return 0;
}

function secretFindings(file, text, { source = 'security-scan' } = {}) {
  const out = [];
  for (const { id, re } of SECRET_PATTERNS) {
    // matchAll on a copy: redact() inside finding() reuses the shared global regex and would reset lastIndex
    for (const m of text.matchAll(new RegExp(re.source, re.flags))) {
      out.push(
        finding({
          source, check: 'B1-secret', area: 'security', severity: 'critical', category: 'bug',
          title: `Secret in file (${id})`, file, line: lineAt(text, m.index), evidence: mask(m[0]),
          fix: 'Remove from code, rotate the key now, load it from a server-side secret instead.',
        }),
      );
    }
  }
  text.split('\n').forEach((l, i) => {
    const m = l.match(GENERIC_SECRET);
    if (m && !file.startsWith('locales/') && /\d/.test(m[2]) && /[A-Za-z]/.test(m[2]) && !/\{\{|settings\.|example|placeholder|your[-_]/i.test(l)) {
      out.push(
        finding({
          source, check: 'B1-secret', area: 'security', severity: 'high', category: 'needs-human',
          title: `Possible hard-coded ${m[1]}`, file, line: i + 1, evidence: `${m[1]}: ${mask(m[2])}`,
          fix: 'Confirm whether this is a real secret. If yes: remove, rotate, move server-side.',
        }),
      );
    }
  });
  return out;
}

export function scanTheme(root, { apps = [] } = {}) {
  const out = [];
  const add = (f) => out.push(finding({ source: 'security-scan', area: 'security', ...f }));
  const installed = new Set(apps.map((a) => a.toLowerCase()));
  const appFiles = {};

  for (const f of themeFiles(root)) {
    const { rel, text, lines } = f; // comments count for secrets, not for the code checks
    const code = rel.endsWith('.liquid') ? activeCode(text) : text;
    const isLiquid = rel.endsWith('.liquid');
    const isJs = /\.(m?js)$/.test(rel) || isLiquid;

    out.push(...secretFindings(rel, text));

    // Check 2: Admin API from the storefront
    lines.forEach((l, i) => {
      if (/\/admin\/api\/|X-Shopify-Access-Token/i.test(l)) {
        add({ check: 'B2-admin-api', severity: 'critical', category: 'bug', title: 'Admin API call from storefront code', file: rel, line: i + 1, evidence: maskLong(l.trim().slice(0, 200)), fix: 'Move Admin API calls to an app backend / app proxy. Never ship Admin credentials to the browser.' });
      }
    });

    if (isLiquid) {
      // Check 3: unescaped tainted output
      for (const t of TAINTED_OUTPUT) {
        t.re.lastIndex = 0;
        let m;
        while ((m = t.re.exec(code))) {
          if (SAFE_FILTER.test(m[0])) continue;
          add({ check: 'B3-unescaped-output', severity: t.sev, category: t.cat, title: `Unescaped ${t.what} in HTML`, file: rel, line: lineAt(text, m.index), evidence: m[0], fix: `Add | escape: ${m[0].replace(/\s*-?\}\}$/, ' | escape }}')}`, safe_fix: true });
        }
      }
      ATTR_METAFIELD.lastIndex = 0;
      let mm;
      while ((mm = ATTR_METAFIELD.exec(text))) {
        if (/\|\s*escape/.test(mm[0])) continue;
        add({ check: 'B3-unescaped-output', severity: 'medium', category: 'needs-human', title: 'Metafield value inside HTML attribute without | escape', file: rel, line: lineAt(text, mm.index), evidence: mm[0].slice(0, 200), fix: 'Add | escape inside attributes.', safe_fix: true });
      }

      // Check 4: Liquid inside <script> without | json
      for (const b of scriptBlocks(code)) {
        if (/type\s*=\s*["']?(text\/template|text\/x-template)/i.test(b.attrs)) continue;
        const re = /\{\{-?\s*([^}]*?)\s*-?\}\}/g;
        let m;
        while ((m = re.exec(b.body))) {
          const expr = m[1];
          if (/\|\s*(json|escape|url_encode|url_escape|money\w*|asset_url|file_url|image_url|shopify_asset_url|structured_data|times|plus|minus|divided_by|size|t)\b/.test(expr)) continue;
          const e = expr.trim();
          if (/^(['"].*['"]|\d+(\.\d+)?|true|false)$/.test(e)) continue;
          // Shopify-controlled values: routes, ids, handles, origin, page type
          if (/^(routes\.|request\.(origin|page_type|locale|host)|shop\.(url|secure_url|permanent_domain|currency)|section\.id|block\.id|localization\.|[\w.]*\.(id|handle|size|item_count|price|compare_at_price|quantity|position|index|count|param_name)$)/.test(e)) continue;
          const tainted = /(search\.terms|request\.path|customer\.|cart\.note|propert|\.query|search_param)/.test(e);
          add({
            check: 'B4-liquid-in-script', severity: tainted ? 'high' : 'low', category: tainted ? 'bug' : 'needs-human',
            title: tainted ? 'User-controlled Liquid value inside <script> without | json' : 'Liquid string inside <script> without | json (breaks on quotes)',
            file: rel, line: lineAt(text, b.index + m.index), evidence: m[0], fix: `Use {{ ${e} | json }} (and drop surrounding quotes).`, safe_fix: true,
          });
        }
      }

      // Check 14: forms posting to external endpoints
      lines.forEach((l, i) => {
        const m = l.match(/<form[^>]*action\s*=\s*["'](https?:)?\/\/([^"'/]+)/i);
        if (m && !/myshopify\.com|shopify\.com/.test(m[2])) {
          add({ check: 'B14-external-form', severity: 'high', category: 'needs-human', title: `Form posts to external domain ${m[2]}`, file: rel, line: i + 1, evidence: l.trim().slice(0, 200), fix: 'Use Shopify {% form %} tags or confirm the endpoint belongs to an installed, approved app.' });
        }
      });

      // Check 12: personal data in HTML comments
      const cre = /<!--([\s\S]*?)-->/g;
      let c;
      while ((c = cre.exec(text))) {
        if (/customer\.(email|phone|first_name|last_name|default_address)|order\.(email|phone)/.test(c[1])) {
          add({ check: 'B12-personal-data', severity: 'high', category: 'bug', title: 'Customer data printed inside an HTML comment', file: rel, line: lineAt(text, c.index), evidence: c[0].slice(0, 150), fix: 'Remove the comment.' });
        }
      }
    }

    if (isJs && !isMinified(f)) {
      lines.forEach((l, i) => {
        if (l.length > 500) return; // minified line: line heuristics are meaningless
        // Check 5: unsafe DOM sinks
        if (SINKS.test(l)) {
          const ctx = lines.slice(Math.max(0, i - 3), i + 1).join('\n');
          if (UNTRUSTED_SOURCES.test(ctx)) {
            add({ check: 'B5-unsafe-js', severity: 'high', category: 'bug', title: 'HTML sink fed by URL/cookie/postMessage data', file: rel, line: i + 1, evidence: maskLong(l.trim().slice(0, 200)), fix: 'Use textContent, or sanitize before inserting HTML.' });
          } else if (/\beval\s*\(|new\s+Function\s*\(|document\.write/.test(l)) {
            add({ check: 'B5-unsafe-js', severity: 'medium', category: 'needs-human', title: 'eval / new Function / document.write in theme JS', file: rel, line: i + 1, evidence: maskLong(l.trim().slice(0, 200)), fix: 'Remove dynamic code execution.' });
          }
        }
        // Check 7: price / discount logic in client JS
        if (/(\.price\s*=|price\s*\*\s*0\.|discount(ed)?Price\s*=|free[_-]?gift.*(add|cart))/i.test(l) && /\/cart\/(add|change|update)/.test(lines.slice(Math.max(0, i - 15), i + 15).join('\n'))) {
          add({ check: 'B7-client-price-logic', severity: 'high', category: 'needs-human', title: 'Price/discount/free-gift logic near cart API calls in browser code', file: rel, line: i + 1, evidence: maskLong(l.trim().slice(0, 200)), fix: 'Prices and discounts must be decided by Shopify (discounts, Functions), never by browser code.' });
        }
        // Check 12/15: debug output
        if (/console\.(log|debug|table)\s*\(/.test(l) && !/^\s*\/\//.test(l)) {
          const pii = /customer|email|phone|address|(?<!b)order/i.test(l);
          add({ check: pii ? 'B12-personal-data' : 'B15-debug-code', severity: pii ? 'high' : 'low', category: 'bug', title: pii ? 'console output of customer data' : 'console.log left in theme code', file: rel, line: i + 1, evidence: maskLong(l.trim().slice(0, 200)), fix: 'Remove the console call.', safe_fix: true });
        }
        if (/[?&]debug=|\bdebugger;/.test(l)) {
          add({ check: 'B15-debug-code', severity: 'medium', category: 'needs-human', title: 'Debug hook in theme code', file: rel, line: i + 1, evidence: maskLong(l.trim().slice(0, 200)), fix: 'Remove debug features from production code.' });
        }
      });
    }

    // Check 10: mixed content
    lines.forEach((l, i) => {
      const m = l.match(/(src|href|url\()\s*=?\s*["']?(http:\/\/[^"')\s]+)/i);
      if (m && !(/^href/i.test(m[1]) && /<a\b[^>]*$/i.test(lines.slice(Math.max(0, i - 5), i).join('\n') + '\n' + l.slice(0, m.index))) && !/w3\.org|schema\.org|xmlns|localhost|example\.com/.test(m[2])) {
        add({ check: 'B10-mixed-content', severity: 'medium', category: 'bug', title: 'Asset loaded over http://', file: rel, line: i + 1, evidence: m[2].slice(0, 150), fix: 'Use https:// (or a protocol-relative Shopify CDN URL).', safe_fix: true });
      }
    });

    // Check 11: target=_blank without noopener
    if (/\.(liquid|html)$/.test(rel)) {
      const re = /<a\b[^>]*target\s*=\s*["']_blank["'][^>]*>/gi;
      let m;
      while ((m = re.exec(text))) {
        if (!/rel\s*=\s*["'][^"']*noopener/i.test(m[0])) {
          add({ check: 'B11-noopener', severity: 'low', category: 'bug', title: 'target="_blank" link without rel="noopener"', file: rel, line: lineAt(text, m.index), evidence: m[0].slice(0, 160), fix: 'Add rel="noopener noreferrer".', safe_fix: true });
        }
      }
    }

    // Check 16: vulnerable libraries
    if (/\.js$/.test(rel)) {
      const head = text.slice(0, 4000) + '\n' + text.slice(0, 200000);
      for (const lib of VULN_LIBS) {
        const m = (!lib.only || lib.only.test(head)) && head.match(lib.re);
        const ver = m && (m[1] || m[2]);
        const below = ver && (typeof lib.below === 'function' ? lib.below(ver) : lib.below);
        if (ver && cmpVer(ver, below) < 0) {
          add({ check: 'B16-vulnerable-lib', severity: 'medium', category: 'bug', title: `${lib.name} ${ver} has known vulnerabilities`, file: rel, line: 1, evidence: `${lib.name} ${ver} < ${below}: ${lib.cve}`, fix: `Upgrade ${lib.name} to ≥ ${below} or remove it (no new libraries without approval).` });
        }
      }
    }

    // Prompt-injection text in theme content (SECURITY.md part A)
    if (/^(templates|locales|sections|config)\//.test(rel) && rel.endsWith('.json')) {
      lines.forEach((l, i) => {
        if (PROMPT_INJECTION.test(l)) {
          add({ check: 'A-prompt-injection', severity: 'medium', category: 'needs-human', title: 'Store content contains text addressed to an AI agent', file: rel, line: i + 1, evidence: l.trim().slice(0, 200), fix: 'Ignored by the agent. Ask the client whether this text is intended.' });
        }
      });
    }

    // Check 9: app file inventory
    const base = path.basename(rel);
    if (/^(snippets|assets|sections|blocks)\//.test(rel)) {
      for (const [app, re] of Object.entries(APP_PREFIXES)) {
        if (re.test(base)) (appFiles[app] ||= []).push(rel);
      }
    }
  }

  for (const [app, files] of Object.entries(appFiles)) {
    if (installed.has(app)) continue;
    add({
      check: 'B9-leftover-app-code', severity: 'medium', category: 'needs-human',
      title: `Theme files for app "${app}" but app not listed in store config`, file: files[0], line: 1,
      evidence: files.slice(0, 8).join(', ') + (files.length > 8 ? ` (+${files.length - 8} more)` : ''),
      fix: `If ${app} is uninstalled, propose removal of these files in the report (never delete automatically). If installed, add it to apps: in the store config.`,
    });
  }
  return out;
}

/** Scan tracked files in this repo for secrets (pre-commit / CI). */
export function scanRepo() {
  let files;
  try {
    files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
  } catch {
    files = [];
  }
  const out = [];
  for (const rel of files) {
    if (/^(node_modules|package-lock\.json)/.test(rel) || /\.(png|jpe?g|gif|webp|ico|woff2?)$/.test(rel)) continue;
    const full = path.join(ROOT, rel);
    if (!fs.existsSync(full) || fs.statSync(full).size > 2_000_000) continue;
    const text = fs.readFileSync(full, 'utf8');
    out.push(...secretFindings(rel, text, { source: 'repo-secret-scan' }).filter((f) => f.severity === 'critical'));
    if (/^\.env($|\.)/.test(path.basename(rel)) && !rel.endsWith('.env.example')) {
      out.push(finding({ source: 'repo-secret-scan', check: 'A-env-file', area: 'security', severity: 'critical', category: 'bug', title: '.env file is tracked by git', file: rel, line: 1, fix: 'git rm --cached it; it must stay local.' }));
    }
  }
  return out;
}

if (isMain(import.meta.url)) {
  const args = parseArgs();
  if (args.repo) {
    const res = scanRepo();
    for (const f of res) console.error(`${f.file}:${f.line} — ${f.severity} — ${f.title} — ${f.evidence || ''}`);
    if (res.length) die(`Secret scan: ${res.length} finding(s). Commit blocked.`, 1);
    console.log('Secret scan: no findings.');
    process.exit(0);
  }
  if (!args.path) die('Usage: node scripts/security-scan.js --path <theme_dir> [--apps a,b] [--out file.json] | --repo');
  const findings = scanTheme(path.resolve(args.path), { apps: list(args.apps) });
  const json = JSON.stringify(findings, null, 2);
  if (args.out) {
    fs.mkdirSync(path.dirname(args.out), { recursive: true });
    fs.writeFileSync(args.out, json + '\n');
  }
  const bySev = findings.reduce((a, f) => ((a[f.severity] = (a[f.severity] || 0) + 1), a), {});
  console.log(`Security scan: ${findings.length} finding(s) ${JSON.stringify(bySev)}`);
  if (!args.out) console.log(json);
}
