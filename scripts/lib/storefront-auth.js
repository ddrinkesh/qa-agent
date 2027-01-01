// Storefront password login + preview theme session. Writes Playwright storageState to
// .qa-state/auth/<store>.json (gitignored, never copied into results or reports).
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { secret, storefrontUrl, baseUrl } from './config.js';
import { authStatePath } from './state.js';
import { blockWrites } from './write-block.js';

/** The store needs a password that is missing or wrong. \S+: redact() masks the word itself when it is the password. */
export const LOCKED = /Storefront (is )?\S+ (protected|rejected)/i;

/**
 * runDir (optional): where blocked and allowed page writes are logged.
 * password: try this one instead of the saved one. save: false only tries, the saved login stays.
 */
export async function login(cfg, { runDir, password, save = true } = {}) {
  const statePath = authStatePath(cfg.slug);
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ baseURL: baseUrl(cfg), serviceWorkers: 'block' });
    // No analytics and no writes except the storefront password (also covers guard and discovery).
    await blockWrites(context, cfg, { runDir, source: 'login' });
    const page = await context.newPage();
    const res = await page.goto(storefrontUrl(cfg, '/'), { waitUntil: 'domcontentloaded' });
    const onPassword = () => /^\/password/.test(new URL(page.url()).pathname);
    const isProtected = onPassword() || (await page.locator('form[action*="/password"] input[type="password"]').count()) > 0;

    if (isProtected) {
      const pw = password ?? secret(cfg, 'password');
      if (!pw) throw new Error(`Storefront is password protected but ${cfg.password_env || 'password_env'} is not set in .env`);
      if (!onPassword()) await page.goto('/password', { waitUntil: 'domcontentloaded' });
      // Dawn hides the form inside a modal; fill and submit directly.
      await page.locator('input[type="password"][name="password"]').first().fill(pw, { force: true });
      // Wait for the navigation itself: waitForLoadState returns at once here (this page is already
      // loaded), and the next goto would then cancel the form post on a slow answer.
      const [answer] = await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), page.locator('form[action*="/password"]').first().evaluate((f) => f.submit())]);
      if (answer?.status() === 429) throw new Error('Shopify refuses more password tries for now (HTTP 429). Wait a few minutes.');
      await page.goto(storefrontUrl(cfg, '/'), { waitUntil: 'domcontentloaded' });
      if (onPassword()) throw new Error('Storefront password rejected (still on /password). Check the env value.');
    }
    // Drop cart cookies: every test must get its own cart. A shared `cart` cookie makes
    // parallel tests add to / clear the same cart and produces false failures.
    const state = await context.storageState();
    state.cookies = state.cookies.filter((c) => !/^cart($|_)/.test(c.name));
    // Write then rename: a parallel run never reads a half-written file.
    if (save) {
      const tmp = `${statePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(state));
      fs.renameSync(tmp, statePath);
    }
    // The host the store really renders on (often a public domain the config does not name).
    const { hostname, origin: store_origin } = new URL(page.url());
    const store_hosts = [hostname].filter(Boolean);
    return { protected: isProtected, home_status: res?.status(), store_hosts, store_origin, context, browser, statePath };
  } catch (e) {
    await browser.close();
    throw e;
  }
}
