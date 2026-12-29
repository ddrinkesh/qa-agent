// Runs once before the tests: storefront password login, preview theme session,
// URL discovery. Writes urls.json into the run directory.
import fs from 'node:fs';
import path from 'node:path';
import { loadStore } from '../../scripts/lib/config.js';
import { writeJson } from '../../scripts/lib/state.js';
import { login } from '../../scripts/lib/storefront-auth.js';
import { discoveryGet } from '../../scripts/lib/store-fetch.js';
import { discover } from '../../scripts/discover.js';

export default async function globalSetup() {
  const cfg = loadStore(process.env.QA_STORE, { scopes: ['functional'] });
  const runDir = process.env.QA_RUN_DIR;
  const themeId = process.env.QA_THEME_ID || (cfg.preview_theme_id ? String(cfg.preview_theme_id) : '');
  cfg.preview_theme_id = themeId;
  fs.mkdirSync(path.join(runDir, 'raw', 'findings'), { recursive: true });

  // A resumed run asks the store again: forget refusals from before the interruption.
  for (const f of ['refused-pages.txt', 'not-tested.jsonl']) fs.rmSync(path.join(runDir, 'raw', f), { force: true });

  const session = await login(cfg, { runDir });
  try {
    const urlsFile = path.join(runDir, 'urls.json');
    if (!fs.existsSync(urlsFile)) {
      const found = await discover(cfg, discoveryGet(session));
      writeJson(urlsFile, { ...found, theme_id: themeId, protected: session.protected, home_status: session.home_status });
    }
    // Always refreshed, also when urls.json came from an earlier step: the safety net needs it.
    writeJson(urlsFile, { ...JSON.parse(fs.readFileSync(urlsFile, 'utf8')), store_hosts: session.store_hosts, store_origin: session.store_origin });
  } finally {
    await session.browser.close();
  }
}
