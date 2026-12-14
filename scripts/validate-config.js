#!/usr/bin/env node
// Validate one or all store configs and report which secrets are set (never their values).
//   node scripts/validate-config.js [--store <store>]
import { parseArgs } from './lib/args.js';
import { loadStore, listStores, secret, SCOPES } from './lib/config.js';

const args = parseArgs();
const stores = args.store ? [args.store] : listStores();
let bad = 0;
for (const s of stores) {
  try {
    const cfg = loadStore(s, { scopes: SCOPES });
    const tok = cfg.token_env ? (secret(cfg, 'token') ? 'set' : 'NOT SET') : 'n/a';
    const pw = cfg.password_env ? (secret(cfg, 'password') ? 'set' : 'NOT SET') : 'n/a';
    console.log(`✓ ${s}: ${cfg.domain} theme ${cfg.preview_theme_id} (${cfg.theme_type}, ${cfg.checkout_mode}) · token ${tok} · password ${pw}`);
    for (const w of cfg._warnings) console.log(`    warning: ${w}`);
  } catch (e) {
    try {
      loadStore(s, { scopes: ['code', 'security'] });
      console.log(`~ ${s}: ready for code + security checks only. For browser checks fix:\n    ${e.validation.errors.join('\n    ')}`);
    } catch {
      bad++;
      console.log(`✗ ${s}: ${e.message}`);
    }
  }
}
process.exit(bad ? 1 : 0);
