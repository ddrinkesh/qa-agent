// Playwright config for the QA engine. Normally started by scripts/run-qa.js,
// which sets QA_STORE, QA_RUN_DIR and QA_THEME_ID. Manual use:
//   QA_STORE=client-x npx playwright test --grep @functional
import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import { loadStore, baseUrl } from './scripts/lib/config.js';
import { newRunId, runDir, authStatePath } from './scripts/lib/state.js';
import { DEVICE_PRESETS, TOUCH_UA } from './scripts/lib/devices.js';
import { otherPagesTests } from './scripts/lib/pages.js';

const store = process.env.QA_STORE;
if (!store) throw new Error('Set QA_STORE=<store> (or use: npm run qa -- --store <store>)');
const cfg = loadStore(store, { scopes: ['functional'] });
process.env.QA_RUN_DIR ||= runDir(store, newRunId());
const RUN_DIR = process.env.QA_RUN_DIR;

const BROWSERS = {
  chromium: devices['Desktop Chrome'],
  firefox: devices['Desktop Firefox'],
  webkit: devices['Desktop Safari'],
};

const wantDevices = (process.env.QA_DEVICES || cfg.devices.join(',')).split(',').filter((d) => DEVICE_PRESETS[d]);
const wantBrowsers = (process.env.QA_BROWSERS || cfg.browsers.join(',')).split(',').filter((b) => BROWSERS[b]);
// "Primary" device = the largest one selected. One-device checks (SEO, security, keyboard...)
// run there, so they still run when desktop is unticked. Desktop selected = same as before.
const PRIMARY = ['desktop', 'laptop', 'tablet', 'mobile'].find((d) => wantDevices.includes(d));

const leaveOut = otherPagesTests(process.env.QA_PAGES); // checkup of some pages only
const projects = [];
for (const b of wantBrowsers) {
  for (const d of wantDevices) {
    const preset = { ...DEVICE_PRESETS[d] };
    if (b === 'firefox') delete preset.isMobile; // Firefox has no mobile emulation
    const ua = TOUCH_UA[d]?.[b];
    projects.push({
      name: `${d}-${b}`,
      ...(leaveOut ? { grepInvert: leaveOut } : {}),
      use: { ...BROWSERS[b], ...preset, ...(ua ? { userAgent: ua } : {}), browserName: b },
      metadata: { device: d, browser: b, primary: d === PRIMARY },
    });
  }
}

export default defineConfig({
  testDir: './tests/core',
  outputDir: path.join(RUN_DIR, 'artifacts'),
  snapshotPathTemplate: `baselines/${store}/{arg}-{projectName}{ext}`,
  globalSetup: './tests/support/global-setup.js',
  timeout: 90_000,
  expect: { timeout: 10_000, toHaveScreenshot: { maxDiffPixelRatio: cfg.visual.max_diff_pixel_ratio, animations: 'disabled', caret: 'hide' } },
  fullyParallel: true,
  workers: process.env.QA_WORKERS ? Number(process.env.QA_WORKERS) : 4, // be gentle with client stores
  updateSnapshots: 'none', // never auto-create baselines; approve with: npm run baseline
  retries: 1, // CLAUDE.md: retry once before calling it a bug; pass-on-retry = flaky
  reporter: [
    ['list'],
    ['json', { outputFile: path.join(RUN_DIR, 'raw', 'playwright.json') }],
    ['html', { outputFolder: path.join(RUN_DIR, 'playwright-report'), open: 'never' }],
  ],
  use: {
    baseURL: baseUrl(cfg),
    storageState: authStatePath(store), // session cookies live outside results/ (never in reports)
    screenshot: 'only-on-failure',
    trace: process.env.CI ? 'off' : 'retain-on-failure', // traces hold session cookies: local only
    video: 'off',
    locale: 'en-US',
    ignoreHTTPSErrors: false,
    actionTimeout: 15_000,
    // Service worker requests bypass context.route: block them so the safety net sees everything.
    serviceWorkers: 'block',
    navigationTimeout: 45_000,
  },
  projects,
});
