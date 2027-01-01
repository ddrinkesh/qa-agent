// Storefront password login + preview theme session. Writes Playwright storageState to
// .qa-state/auth/<store>.json (gitignored, never copied into results or reports).
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { secret, storefrontUrl, baseUrl } from './config.js';
import { authStatePath } from './state.js';
import { blockWrites } from './write-block.js';
import { isRefusal } from './store-fetch.js';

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
    const refusedBy = (r) => !!r && isRefusal(r.status(), r.headers()['cf-mitigated']);
    let res = await page.goto(storefrontUrl(cfg, '/'), { waitUntil: 'domcontentloaded' });
    for (const wait of [2000, 5000]) {
      if (!refusedBy(res)) break;
      await page.waitForTimeout(wait);
      res = await page.goto(storefrontUrl(cfg, '/'), { waitUntil: 'domcontentloaded' });
    }
    const onPassword = () => /^\/password/.test(new URL(page.url()).pathname);
    const isProtected = onPassword() || (await page.locator('form[action*="/password"] input[type="password"]').count()) > 0;

    if (isProtected) {
      const pw = password ?? secret(cfg, 'password');
      if (!pw) throw new Error(`Storefront is password protected but ${cfg.password_env || 'password_env'} is not set in .env`);
      if (!onPassword()) await page.goto('/password', { waitUntil: 'domcontentloaded' });
      // Wait for the answer to this form post, redirects included. A general "wait for navigation" also
      // ends when a script of the page calls history.replaceState; the next goto then cancels the post.
      const answered = page.waitForResponse((r) => {
        let first = r.request();
        while (first.redirectedFrom()) first = first.redirectedFrom();
        return first.isNavigationRequest() && first.method() === 'POST' && /\/password\/?$/.test(new URL(first.url()).pathname) && !(r.status() >= 300 && r.status() < 400);
      });
      // Dawn keeps the form in a closed pop-up. Typing (fill) does nothing there and an empty password
      // would be sent, so the value is set on the field itself.
      const send = page.locator('form[action*="/password"] input[type="password"]').first().evaluate((input, value) => {
        input.value = value;
        HTMLFormElement.prototype.submit.call(input.form);
      }, pw);
      const [answer] = await Promise.all([answered, send]);
      await Promise.race([answer.finished(), page.waitForTimeout(10_000)]); // the page has changed by then
      if (answer.status() === 429) throw new Error('Shopify refuses more password tries for now (HTTP 429). Wait a few minutes.');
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
    return { protected: isProtected, refused: refusedBy(res), home_status: res?.status(), store_hosts, store_origin, context, browser, statePath };
  } catch (e) {
    await browser.close();
    throw e;
  }
}
