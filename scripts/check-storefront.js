#!/usr/bin/env node
// Read-only check of which theme the storefront renders (storefront mode guard).
//   node scripts/check-storefront.js --store <store>
// Exit: 0 ok (prints target preview|live) · 2 live theme without audit_live · 3 wrong theme rendered · 1 cannot verify
import { parseArgs, die } from './lib/args.js';
import { loadStore } from './lib/config.js';
import { checkStorefront } from './lib/storefront-guard.js';

const args = parseArgs();
if (!args.store) die('Usage: node scripts/check-storefront.js --store <store>');
const cfg = loadStore(args.store, { scopes: ['functional'] });
const r = await checkStorefront(cfg);
(r.ok ? console.log : console.error)(r.message);
if (r.ok) console.log(`target=${r.target}`);
process.exit(r.code);
