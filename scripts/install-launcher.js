#!/usr/bin/env node
// Installs the `qa` command (~/.local/bin/qa) and a "Shopify QA" desktop icon (Linux).
//   npm run install-launcher            office network mode (HTTPS + logins)
//   npm run install-launcher -- --local this PC only
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT } from './lib/config.js';
import { parseArgs } from './lib/args.js';

const args = parseArgs();
const home = os.homedir();
const launcher = path.join(ROOT, 'bin', 'qa');
const binDir = path.join(home, '.local', 'bin');
const link = path.join(binDir, 'qa');

fs.mkdirSync(binDir, { recursive: true });
let linked = false;
try {
  const cur = fs.readlinkSync(link);
  linked = cur === launcher;
  if (!linked) console.log(`Skipped ${link}: it already points to ${cur}. Remove it first if you want this one.`);
} catch (e) {
  if (e.code === 'ENOENT') {
    fs.symlinkSync(launcher, link);
    linked = true;
  } else console.log(`Skipped ${link}: a file with that name already exists.`);
}
if (linked) console.log(`Command:      qa  (${link})`);
if (!String(process.env.PATH).split(':').includes(binDir)) console.log(`Note: ${binDir} is not on your PATH yet. Log out and in again, or add it to ~/.profile.`);

if (process.platform === 'linux') {
  const icon = path.join(ROOT, 'bin', 'qa-icon.svg');
  const desktop = `[Desktop Entry]
Type=Application
Name=Narad
Comment=Teeno lok ki khabar. Desktop, tablet, mobile. Checks a Shopify theme, fixes bugs, writes PDF reports
Exec=${launcher}${args.local ? ' --local' : ''}
Icon=${icon}
Terminal=true
Categories=Development;
`;
  const apps = path.join(home, '.local', 'share', 'applications');
  fs.mkdirSync(apps, { recursive: true });
  const appFile = path.join(apps, 'shopify-qa.desktop');
  fs.writeFileSync(appFile, desktop, { mode: 0o755 });
  console.log(`App menu:     Narad (${appFile})`);
  let deskDir = path.join(home, 'Desktop');
  try {
    deskDir = execFileSync('xdg-user-dir', ['DESKTOP'], { encoding: 'utf8' }).trim() || deskDir;
  } catch {
    /* default */
  }
  if (fs.existsSync(deskDir)) {
    const deskFile = path.join(deskDir, 'shopify-qa.desktop');
    fs.writeFileSync(deskFile, desktop, { mode: 0o755 });
    try {
      execFileSync('gio', ['set', deskFile, 'metadata::trusted', 'true'], { stdio: 'ignore' });
    } catch {
      /* not GNOME: right-click the icon and choose "Allow Launching" */
    }
    console.log(`Desktop icon: ${deskFile}  (if it shows a warning, right-click it and choose "Allow Launching")`);
  }
}
