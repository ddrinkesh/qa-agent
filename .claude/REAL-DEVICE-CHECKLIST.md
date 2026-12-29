# Real-Device Checklist — BrowserStack Live (manual)

Use with `QA-CHECKLIST.md`. The automated runs emulate phones (viewport + touch + user agent on desktop engines). This list covers what emulation misses: real iOS Safari, real Android browsers, real touch, on-screen keyboards, browser toolbars and notches.

BrowserStack Live is manual only. The agent cannot drive it. A person runs this list and adds the findings to the QA report.

## Before you start

1. Start a dashboard run (or use the client's preview theme). Note the theme ID.
2. In BrowserStack Live, pick a device from the matrix below.
3. Open `https://<shop>.myshopify.com/?preview_theme_id=<theme id>`. Enter the storefront password if asked.
4. Check the theme ID on every new session. Never test the live theme by mistake.

**Rules (CLAUDE.md):**
- Never place an order or pay. Stop when the checkout page loads. Do not tap Apple Pay / Google Pay / Shop Pay through to payment.
- Never submit real forms on a client store (contact, newsletter, account sign-up). Check validation with invalid input only. Full submits only on a dev store.
- Your visits are real traffic: they appear in the client's analytics. Keep sessions short and tell the client if they ask.
- Do not change products, pages, menus, apps or theme settings.

## Device matrix

Pick the nearest device BrowserStack offers.

| # | Device | OS | Browser | Why |
|---|---|---|---|---|
| 1 | Recent iPhone (notch / Dynamic Island) | iOS latest | Safari | Most mobile traffic. Real WebKit, safe areas, toolbar |
| 2 | iPhone SE (small screen) | iOS 17 | Safari | 375px width, older iOS |
| 3 | Samsung Galaxy S series | Android latest | Chrome | Main Android browser |
| 4 | Samsung Galaxy A series (mid-range) | Android 13–14 | Samsung Internet | Slower CPU, different browser, forced dark mode |
| 5 | iPad | iPadOS latest | Safari | iPadOS asks for the desktop site by default: desktop layout with touch |

Minimum for a quick pass: #1 and #3. Full pass before handover: all five.

## 1. Screen and browser chrome
- [ ] Safari toolbar collapse/expand while scrolling: no layout jump, no content hidden behind the bottom bar (`100vh` vs `dvh`)
- [ ] Notch and home indicator: header, sticky add-to-cart and drawers are not under the notch or the home bar (safe-area insets)
- [ ] Rotate to landscape and back: no broken layout, menu and drawers still open/close, no stuck zoom
- [ ] Pinch zoom works (zoom must not be disabled)
- [ ] No sideways scroll on any template

## 2. Touch and navigation
- [ ] Menu and mega menu open with one tap (no hover-only menus, no "tap twice" links)
- [ ] Mobile drawer: opens, scrolls inside, closes with the X, with a tap outside, and with Android back
- [ ] Background page does not scroll while a drawer, modal or pop-up is open (iOS scroll lock)
- [ ] Sliders and carousels swipe sideways without blocking vertical page scroll
- [ ] Tap targets are easy to hit (aim 44×44px); no wrong tap on nearby links
- [ ] Pop-ups and the consent banner can be closed on a small screen; close button is not off-screen
- [ ] `tel:` and `mailto:` links open the phone/mail app

## 3. Keyboard and forms
- [ ] Tapping an input does not zoom the page on iOS (input font-size ≥ 16px)
- [ ] Right keyboard type: email, phone, number (quantity), search
- [ ] On-screen keyboard does not hide the focused field or its error
- [ ] Sticky bars do not float over the keyboard
- [ ] Search: type, see suggestions, press Go/Enter, results load
- [ ] Newsletter and contact forms: invalid email shows a clear error (do not submit valid data on a client store)

## 4. Product page
- [ ] Gallery: swipe between images, pinch/zoom opens and closes, video plays
- [ ] Videos: muted autoplay plays inline (`playsinline`), not forced fullscreen; sound only after a tap
- [ ] 3D model / AR button works on iOS (AR Quick Look) if used
- [ ] Variant picker: each option taps cleanly; price, image and availability update
- [ ] Sticky add-to-cart appears, does not cover content, works
- [ ] Add to cart gives clear feedback (drawer opens or message shows)
- [ ] Apple Pay / Google Pay / Shop Pay buttons show where expected (presence only)

## 5. Cart and checkout entry
- [ ] Cart drawer: + / − quantity, remove, totals update
- [ ] Quantity field opens the number keyboard
- [ ] Free-shipping bar and upsell widgets fit the screen
- [ ] Check out button reaches the checkout page. **Stop there.**

## 6. Look and feel
- [ ] Custom fonts load; no long flash of fallback font, no clipped text
- [ ] Images are sharp on retina screens (no blurry hero or product images)
- [ ] Samsung Internet dark mode: logo, icons and text stay readable (no inverted logo, no dark-on-dark)
- [ ] Scrolling is smooth on the mid-range Android (#4); no long freeze after load
- [ ] Hero shows quickly on a mobile network (use Live's network throttling, 4G)

## 7. Accessibility spot check
- [ ] Text still fits with a larger system font size
- [ ] If your plan offers it: VoiceOver (iOS) or TalkBack (Android) reads the menu button, cart button and add-to-cart button by name

## Recording a finding

Use the report format and categories in `CLAUDE.md`. For each issue:

```
[Severity] [Category] Title
Device · OS · Browser (e.g. iPhone 15 · iOS 18 · Safari) · Page URL
Steps to reproduce
Expected vs actual
Screenshot or BrowserStack Live bug link
Emulation result: also seen in the automated run? yes / no
```

- "Also seen in the automated run: no" = a real-device-only bug. Say so in the report.
- Seen once and not again on retry = `flaky`.
- Not sure if theme, app or device = `needs-human`, with the screenshot.
