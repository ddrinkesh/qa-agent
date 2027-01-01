#!/usr/bin/env node
// Static code review against CODE-REVIEW.md (rules a tool can decide).
// Claude reviews the rest (logic duplication, schema quality) using PROMPTS.md #6.
//
//   node scripts/code-review.js --path <theme_dir> [--files a.liquid,b.js] [--out file.json]
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, list, die } from './lib/args.js';
import { finding } from './lib/findings.js';
import { themeFiles, isMinified, lineAt, scriptBlocks, activeCode } from './lib/theme-files.js';
import { isMain } from './lib/platform.js';

export const LIMITS = { section: 300, snippet: 150, block: 150, js: 400, sectionCss: 300 };

// A whole tag, also over several lines; ">" inside Liquid or quotes does not end it.
const IMG_TAG = /<img\b(?:\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}|"[^"]*"|'[^']*'|(?!\{[{%])[^>"'])*>/gi;

/** JS files loaded as ES modules (script type="module" or an import map): their top-level var is not global. */
function moduleFiles(root) {
  const out = new Set();
  for (const { rel, text } of themeFiles(root, { dirs: ['layout', 'sections', 'snippets', 'blocks', 'templates'] })) {
    if (!rel.endsWith('.liquid')) continue;
    for (const m of text.matchAll(/<script\b[^>]*type\s*=\s*["'](?:module|importmap)["'][\s\S]*?<\/script>|<link\b[^>]*modulepreload[\s\S]*?>/gi)) {
      for (const a of m[0].matchAll(/['"]([\w.-]+\.m?js)['"]\s*\|\s*asset_url/g)) out.add(`assets/${a[1]}`);
    }
  }
  return out;
}

export function reviewTheme(root, { files = [] } = {}) {
  const out = [];
  const only = new Set(files);
  const modules = moduleFiles(root);
  const add = (f) => out.push(finding({ source: 'code-review', area: 'code', category: 'bug', ...f }));

  for (const f of themeFiles(root, { dirs: ['layout', 'sections', 'snippets', 'blocks', 'assets', 'templates'] })) {
    const { rel } = f;
    const text = rel.endsWith('.liquid') ? activeCode(f.text) : f.text;
    const lines = text.split('\n');
    if (only.size && !only.has(rel)) continue;
    if (isMinified(f)) continue;
    const isLiquid = rel.endsWith('.liquid');
    const isJs = /\.m?js$/.test(rel);
    const isCss = /\.(s?css)$/.test(rel);

    // 2. Size limits
    const n = lines.length;
    const limit = rel.startsWith('sections/') && isLiquid ? LIMITS.section
      : rel.startsWith('snippets/') ? LIMITS.snippet
      : rel.startsWith('blocks/') ? LIMITS.block
      : isJs ? LIMITS.js
      : isCss && /^assets\/(section|component)-/.test(rel) ? LIMITS.sectionCss : null;
    if (limit && n > limit) {
      add({ check: 'size-limit', severity: 'medium', title: `File has ${n} lines (limit ${limit})`, file: rel, line: 1, fix: 'Split into snippets / smaller modules. Proposal only, no automatic rewrite.' });
    }
    if (isLiquid) {
      const ss = text.match(/\{%-?\s*stylesheet\s*-?%\}([\s\S]*?)\{%-?\s*endstylesheet/);
      if (ss && ss[1].split('\n').length > LIMITS.sectionCss) {
        add({ check: 'size-limit', severity: 'medium', title: `Section CSS has ${ss[1].split('\n').length} lines (limit ${LIMITS.sectionCss})`, file: rel, line: lineAt(text, ss.index), fix: 'Move CSS into a section asset or split the section.' });
      }
    }

    if (isLiquid) {
      // Images (4. CLS / LCP)
      for (const m of text.matchAll(IMG_TAG)) {
        const at = { file: rel, line: lineAt(text, m.index), evidence: m[0].replace(/\s+/g, ' ').slice(0, 160), safe_fix: true };
        if (!/\bwidth\s*=/.test(m[0]) || !/\bheight\s*=/.test(m[0])) add({ check: 'img-dimensions', severity: 'medium', area: 'speed', title: '<img> without width/height (layout shift)', fix: 'Add width and height (or use image_url | image_tag).', ...at });
        if (!/\balt\s*=/.test(m[0]) && !/<img\b[^>]*\salt[\s>]/.test(m[0])) add({ check: 'img-alt', severity: 'medium', area: 'a11y', title: '<img> without alt', fix: 'Add alt from image.alt | escape, or alt="" if decorative.', ...at });
      }
      let inPaginate = false;
      lines.forEach((l, i) => {
        if (/\{%-?\s*paginate\b/.test(l) || /^\s*paginate\s/.test(l)) inPaginate = true;
        const line = i + 1;
        // 3. Liquid
        if (/\{%-?\s*include\s/.test(l)) add({ check: 'liquid-include', severity: 'low', title: '{% include %} used; use {% render %}', file: rel, line, evidence: l.trim(), fix: 'Replace with {% render %} and pass variables explicitly.' });
        if (/all_products\[/.test(l)) {
          const inLoop = /\{%-?\s*for\b/.test(lines.slice(Math.max(0, i - 10), i).join('\n'));
          if (inLoop) add({ check: 'liquid-all-products-loop', severity: 'medium', area: 'speed', title: 'all_products lookup inside a loop', file: rel, line, evidence: l.trim(), fix: 'Use a collection, product list setting or metafield reference instead (all_products is capped at 20 handles).' });
        }
        const forM = l.match(/\{%-?\s*for\s+\w+\s+in\s+([\w.]+)(?![^%]*limit:)/);
        if (forM && /collection\.products|collections\[|\.products$|search\.results|blog\.articles/.test(forM[1]) && !/^(recommendations|predictive_search)\./.test(forM[1]) && !inPaginate) {
          add({ check: 'liquid-loop-limit', severity: 'low', area: 'speed', title: `Loop over ${forM[1]} without limit: or paginate`, file: rel, line, evidence: l.trim(), fix: 'Add limit: or wrap in {% paginate %}.' });
        }
        if (/\bendpaginate\b/.test(l)) inPaginate = false;
        if (/\|\s*img_url\b/.test(l)) add({ check: 'liquid-img-url', severity: 'low', title: 'Deprecated img_url filter', file: rel, line, evidence: l.trim().slice(0, 160), fix: 'Use image_url + image_tag with widths and sizes.' });
        if (/\|\s*image_tag\b/.test(l) && /widths:/.test(l) && !/sizes:/.test(l)) add({ check: 'image-tag-sizes', severity: 'low', area: 'speed', title: 'image_tag with widths but no sizes', file: rel, line, evidence: l.trim().slice(0, 160), fix: 'Add sizes: so the browser picks the right width.', safe_fix: true });
        // Scripts (4. JS)
        const s = l.match(/<script\b[^>]*\bsrc\s*=[^>]*>/i);
        if (s && !/\b(defer|async)\b|type\s*=\s*["']module/.test(s[0])) add({ check: 'script-blocking', severity: rel.startsWith('layout/') ? 'medium' : 'low', area: 'speed', title: 'Parser-blocking <script src>', file: rel, line, evidence: s[0].slice(0, 160), fix: 'Add defer (theme scripts).', safe_fix: true });
        // 6. Accessibility in code
        if (/<(div|span|li)\b[^>]*\bonclick\s*=/.test(l)) add({ check: 'a11y-clickable-div', severity: 'medium', area: 'a11y', title: 'Click handler on non-interactive element', file: rel, line, evidence: l.trim().slice(0, 160), fix: 'Use <button> (actions) or <a href> (navigation).' });
        if (/<a\b(?![^>]*\bhref)[^>]*>/.test(l) && !/<a\b[^>]*\{\{/.test(l)) add({ check: 'a11y-link-no-href', severity: 'low', area: 'a11y', title: '<a> without href', file: rel, line, evidence: l.trim().slice(0, 160), fix: 'Use <button> for actions, or add href.' });
        if (/<input\b(?![^>]*type\s*=\s*["']?(hidden|submit|button))[^>]*>/i.test(l)) {
          const near = lines.slice(Math.max(0, i - 4), i + 4).join('\n');
          if (!/<label\b|aria-label|aria-labelledby/.test(near)) add({ check: 'a11y-input-label', severity: 'medium', area: 'a11y', title: 'Input without nearby <label> or aria-label', file: rel, line, evidence: l.trim().slice(0, 160), fix: 'Add a <label for> or aria-label.' });
        }
      });

      // Icon-only buttons without accessible names
      const bre = /<button\b([^>]*)>([\s\S]*?)<\/button>/gi;
      let b;
      while ((b = bre.exec(text))) {
        const [, attrs, inner] = b;
        if (/aria-label|aria-labelledby|title\s*=/.test(attrs)) continue;
        // Words can also come from Liquid or from the picture's own alt text.
        if (/\becho\b/.test(inner) || /<img\b[^>]*\balt\s*=\s*["'][^"']/.test(inner)) continue;
        const textOnly = inner.replace(/<svg[\s\S]*?<\/svg>/gi, '').replace(/\{%-?\s*render\s+['"]icon[^%]*%\}/g, '').replace(/<[^>]+>/g, '').replace(/\{%[\s\S]*?%\}/g, '').trim();
        if (!textOnly && /<svg|render\s+['"]icon|<img/.test(inner) && !/visually-hidden|sr-only/.test(inner)) {
          add({ check: 'a11y-icon-button', severity: 'medium', area: 'a11y', title: 'Icon-only <button> without accessible name', file: rel, line: lineAt(text, b.index), evidence: `<button${attrs.slice(0, 100)}>`, fix: 'Add aria-label="{{ \'…\' | t }}".', safe_fix: true });
        }
      }

      // Section schema presets
      if (rel.startsWith('sections/')) {
        const sch = text.match(/\{%-?\s*schema\s*-?%\}([\s\S]*?)\{%-?\s*endschema/);
        if (sch) {
          try {
            const schema = JSON.parse(sch[1]);
            const groupOnly = Array.isArray(schema.enabled_on?.groups) || /^(header|footer|announcement|main-)/.test(path.basename(rel));
            if (!schema.presets && !groupOnly) add({ check: 'schema-presets', severity: 'low', title: 'Section has no presets (cannot be added in the editor)', file: rel, line: lineAt(text, sch.index), fix: 'Add presets if the section should be addable; ignore for template-only sections.', category: 'needs-human' });
          } catch {
            /* invalid JSON schema is reported by Theme Check */
          }
        }
        // Hard-coded English text in sections (outside schema / liquid)
        const bodyOnly = text.replace(/\{%-?\s*schema[\s\S]*?endschema\s*-?%\}/, '').replace(/\{%-?\s*(style|stylesheet|javascript)[\s\S]*?end\1\s*-?%\}/g, '').replace(/<(script|style)[\s\S]*?<\/\1>/gi, '');
        const hard = bodyOnly.match(/>\s*([A-Z][a-z]+(?:\s+[a-z]+){1,6}[.!?]?)\s*</g) || [];
        if (hard.length) add({ check: 'hardcoded-text', severity: 'low', area: 'code', title: `${hard.length} hard-coded text string(s); use locale keys`, file: rel, line: 1, evidence: hard.slice(0, 3).map((h) => h.replace(/[<>]/g, '').trim()).join(' | '), fix: "Move text to locales and use {{ 'key' | t }} or a section setting." });
      }

      // Inline scripts: innerHTML with data
      for (const blk of scriptBlocks(text)) {
        blk.body.split('\n').forEach((l, k) => {
          if (/console\.(log|debug)\(/.test(l)) add({ check: 'js-console-log', severity: 'low', title: 'console.log left in inline script', file: rel, line: blk.startLine + k, evidence: l.trim().slice(0, 160), fix: 'Remove.', safe_fix: true });
        });
      }
    }

    if (isJs) {
      const isModule = modules.has(rel) || /^\s*(import\s*["'{*\w]|export\s)/m.test(text);
      lines.forEach((l, i) => {
        const line = i + 1;
        if (/^\s*\/\//.test(l)) return;
        if (/console\.(log|debug)\(/.test(l)) add({ check: 'js-console-log', severity: 'low', title: 'console.log left in theme JS', file: rel, line, evidence: l.trim().slice(0, 160), fix: 'Remove.', safe_fix: true });
        if (/\bjQuery\b|\$\(\s*(document|window|['"][.#])/.test(l)) add({ check: 'js-jquery', severity: 'low', area: 'speed', title: 'jQuery usage', file: rel, line, evidence: l.trim().slice(0, 160), fix: 'No jQuery in new code; use vanilla JS / Web Components.' });
        if (/addEventListener\(\s*['"](scroll|resize)['"]/.test(l)) {
          const near = lines.slice(i, i + 6).join('\n');
          if (!/throttle|debounce|requestAnimationFrame|passive/.test(near)) add({ check: 'js-scroll-handler', severity: 'low', area: 'speed', title: 'Unthrottled scroll/resize handler', file: rel, line, evidence: l.trim().slice(0, 160), fix: 'Throttle with requestAnimationFrame or use IntersectionObserver.' });
        }
        if (/^var\s+\w+\s*=/.test(l) && !isModule) add({ check: 'js-global-var', severity: 'low', title: 'Top-level var leaks a global', file: rel, line, evidence: l.trim().slice(0, 160), fix: 'Wrap in a module / custom element or use const inside a scope.' });
      });
    }

    if (isCss) {
      const imp = (text.match(/!important/g) || []).length;
      if (imp > 5) add({ check: 'css-important', severity: 'low', title: `${imp} uses of !important`, file: rel, line: lineAt(text, text.indexOf('!important')), fix: 'Only to override app CSS, with a comment.' });
      if (/@keyframes|animation\s*:/.test(text) && !/prefers-reduced-motion/.test(text)) add({ check: 'css-reduced-motion', severity: 'low', area: 'a11y', title: 'Animations without prefers-reduced-motion', file: rel, line: lineAt(text, text.search(/@keyframes|animation\s*:/)), fix: 'Wrap animations in @media (prefers-reduced-motion: no-preference).' });
      lines.forEach((l, i) => {
        if (/(^|[^-])\bwidth\s*:\s*(\d{4,}|[6-9]\d\d)px/.test(l) && !/max-width|min-width|@media/.test(l)) add({ check: 'css-fixed-width', severity: 'low', area: 'design', title: 'Large fixed width (risk of horizontal scroll)', file: rel, line: i + 1, evidence: l.trim().slice(0, 120), fix: 'Use max-width / percentages.' });
        if (/outline\s*:\s*(none|0)\b/.test(l)) {
          const near = lines.slice(Math.max(0, i - 6), i + 6).join('\n');
          if (!/focus-visible|box-shadow/.test(near)) add({ check: 'css-focus-removed', severity: 'medium', area: 'a11y', title: 'Focus outline removed without a replacement', file: rel, line: i + 1, evidence: l.trim().slice(0, 120), fix: 'Keep a visible :focus-visible style.' });
        }
      });
    }
  }
  return out;
}

if (isMain(import.meta.url)) {
  const args = parseArgs();
  if (!args.path) die('Usage: node scripts/code-review.js --path <theme_dir> [--files a,b] [--out file.json]');
  const res = reviewTheme(path.resolve(args.path), { files: list(args.files) });
  if (args.out) {
    fs.mkdirSync(path.dirname(args.out), { recursive: true });
    fs.writeFileSync(args.out, JSON.stringify(res, null, 2) + '\n');
  }
  const bySev = res.reduce((a, f) => ((a[f.severity] = (a[f.severity] || 0) + 1), a), {});
  console.log(`Code review: ${res.length} finding(s) ${JSON.stringify(bySev)}`);
  if (!args.out) console.log(JSON.stringify(res, null, 2));
}
