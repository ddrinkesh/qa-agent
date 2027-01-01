// Reads store data (cart, product JSON, sitemap, link status) through the browser.
// Shopify's bot protection answers direct HTTP requests from Node with a 429 challenge
// ("cf-mitigated: challenge") while pages in the same browser session load normally. So requests
// run as fetch() inside a small tab of that session. QA adds nothing to pass a challenge: if the
// browser is refused too, the caller gets refused: true and must report "not tested".

export const REFUSED = 'Shopify refused the request (HTTP 429, bot protection or rate limit)';
/** Pages refused after every retry, in one run: from here on the store refuses QA as a whole. */
export const REFUSED_LIMIT = 3;
const RETRY_WAITS = [1500, 4000];
const MAX_WAIT = 10_000;

export const isRefusal = (status, mitigated) => status === 429 || status === 430 || !!mitigated;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const tabs = new WeakMap(); // browser context → Map(origin → Promise<Page>)

/** A plain page on the store's origin (robots.txt runs no theme code), kept for the whole context. */
function storeTab(context, origin) {
  if (!tabs.has(context)) tabs.set(context, new Map());
  const byOrigin = tabs.get(context);
  if (!byOrigin.has(origin)) {
    const open = (async () => {
      const tab = await context.newPage();
      await tab.goto(`${origin}/robots.txt`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      return tab;
    })();
    byOrigin.set(origin, open);
    open.catch(() => byOrigin.delete(origin));
  }
  return byOrigin.get(origin);
}

/** Runs in the page. */
async function inPage({ path, method, json, body }) {
  const opts = { method, signal: AbortSignal.timeout(30_000) };
  if (json !== undefined) Object.assign(opts, { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(json) });
  try {
    const r = await fetch(path, opts);
    const out = { status: r.status, type: r.headers.get('content-type') || '', mitigated: r.headers.get('cf-mitigated') || '', retryAfter: Number(r.headers.get('retry-after')) || 0, text: '' };
    if (body) out.text = await r.text();
    else await r.body?.cancel();
    return out;
  } catch (e) {
    // A redirect to another site cannot be followed from a page (CORS): the link itself works.
    if (method === 'GET') {
      const m = await fetch(path, { redirect: 'manual', signal: AbortSignal.timeout(30_000) }).catch(() => null);
      if (m?.type === 'opaqueredirect') return { status: 302, type: '', text: '' };
    }
    return { status: 0, type: '', text: '', error: String(e?.message || e).slice(0, 200) };
  }
}

/**
 * One request to the store from inside the browser session.
 * @returns {Promise<{status: number, ok: boolean, refused: boolean, type: string, text: string, error?: string}>}
 *   status 0 = no answer. refused = the store did not let QA look: never a finding about the store.
 */
export async function browserFetch(context, origin, path, { method = 'GET', json, body = true, waits = RETRY_WAITS } = {}) {
  for (let i = 0; ; i++) {
    let r;
    try {
      const tab = await storeTab(context, origin);
      r = await tab.evaluate(inPage, { path, method, json, body });
    } catch (e) {
      r = { status: 0, type: '', text: '', error: String(e?.message || e).split('\n')[0].slice(0, 200) };
    }
    const refused = isRefusal(r.status, r.mitigated);
    if (!refused || i >= waits.length) return { ...r, ok: r.status >= 200 && r.status < 300 && !refused, refused };
    await sleep(Math.min(Math.max(waits[i], (r.retryAfter || 0) * 1000), MAX_WAIT));
  }
}

/** The `get` that discover() needs, bound to a login() session. */
export const discoveryGet = (session) => (p) => browserFetch(session.context, session.store_origin, p);
