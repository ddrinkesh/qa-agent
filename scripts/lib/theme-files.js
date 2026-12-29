// Walk a theme directory and yield text files with their lines.
import fs from 'node:fs';
import path from 'node:path';

const THEME_DIRS = ['layout', 'sections', 'snippets', 'blocks', 'templates', 'assets', 'config', 'locales'];
const TEXT_EXT = new Set(['.liquid', '.js', '.mjs', '.css', '.scss', '.json', '.svg', '.html', '.txt', '.md']);

export function* themeFiles(root, { dirs = THEME_DIRS, maxBytes = 2_000_000 } = {}) {
  for (const d of dirs) {
    const base = path.join(root, d);
    if (!fs.existsSync(base)) continue;
    const stack = [base];
    while (stack.length) {
      const cur = stack.pop();
      for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
        const full = path.join(cur, ent.name);
        if (ent.isDirectory()) {
          stack.push(full);
          continue;
        }
        if (!TEXT_EXT.has(path.extname(ent.name))) continue;
        const stat = fs.statSync(full);
        if (stat.size > maxBytes) continue;
        const text = fs.readFileSync(full, 'utf8');
        yield { rel: path.relative(root, full).split(path.sep).join('/'), full, text, lines: text.split('\n') };
      }
    }
  }
}

export const isMinified = (f) => /\.min\.(js|css)$/.test(f.rel) || (f.lines.length < 5 && f.text.length > 5000);

/** 1-based line number of a character offset. */
export function lineAt(text, index) {
  let n = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}

/**
 * The text without Liquid comments, and without <script> tags that are only words in a Liquid string.
 * Every character keeps its place, so line numbers stay right.
 */
export function activeCode(text) {
  const blank = (s) => s.replace(/[^\n]/g, ' ');
  return text
    .replace(/\{%-?\s*(comment|doc)\b[\s\S]*?\{%-?\s*end\1\s*-?%\}/g, blank)
    .replace(/\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}/g, (tag) => tag.replace(/<\/?script\b/gi, blank));
}

/** Return [{ start, end, body, startLine }] for <script>...</script> blocks. */
export function scriptBlocks(text) {
  const out = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(text))) {
    out.push({ attrs: m[1], body: m[2], index: m.index + m[0].indexOf('>') + 1, startLine: lineAt(text, m.index) });
  }
  return out;
}
