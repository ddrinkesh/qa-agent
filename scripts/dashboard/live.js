// Live "story" of a running engine pass, for the dashboard: which store pages exist,
// their screenshots as soon as they are taken, the page being tested now, and the
// problems found so far (in plain words). Reads only files the engine writes.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../lib/config.js';
import { plain, pageLabel } from './plain.js';

const ORDER = ['home', 'collection', 'product', 'cart', 'search', 'page', 'list_collections', 'blog_article', 'account_login', 'not_found'];
const url = (abs) => `/files/${encodeURIComponent(path.relative(ROOT, abs))}`;
const SEV = { critical: 0, high: 1, medium: 2, low: 3 };
// Tool result files run-qa.js writes once per run, and where their findings are.
const TOOL_FILES = [
  ['security.json', (d) => (Array.isArray(d) ? d : [])],
  ['code-review.json', (d) => (Array.isArray(d) ? d : [])],
  ['theme-check.json', (d) => (Array.isArray(d?.findings) ? d.findings : [])],
];

export class LiveStory {
  /** only: page names of a checkup limited to some pages, or null. */
  constructor(only = null) {
    this.only = only;
    this.offsets = new Map(); // findings file -> bytes read
    this.seen = new Set();
    this.feed = [];
    this.perPage = new Map(); // template -> {critical,high,medium,low}
    this.totals = { critical: 0, high: 0, medium: 0, low: 0 };
    this.pages = [];
    this.current = null;
    this.visited = new Set();
    this.toolsRead = new Set(); // tool result files already counted
  }

  update(runDir, lastLine = '') {
    if (!runDir) return this.snapshot();
    const urls = readJson(path.join(runDir, 'urls.json'))?.templates || {};
    const byPath = new Map(Object.entries(urls).map(([k, p]) => [String(p).split('?')[0], k]));
    // current page: a template name in the last test or speed line
    const keys = Object.keys(urls).sort((a, b) => b.length - a.length);
    const cur = keys.find((k) => new RegExp(`\\b${k}\\b`).test(lastLine));
    if (cur) {
      this.current = cur === 'search_empty' ? 'search' : cur;
      this.visited.add(this.current);
    }
    // findings, read incrementally
    const dir = path.join(runDir, 'raw', 'findings');
    let files = [];
    try {
      files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl'));
    } catch {
      /* not yet */
    }
    for (const f of files) {
      const abs = path.join(dir, f);
      const from = this.offsets.get(abs) || 0;
      let size = 0;
      try {
        size = fs.statSync(abs).size;
      } catch {
        continue;
      }
      if (size <= from) continue;
      const fd = fs.openSync(abs, 'r');
      const buf = Buffer.alloc(size - from);
      fs.readSync(fd, buf, 0, buf.length, from);
      fs.closeSync(fd);
      const text = buf.toString('utf8');
      const end = text.lastIndexOf('\n') + 1; // only whole lines
      this.offsets.set(abs, from + end);
      for (const line of text.slice(0, end).split('\n')) {
        if (!line.trim()) continue;
        try {
          this.add(JSON.parse(line), byPath);
        } catch {
          /* half-written or bad line */
        }
      }
    }
    // Code, security and Theme Check results: whole files, written once when each tool ends.
    for (const [name, pick] of TOOL_FILES) {
      const abs = path.join(runDir, 'raw', name);
      if (this.toolsRead.has(abs) || !fs.existsSync(abs)) continue;
      const data = readJson(abs);
      if (!data) continue; // still being written
      this.toolsRead.add(abs);
      for (const x of pick(data)) this.add(x, byPath);
    }
    this.feed.sort((a, b) => SEV[a.severity] - SEV[b.severity] || b.t - a.t);
    this.feed = this.feed.slice(0, 60);
    // pages with screenshots
    const shots = path.join(runDir, 'screenshots', 'pages');
    this.pages = ORDER.filter((k) => urls[k] && (!this.only || this.only.includes(k))).map((k) => {
      const mob = path.join(shots, `${k}-mobile.png`);
      const desk = path.join(shots, `${k}-desktop.png`);
      const thumb = fs.existsSync(mob) ? url(mob) : fs.existsSync(desk) ? url(desk) : null;
      const status = this.current === k ? 'checking' : thumb || this.visited.has(k) ? 'done' : 'waiting';
      return { key: k, label: pageLabel(k), path: urls[k], thumb, status, problems: this.perPage.get(k) || null };
    });
    return this.snapshot();
  }

  /** Count one finding (once per check and page or file) and put it in the feed. */
  add(x, byPath) {
    if (!x || !SEV.hasOwnProperty(x.severity)) return;
    const where = x.page || (x.file ? `${x.file}${x.line ? `:${x.line}` : ''}` : '');
    const id = `${x.key || x.check}|${where}`;
    if (this.seen.has(id)) return;
    this.seen.add(id);
    let tpl = x.page ? byPath.get(String(x.page).split('?')[0]) || null : null;
    if (tpl === 'search_empty') tpl = 'search';
    this.totals[x.severity]++;
    if (tpl) {
      const c = this.perPage.get(tpl) || { critical: 0, high: 0, medium: 0, low: 0 };
      c[x.severity]++;
      this.perPage.set(tpl, c);
    }
    const p = plain(x);
    this.feed.unshift({ t: Date.now(), title: p.title, area: x.area, severity: x.severity, page: tpl ? pageLabel(tpl) : x.page || (x.file ? path.basename(x.file) : '') });
  }

  snapshot() {
    return { pages: this.pages, current: this.current, feed: this.feed.slice(0, 40), totals: this.totals };
  }
}

function readJson(p) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}
