// QA-CHECKLIST.md §15 SEO, §10 hreflang, §9 404 page.
import { test, expect, gotoTemplate, snap, storeFetch, brokenLinks, noteNotTested } from '../support/fixtures.js';
import { REFUSED } from '../../scripts/lib/store-fetch.js';

const TEMPLATES = ['home', 'collection', 'product', 'blog_article', 'page', 'list_collections'];

test('seo: titles, descriptions, canonical, robots meta, structured data', { tag: ['@seo'] }, async ({ page, qa }) => {
  test.skip(!qa.isPrimary, 'largest selected device only (desktop if selected)');
  const titles = new Map();
  const internal = new Set();

  for (const key of TEMPLATES) {
    if (!qa.templates[key] || !qa.wants(key)) continue;
    const { path: p } = await gotoTemplate(page, qa, key, { waitUntil: 'domcontentloaded' });
    const m = await page.evaluate(() => ({
      title: document.title.trim(),
      desc: document.querySelector('meta[name="description"]')?.content?.trim() || '',
      canonical: document.querySelector('link[rel="canonical"]')?.href || '',
      robots: document.querySelector('meta[name="robots"]')?.content || '',
      hreflang: [...document.querySelectorAll('link[rel="alternate"][hreflang]')].map((l) => l.hreflang),
      ld: [...document.querySelectorAll('script[type="application/ld+json"]')].map((s) => s.textContent),
      links: [...document.querySelectorAll('main a[href^="/"]')].map((a) => a.getAttribute('href')).filter((h) => !h.startsWith('//')),
    }));
    m.links.slice(0, 30).forEach((l) => internal.add(l.split('#')[0]));

    if (!m.title) qa.record({ check: 'SEO-title-missing', area: 'seo', severity: 'medium', category: 'bug', title: 'Missing <title>', page: p });
    else if (titles.has(m.title)) qa.record({ check: 'SEO-title-duplicate', area: 'seo', severity: 'medium', category: 'content', title: `Duplicate title on ${key} and ${titles.get(m.title)}`, page: p, evidence: m.title });
    titles.set(m.title, key);
    if (m.title.length > 70) qa.record({ check: 'SEO-title-length', area: 'seo', severity: 'low', category: 'content', title: `Title is ${m.title.length} characters (> 70)`, page: p, evidence: m.title });
    if (!m.desc) qa.record({ check: 'SEO-description', area: 'seo', severity: 'medium', category: 'content', title: 'Missing meta description', page: p });

    if (!m.canonical) qa.record({ check: 'SEO-canonical', area: 'seo', severity: 'medium', category: 'bug', title: 'Missing canonical link', page: p });
    else if (/preview_theme_id|[?&]variant=|\/collections\/[^/]+\/products\//.test(m.canonical)) qa.record({ check: 'SEO-canonical-wrong', area: 'seo', severity: 'medium', category: 'bug', title: 'Canonical URL includes preview/variant/collection-scoped path', page: p, evidence: m.canonical });
    if (/noindex/i.test(m.robots) && !/search|account|cart/.test(key)) qa.record({ check: 'SEO-noindex', area: 'seo', severity: 'high', category: 'needs-human', title: 'Page has noindex', page: p, evidence: m.robots });

    if ((qa.cfg.markets || []).length > 1 && m.hreflang.length < 2) qa.record({ check: 'SEO-hreflang', area: 'seo', severity: 'medium', category: 'needs-human', title: 'Multi-market store but no hreflang alternates', page: p });

    const types = [];
    for (const t of m.ld) {
      try {
        const j = JSON.parse(t);
        for (const x of Array.isArray(j) ? j : j['@graph'] || [j]) types.push(x['@type']);
      } catch {
        qa.record({ check: 'SEO-jsonld-invalid', area: 'seo', severity: 'medium', category: 'bug', title: 'Invalid JSON-LD', page: p, evidence: t.slice(0, 150) });
      }
    }
    const flat = types.flat().join(',');
    if (key === 'home' && !/Organization|WebSite/.test(flat)) qa.record({ check: 'SEO-org-schema', area: 'seo', severity: 'low', category: 'bug', title: 'No Organization/WebSite structured data on home', page: p });
    if (key === 'product' && !/BreadcrumbList/.test(flat)) qa.record({ check: 'SEO-breadcrumb-schema', area: 'seo', severity: 'low', category: 'bug', title: 'No BreadcrumbList structured data on product', page: p });
    if (key === 'blog_article' && !/Article|BlogPosting/.test(flat)) qa.record({ check: 'SEO-article-schema', area: 'seo', severity: 'low', category: 'bug', title: 'No Article structured data', page: p });
  }

  // robots.txt + sitemap.xml
  for (const f of ['/robots.txt', '/sitemap.xml']) {
    const r = await storeFetch(page, f, { body: false });
    if (r.refused) noteNotTested(`${f}: ${REFUSED}`);
    else if (r.status !== 200) qa.record({ check: 'SEO-robots-sitemap', area: 'seo', severity: 'high', category: 'platform', title: `${f} returns ${r.status || 'no response'}`, page: f });
  }

  // Broken internal links (sample, throttled)
  const sample = [...internal].slice(0, 60);
  const checked = sample.length;
  for (const { href, status } of await brokenLinks(page, sample, 'Internal links', { pause: 150 })) {
    qa.record({ check: 'SEO-broken-link', area: 'seo', severity: 'medium', category: 'content', title: `Internal link returns ${status}`, page: href, evidence: href });
  }
  // Nothing to check means the link sample is empty (no <main> links): a human must look.
  if (!checked) qa.record({ check: 'SEO-links-unchecked', area: 'seo', severity: 'low', category: 'needs-human', title: 'No internal links found in <main> to check for broken links', page: '/', evidence: `templates visited: ${TEMPLATES.filter((k) => qa.templates[k]).join(', ') || 'none'}` });
});

test('seo: 404 page is helpful and returns 404', { tag: ['@seo', '@ux'] }, async ({ page, qa }) => {
  test.skip(qa.device !== 'mobile' && !qa.isPrimary, 'mobile + largest device only');
  const { res, path: p } = await gotoTemplate(page, qa, 'not_found');
  expect.soft(res?.status(), '404 status').toBe(404);
  if (res?.status() !== 404) qa.record({ check: 'SEO-404-status', area: 'seo', severity: 'medium', category: 'needs-human', title: `Missing page returns ${res?.status()} instead of 404`, page: p });
  const helpful = await page.evaluate(() => !!document.querySelector('main a[href="/"], main a[href^="/collections"], main input[name="q"]'));
  if (!helpful) qa.record({ check: 'SEO-404-helpful', area: 'ux', severity: 'low', category: 'bug', title: '404 page has no link home / to products / search', page: p, screenshot: await snap(page, qa, '404') });
});
