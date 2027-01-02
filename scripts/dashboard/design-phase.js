// Pixel-perfect design comparison for a dashboard session (mixed into Session).
//
//   fetch designs (parallel with theme dev + scan) → user confirms frame → page mapping
//   → capture store at each frame's width → compare (pixels + spec) → Claude vision on
//   sections that differ → findings into the run's raw/findings/design.jsonl → report rebuilt.
//   After fixes: re-capture + compare (no vision) for before → after per section.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../lib/config.js';
import { appendFindings } from '../lib/findings.js';
import { redact } from '../lib/redact.js';
import { buildReport } from '../build-report.js';
import { parseDesignLinks, guessTemplate, matchTemplate, deviceForWidth, TEMPLATE_KEYS } from '../design/links.js';
import { listFigmaFrames, fetchFigmaFrame } from '../design/figma.js';
import { pictureFrame, pictureLinks, readSections } from '../design/pictures.js';
import { cleanPages, pageKeys, pageLabels, PAGE_GROUPS } from '../lib/pages.js';
import { captureHtmlDesign, captureStore } from '../design/capture.js';
import { compareMapping, visionReview, TOL } from '../design/compare.js';

const rel = (p) => (p ? path.relative(ROOT, p) : p);
const OPEN_WAIT = 90_000; // the tests wait this long for the design to open, then start anyway
/** Why the design could not be read, each reason once, without the link. */
const reasons = (d) => [...new Set(d.errors.map((e) => e.replace(/^https?:\/\/\S+: /, '')))].join(' ');

/** Store page for each design frame. pages: the chosen groups ([] = all). A name that names no page is no question when only one page is checked. */
export function mapFrames(frames, pages = []) {
  const only = pageKeys(pages);
  const one = pages.length === 1 ? PAGE_GROUPS[pages[0]].keys[0] : null;
  const list = frames.map((f) => ({ f, named: matchTemplate(f.name), device: deviceForWidth(f.width) }));
  return list.map(({ f, named, device }) => {
    const alone = one && !named && list.filter((x) => !x.named && x.device === device).length === 1;
    const guess = named || (one ?? guessTemplate(f.name));
    return { id: f.id, include: true, template: guess, sure: alone || (!!named && (!only || only.includes(named))), path: '', device, width: f.width };
  });
}

const readJson = (f, fb = null) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return fb;
  }
};

async function pool(items, n, fn) {
  const out = [];
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k], k);
      }
    }),
  );
  return out;
}

