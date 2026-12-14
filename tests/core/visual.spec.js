// QA-CHECKLIST.md §11 Design/UI: visual regression vs approved baseline + screenshots
// for Claude's Figma review (PROMPTS.md #2).
//
// Approve new baselines:  npm run baseline -- --store <store>
// Baselines live in baselines/<store>/<template>-<device>-<browser>.png
import fs from 'node:fs';
import path from 'node:path';
import { test, expect, gotoTemplate } from '../support/fixtures.js';

const TEMPLATES = ['home', 'collection', 'product', 'cart', 'blog_article', 'page', 'search', 'not_found'];

for (const key of TEMPLATES) {
  test(`visual: ${key}`, { tag: ['@design'] }, async ({ page, qa }) => {
    test.skip(qa.browser !== 'chromium', 'baselines are chromium-only (font rendering differs per engine)');
    await gotoTemplate(page, qa, key);
    // Stabilise: stop animations, load lazy images, hide moving parts
    await page.addStyleTag({ content: '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}' });
    await page.evaluate(async () => {
      for (let y = 0; y < document.body.scrollHeight; y += 600) {
        window.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 120));
      }
      window.scrollTo(0, 0);
    });
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});

    const masks = [qa.sel('preview_bar'), qa.sel('announcement'), 'iframe', 'video', '[class*="countdown"]', '[class*="timer"]', ...(qa.cfg.visual.mask || [])].map((s) => page.locator(s));

    // Plain screenshot for design review vs Figma
    const shotDir = path.join(qa.runDir, 'screenshots', 'pages');
    fs.mkdirSync(shotDir, { recursive: true });
    await page.screenshot({ path: path.join(shotDir, `${key}-${qa.device}.png`), fullPage: true, mask: masks });

    await expect.soft(page).toHaveScreenshot(`${key}.png`, { fullPage: true, mask: masks });
  });
}
