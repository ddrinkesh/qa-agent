// Masks secrets before anything is printed, logged or written to a report.
// Rule: show at most the first 6 characters of a secret (SECURITY.md part B).
// Stricter in practice: a known token type (shpat_, sk_live_ ...) keeps its 6-char type
// prefix; any other value shows at most 2 characters, and only when it is >= 16 chars long.

// Patterns are split so this file never matches the repo secret scanner itself.
const P = (s) => s;
export const SECRET_PATTERNS = [
  { id: 'shopify-admin-token', re: new RegExp(P('shp') + '(at|ca|pa|ss|tka)_[A-Za-z0-9]{16,}', 'g') },
  { id: 'stripe-live-key', re: new RegExp('(sk|rk)' + P('_live_') + '[A-Za-z0-9]{10,}', 'g') },
  { id: 'aws-access-key', re: new RegExp(P('AK') + 'IA[0-9A-Z]{16}', 'g') },
  { id: 'private-key', re: new RegExp('-----BEGIN [A-Z ]*' + P('PRIVATE') + ' KEY-----[\\s\\S]*?(?:-----END [A-Z ]*' + P('PRIVATE') + ' KEY-----|$)', 'g') },
  { id: 'anthropic-key', re: new RegExp(P('sk-') + 'ant-[A-Za-z0-9_-]{20,}', 'g') },
  { id: 'github-token', re: new RegExp('gh[pousr]' + P('_') + '[A-Za-z0-9]{30,}', 'g') },
];

const extraValues = new Set();

// Values shorter than 4 chars are not registered: masking "ab" everywhere would mangle
// unrelated text. Every longer value is masked in full (no prefix below 16 chars).
/** Register an exact secret value (e.g. resolved from env) so it is always masked. */
export function registerSecret(value) {
  if (typeof value === 'string' && value.length >= 4) extraValues.add(value);
}

// A value that is exactly one known token pattern: its first 6 chars are the public type prefix.
const isTypedToken = (s) => SECRET_PATTERNS.some(({ re }) => new RegExp(`^(?:${re.source})$`).test(s));

export function mask(value) {
  if (!value) return '';
  const s = String(value);
  if (isTypedToken(s)) return `${s.slice(0, 6)}…[masked]`;
  return s.length >= 16 ? `${s.slice(0, 2)}…[masked]` : '[masked]';
}

export function redact(text) {
  if (text === undefined || text === null) return text;
  let out = String(text);
  // Longest first, so a registered value that contains another one is masked whole.
  for (const v of [...extraValues].sort((a, b) => b.length - a.length)) out = out.split(v).join(mask(v));
  for (const { re } of SECRET_PATTERNS) out = out.replace(re, (m) => mask(m));
  // storefront session cookies
  out = out.replace(/(storefront_digest=)[^;\s"']+/g, '$1[masked]');
  return out;
}

/** Deep-redact any JSON-serialisable value. */
export function redactDeep(value) {
  // Strings are masked one by one: on the JSON text a quote in a password would hide it, and a number would break the JSON.
  const walk = (v) => {
    if (typeof v === 'string') return redact(v);
    if (typeof v === 'number') return extraValues.has(String(v)) ? '[masked]' : v;
    if (Array.isArray(v)) return v.map(walk);
    return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [redact(k), walk(x)])) : v;
  };
  return value === undefined ? undefined : walk(JSON.parse(JSON.stringify(value)));
}