export const designMethods = {
  initDesign() {
    this.design = { status: 'none', links: [], frames: [], mappings: [], results: {}, index: {}, errors: [] };
  },

  parseDesigns() {
    this.design.links = [...parseDesignLinks(this.input.designs || ''), ...pictureLinks(this.input.pictures)];
    if (this.design.links.length) this.design.dir = path.join(ROOT, 'results', this.slug, `design-${this.id}`);
  },

  /**
   * Runs in the background from the end of setup. Never throws. Nothing could be read: the status is
   * "unreadable" and the page asks what to do (answerDesign). The tests start once the first design opens.
   */
  async fetchDesigns() {
    const d = this.design;
    if (!d.links.length) return;
    d.status = 'fetching';
    d.tries = (d.tries || 0) + 1; // the page shows each answer, also when it is the same one again
    let opened;
    this._designOpen = new Promise((resolve) => (opened = resolve));
    const pages = cleanPages(this.input.pages);
    d.frames = []; // a resumed run reads the designs again from the start
    d.errors = [];
    this.setPhase('design', { status: 'running', progress: 2, started: Date.now(), detail: `Reading ${d.links.length} design link(s)` });
    fs.mkdirSync(d.dir, { recursive: true });
    let n = 0;
    for (const link of d.links) {
      try {
        if (link.type === 'figma') {
          this.say(`Figma: listing frames in ${link.url}`);
          const listed = await listFigmaFrames(link, { signal: this.abort.signal, onEvent: (e) => this.designAct(e.text) });
          this.say(`Figma: ${listed.length} frame(s): ${listed.map((f) => f.name).join(', ')}`);
          // Only some pages are checked: frames of other pages are not read at all (each read counts in Figma).
          const only = pageKeys(pages);
          const frames = listed.filter((f) => !only || !matchTemplate(f.name) || only.includes(matchTemplate(f.name)));
          if (!frames.length) throw new Error(`This design shows ${[...new Set(listed.map((f) => `"${f.name}"`))].slice(0, 5).join(', ')}, but you asked me to check only: ${pageLabels(pages).join(', ')}.`);
          if (frames.length < listed.length) this.say(`Design: ${listed.length - frames.length} frame(s) of pages that are not part of this checkup were left out`);
          opened();
          const got = await pool(frames, 2, async (fr) => {
            const id = `f${String(++n).padStart(2, '0')}`;
            try {
              const data = await fetchFigmaFrame(link, fr, { outFile: path.join(d.dir, `${id}-design.png`), signal: this.abort.signal, onEvent: (e) => this.designAct(`${fr.name}: ${e.text}`) });
              this.setPhase('design', { progress: Math.min(40, this.phase('design').progress + 4) });
              return { id, source: 'figma', link: link.url, nodeId: fr.nodeId, name: fr.name, ...data };
            } catch (e) {
              if (this.abort.signal.aborted) throw e;
              d.errors.push(`Figma frame "${fr.name}": ${redact(e.message)}`);
              return null;
            }
          });
          d.frames.push(...got.filter(Boolean));
        } else if (link.type === 'picture') {
          const id = `f${String(++n).padStart(2, '0')}`;
          const frame = { id, source: 'picture', link: '', name: link.name, ...pictureFrame(link, path.join(d.dir, `${id}-design.png`)) };
          opened();
          this.designAct(`Looking at your picture "${link.name}"`);
          // Without sections the whole page is compared once.
          frame.sections = await readSections(frame, { signal: this.abort.signal, onEvent: (e) => this.designAct(`${link.name}: ${e.text}`) }).catch((e) => {
            if (this.abort.signal.aborted) throw e;
            this.say(`Design picture "${link.name}": sections not found (${redact(e.message)}). The page is compared as a whole.`);
            return [];
          });
          d.frames.push(frame);
        } else {
          for (const [label, width] of [['Desktop', 1440], ['Mobile', 375]]) {
            const id = `f${String(++n).padStart(2, '0')}`;
            this.designAct(`Rendering ${link.type} design at ${width}px`);
            const data = await captureHtmlDesign(link.url, { width, outFile: path.join(d.dir, `${id}-design.png`) });
            opened();
            const base = (data.title || new URL(link.url).hostname).replace(/\s*[|–-]\s*(Claude|ChatGPT).*$/i, '').slice(0, 50);
            d.frames.push({ id, source: link.type, link: link.url, name: `${base} – ${label}`, designScale: 1, ...data });
          }
        }
      } catch (e) {
        if (this.abort.signal.aborted) return;
        d.errors.push(`${link.url ? `${link.url}: ` : ''}${redact(e.message)}`);
        this.say(`Design failed: ${link.url || link.name}: ${redact(e.message)}`);
      }
    }
    this.designAct('');
    if (!d.frames.length) {
      d.status = 'unreadable';
      this.setPhase('design', { status: 'running', progress: 2, detail: 'I could not open the design. Waiting for your answer' });
      this.changed();
      opened();
      return;
    }
    for (const e of d.errors) this.notes.push(`Design: ${e}`);
    d.mappings = mapFrames(d.frames, pages);
    if (d.mappings.every((m) => m.sure)) {
      // Every frame name says which page it is: no question needed.
      d.status = 'confirmed';
      d.auto = true;
      this.setPhase('design', { progress: 50, detail: `${d.mappings.length} design frame(s) matched to store pages automatically` });
      this.say(`Design frames matched automatically: ${d.frames.map((f, i) => `${f.name} → ${d.mappings[i].template}`).join(', ')}`);
    } else {
      d.status = 'mapping';
      const unsure = d.mappings.filter((m) => !m.sure).length;
      this.setPhase('design', { progress: 45, detail: `Which store page is each design? ${unsure} frame(s) need your answer` });
      this.say(`${unsure} design frame name(s) do not say which page they are. Pick the page in the dashboard; checks keep running meanwhile.`);
    }
    this.changed();
  },

  /**
   * Waits for the design, and for a person's answer when it cannot be read.
   * first: only until the first design opens, before the tests start.
   */
  async designReady({ first = false } = {}) {
    const d = this.design;
    for (;;) {
      let timer;
      if (first) await Promise.race([this._designOpen, this.designFetch, new Promise((r) => (timer = setTimeout(r, OPEN_WAIT)))]);
      else await this.designFetch;
      clearTimeout(timer);
      this.check();
      if (d.status !== 'unreadable') return;
      this.act('Waiting for your answer about the design');
      await new Promise((resolve, reject) => {
        this._designAnswer = resolve;
        this.abort.signal.addEventListener('abort', () => reject(new Error('stopped')), { once: true });
      });
      this.act('');
    }
  },

  /** The person's answer to "I can't open your design": { action: 'link' | 'pictures' | 'skip' }. */
  answerDesign({ action, designs, pictures } = {}) {
    const d = this.design;
    if (d.status !== 'unreadable') throw new Error('This question is already answered.');
    if (action === 'skip') {
      d.status = 'failed';
      this.notes.push(`Your design was not compared: I could not read it, and you chose to go on without it. ${reasons(d)}`);
      this.setPhase('design', { status: 'skipped', progress: 100, detail: 'Skipped by you' });
    } else {
      const links = action === 'pictures' ? pictureLinks(pictures) : parseDesignLinks(designs);
      if (!links.length) throw new Error(action === 'pictures' ? 'Choose a picture first.' : 'Paste a link first.');
      d.links = links;
      if (action === 'pictures') Object.assign(this.input, { designs: '', pictures: links.map((l) => l.id) });
      else Object.assign(this.input, { designs: String(designs).trim(), pictures: [] });
      this.designFetch = this.fetchDesigns();
    }
    this._designAnswer?.();
    this._designAnswer = null;
    this.saveNow();
    this.changed();
  },

  designAct(text) {
    this.design.activity = redact(String(text || '')).slice(0, 140);
    this.changed();
  },

  confirmMapping(list) {
    const d = this.design;
    if (d.status !== 'mapping') throw new Error('No design mapping to confirm');
    const next = [];
    for (const m of d.mappings) {
      const u = (list || []).find((x) => x.id === m.id) || {};
      const include = u.include !== false;
      const template = TEMPLATE_KEYS.includes(u.template) ? u.template : m.template;
      const p = String(u.path || '').trim();
      if (p && (!/^\/[\w\-./?=&%~+]*$/.test(p) || p.startsWith('//'))) throw new Error(`Invalid page path for ${m.id}: ${p}`); // "//host" would leave the store
      next.push({ ...m, include, template, path: p });
    }
    d.mappings = next;
    if (!next.some((m) => m.include)) {
      // Everything unticked = skip the design comparison for this run.
      d.status = 'failed';
      this.notes.push('Design comparison skipped: no frame was selected.');
      this.setPhase('design', { status: 'skipped', progress: 100, detail: 'Skipped by you' });
      this._mappingResolve?.();
      return;
    }
    d.status = 'confirmed';
    this.setPhase('design', { progress: 50, detail: 'Mapping confirmed' });
    this._mappingResolve?.();
  },

  /** Main pipeline step after the scan. */
  async designPhase() {
    const d = this.design;
    if (d.links.length && this.partial) {
      this.notes.push('Your design was not compared: Shopify blocked Narad.');
      this.setPhase('design', { status: 'skipped', progress: 100, detail: 'Shopify blocked Narad' });
      return;
    }
    if (!d.links.length) {
      this.setPhase('design', { status: 'skipped', progress: 100, detail: 'No design links' });
      return;
    }
    await this.designReady();
    if (d.status === 'failed' || !d.frames.length) return;
    if (d.status === 'mapping') {
      this.setPhase('design', { detail: 'Waiting for you to confirm the frame → page mapping' });
      this.act('Waiting for your design mapping');
      await new Promise((resolve, reject) => {
        this._mappingResolve = resolve;
        this.abort.signal.addEventListener('abort', () => reject(new Error('stopped')), { once: true });
      });
    }
    if (d.status === 'failed') return;
    // A resumed run: findings from the cut-off attempt are set aside, not counted twice.
    const dj = path.join(this.run1, 'raw', 'findings', 'design.jsonl');
    if (fs.existsSync(dj)) fs.renameSync(dj, `${dj}.stale-${Date.now()}`);
    const { findings, index } = await this.compareAll(this.run1, 1, { vision: this.input.triage !== false });
    d.index = index;
    appendFindings(path.join(this.run1, 'raw', 'findings', 'design.jsonl'), findings);
    this.report1 = buildReport(this.run1);
    const rows = Object.values(d.results).flatMap((r) => (r.before || []).filter((s) => s.key !== 'page'));
    const off = rows.filter((r) => r.ratio >= TOL.ratioLow).length;
    this.setPhase('design', { status: 'done', progress: 100, ended: Date.now(), detail: `${rows.length} sections compared · ${off} differ · ${findings.length} finding(s)` });
    this.act('');
  },

  /** Capture + compare every included mapping. pass 1 = before fixes, 2 = after. */
  async compareAll(runDir, pass, { vision }) {
    const d = this.design;
    const urls = readJson(path.join(this.run1, 'urls.json'), {}).templates || {};
    const findings = [];
    const index = {};
    const all = [];
    const maps = d.mappings.filter((m) => m.include);
    if (pass === 2) for (const r of Object.values(d.results)) delete r.after;
    let k = 0;
    for (const m of maps) {
      this.check();
      const frame = d.frames.find((f) => f.id === m.id);
      const pagePath = m.path || urls[m.template];
      const phaseKey = pass === 1 ? 'design' : 'retest';
      this.setPhase(phaseKey, { progress: pass === 1 ? 50 + Math.round((k++ / maps.length) * (vision ? 35 : 50)) : this.phase('retest').progress, detail: `Design: ${frame.name} ↔ ${pagePath || m.template}` });
      if (!pagePath) {
        if (pass === 1) this.notes.push(`Design frame "${frame.name}" skipped: no store URL for template "${m.template}". Enter a page path in the mapping.`);
        continue;
      }
      try {
        this.act(`Design: capturing ${pagePath} at ${m.width}px`);
        const store = await captureStore(this.cfg, { pagePath, width: m.width, outFile: path.join(d.dir, `${m.id}-store-${pass}.png`), runDir, template: m.template });
        this.act(`Design: comparing "${frame.name}"`);
        const mm = { id: `${m.id}-${pass}`, name: frame.name, page: pagePath, device: m.device, width: m.width };
        const r = await compareMapping(mm, frame, store, { runDir, outDir: d.dir });
        d.results[m.id] = { ...(d.results[m.id] || {}), name: frame.name, page: pagePath, width: m.width, [pass === 1 ? 'before' : 'after']: r.sections, [`spec${pass}`]: { matched: r.specMatched, total: r.specTotal }, ...(pass === 2 && { keys2: r.findings.map((f) => f.key) }) };
        findings.push(...r.findings);
        Object.assign(index, r.index);
        for (const s of r.sections) if (s.key !== 'page') all.push({ ...s, key: `${m.id}:${s.key}`, mapId: m.id, mapName: frame.name, page: pagePath, device: `${m.device} ${m.width}px` });
      } catch (e) {
        if (this.abort.signal.aborted) throw e;
        this.notes.push(`Design compare failed for "${frame.name}" (${pagePath}): ${redact(e.message)}`);
      }
    }
    if (pass === 2) this.applyVerdicts(findings, index, all);
    if (vision && all.some((s) => s.ratio === null || s.ratio >= TOL.ratioLow)) {
      this.setPhase('design', { progress: 88, detail: 'Claude is reviewing the sections that differ' });
      try {
        const v = await visionReview(all, { runDir, signal: this.abort.signal, onEvent: (e) => this.act(`Claude (design): ${e.text}`) });
        d.verdicts = {};
        for (const x of v.verdicts) {
          const s = all.find((y) => y.key === x.key);
          d.verdicts[x.key] = { verdict: x.verdict, ratio: s.ratio, sName: s.sName, listed: v.findings.some((y) => y.key === x.key) };
        }
        this.applyVerdicts(findings, index, all);
        for (const x of v.findings) {
          findings.push(x.finding);
          const [mapId, section] = x.key.split(':');
          index[x.finding.key] = { mapId: `${mapId}-${pass}`, section, kind: 'pixels' };
        }
      } catch (e) {
        if (this.abort.signal.aborted) throw e;
        this.notes.push(`Claude design review did not complete (${redact(e.message)}). Section differences are listed as needs-human.`);
      }
    }
    return { findings, index };
  },

  /**
   * Claude's verdict per section, applied to the raw pixel findings: dropped ("match"), replaced by
   * the specific findings ("differs"), or a content difference ("content-only"). The re-test uses the
   * verdicts of the first run, unless the section became clearly worse.
   */
  applyVerdicts(findings, index, all) {
    for (let i = findings.length - 1; i >= 0; i--) {
      const f = findings[i];
      const ref = index[f.key];
      if (!ref || !['design-section', 'design-not-compared'].includes(f.check)) continue;
      const key = `${ref.mapId.replace(/-\d$/, '')}:${ref.section}`;
      const v = this.design.verdicts?.[key];
      const now = all.find((s) => s.key === key);
      if (!v || !now || v.sName !== now.sName || (now.ratio ?? 0) > (v.ratio ?? 0) * 1.25 + 0.01) continue;
      if (v.verdict === 'match' || (v.verdict === 'differs' && v.listed)) findings.splice(i, 1);
      else if (v.verdict === 'content-only') Object.assign(f, { category: 'content', severity: 'low', fix: 'Content difference (images/copy/prices): report to the client.' });
    }
  },

  /** After fixes: re-capture and compare; adds design findings to the re-test run. */
  async designRetest() {
    const d = this.design;
    if (!['confirmed'].includes(d.status) || !Object.keys(d.results).length) return false;
    this.setPhase('retest', { detail: 'Design: re-comparing pages with the design' });
    const { findings } = await this.compareAll(this.run2, 2, { vision: false });
    appendFindings(path.join(this.run2, 'raw', 'findings', 'design.jsonl'), findings);
    this.report2 = buildReport(this.run2);
    return true;
  },

  /** Is this design finding fixed? Judged on the page as captured again; not captured again = not tested. */
  designOutcome(issue) {
    const ref = this.design.index?.[issue.key];
    if (!ref) return null;
    const r = this.design.results[ref.mapId.replace(/-\d$/, '')];
    if (!r?.after) return { tested: false };
    if (ref.kind === 'finding') return { tested: true, fixed: !(r.keys2 || []).includes(issue.key) };
    const b = r.before?.find((s) => s.key === ref.section);
    const a = r.after.find((s) => s.key === ref.section);
    if (!b || !a) return { tested: false };
    const shots = { afterShot: a.composite, beforeShot: b.composite };
    if (ref.kind === 'height') {
      const [h1, h2] = [b, a].map((s) => s.storeHeight - s.designHeight);
      return { tested: true, fixed: Math.abs(h2) < TOL.height, note: `height against the design ${h1 > 0 ? '+' : ''}${h1}px → ${h2 > 0 ? '+' : ''}${h2}px`, ...shots };
    }
    if (a.ratio === null) return { tested: false };
    return { tested: true, fixed: a.ratio < TOL.ratioLow, note: `design mismatch ${b.ratio === null ? 'not measured' : `${(b.ratio * 100).toFixed(1)}%`} → ${(a.ratio * 100).toFixed(1)}%`, ...shots };
  },

  designTable() {
    const rows = [];
    for (const r of Object.values(this.design?.results || {})) {
      for (const b of r.before || []) {
        const a = (r.after || []).find((x) => x.key === b.key);
        rows.push({ frame: r.name, page: r.page, width: r.width, section: b.key === 'page' ? 'Full page' : `${b.sName} ↔ ${b.dName}`, before: b.ratio, after: a ? a.ratio : null, heightBefore: b.storeHeight - b.designHeight, heightAfter: a ? a.storeHeight - a.designHeight : null, composite: b.composite });
      }
    }
    return rows;
  },

  designSnapshot() {
    const d = this.design;
    if (!d || !d.links.length) return null;
    const url = (p) => (p && fs.existsSync(p) ? `/files/${encodeURIComponent(rel(p))}` : null);
    return {
      status: d.status,
      auto: !!d.auto,
      activity: d.activity || '',
      errors: d.errors,
      why: reasons(d),
      tries: d.tries || 0,
      link: d.links.filter((l) => l.url).map((l) => l.url).join('\n'),
      frames: d.frames.map((f) => ({ id: f.id, name: f.name, source: f.source, width: f.width, height: f.height, thumb: url(f.png) })),
      mappings: d.mappings,
      templates: TEMPLATE_KEYS,
      urls: readJson(path.join(this.run1 || '', 'urls.json'), {}).templates || null,
      table: this.designTable().map(({ composite, ...r }) => ({ ...r, composite: url(composite) })),
    };
  },
};
