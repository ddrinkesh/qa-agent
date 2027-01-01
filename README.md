<div align="center">

<img src="bin/qa-icon.svg" width="96" alt="Narad logo">

# Narad

### *Teeno lok ki khabar.* Desktop, tablet, mobile.

**The in-house Shopify store checkup agent of Dynamic Dreamz.**<br>
Narad visits a store like a shopper on a phone, a tablet and a big screen, finds what is broken, slow or off-design, fixes it, and hands you before-and-after PDF reports.

![Runs on](https://img.shields.io/badge/runs%20on-your%20own%20PC-6E56F8?style=for-the-badge)
![Node](https://img.shields.io/badge/node-20%2B-14B3A3?style=for-the-badge)
![Live theme](https://img.shields.io/badge/live%20theme-never%20touched-FF6B4A?style=for-the-badge)

[Install](#-install-once-10-minutes) · [First start](#-first-start) · [Run a checkup](#-run-a-checkup) · [What you get](#-what-you-get) · [Help](#-something-red-quick-fixes) · [FAQ](#-faq)

<br>

<img src="assets/readme/01-welcome.png" alt="Narad welcome screen asking for your name" width="900">

</div>

---

## ✨ What Narad does

<table>
<tr>
<td width="25%" align="center"><h3>🔗</h3><b>1. Give two links</b><br><sub>The store address and its GitHub theme code.</sub></td>
<td width="25%" align="center"><h3>🕵️</h3><b>2. Narad checks</b><br><sub>Pages, buttons, cart, speed, design, accessibility, SEO, code and security.</sub></td>
<td width="25%" align="center"><h3>✅</h3><b>3. You pick fixes</b><br><sub>Every problem comes with a screenshot or code excerpt.</sub></td>
<td width="25%" align="center"><h3>📄</h3><b>4. Get reports</b><br><sub>PDF 1 (bugs) and PDF 2 (after fixes), plus a GitHub pull request.</sub></td>
</tr>
</table>

| 🛒 Works properly | 🎨 Looks right | 😊 Easy to use | ♿ Works for everyone |
|:---:|:---:|:---:|:---:|
| **🔎 Found on Google** | **⚡ Loads fast** | **🧰 Code health** | **🔒 Safety** |

> [!NOTE]
> Narad runs **on your own computer only** (`http://localhost:4317/`). Each team member installs their own copy. Nobody else on the network can open your Narad.

---

## 🧰 Before you start

Tick these off once. Narad's **Setup check** button shows the same list in green and red later.

| | What | Why Narad needs it | How to get it |
|:---:|---|---|---|
| ☐ | **Linux PC** | The `qa` command and desktop icon are made for Linux | macOS works with `npm run dashboard -- --open` · Windows: no launcher yet |
| ☐ | **Node.js 20+** | Runs Narad | [nodejs.org](https://nodejs.org) or `nvm install 20` |
| ☐ | **Git** + your name | Downloads theme code, commits fixes | `git config --global user.name "Your Name"` |
| ☐ | **GitHub access** | Read the client theme repos, push fix branches | SSH key on GitHub (`ssh -T git@github.com` says *Hi*) |
| ☐ | **Shopify CLI** | Makes a private preview theme to test on | `npm install -g @shopify/cli` |
| ☐ | **Store access** | Staff or collaborator account on each client store | Ask the project manager |
| ☐ | **Claude Code**, logged in | AI review, triage and fixes | `claude auth login` |
| ☐ | *GitHub CLI* (optional) | Opens pull requests for you | `gh auth login` |
| ☐ | *Figma* (optional) | Pixel-perfect design check | In Claude Code: `/mcp` → authenticate `plugin:figma:figma` |

---

## 🚀 Install (once, ~10 minutes)

> [!IMPORTANT]
> Run these in order. Step 2 must finish before step 3: the installer needs the downloaded packages.

**1. Download Narad**

```bash
git clone git@github.com:ddrinkesh/qa-agent.git
cd qa-agent
```

**2. Install packages and the test browser**

```bash
npm install
npx playwright install chromium
```

**3. Add the `qa` command and the desktop icon**

```bash
npm run install-launcher
```

You get:
- the command `qa` in `~/.local/bin`
- a **Narad** icon on your desktop and in the app menu

> [!TIP]
> Does the icon show a warning? Right-click it and choose **Allow Launching**.<br>
> Does the terminal say `qa: command not found`? Log out and in again, so `~/.local/bin` is on your `PATH`.

**4. Log in to the tools, once per PC**

```bash
claude auth login                                     # Claude Code
shopify theme list --store <shop>.myshopify.com       # once per client store
```

---

## 👋 First start

Double-click the **Narad** icon, or type:

```bash
qa
```

A terminal window opens and the dashboard opens in your browser at **http://localhost:4317/**.

> [!WARNING]
> Keep that terminal window open while you work. Closing it (or pressing `Ctrl+C`) stops Narad and any running checkup.

The first time, Narad asks your name. It is saved **only on this computer** and is written on the checkups you start and the fixes you approve.

<table>
<tr>
<td width="50%"><img src="assets/readme/02-home.png" alt="Home screen with greeting and Start a new checkup button"><br><sub><b>Home.</b> Your greeting, the readiness light and your recent checkups.</sub></td>
<td width="50%"><img src="assets/readme/05-change-name.png" alt="Change your name dialog"><br><sub><b>Change your name.</b> Click the 👤 name button at the top right, any time.</sub></td>
</tr>
</table>

---

## 🩺 Run a checkup

```mermaid
flowchart LR
    A([✨ Start a new checkup]) --> B[🏪 Store link]
    B --> C[💻 GitHub theme link]
    C --> D[🎨 Design links<br/>optional]
    D --> E[🕵️ Narad checks<br/>phone · tablet · big screen]
    E --> F[📄 PDF 1<br/>bug report]
    F --> G{✅ You pick fixes}
    G -->|Fix selected| H[🛠️ Narad fixes<br/>and re-tests]
    G -->|Finish without fixing| J([🏁 Done])
    H --> I[📄 PDF 2<br/>final report]
    I --> J
    J -.->|you confirm| K[🚀 Send fixes to GitHub<br/>pull request]
```

<img src="assets/readme/03-wizard-store.png" alt="Step 1 of the checkup wizard: which store should I check?" width="760">

| Step | What you do | Tip |
|:---:|---|---|
| **1 · Store** | Paste the store address | The `.myshopify.com` link, the admin link or the public domain all work |
| **2 · Code** | Paste the theme's GitHub link | Not sure? Ask the developer: *"What's the GitHub link for this store's theme?"* |
| **3 · Design** | Choose **No, just check the store** or **Yes, compare with a design** | Figma links need `node-id` (right-click a frame → *Copy link to selection*) |
| **4 · Go** | Pick what to check and on which screens, then start | Defaults are fine. *More options* has branch, checks and screen sizes |

Then sit back. The progress screen tells the story while Narad works. **Narad stops only once**, to ask which fixes you want:

| Label | Meaning | Ticked by default? |
|---|---|:---:|
| ✨ **Easy fix** | Small, safe change (alt text, image sizes, `rel="noopener"`, …) | ✅ |
| 🔍 **Careful fix** | Layout, CSS or JS change. Click **Preview change** to see the exact diff first | ☐ |
| **Can't fix in code** | Store content, an app, or Shopify itself. Reported only | — |

Click **Fix selected** (or **Finish without fixing**). The rest is automatic.

> [!TIP]
> The logo and the **Home** tab always go to the home screen; the **Current checkup** tab goes back to the open checkup, which keeps running. Narad does one checkup at a time.
>
> Recent checkups on the home screen have a **Run again** button. Use it to re-test a store after a theme change.

---

## 📦 What you get

| | Where |
|---|---|
| 📄 **PDF 1 · Bug report** — every issue with severity, screenshot or code, and a suggested fix | `reports/<store>/<date>-<theme>-…-1-bug-report.pdf` |
| 📄 **PDF 2 · Final report** — scores before → after, each fix and its result | `reports/<store>/…-2-final-report.pdf` |
| 🌿 **Fix branch** — one commit per fix, in a fresh copy of the theme | `work/<store>/clone-<stamp>/` on branch `qa-fix/<store>-<stamp>` |
| 🚀 **Pull request** — only when you click **Send fixes to GitHub** and confirm | On the theme's GitHub repo |

Both PDFs open straight from the **Done** screen.

---

## 🛡️ Narad's promises

| Narad **never** … | Because |
|---|---|
| 🚫 changes or publishes the **live theme** | It tests on a private development theme. A guard stops the run if that theme is live. |
| 🚫 places orders, pays, or sends real forms on a live store | Checkout, contact and account requests are blocked. |
| 🚫 shows up in the client's analytics | Analytics beacons (Shopify, GA, Meta, Klaviyo, …) are blocked. |
| 🚫 edits products, pages, menus, apps or store settings | Content issues are reported, not changed. |
| 🚫 deletes theme files or edits `settings_data.json` | Such changes are reverted automatically. |
| 🚫 merges, or pushes anything without you | The only push is **Send fixes to GitHub**, after your confirm. It pushes only the `qa-fix/...` branch. |
| 🚫 puts passwords or tokens in reports | Secrets are masked in every log, report and PDF. |

---

## 🚦 Something red? Quick fixes

Click **Setup check** (top right) any time.

| Narad says | Do this |
|---|---|
| **Claude Code: not logged in** | `claude auth login` |
| **Shopify CLI: not found** | `npm install -g @shopify/cli` |
| *"I'm not logged in to `<store>` yet."* | `shopify theme list --store <shop>.myshopify.com`, log in with your staff account, then **Try again** |
| *"I couldn't open the theme code."* | Open the GitHub link in your browser. Your GitHub account needs access to that repo. |
| **Git: no user.name** | `git config --global user.name "Your Name"` |
| **Test browser (Chromium): missing** | `npx playwright install chromium` |
| **Figma: not connected** | Open Claude Code, run `/mcp`, authenticate `plugin:figma:figma` |
| Terminal says *"Port 4317 is already in use"* | Narad is already running. Open http://localhost:4317/ |
| Page says *"I can't reach the dashboard."* | The Narad terminal was closed. Run `qa` again. |

<details>
<summary><b>🔐 Store has a storefront password</b></summary>

<br>

Narad asks for it. Right after the theme download it checks if the store has a password page, and shows a password box if it does not know the password or the saved one stopped working. Get the password from the project manager in private (Shopify admin → Online Store → Preferences → Password protection).

Narad tries the password on the store first. Only a working one is saved, in the local `.env` file of this PC (never in git, logs or reports), so you type it once per store on each PC. The checkup then continues where it stopped.

For runs from the terminal (`npm run qa`), add it by hand:

1. Find the store's config in `stores/<store>.yml` and the variable name in `password_env`.
2. Add that variable to `.env` in the `qa-agent` folder.
3. Check it: `npm run validate-config` shows which secrets are set (never their values).

</details>

---

## 🔄 Update Narad

```bash
cd qa-agent
git pull
npm install
```

Then close the Narad terminal and run `qa` again.

<details>
<summary><b>🧹 Uninstall</b></summary>

<br>

```bash
rm ~/.local/bin/qa
rm ~/.local/share/applications/shopify-qa.desktop ~/Desktop/shopify-qa.desktop
```

Then delete the `qa-agent` folder. Your reports are in `qa-agent/reports/`: copy them first if you need them.

</details>

---

## 🧑‍💻 For developers

<details>
<summary><b>Run from Claude Code (<code>/qa</code> skill)</b></summary>

<br>

Open Claude Code in the `qa-agent` folder:

```
/qa store=<store> scope=all
/qa store=<store> scope=a11y,speed fix=safe
```

</details>

<details>
<summary><b>Run the engine only (no AI)</b></summary>

<br>

```bash
npm run qa -- --store <store> --scope all --devices mobile,desktop
```

Output: `results/<store>/<run>/report.md`, `report.json`, `screenshots/`, `playwright-report/`.

Scopes: `functional, design, ux, a11y, seo, speed, code, security`.

</details>

<details>
<summary><b>Add a new store config</b></summary>

<br>

```bash
cp stores/_example.yml stores/<store>.yml
npm run validate-config
```

The dashboard can also create the config from the store link.

</details>

<details>
<summary><b>Self-tests</b></summary>

<br>

```bash
npm run selftest        # unit tests
npm run selftest:e2e    # mock store with planted bugs
```

</details>

Full technical reference: access modes, every command, how the safety rules are enforced, checklist coverage → [`.claude/README.md`](.claude/README.md).<br>
Agent rules → [`.claude/CLAUDE.md`](.claude/CLAUDE.md) · What gets tested → [`.claude/QA-CHECKLIST.md`](.claude/QA-CHECKLIST.md)

---

## ❓ FAQ

<details>
<summary><b>Does Narad change the client's live store?</b></summary>
<br>
No. It uploads the theme code to your own private development theme and tests that. Shoppers never see it. The live theme is never touched.
</details>

<details>
<summary><b>Can two people use Narad at the same time?</b></summary>
<br>
Yes, each on their own PC. One Narad runs one checkup at a time.
</details>

<details>
<summary><b>How long does a checkup take?</b></summary>
<br>
It depends on the store and the checks picked. The first preview upload can take a few minutes. The progress screen shows each step live.
</details>

<details>
<summary><b>Where are my reports?</b></summary>
<br>
In <code>qa-agent/reports/&lt;store&gt;/</code>, and on the Done screen of each checkup.
</details>

<details>
<summary><b>Why does Narad ask my name? Is there a password?</b></summary>
<br>
No password: only your own computer can open Narad. The name is only a label for the checkups you start and the fixes you approve. Change it with the 👤 button.
</details>

---

<div align="center">

<img src="assets/dynamic-dreamz-logo.svg" height="28" alt="Dynamic Dreamz">

<sub>Narad is the in-house store checkup agent of <b>Dynamic Dreamz</b> · Shopify Platinum Partner<br>✦ Dreamt up by Rinkesh Patel</sub>

</div>
