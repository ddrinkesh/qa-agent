// Masks secrets before anything is printed, logged or written to a report.
// Rule: show at most the first 6 characters of a secret (SECURITY.md part B).

// Patterns are split so this file never matches the repo secret scanner itself.
const P = (s) => s;
export const SECRET_PATTERNS = [
  { id: 'shopify-admin-token', re: new RegExp(P('shp') + '(at|ca|pa|ss|tka)_[A-Za-z0-9]{16,}', 'g') },
  { id: 'stripe-live-key', re: new RegExp('(sk|rk)' + P('_live_') + '[A-Za-z0-9]{10,}', 'g') },
  { id: 'aws-access-key', re: new RegExp(P('AK') + 'IA[0-9A-Z]{16}', 'g') },
  { id: 'private-key', re: new RegExp('-----BEGIN [A-Z ]*' + P('PRIVATE') + ' KEY-----', 'g') },
  { id: 'anthropic-key', re: new RegExp(P('sk-') + 'ant-[A-Za-z0-9_-]{20,}', 'g') },
  { id: 'github-token', re: new RegExp('gh[pousr]' + P('_') + '[A-Za-z0-9]{30,}', 'g') },
];

const extraValues = new Set();

/** Register an exact secret value (e.g. resolved from env) so it is always masked. */
export function registerSecret(value) {
  if (typeof value === 'string' && value.length >= 6) extraValues.add(value);
}

export function mask(value) {
  if (!value) return '';
  return `${String(value).slice(0, 6)}…[masked]`;
}

export function redact(text) {
  if (text === undefined || text === null) return text;
  let out = String(text);
  for (const v of extraValues) out = out.split(v).join(mask(v));
  for (const { re } of SECRET_PATTERNS) out = out.replace(re, (m) => mask(m));
  // storefront session cookies
  out = out.replace(/(storefront_digest=)[^;\s"']+/g, '$1[masked]');
  return out;
}

/** Deep-redact any JSON-serialisable value. */
export function redactDeep(value) {
  return JSON.parse(redact(JSON.stringify(value)));
}
