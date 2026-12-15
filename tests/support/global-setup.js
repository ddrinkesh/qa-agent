// Runs once before the tests: storefront password login, preview theme session,
// URL discovery. Writes urls.json into the run directory.
import fs from 'node:fs';
import path from 'node:path';
import { loadStore } from '../../scripts/lib/config.js';
import { writeJson } from '../../scripts/lib/state.js';
import { login } from '../../scripts/lib/storefront-auth.js';
import { discover } from '../../scripts/discover.js';

export default async function globalSetup() {
  const cfg = loadStore(process.env.QA_STORE, { scopes: ['functional'] });
  const runDir = process.env.QA_RUN_DIR;
  const themeId = process.env.QA_THEME_ID || (cfg.preview_theme_id ? String(cfg.preview_theme_id) : '');
  cfg.preview_theme_id = themeId;
  fs.mkdirSync(path.join(runDir, 'raw', 'findings'), { recursive: true });

  const session = await login(cfg);
  try {
    const urlsFile = path.join(runDir, 'urls.json');
    if (!fs.existsSync(urlsFile)) {
      const get = async (p) => {
        const r = await session.context.request.get(p, { maxRedirects: 3, timeout: 30_000 });
        return { status: r.status(), text: await r.text() };
      };
      const found = await discover(cfg, get);
      writeJson(urlsFile, { ...found, theme_id: themeId, protected: session.protected, home_status: session.home_status });
    }
  } finally {
    await session.browser.close();
  }
}
