---
name: Narad
description: Store checkup dashboard and reports of Dynamic Dreamz
colors:
  drawing-blue: "#23459F"
  deep-blue: "#1A3580"
  night: "#10245C"
  paper: "#ECEFEC"
  pale: "#CED9F2"
  ink: "#14244F"
  muted: "#465782"
  line: "#C6CEDD"
  line-on-blue: "#5A76C2"
  edge: "#7080A8"
  edge-on-blue: "#A9BCEB"
  tint: "#DEE4EE"
  ok: "#0A6449"
  ok-on-blue: "#A4EBCB"
  amber: "#7C5000"
  amber-on-blue: "#FFD58A"
  amber-mark: "#C88A14"
  red: "#B01C38"
  red-on-blue: "#FFB9B0"
typography:
  display:
    fontFamily: "Bai Jamjuree, system-ui, Noto Sans, sans-serif"
    fontSize: "42px"
    fontWeight: 700
    lineHeight: 1.06
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "Bai Jamjuree, system-ui, Noto Sans, sans-serif"
    fontSize: "22px"
    fontWeight: 700
    lineHeight: 1.16
    letterSpacing: "-0.01em"
  title:
    fontFamily: "Bai Jamjuree, system-ui, Noto Sans, sans-serif"
    fontSize: "18px"
    fontWeight: 700
    lineHeight: 1.16
  body:
    fontFamily: "Bai Jamjuree, system-ui, Noto Sans, sans-serif"
    fontSize: "16px"
    fontWeight: 500
    lineHeight: 1.5
  small:
    fontFamily: "Bai Jamjuree, system-ui, Noto Sans, sans-serif"
    fontSize: "15px"
    fontWeight: 500
rounded:
  control: "3px"
components:
  button:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "9px 20px"
    height: "46px"
  button-go-on-blue:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.drawing-blue}"
    rounded: "{rounded.control}"
  button-go-on-paper:
    backgroundColor: "{colors.drawing-blue}"
    textColor: "#FFFFFF"
    rounded: "{rounded.control}"
  button-danger:
    backgroundColor: "{colors.red}"
    textColor: "#FFFFFF"
    rounded: "{rounded.control}"
  input:
    backgroundColor: "#FFFFFF"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "11px 15px"
    height: "50px"
---

# Design System: Narad

## Overview

**Creative North Star: "The exploded drawing"**

The dashboard looks like a sheet from a workshop manual: an object drawn in white lines on blue, taken apart along dashed axes, with a numbered circle for each part and a list that explains the numbers. Narad is that object. He comes apart, fits together, and looks at what you do.

It is a tool that a small team uses every day, often with long waits. It should tell at a glance where Narad is, what was found, what was not checked, and the one thing to do next.

**Key Characteristics:**

- Two grounds on each screen: a blue field with words on the left and the drawing on the right, and an off-white sheet with the work.
- The drawing is real 3D line art, calculated for each frame. It is never a picture or a video.
- Each number in the drawing is explained in the list below it.
- Lists with thin lines, no card grids.

## Colors

One blue and one off-white carry everything. Both come from the reference drawing.

- **Drawing blue** (#23459F): the field, the top bar, the footer, and the main action on the off-white sheet.
- **Paper** (#ECEFEC): the sheet, number circles, and the main action on the blue field.
- **Pale** (#CED9F2): quiet words on blue. **Night** (#10245C): Narad's visor and the log.
- **Red, amber, green**: severity and results only. Each has one value for the sheet and a lighter one for the blue field.

**The Ground Rule.** A part takes its colours from the ground it stands on. `.field`, `.top`, `.foot` and `.sheet` set the same variables (`--bg`, `--fg`, `--sub`, `--rule`, `--hot`); a component only uses those variables.

## Typography

One family for everything: Bai Jamjuree in 500, 600 and 700, served by the dashboard itself. Numbers are tabular. The log uses the system's monospace font.

## Layout

- The top bar, the field, the sheet and the footer share one left and right edge (`--gut`). The content is at most 1400px wide.
- Words take about 35% of the field, the drawing the rest. The list with the numbers stands below the drawing.
- Below 1120px the drawing moves under the words. Below 640px everything is one column.
- Every screen fits 375px without sideways scroll.

## Elevation & Depth

Flat. Depth comes from the drawing. Only the bar at the bottom of the review screen has a shadow, because it floats over the list. Dialogs are set apart by a dark blue veil.

## Shapes

Corners are 3px everywhere. Circles are for numbers and for the lights that show a status.

## Components

- **Drawing engine** (`Pen`, `drawNarad`): turned parts, screws, springs and plates as white outlines filled with the blue ground. `OUT` says how far a part moves out, `ON` which part it hangs on, `CALL` where its number stands.
- **Scenes** (`SCENES`): `parts` is the home screen with all parts out. `steps` are the questions: each answer fits one group of parts. `deck` is the running checkup: pages stand in a row, the current one is out, and checked ones close up. `screws` are the fixes, `reports` the end, `lock` the store password.
- **Narad's eyes:** they follow the pointer first, then the head and the parts turn after them. He looks at the field where someone types, and closes his eyes at a password. During a checkup he reads the current page, and looks at the pointer when it moves.
- **Lit part:** pointing at a row in the list lights its part in the drawing, and the other way round. A page plate opens its screenshot. Narad opens his card.
- **Details of a number** (home, `DETAIL`, `DEMOS`): pointing at a number, its line, or its row opens a panel beside the drawing: a small moving drawing of the check, one sentence, and the list of what is checked. Only checks that the engine really runs stand in the list. The panel stays while the pointer is on the drawing or the panel, and closes on leaving, on Escape, or when the keyboard moves on. Below 640px it is a dialog. The numbers stand still while the drawing turns, so nobody has to chase them.
- **Scale:** one line for each test along the bottom edge of the field, a longer one for now.
- **Picked rows and switches:** tinted row (#DEE4EE) and a blue switch.
- **Buttons:** one filled button for the main action, outlined for the rest, `plain` for quiet choices, red only to stop work.
- **Lists:** thin lines between rows; icon and word for each result, never colour alone.
- **PDF reports:** same colours and font, with Narad's drawing (`assets/narad-line-drawing.svg`) and one line for each finding on the cover (`scripts/pdf-report.js`).

## Movement

- Movement means something: parts fit when an answer is given, a page closes up when it is checked, a screw turns while a fix is made.
- On the home screen the chosen number flies from the drawing to the panel, and the panel opens around it. The chosen part is lit and reacts in its own way (the spring bounces, the strings hum, the cap lifts), and the other parts step back. This is the one big movement of that screen.
- The small drawing in the panel plays twice and rests on its last moment, which is a complete picture by itself.
- From one number to the next takes at most a quarter of a second for the words, and the panel is never empty.
- The drawing stops completely when nothing happens. During a long checkup only the scan line, the eyes and the turning screw are drawn again, over a stored picture of the rest.
- With reduced motion each scene is drawn once, in its final state.

## Do's and Don'ts

### Do:

- **Do** use icons from the Lucide set that is already in the page.
- **Do** give each number in a drawing a row in the list.
- **Do** say what was not checked as plainly as what was found.

### Don't:

- **Don't** add gradients, glows, emoji, speech bubbles, tinted icon tiles or progress rings.
- **Don't** add a third ground colour or an accent colour. Emphasis is a filled shape, size or place.
- **Don't** load anything from another server: fonts, icons and scripts stay in the project.
- **Don't** rebuild a screen for an update. `paint()` changes only what is different.
