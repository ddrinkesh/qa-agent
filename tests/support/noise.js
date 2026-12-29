// Cloudflare's robot check fails on purpose for an automated browser; shoppers never see that.
const ROBOT_CHECK = /^https:\/\/challenges\.cloudflare\.com\//i;
// Browser errors that say nothing about the store: caused by Narad's own blocking
// (analytics, write block), by Shopify's preview bar, or already reported another way.
const PREVIEW_BAR = /preview-bar|PBarNextFrame|preview_bar|online-store-web|\/shopifycloud\/(web-pixels-manager|shopify-xr)/i;

/**
 * @param e { text, url?, stack? } console or page error
 * @param m monitor with { beacons, blocked }: what Narad stopped on this page
 */
export function ownNoise(e, m = {}) {
  const text = String(e.text || '');
  if (/ERR_BLOCKED_BY_CLIENT|blockedbyclient/i.test(text)) return true;
  if (ROBOT_CHECK.test(e.url || '')) return true;
  if (PREVIEW_BAR.test(`${e.url || ''} ${e.stack || ''}`)) return true;
  // Failed responses have their own finding (G-failed-request).
  if (/^Failed to load resource: the server responded with a status of/i.test(text)) return true;
  const stopped = (m.beacons?.length || 0) + (m.blocked?.length || 0);
  return stopped > 0 && /failed to fetch|networkerror|load failed|network request failed/i.test(text);
}
