# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

The internal team of Dynamic Dreamz: testers, developers and project managers who check client Shopify stores before handover or after a theme change. They sit at their own office PC and start a checkup, do other work while it runs for many minutes, come back to review the findings, and pick what to fix. Clients do not see these screens.

## Product Purpose

Narad visits a store like a shopper on a phone, a tablet and a big screen, finds what is broken, slow or off-design, fixes what the person approves, and hands over before-and-after PDF reports. Success: nothing important is missed, nothing unchecked is presented as good, and the person always knows what Narad is doing and what it needs from them.

## Positioning

It tests a private copy of the theme and never touches the live store. Every finding is repeated before it is called sure, and every gap is listed as "not checked".

## Operating Context

One local page on the user's own computer (`http://localhost:4317/`), one checkup at a time. A run has six parts: getting ready, store tour, design comparison (optional), report, the person's pick, fixing and double-check. Long waits with live progress are normal. Runs can pause and continue.

## Capabilities and Constraints

- Screens: first-time name, home with recent checkups, four-question start, live checkup, design question, review with fix switches, fixing, result, store password, error, paused, setup list, screenshot viewer.
- One HTML file without a build step; the page may load only from its own server (Content-Security-Policy `default-src 'self'`).
- Plain English for people who may not read code; technical details stay available but folded.
- Terms in use: checkup, store tour, serious / should fix / small things / please check, easy fix / careful fix, seen twice, not checked.

## Brand Commitments

- The name Narad and the line "Teeno lok ki khabar" (news of the three worlds: desktop, tablet, mobile).
- The character Narad stays, redrawn for the new look and used in fewer places (confirmed by the user, 2027-01-01).
- Dynamic Dreamz and Shopify Platinum Partner logo, and the maker credit, in the footer.
- The user finds these read as AI-made and wants them gone: colour blends on cream, emojis as icons, the same rounded white cards and pills everywhere, a character talking in bubbles on top of each screen.

## Evidence on Hand

Real store screenshots come from each run. No marketing claims, testimonials or benchmarks exist; do not invent any.

## Product Principles

1. Say what was not checked as clearly as what was found.
2. The next thing the person must do is always the most visible thing.
3. Nothing happens to a store without a clear choice by the person.
4. Progress is shown with real facts (page, step, count), not with decoration.

## Accessibility & Inclusion

WCAG AA contrast, full keyboard use, and a calm version for people who prefer reduced motion: Narad reports these problems in other stores, so its own page must pass.
