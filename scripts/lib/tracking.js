// Analytics/tracking beacon endpoints. QA traffic must never reach a client's analytics
// (fake sessions, add-to-cart events, conversions). Requests to these endpoints are aborted
// in Playwright and blocked in Lighthouse in every mode. Loader scripts (gtag.js, fbevents.js)
// still load, so the analytics checks can still see which events would have been sent.

export const BEACON_PATTERNS = [
  // Shopify analytics (admin Reports / Live view) and web pixels
  /\/\.well-known\/shopify\/monorail/,
  /monorail-edge\.shopifysvc\.com/,
  /\/api\/collect(\?|$)/,
  /\/api\/unstable\/collect/,
  /\/web-pixels@[^/]+\/.*\/collect/,
  // Google
  /google-analytics\.com\/(g\/|j\/)?collect/,
  /analytics\.google\.com\/g\/collect/,
  /\.google-analytics\.com\/g\/collect/,
  /googleads\.g\.doubleclick\.net\/pagead\/(viewthroughconversion|conversion)/,
  /google\.com\/(pagead|ccm)\/(1p-)?(conversion|collect)/,
  /stats\.g\.doubleclick\.net\/(g\/)?collect/,
  // Meta, TikTok, Pinterest, Snap, Bing, LinkedIn, X/Twitter, Reddit
  /facebook\.com\/tr\/?(\?|$)/,
  /analytics\.tiktok\.com\/api\/v2\/(pixel|monitor)/,
  /ct\.pinterest\.com\/(v3|user)/,
  /tr\.snapchat\.com\/(p|cm)/,
  /bat\.bing\.com\/action/,
  /px\.ads\.linkedin\.com\/collect/,
  /analytics\.twitter\.com\/|t\.co\/i\/adsct/,
  /alb\.reddit\.com\/rp\.gif|pixel-config\.reddit\.com/,
  // Session recording / product analytics / email marketing tracking
  /clarity\.ms\/collect/,
  /(in|vc)\.hotjar\.com\//,
  /a\.klaviyo\.com\/(api\/)?(track|identify|onsite\/track-analytics)/,
  /api\.segment\.io\/v1\//,
  /api(2)?\.amplitude\.com\//,
  /api-js\.mixpanel\.com\/(track|engage)/,
];

export const isBeacon = (url) => BEACON_PATTERNS.some((re) => re.test(url));

// Lighthouse blockedUrlPatterns use '*' wildcards, not regex.
export const LIGHTHOUSE_BLOCKED = [
  '*/.well-known/shopify/monorail*',
  '*monorail-edge.shopifysvc.com*',
  '*/api/collect*',
  '*/api/unstable/collect*',
  '*google-analytics.com/*collect*',
  '*analytics.google.com/g/collect*',
  '*googleads.g.doubleclick.net/pagead/*conversion*',
  '*stats.g.doubleclick.net/*collect*',
  '*facebook.com/tr*',
  '*analytics.tiktok.com/api/v2/pixel*',
  '*ct.pinterest.com/v3*',
  '*tr.snapchat.com/*',
  '*bat.bing.com/action*',
  '*px.ads.linkedin.com/collect*',
  '*clarity.ms/collect*',
  '*.hotjar.com/*',
  '*a.klaviyo.com/*track*',
];
