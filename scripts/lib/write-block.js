// Applies the safety net (tests/support/safety.js) to pages opened outside the Playwright tests:
// login, theme guard, design capture, "after" screenshots and Lighthouse. A page's own scripts can
// post forms or create records while it loads, so every browser QA opens needs the same rules.
import fs from 'node:fs';
import path from 'node:path';
import { baseUrl } from './config.js';
import { redact } from './redact.js';
import { withKey, keyHeaders } from './store-key.js';
import { safetyDecision, storeHosts, hostOf, isWrite } from '../../tests/support/safety.js';

/** Host of the page that sends a Playwright request ('' when unknown, e.g. a new tab). */
export function pageHostOf(req) {
  try {
    return hostOf(req.frame().page().mainFrame().url());
  } catch {
    return '';
  }
}

/** One line for raw/writes.jsonl: no query string, no secrets. */
export const writeRecord = (decision, method, url) => ({ action: decision.action, method, url: redact(url.split(/[?#]/)[0]).slice(0, 300), why: decision.why });

/** Append write records to <runDir>/raw/writes.jsonl: proof of what QA sent and blocked. */
export function appendWrites(runDir, writes, extra = {}) {
  if (!runDir || !writes.length) return;
  fs.mkdirSync(path.join(runDir, 'raw'), { recursive: true });
  fs.appendFileSync(path.join(runDir, 'raw', 'writes.jsonl'), writes.map((w) => JSON.stringify({ ...w, ...extra }) + '\n').join(''));
}

function decider(cfg, { runDir, source, hosts = [] }) {
  const known = storeHosts(cfg, baseUrl(cfg), hosts);
  return ({ url, method, postData, pageHost }) => {
    const d = safetyDecision({ url, method, postData, cfg, isDevStore: cfg.dev_store === true, hosts: known, pageHost });
    if (d.action !== 'beacon' && isWrite(method)) appendWrites(runDir, [writeRecord(d, method, url)], { source });
    return d;
  };
}

/**
 * Playwright: guard every page of a context. Create the context with serviceWorkers: 'block',
 * because service worker requests do not pass through routes.
 */
export async function blockWrites(context, cfg, opts) {
  const decide = decider(cfg, opts);
  await context.route('**/*', (route) => {
    const req = route.request();
    let postData = null;
    try {
      postData = req.postData();
    } catch {
      postData = null; // binary body: not a GraphQL mutation
    }
    const d = decide({ url: req.url(), method: req.method(), postData, pageHost: pageHostOf(req) });
    return d.action === 'continue' ? route.continue(withKey(req, cfg)) : route.abort('blockedbyclient');
  });
}

// Only request types that can write are paused. Scripts, styles, images and fonts are not touched,
// so the measured load time stays comparable with earlier runs.
const WRITE_TYPES = ['Document', 'XHR', 'Fetch', 'Ping', 'Other'];

/** Lighthouse: guard one Puppeteer page, its cross-site iframes and its workers. */
export async function blockWritesPuppeteer(page, cfg, opts) {
  const decide = decider(cfg, opts);
  const guard = async (client) => {
    client.on('Fetch.requestPaused', (e) => {
      const { url, method, postData, hasPostData } = e.request;
      // Chrome leaves out large bodies: treat an unreadable body as a mutation, never as a read.
      const d = decide({ url, method, postData: postData ?? (hasPostData ? 'mutation' : null), pageHost: hostOf(page.url()) });
      const extra = keyHeaders(url, cfg);
      const headers = extra && Object.entries({ ...e.request.headers, ...extra }).map(([name, value]) => ({ name, value: String(value) }));
      const reply = d.action === 'continue' ? client.send('Fetch.continueRequest', { requestId: e.requestId, ...(headers ? { headers } : {}) }) : client.send('Fetch.failRequest', { requestId: e.requestId, errorReason: 'BlockedByClient' });
      reply.catch(() => {}); // the page can close while a request is paused
    });
    // Child targets start paused, so their first request cannot slip out before the guard is on.
    client.on('sessionattached', (child) => {
      guard(child)
        .catch(() => {}) // some targets (e.g. worklets) have no Fetch domain
        .finally(() => child.send('Runtime.runIfWaitingForDebugger').catch(() => {}));
    });
    await client.send('Fetch.enable', { patterns: WRITE_TYPES.map((resourceType) => ({ urlPattern: '*', resourceType, requestStage: 'Request' })) });
    await client.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
  };
  await guard(await page.createCDPSession());
}
