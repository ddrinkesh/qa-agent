#!/usr/bin/env node
// Installs the `qa` command and a "Narad" desktop icon on Linux, macOS and Windows.
//   npm run install-launcher
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT } from './lib/config.js';
import { IS_MAC, IS_WIN, powershell } from './lib/platform.js';

const home = os.homedir();
if (IS_WIN) installWindows();
else installUnix();

function installUnix() {
  const launcher = path.join(ROOT, 'bin', 'qa');
  const binDir = path.join(home, '.local', 'bin');
  const link = path.join(binDir, 'qa');
  fs.chmodSync(launcher, 0o755); // a ZIP download loses this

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
  if (!String(process.env.PATH).split(':').includes(binDir)) {
    console.log(`Note: ${binDir} is not on your PATH yet. ${IS_MAC ? `Run this once, then open a new terminal:\n  echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zprofile` : 'Log out and in again, or add it to ~/.profile.'}`);
  }
  if (IS_MAC) macIcon(launcher);
  else if (process.platform === 'linux') linuxIcon(launcher);
}

function macIcon(launcher) {
  const file = path.join(home, 'Desktop', 'Narad.command');
  try {
    fs.writeFileSync(file, `#!/bin/bash\nexec '${launcher.replaceAll("'", "'\\''")}'\n`, { mode: 0o755 });
    console.log(`Desktop icon: ${file}`);
  } catch (e) {
    console.log(`No desktop icon (${e.code}): start Narad with the qa command.`); // macOS can refuse access to the Desktop
  }
}

function linuxIcon(launcher) {
  const icon = path.join(ROOT, 'bin', 'qa-icon.svg');
  const desktop = `[Desktop Entry]
Type=Application
Name=Narad
Comment=Teeno lok ki khabar. Desktop, tablet, mobile. Checks a Shopify theme, fixes bugs, writes PDF reports
Exec="${launcher}"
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

function installWindows() {
  const launcher = path.join(ROOT, 'bin', 'qa.cmd');
  // This folder is on every user's PATH since Windows 10, and needs no administrator.
  const binDir = path.join(process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Microsoft', 'WindowsApps');
  const file = path.join(binDir, 'qa.cmd');
  const mark = 'rem Narad launcher';
  if (fs.existsSync(file) && !fs.readFileSync(file, 'utf8').includes(mark)) console.log(`Skipped ${file}: a file with that name already exists.`);
  else {
    fs.mkdirSync(binDir, { recursive: true });
    fs.writeFileSync(file, `@echo off\r\n${mark}\r\nchcp 65001 >nul\r\ncall "${launcher.replaceAll('%', '%%')}" %*\r\n`);
    console.log(`Command:      qa  (${file})`);
    if (!String(process.env.PATH).toLowerCase().split(';').some((d) => d.replace(/\\$/, '') === binDir.toLowerCase())) console.log(`Note: ${binDir} is not on your PATH. Add it, or use the desktop icon.`);
  }
  // Paths go in as environment variables, so no character in them is read as PowerShell.
  const made = powershell(
    `$ErrorActionPreference = 'Stop'; [Console]::OutputEncoding = [Text.Encoding]::UTF8; $sh = New-Object -ComObject WScript.Shell
foreach ($d in 'Desktop', 'Programs') { $f = Join-Path ([Environment]::GetFolderPath($d)) 'Narad.lnk'; $s = $sh.CreateShortcut($f); $s.TargetPath = $env:NARAD_CMD; $s.WorkingDirectory = $env:NARAD_ROOT; $s.IconLocation = $env:NARAD_ICON; $s.Description = 'Checks a Shopify theme, fixes bugs, writes PDF reports'; $s.Save(); $f }`,
    { NARAD_CMD: launcher, NARAD_ROOT: ROOT, NARAD_ICON: path.join(ROOT, 'bin', 'qa-icon.ico') },
  );
  const files = made.split(/\r?\n/).filter(Boolean);
  if (files.length === 2) console.log(`Desktop icon: ${files[0]}\nStart menu:   ${files[1]}`);
  else console.log('The desktop icon could not be made: start Narad with the qa command.');
}
