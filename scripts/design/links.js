// Design links: Figma (via the Figma MCP through headless Claude) or a public HTML design
// (Claude artifact share link, ChatGPT canvas share link, or any public prototype URL).

/** One link per line (or comma separated). Returns [{ type, url, fileKey?, nodeId? }]. */
export function parseDesignLinks(text) {
  const out = [];
  for (const raw of String(text || '').split(/[\n,]+/).map((s) => s.trim()).filter(Boolean)) {
    let u;
    try {
      u = new URL(raw);
    } catch {
      throw new Error(`Not a valid design link: ${raw}`);
    }
    if (u.protocol !== 'https:') throw new Error(`Design links must be https: ${raw}`);
    if (/(^|\.)figma\.com$/.test(u.hostname)) {
      const m = u.pathname.match(/^\/(design|file|proto)\/([0-9a-zA-Z]{22,128})(?:\/branch\/([0-9a-zA-Z]{22,128}))?/);
      if (!m) throw new Error(`Unsupported Figma link (use a /design/ link): ${raw}`);
      const node = (u.searchParams.get('node-id') || '').replace('-', ':');
      if (!/^\d+:\d+$/.test(node)) throw new Error(`Figma link needs a node: right-click the page or frame → "Copy link to selection": ${raw}`);
      out.push({ type: 'figma', url: raw, fileKey: m[3] || m[2], nodeId: node });
      continue;
    }
    const type = /(^|\.)claude\.(ai|site)$/.test(u.hostname) ? 'claude' : /(^|\.)chatgpt\.com$/.test(u.hostname) ? 'chatgpt' : 'html';
    out.push({ type, url: raw });
  }
  if (out.length > 10) throw new Error('At most 10 design links per run');
  return out;
}

// Most specific first: "404 page" is not a page template, "Product listing" is not a product.
const KEYWORDS = [
  ['not_found', /\b404\b|not found\b/i],
  ['account_login', /\b(log ?in|sign ?in|account)\b/i],
  ['search', /\bsearch\b/i],
  ['list_collections', /\b(collections? list|list of collections|all collections)\b/i],
  ['collection', /\b(collection|plp|category|catalog(ue)?|shop all|(product )?listing)\b/i],
  ['product', /\b(product|pdp)\b/i],
  ['cart', /\b(cart|bag|basket)\b/i],
  ['blog_article', /\b(article|blog post)\b/i],
  ['home', /\b(home|homepage|index)\b/i],
];
// A hint only: these names fit several store pages, so the user is asked.
const HINTS = [
  ['collection', /\b(products|collections|categories|listings)\b/i],
  ['blog_article', /\b(blog|articles|post)\b(?![\s-]*purchase)/i],
  ['home', /\blanding\b/i],
  ['page', /\b(about|contact|faqs?|page|policy|terms)\b/i],
];

export const TEMPLATE_KEYS = ['home', 'collection', 'list_collections', 'product', 'cart', 'search', 'page', 'blog_article', 'not_found', 'account_login'];

/** The template a frame name clearly names, or null when the name does not say. */
export function matchTemplate(name) {
  for (const [key, re] of KEYWORDS) if (re.test(name || '')) return key;
  return null;
}

export function guessTemplate(name) {
  return matchTemplate(name) || HINTS.find(([, re]) => re.test(name || ''))?.[0] || 'home';
}

export function deviceForWidth(w) {
  return w >= 1200 ? 'desktop' : w >= 992 ? 'laptop' : w >= 700 ? 'tablet' : 'mobile';
}
