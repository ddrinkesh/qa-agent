<div align="center">

<img src="bin/qa-icon.svg" width="96" alt="Narad logo">

# Narad

### *Teeno lok ki khabar.* Desktop, tablet, mobile.

**The in-house Shopify store checkup agent of Dynamic Dreamz.**<br>
Narad visits a store like a shopper on a phone, a tablet and a big screen, finds what is broken, slow or off-design, fixes it if you want, and hands you PDF reports.

![Runs on](https://img.shields.io/badge/runs%20on-your%20own%20PC-23459F?style=for-the-badge)
![Node](https://img.shields.io/badge/node-20%2B-1A3580?style=for-the-badge)
![Live theme](https://img.shields.io/badge/live%20theme-never%20changed-10245C?style=for-the-badge)

[Quick start](#-quick-start) · [Install](#-install-once-10-minutes) · [Start and stop](#-start-and-stop) · [Run a checkup](#-run-a-checkup) · [Special requests](#-special-requests) · [What you get](#-what-you-get) · [Help](#-something-red-quick-fixes) · [FAQ](#-faq)

<br>

<img src="assets/readme/02-home.png" alt="Narad home screen: a line drawing of the Narad robot with eight numbered parts, one for each kind of check" width="900">

</div>

---

## ✨ What Narad does

<table>
<tr>
<td width="25%" align="center"><h3>🔗</h3><b>1. Give the store link</b><br><sub>Add the theme's GitHub link if you want fixes.</sub></td>
<td width="25%" align="center"><h3>🕵️</h3><b>2. Narad checks</b><br><sub>Pages, buttons, cart, speed, design, and your own special requests.</sub></td>
<td width="25%" align="center"><h3>✅</h3><b>3. You pick the fixes</b><br><sub>Or take only the report.</sub></td>
<td width="25%" align="center"><h3>📄</h3><b>4. Get your reports</b><br><sub>As PDFs, ready to share. Fixes go to GitHub as a pull request.</sub></td>
</tr>
</table>

**Eight kinds of checks.** On the home screen, point at a number to see what is checked.

| | Check | What Narad looks at |
|:---:|---|---|
| **1** | **Works properly** | Menus, search, filters, options, cart, the way to checkout, pages that show errors |
| **2** | **Looks right** | Cut-off or overlapping text, phone pages that slide sideways, missing pictures, your design |
| **3** | **Easy to use** | Pop-ups that fill a phone, “Add to cart” too far down, dead ends |
| **4** | **Works for everyone** | Contrast, keyboard, names for pictures and icons, WCAG 2.2 AA where a tool can check it |
| **5** | **Found on Google** | Titles, descriptions, product data, broken links, sitemap |
| **6** | **Loads fast** | Google Lighthouse on the main pages |
| **7** | **Code health** | Shopify Theme Check, old Liquid, debug messages, files that grew too long |
| **8** | **Safety** | Keys in the code, unsafe output, scripts from other companies, libraries with known holes |

<img src="assets/readme/10-home-detail.png" alt="Home screen with the details of check 1, Works properly, open beside the drawing" width="760">

### Two ways to use it

| | 🔧 Check and fix | 📄 Report only |
|---|---|---|
| **For** | Stores whose theme code you can reach | A report to share, fixes made by hand, or no GitHub link |
| **You give** | Store link + GitHub link of the theme | Only the store link |
| **Narad tests** | A private copy of the theme that shoppers can't see | The live site, or the theme of a preview link you paste |
| **You get** | Bug report, fixes, final report, pull request | One report. Nothing is uploaded or changed |
| **Not checked** | — | Code health and the code part of Safety. On the live site also Add to cart, the cart and the way to checkout |

> [!NOTE]
> Narad runs **on your own computer only** (`http://localhost:4317/`). Each team member installs their own copy. Nobody else on the network can open your Narad.

---

## ⚡ Quick start

With Node.js 20+, Git and Claude Code installed, the same commands work on **Windows, macOS and Linux**:

```bash
git clone https://github.com/ddrinkesh/qa-agent.git
cd qa-agent
npm install
npx playwright install chromium
npm run install-launcher
claude auth login
```

Then double-click the **Narad** icon on your desktop. That is all you need for **Report only**. The next parts explain each step, and what **Check and fix** needs.

---

## 🧰 Before you start

Tick these off once. Later, the light at the top right of Narad (**Ready to check**, or **1 thing to set up**) opens the same list in green and red.

| | What | Why Narad needs it | How to get it |
|:---:|---|---|---|
| ☐ | **Linux, macOS or Windows 10/11** | Narad runs on all three | On Windows use [Git for Windows](https://git-scm.com/download/win) with Git Bash: the safety checks need it |
| ☐ | **Node.js 20+** | Runs Narad | [nodejs.org](https://nodejs.org) or `nvm install 20` |
| ☐ | **Claude Code**, logged in | AI review, special requests and fixes | `claude auth login` |
| ☐ | **Git** + your name | Downloads theme code, commits fixes | In Narad: the light at the top right → Git |
| ☐ | **GitHub login** ¹ | Reads the client theme repos, sends fix branches | In Narad: **Connections** → GitHub → **Connect**, or an SSH key on GitHub (`ssh -T git@github.com` says *Hi*) |
| ☐ | **Shopify CLI** ¹ | Makes the private preview theme to test on | In Narad: the light at the top right → **Install**. Then **Connections** → Shopify → **Connect** |
| ☐ | **Store access** ¹ | Staff or collaborator account on each client store | Ask the project manager |
| ☐ | *GitHub CLI* (optional) | Opens pull requests for you | Install `gh`, then `gh auth login` |
| ☐ | *Figma* (optional) | Pixel-by-pixel design check | In Narad: **Connections** at the top right → Figma → **Connect** |

¹ Only for **Check and fix**. **Report only** works without it.

---

## 🚀 Install (once, ~10 minutes)

> [!IMPORTANT]
> Run these in order. Step 2 must finish before step 3: the installer needs the downloaded packages.

**1. Download Narad**

```bash
git clone https://github.com/ddrinkesh/qa-agent.git     # with an SSH key: git@github.com:ddrinkesh/qa-agent.git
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
- the command `qa` (Linux and macOS: in `~/.local/bin` · Windows: in `%LOCALAPPDATA%\Microsoft\WindowsApps`)
- a **Narad** icon on your desktop, and in the app menu (Linux) or Start menu (Windows)

> [!TIP]
> Does the icon show a warning? Right-click it and choose **Allow Launching**.<br>
> Does the terminal say `qa: command not found`? Linux: log out and in again, so `~/.local/bin` is on your `PATH`. macOS: run the line that the installer printed. Windows: open a new terminal.<br>
> Moved the `qa-agent` folder? Run `npm run install-launcher` again.

**4. Log in to the tools, once per PC**

```bash
claude auth login                                     # Claude Code
shopify theme list --store <shop>.myshopify.com       # once per client store, for Check and fix
```

---

## 👋 Start and stop

| | 🪟 Windows | 🍎 macOS | 🐧 Linux |
|---|---|---|---|
| **Start with a click** | **Narad** on the desktop or in the Start menu | **Narad.command** on the desktop | **Narad** on the desktop or in the app menu |
| **Start from a terminal** | `qa` | `qa` | `qa` |
| **Stop** | Close the Narad window, or `Ctrl+C` in it | `Ctrl+C` in the Narad window | Close the Narad window, or `Ctrl+C` in it |

No icon and no `qa` command? This always works, from the `qa-agent` folder:

```bash
npm run dashboard -- --open
```

Started this way, Narad does not start again by itself after a crash. Your checkup is still saved: start Narad again and press **Continue**.

A terminal window opens and the dashboard opens in your browser at **http://localhost:4317/**.

> [!WARNING]
> Keep that terminal window open while you work. Closing it (or pressing `Ctrl+C`) stops Narad. A running checkup is then paused, not lost: start Narad again and press **Continue**.

The first time, Narad asks your name. It is saved **only on this computer** and is written on the checkups you start and the fixes you approve.

<table>
<tr>
<td width="50%"><img src="assets/readme/01-welcome.png" alt="Welcome screen that asks for your name"><br><sub><b>Welcome.</b> Type your name and press <b>Let’s begin</b>.</sub></td>
<td width="50%"><img src="assets/readme/05-change-name.png" alt="Change your name dialog"><br><sub><b>Change your name.</b> Click your name at the top right, any time.</sub></td>
</tr>
</table>

---

## 🩺 Run a checkup

```mermaid
flowchart TD
    A([Start a new checkup]) --> B[Store link]
    B --> C{Should I fix things too?}
    C -->|Check and fix| D[GitHub link of the theme]
    C -->|Report only| E
    D --> E[Design links and special requests<br/>both optional]
    E --> F[Narad checks the store<br/>phone, tablet, big screen]
    F -->|Report only| R([One PDF report])
    F -->|Check and fix| G[PDF 1: bug report]
    G --> H{You pick the fixes}
    H -->|Just the report| S([Done])
    H -->|Fix| I[Narad fixes and checks again]
    I --> J[PDF 2: final report]
    J -.->|you confirm| K([Pull request on GitHub])
```

Press **Start a new checkup** and answer five short questions:

| Step | What you do | Tip |
|:---:|---|---|
| **1 · Store** | Paste the store address | The `.myshopify.com` link, the admin link or the public domain all work. For **Report only** on a theme that isn't live yet, paste its preview link |
| **2 · Fixes** | Choose **Check and fix** and paste the theme's GitHub link, or choose **Report only** | Not sure about the link? Ask the developer: *"What's the GitHub link for this store's theme?"* |
| **3 · Design** | Choose **No, just check the store** or **Yes, compare with a design** | Figma, Claude or ChatGPT links, or **pictures** (PNG or JPG, one per page). Figma links need `node-id` (right-click a frame → *Copy link to selection*) |
| **4 · Requests** | Write what is special for this store, one request per line, or press **Skip** | *"Home page only"* limits the whole checkup to that page. See [Special requests](#-special-requests) |
| **5 · Go** | Pick what to check, on which pages and on which screens, then **Start the checkup** | Defaults are fine: the whole store. *Developer options* has the branch, saved store settings and the AI double-check |

<table>
<tr>
<td width="50%"><img src="assets/readme/03-wizard-store.png" alt="Step 1: Which store should I check?"><br><sub><b>Step 1.</b> Each answer puts a part of Narad together.</sub></td>
<td width="50%"><img src="assets/readme/04-wizard-fixes.png" alt="Step 2: Should I fix things too? Check and fix, or Report only"><br><sub><b>Step 2.</b> Check and fix, or only the report.</sub></td>
</tr>
</table>

Then sit back. The progress screen shows each page, test and finding while Narad works. You can close the browser page and come back.

<img src="assets/readme/07-running.png" alt="Progress screen: test 64 of 120, the pages of the store in a row, and what was found so far" width="760">

### Pick the fixes

In **Check and fix**, Narad stops once and asks which fixes you want:

| Label | Meaning | Already on? |
|---|---|:---:|
| 🔧 **Easy fix** | Small, safe change (alt text, image sizes, `rel="noopener"`, …) | ✅ |
| 🔍 **Careful fix** | Layout, CSS or JS change. Press **Show me the change** to see it first | ☐ |
| 🚫 **Can't fix in code** | Store content, an app, or Shopify itself. Only in the report | — |

Anything Narad is not sure about is marked **Please check**. Switch on what you want and press **Fix**, or press **Just the report, no fixes**. The rest is automatic.

<img src="assets/readme/08-review.png" alt="Review screen: your requests with their answers, and a list of problems with a Fix it switch each" width="760">

> [!TIP]
> Narad does one checkup at a time. The logo and the **Home** tab go home; the **Current checkup** tab goes back to the open checkup, which keeps running.
>
> **Check again** in *Recent checkups* tests a store again after a theme change.

### If something interrupts it

Progress is saved all the time. Finished steps are kept.

- **Narad crashed:** it starts again and continues by itself.
- **You closed Narad, stopped the checkup or restarted the PC:** start Narad and press **Continue** under *Recent checkups*.

---

## 🎯 Special requests

Every client has something special: a discount, a size chart, a bundle. Write it in your own words in step 4, and the AI tests it itself in a real browser.

<img src="assets/readme/06-wizard-requests.png" alt="Step 4: Anything special I should test? Two requests are typed in, one per line" width="760">

| Write | Instead of | Why |
|---|---|---|
| *Buy 2 shirts: the 10% discount shows in the cart* | *Check the discount* | Narad must know what should happen |
| *On the phone, the menu closes when I tap outside it* | *Menu is fine?* | Name the place and the screen |

| Answer | Meaning |
|---|---|
| ✅ **Works** | Tested, with the steps and usually a screenshot |
| ⚠️ **Problem** | It also becomes a normal issue that you can switch on for a fix. After the fix, Narad tests the request again |
| ❔ **Not checked** | With the reason, or a question for you |

- Only some pages? Write **Home page only**, or pick the pages on the last step. Narad then opens only those pages, which is much faster.
- Up to 20 requests in one checkup. Narad remembers them for the next checkup of that store on your PC.
- Narad never places orders, sends forms or logs in as a customer. On the live site it also puts nothing in the cart.
- Each request takes extra time and Claude usage.

> [!CAUTION]
> Don't write passwords in requests. They are saved on your PC and shown in the report.

---

## 📦 What you get

| | Where |
|---|---|
| 📄 **PDF 1 · Bug report**: every issue with severity, screenshot or code, and a suggested fix | `reports/<store>/<date>-<theme>-…-1-bug-report.pdf` |
| 📄 **PDF 2 · Final report**: scores before → after, each fix and its result | `reports/<store>/<date>-<theme>-…-2-final-report.pdf` |
| 📄 **Report only**: the one report | `reports/<store>/<date>-<theme>-…-report.pdf` |
| 🌿 **Fix branch**: one commit per fix, in a fresh copy of the theme | `work/<store>/clone-<stamp>/` on branch `qa-fix/<store>-<stamp>` |
| 🚀 **Pull request**: only when you press **Send to GitHub** and confirm | On the theme's GitHub repo |

Your special requests have their own part in every PDF. All reports open straight from the last screen:

<img src="assets/readme/09-done.png" alt="Last screen: both reports, Send to GitHub, scores before and after, what was fixed, and the answers to your requests" width="760">

---

## 🛡️ Narad's promises

| Narad **never** … | Because |
|---|---|
| 🚫 changes or publishes the **live theme** | Fixes are tested on a private development theme. A guard stops the run if that theme is live. **Report only** just looks. |
| 🚫 places orders, pays, or sends real forms on a live store | Checkout, contact and account requests are blocked. |
| 🚫 shows up in the client's analytics | Analytics beacons (Shopify, GA, Meta, Klaviyo, …) are blocked. |
| 🚫 edits products, pages, menus, apps or store settings | Content issues are reported, not changed. |
| 🚫 deletes theme files or edits `settings_data.json` | Such changes are reverted automatically. |
| 🚫 merges, or pushes anything without you | The only push is **Send to GitHub**, after your confirm. It pushes only the `qa-fix/...` branch. |
| 🚫 puts passwords or tokens in reports | Secrets are masked in every log, report and PDF. |

---

## 🚦 Something red? Quick fixes

Click the light at the top right (**Ready to check**, or **1 thing to set up**) any time.

| Narad says | Do this |
|---|---|
| **Claude Code: not logged in** | `claude auth login` |
| **Shopify CLI: not found** | Press **Install** next to it |
| **GitHub login for git: git cannot log in to GitHub** | Press **Connect** next to it, or add your SSH key on GitHub |
| **Git: no name for the fixes** | Type your name and email next to it, then **Save** |
| **Test browser (Chromium): missing** | Press **Install** next to it |
| **Figma: not connected** | Press **Connect** next to it and log in in the window that opens |
| *"I was updated. Please start me again."* (after `git pull`) | Double-click the Narad icon or run `qa`. The old Narad closes by itself |
| *"I can't open your design"* | Narad waits before the tests. Choose one: **Use pictures** (in Figma: select the page → Export → PNG, 1x), **Try a link**, or **Skip the design** |
| *"Figma's reading limit is used up…"* | You are logged in, but a View seat can only be read a few times a month. Use pictures, press **Connections** → Figma → **Use another account**, ask for a Dev or Full seat in the team that owns the file, or copy the file to a team where you have one |
| *"Figma is not connected on this computer."* | Press **Connect Figma** and log in. Narad then opens the same link again |
| *"I'm not logged in to `<store>` yet."* | Press **Log in to Shopify** and use your staff account of the store. Narad then goes on by itself |
| *"I couldn't open the theme code."* | Open the GitHub link in your browser. Your GitHub account needs access to that repo. No access? Use **Report only** |
| *"That theme link doesn't work."* | Get a fresh preview link: Shopify admin → Online Store → Themes → Preview |
| *"Claude's usage limit is reached."* | Wait until the limit resets, then **Continue**. Finished work is saved |
| *"Shopify stopped me."* | Shopify takes Narad for a bot. Give it the store's **Crawler access** key, see below |
| *"Lost touch with Narad. Reconnecting…"* | Did you close the Narad terminal? Run `qa` again |
| `qa` is not found | Open a new terminal. Still not found? Run `npm run install-launcher` in the `qa-agent` folder and read its note |
| The icon does nothing, or the `qa-agent` folder was moved | Run `npm run install-launcher` again in the `qa-agent` folder |
| Windows: *"running scripts is disabled on this system"* | PowerShell blocks `npm`. Use Git Bash or Command Prompt for the install steps |
| Terminal says *"Port 4317 is already in use"* | Narad is already running. Open http://localhost:4317/ |

<details>
<summary><b>🤖 Shopify stopped me</b></summary>

<br>

Some stores block automatic visitors. Narad then stops and makes no report, because a report of a few tests looks better than the store is. Shopify has an official way to let a test tool in:

1. In Shopify admin, open **Online Store → Preferences → Crawler access** and press **Create signature**. No access? Ask the store's owner.
2. Choose the domain Narad shows, and **90 days**. Shopify cannot renew a signature: make a new one after that.
3. Copy **Signature-Input** and **Signature** into the two boxes in Narad.

Narad tries the key on the store first. Only a working one is saved, in the local `.env` file of this PC (never in git, logs or reports). It is sent to that store only, never to apps or other sites.

Without a key you have two choices: **Try again, slowly** (wait a while first; Shopify may stop Narad again), or **Report what I have**. That report says on page 1 that it is not complete. Do not send it to a client as a full check.

</details>

<details>
<summary><b>🔐 Store has a storefront password</b></summary>

<br>

Narad asks for it. Before the checks start, it checks if the store has a password page, and shows a password box if it does not know the password or the saved one stopped working. Get the password from the project manager in private (Shopify admin → Online Store → Preferences → Password protection).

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
npm run install-launcher     # only needed when the icon or the qa command is missing
```

Then close the Narad window and start Narad again.

<details>
<summary><b>🧹 Uninstall</b></summary>

<br>

```bash
# Linux
rm ~/.local/bin/qa ~/.local/share/applications/shopify-qa.desktop ~/Desktop/shopify-qa.desktop
# macOS
rm ~/.local/bin/qa ~/Desktop/Narad.command
```

Windows: delete `%LOCALAPPDATA%\Microsoft\WindowsApps\qa.cmd` and the **Narad** icons on the desktop and in the Start menu.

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
npm run selftest           # unit tests
npm run selftest:browser   # dashboard, design, speed and special requests in a real browser
npm run selftest:e2e       # mock store with planted bugs
npm run selftest:clean     # a correct store gives no false alarms
npm run selftest:refused   # a store that refuses requests is "not tested", never a bug
npm run selftest:writes    # nothing is written to the store
```

</details>

Full technical reference: access modes, every command, how the safety rules are enforced, checklist coverage → [`.claude/README.md`](.claude/README.md).<br>
Agent rules → [`.claude/CLAUDE.md`](.claude/CLAUDE.md) · What gets tested → [`.claude/QA-CHECKLIST.md`](.claude/QA-CHECKLIST.md)

---

## ❓ FAQ

<details>
<summary><b>Does Narad change the client's live store?</b></summary>
<br>
No. With <b>Check and fix</b> it uploads the theme code to your own private development theme and tests that. Shoppers never see it. With <b>Report only</b> it just looks. The live theme is never changed.
</details>

<details>
<summary><b>I don't have the GitHub link. Can I still use it?</b></summary>
<br>
Yes. Choose <b>Report only</b> in step 2. You get the full report, without fixes and without the code checks.
</details>

<details>
<summary><b>We fixed the bugs by hand. How do I check again?</b></summary>
<br>
Press <b>Check again</b> next to the store under <i>Recent checkups</i>. It starts a new checkup and writes a new report.
</details>

<details>
<summary><b>Can two people use Narad at the same time?</b></summary>
<br>
Yes, each on their own PC. One Narad runs one checkup at a time.
</details>

<details>
<summary><b>How long does a checkup take?</b></summary>
<br>
It depends on the store, the checks you pick and your special requests. Speed takes the longest. The first preview upload can take a few minutes. The progress screen shows each step live.
</details>

<details>
<summary><b>Where are my reports?</b></summary>
<br>
In <code>qa-agent/reports/&lt;store&gt;/</code>, on the last screen of each checkup, and under <i>Recent checkups</i>.
</details>

<details>
<summary><b>Why does Narad ask my name? Is there a password?</b></summary>
<br>
No password: only your own computer can open Narad. The name is only a label for the checkups you start and the fixes you approve. Click your name at the top right to change it.
</details>

---

<div align="center">

<img src="assets/dynamic-dreamz-logo.svg" height="28" alt="Dynamic Dreamz">

<sub>Narad is the in-house store checkup agent of <b>Dynamic Dreamz</b> · Shopify Platinum Partner<br>✦ Dreamt up by Rinkesh Patel</sub>

</div>
