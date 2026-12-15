// Storefront password login + preview theme session. Writes Playwright storageState to
// .qa-state/auth/<store>.json (gitignored, never copied into results or reports).
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { secret, storefrontUrl, baseUrl } from './config.js';
import { authStatePath } from './state.js';
import { isBeacon } from './tracking.js';

export async function login(cfg) {
  const statePath = authStatePath(cfg.slug);
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ baseURL: baseUrl(cfg) });
    // Never let QA visits reach the client's analytics (also covers guard and discovery).
    if (cfg.tracking_beacons !== 'allow') await context.route('**/*', (r) => (isBeacon(r.request().url()) ? r.abort('blockedbyclient') : r.continue()));
    const page = await context.newPage();
    const res = await page.goto(storefrontUrl(cfg, '/'), { waitUntil: 'domcontentloaded' });
    const onPassword = () => /^\/password/.test(new URL(page.url()).pathname);
    const isProtected = onPassword() || (await page.locator('form[action*="/password"] input[type="password"]').count()) > 0;

    if (isProtected) {
      const pw = secret(cfg, 'password');
      if (!pw) throw new Error(`Storefront is password protected but ${cfg.password_env || 'password_env'} is not set in .env`);
      if (!onPassword()) await page.goto('/password', { waitUntil: 'domcontentloaded' });
      // Dawn hides the form inside a modal; fill and submit directly.
      await page.locator('input[type="password"][name="password"]').first().fill(pw, { force: true });
      await Promise.all([page.waitForLoadState('domcontentloaded'), page.locator('form[action*="/password"]').first().evaluate((f) => f.submit())]);
      await page.goto(storefrontUrl(cfg, '/'), { waitUntil: 'domcontentloaded' });
      if (onPassword()) throw new Error('Storefront password rejected (still on /password). Check the env value.');
    }
    // Drop cart cookies: every test must get its own cart. A shared `cart` cookie makes
    // parallel tests add to / clear the same cart and produces false failures.
    const state = await context.storageState();
    state.cookies = state.cookies.filter((c) => !/^cart($|_)/.test(c.name));
    fs.writeFileSync(statePath, JSON.stringify(state));
    return { protected: isProtected, home_status: res?.status(), context, browser, statePath };
  } catch (e) {
    await browser.close();
    throw e;
  }
}
