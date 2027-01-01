// Special requests of a dashboard session (mixed into Session): what the person asked to have tested, in
// their own words. Each one is tested by Claude in its own browser (scripts/lib/requests.js).
//
//   after the scan and the design comparison → every request is tested → problems join the findings
//   (source "request"), the answers get their own part in the report
//   after fixes: requests whose problem was fixed are tested again → before/after per problem.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../lib/config.js';
import { redact } from '../lib/redact.js';
import { login } from '../lib/storefront-auth.js';
import { isUsageLimit } from '../lib/claude-headless.js';
import { parseRequests, testRequest } from '../lib/requests.js';
import { availableMb } from '../lib/procs.js';
import { pageLabels } from '../lib/pages.js';
import { BLOCKED } from '../lib/store-key.js';
import { buildReport } from '../build-report.js';

const OPEN = ['waiting', 'testing'];
const short = (t, n = 70) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
const fileUrl = (p) => (p && fs.existsSync(p) ? `/files/${encodeURIComponent(path.relative(ROOT, p))}` : null);

export const requestMethods = {
  initRequests() {
    this.requests = parseRequests(this.input?.requests).map((r) => ({ ...r, status: 'waiting' }));
  },

  /** What one tester gets: the store and theme of this run. */
  requestContext(runDir) {
    return {
      slug: this.slug, runDir, domain: this.domain, themeId: this.devTheme.id, live: !!this.devTheme.live,
      devices: this.input.devices?.length ? this.input.devices : this.cfg.devices, onlyPages: pageLabels(this.input.pages), themeEnv: this.themeEnv(), signal: this.abort.signal,
    };
  },

  /** The testers' browsers start from the saved store login, which may be old in a resumed run. */
  async openForRequests() {
    const s = await login(this.cfg);
    await s.browser.close();
    if (s.refused) throw new Error(`${BLOCKED} before I could test your requests (HTTP 429, bot protection).`);
  },

  /** Runs fn for each request: two browsers at a time, one on the live site or when memory is low. */
  async eachRequest(list, fn) {
    await this.openForRequests();
    this.check();
    const queue = [...list];
    let limit = null;
    const worker = async () => {
      while (queue.length) {
        const r = queue.shift();
        if (limit) {
          r.failed = limit; // every next one would fail the same way
          continue;
        }
        try {
          await fn(r);
        } catch (e) {
          if (this.abort.signal.aborted) throw e;
          const why = redact(e.message).slice(0, 200);
          if (isUsageLimit(e.message)) limit = `Claude usage limit: ${why}`;
          r.failed = limit || `The AI tester stopped: ${why}`;
          this.say(`Request "${short(r.text)}" was not tested. ${r.failed}`);
        }
      }
    };
    const n = this.devTheme.live || availableMb() < 5000 ? 1 : 2;
    await Promise.all(Array.from({ length: Math.min(n, queue.length) }, worker));
  },

  async requestsPhase() {
    if (!this.requests.length) {
      this.setPhase('requests', { status: 'skipped', progress: 100, detail: 'No special requests' });
      return;
    }
    const all = this.requests.length;
    const progress = () => {
      const done = this.requests.filter((r) => !OPEN.includes(r.status)).length;
      const now = this.requests.filter((r) => r.status === 'testing').map((r) => short(r.text, 60));
      this.setPhase('requests', { progress: Math.round((done / all) * 95), detail: `${done}/${all} tested${now.length ? `. Now: ${now.join(' · ')}` : ''}` });
    };
    const ctx = this.requestContext(this.run1);
    const open = this.requests.filter((r) => OPEN.includes(r.status)); // a resumed run keeps the answers it has
    if (this.partial) for (const r of open) r.failed = 'Shopify blocked Narad before I could test this.';
    else await this.eachRequest(open, async (r) => {
      r.status = 'testing';
      progress();
      const out = await testRequest(r, { ...ctx, onEvent: (e) => e.kind === 'tool' && this.act(`Request "${short(r.text, 50)}": ${e.text}`) });
      Object.assign(r, out, { status: out.verdict });
      this.say(`Request "${short(r.text)}": ${{ works: 'works', problem: `${out.findings.length} problem(s)`, cannot_check: `could not be checked. ${out.question}` }[out.verdict]}`);
      progress();
      this.saveNow();
    });
    // Blocked half way: they stay open, so "Continue" tests them.
    const blocked = this.requests.filter((r) => r.blocked);
    if (blocked.length && !this.partial) {
      for (const r of blocked) Object.assign(r, { status: 'waiting', blocked: false });
      throw new Error(`${BLOCKED} while I tested your requests (HTTP 429, bot protection).`);
    }
    for (const r of this.requests) if (OPEN.includes(r.status)) Object.assign(r, { status: 'not_tested', question: r.failed || 'Not tested' });
    // Written as a whole from the kept answers, so a resumed run never counts a problem twice.
    const file = path.join(this.run1, 'raw', 'findings', 'requests.jsonl');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, this.requests.flatMap((r) => r.findings || []).map((f) => `${JSON.stringify(f)}\n`).join(''));
    this.report1 = buildReport(this.run1);
    const n = (...st) => this.requests.filter((r) => st.includes(r.status)).length;
    this.act('');
    this.setPhase('requests', { detail: [`${n('works')} of ${all} work`, n('problem') && `${n('problem')} with problems`, n('cannot_check', 'not_tested') && `${n('cannot_check', 'not_tested')} not checked`].filter(Boolean).join(' · ') });
  },

  /** The request a finding answers, or null. */
  requestOf(f) {
    return f?.source === 'request' ? (this.requests || []).find((r) => (r.findings || []).some((x) => x.key === f.key)) || null : null;
  },

  /** After fixes: test again what was fixed. New problems go into the re-test's findings. */
  async requestsRetest(applied) {
    const ids = new Set(applied.flatMap((f) => f.ids));
    const fixed = new Set([...this.views1, ...this.groups1.flatMap((g) => g.memberIssues)].filter((v) => ids.has(v.id) && v.source === 'request').map((v) => v.key));
    const list = this.requests.filter((r) => (r.findings || []).some((f) => fixed.has(f.key)));
    if (!list.length) return;
    const ctx = this.requestContext(this.run2);
    const fresh = [];
    for (const r of list) r.failed = null;
    await this.eachRequest(list, async (r) => {
      this.setPhase('retest', { detail: `Testing your request again: ${short(r.text)}` });
      const out = await testRequest(r, { ...ctx, again: true, onEvent: (e) => e.kind === 'tool' && this.act(`Request "${short(r.text, 50)}": ${e.text}`) });
      // Numbered like the first run's problems, but these are others: keep them apart.
      fresh.push(...out.findings.map((f) => ({ ...f, check: `${f.check}-after`, key: `${f.key}-after` })));
      r.after = { verdict: out.verdict, summary: out.summary, question: out.question, still: out.still, screenshot: out.screenshot };
      this.saveNow();
    });
    for (const r of list) if (r.failed) this.note(`Your request “${short(r.text)}” was not tested again after the fix. ${r.failed}`);
    if (fresh.length) {
      const file = path.join(this.run2, 'raw', 'findings', 'requests.jsonl');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, fresh.map((f) => `${JSON.stringify(f)}\n`).join(''));
      this.report2 = buildReport(this.run2);
    }
    this.act('');
  },

  /** Is the problem of a request gone? Only the second test of that request can say so. null = not a request. */
  requestOutcome(issue) {
    const r = this.requestOf(issue);
    if (!r) return null;
    const still = r.after?.still?.[r.findings.findIndex((f) => f.key === issue.key)];
    if (typeof still !== 'boolean') return { tested: false };
    return { tested: true, fixed: !still, note: r.after.summary || undefined, beforeShot: issue.screenshotAbs, afterShot: r.after.screenshot ? path.join(this.run2, r.after.screenshot) : null, sideBySide: true };
  },

  /** For the page: state and answer of each request. */
  requestsSnapshot() {
    return (this.requests || []).map((r) => ({
      id: r.id, text: r.text, status: r.status, summary: r.summary || '', question: r.question || '', devices: r.devices || [], tested: r.tested || [],
      shot: r.screenshot && this.run1 ? fileUrl(path.join(this.run1, r.screenshot)) : null,
      problems: (r.findings || []).map((f) => f.title),
      after: r.after ? { status: r.after.verdict, summary: r.after.summary, question: r.after.question, shot: r.after.screenshot && this.run2 ? fileUrl(path.join(this.run2, r.after.screenshot)) : null } : null,
    }));
  },

  /** For the PDF: the same, with the picture that proves it and the issues it led to. */
  requestRows(issues) {
    return (this.requests || []).map((r) => ({
      text: r.text, status: r.status, summary: r.summary, question: r.question, devices: r.devices || [], tested: r.tested || [],
      issues: issues.filter((v) => this.requestOf(v) === r).map((v) => v.id),
      after: r.after ? { status: r.after.verdict, summary: [r.after.summary, r.after.question].filter(Boolean).join(' ') } : null,
      // A problem has its own card with its own picture.
      screenshotAbs: r.status !== 'problem' && r.screenshot && this.run1 ? path.join(this.run1, r.screenshot) : null,
    }));
  },
};
