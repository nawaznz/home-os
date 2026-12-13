---
name: "Home OS — Electric Cobalt, Mint & Saffron"
description: "A cool, playful, Muslim-aligned household design system pairing crisp cloud surfaces, electric cobalt, fresh mint, and saffron gold with Bricolage Grotesque display type."
---

## Overview

Home OS is a lively, joyful household companion for two adults in Auckland, New Zealand. It trades dull beige utility for crisp, high-contrast color blocking, expressive geometric type, and playful domestic touches (like live overhead flight tracking and an interactive prayer sun-path).

- **Personality:** Cool, playful, welcoming, effortless to scan from 3 metres away.
- **Design Style:** Playful Bento — vibrant color-blocked cards (`16px`–`24px` corners) on crisp cool cloud (`#F5F7F9`), paired with clean `1px` borders and expressive `Bricolage Grotesque` display headlines.
- **Dual-Context Adaptation:** Bright, energetic light mode during the day; rich midnight (`#0B0F10`) dark mode for the evening tablet wind-down.

## Colors

No red anywhere: **Electric Cobalt (`#014AE5`)** drives primary actions and Sam's tag; **Fresh Mint Emerald (`#006948` / `#7FF3BE`)** celebrates completion, groceries, bin day, and Maia's tag; and **Sunny Saffron (`#FF9735` / `#8C4A00`)** highlights Leave Now, Ramadan Iftar, and shared ("Ours") moments.

- **Primary (Electric Cobalt):** Primary actions, active prayer highlight, and Sam's tag.
- **Secondary (Mint Emerald):** Live sync, groceries, bin day, and Maia's tag.
- **Tertiary (Sunny Saffron):** Leave Now traffic alerts, Ramadan fast countdown, and Ours tag.
- **Status:** Semantic error (`#B41340`) reserved strictly for critical offline failure states.

```yaml
colors:
  sam-tag: "#014AE5"
  maia-tag: "#006948"
  ours-tag: "#8C4A00"
  warning: "#8C4A00"
  on-warning: "#FFFFFF"
  warning-container: "#FFDCC3"
  on-warning-container: "#4D2600"
  light:
    primary: "#014AE5"
    on-primary: "#FFFFFF"
    primary-container: "#0C4DE8"
    on-primary-container: "#FFFFFF"
    secondary: "#006948"
    on-secondary: "#FFFFFF"
    secondary-container: "#7FF3BE"
    on-secondary-container: "#003825"
    tertiary: "#8C4A00"
    on-tertiary: "#FFFFFF"
    tertiary-container: "#904D00"
    on-tertiary-container: "#FFFFFF"
    error: "#B41340"
    on-error: "#FFFFFF"
    error-container: "#FFDADC"
    on-error-container: "#510017"
    background: "#F5F7F9"
    on-background: "#191C1E"
    surface: "#F5F7F9"
    surface-dim: "#D0D5D8"
    surface-bright: "#F5F7F9"
    surface-container-lowest: "#FFFFFF"
    surface-container-low: "#EEF1F3"
    surface-container: "#E5E9EB"
    surface-container-high: "#DFE3E6"
    surface-container-highest: "#D9DDE0"
    on-surface: "#191C1E"
    surface-variant: "#DCE1FF"
    on-surface-variant: "#444749"
    outline: "#747779"
    outline-variant: "#C4C7C9"
    inverse-surface: "#0B0F10"
    inverse-on-surface: "#F5F7F9"
    inverse-primary: "#95AAFF"
  dark:
    primary: "#95AAFF"
    on-primary: "#00247D"
    primary-container: "#0C4DE8"
    on-primary-container: "#FFFFFF"
    secondary: "#7FF3BE"
    on-secondary: "#003825"
    secondary-container: "#006C4A"
    on-secondary-container: "#FFFFFF"
    tertiary: "#FFA85D"
    on-tertiary: "#4D2600"
    tertiary-container: "#904D00"
    on-tertiary-container: "#FFFFFF"
    error: "#FF6E84"
    on-error: "#490013"
    error-container: "#A70138"
    on-error-container: "#FFDADC"
    background: "#0B0F10"
    on-background: "#FAFCFE"
    surface: "#0B0F10"
    surface-dim: "#0B0F10"
    surface-bright: "#282D2F"
    surface-container-lowest: "#000000"
    surface-container-low: "#101416"
    surface-container: "#161A1C"
    surface-container-high: "#1C2022"
    surface-container-highest: "#222629"
    on-surface: "#FAFCFE"
    surface-variant: "#222629"
    on-surface-variant: "#A9ABAD"
    outline: "#737678"
    outline-variant: "#45484A"
    inverse-surface: "#F7F9FB"
    inverse-on-surface: "#191C1E"
    inverse-primary: "#0E4EE8"
```

## Typography

**Bricolage Grotesque** brings playful, contemporary character to the tablet's giant clock, Salam greetings, and card headlines. **Plus Jakarta Sans** keeps lists, tasks, and controls crisp and approachable. **JetBrains Mono** renders tabular prayer times, leave-by countdowns, and flight telemetry.

```yaml
typography:
  display-lg:
    fontFamily: "Bricolage Grotesque"
    fontSize: 56px
    fontWeight: 700
    lineHeight: 62px
    letterSpacing: -1px
  display-lg-mobile:
    fontFamily: "Bricolage Grotesque"
    fontSize: 32px
    fontWeight: 700
    lineHeight: 38px
    letterSpacing: -0.5px
  display-md:
    fontFamily: "Bricolage Grotesque"
    fontSize: 40px
    fontWeight: 700
    lineHeight: 46px
    letterSpacing: -0.5px
  display-md-mobile:
    fontFamily: "Bricolage Grotesque"
    fontSize: 28px
    fontWeight: 700
    lineHeight: 34px
    letterSpacing: -0.25px
  headline-lg:
    fontFamily: "Bricolage Grotesque"
    fontSize: 32px
    fontWeight: 700
    lineHeight: 38px
    letterSpacing: -0.25px
  headline-md:
    fontFamily: "Bricolage Grotesque"
    fontSize: 24px
    fontWeight: 700
    lineHeight: 30px
    letterSpacing: 0px
  headline-sm:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 20px
    fontWeight: 700
    lineHeight: 26px
    letterSpacing: 0px
  title-lg:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 18px
    fontWeight: 600
    lineHeight: 24px
    letterSpacing: 0px
  title-md:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 22px
    letterSpacing: 0px
  body-lg:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 16px
    fontWeight: 400
    lineHeight: 24px
    letterSpacing: 0px
  body-md:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0px
  label-lg:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: 0.1px
  label-md:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 12px
    fontWeight: 600
    lineHeight: 16px
    letterSpacing: 0.25px
  label-sm:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 11px
    fontWeight: 600
    lineHeight: 14px
    letterSpacing: 0.25px
  mono-lg:
    fontFamily: "JetBrains Mono"
    fontSize: 24px
    fontWeight: 600
    lineHeight: 28px
    letterSpacing: -0.5px
  mono-md:
    fontFamily: "JetBrains Mono"
    fontSize: 14px
    fontWeight: 500
    lineHeight: 20px
    letterSpacing: 0px
  mono-sm:
    fontFamily: "JetBrains Mono"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0px
```

## Layout & Spacing

A strict **4px / 8px spacing scale** governs both devices:
- **Phone (390px):** Fluid single-column layout with `16px` horizontal page margins, `12px` card padding, and a bottom thumb-zone architecture (4-tab navigation + persistent Quick Add bar). Touch targets are minimum `44px` high so groceries can be ticked off one-handed in a supermarket aisle.
- **Tablet Stand (1024×768 landscape / 8.3-inch iPad mini):** Editorial Morning Paper layout — full-width greeting and time/weather header above a balanced 2-column grid with `24px` gutters and `32px` outer margins. Zero scrolling required for the primary glanceable view.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 12px
  gutter-lg: 16px
  gutter-xl: 24px
  section: 32px
  page-margin: 16px
  tablet-margin: 32px
```

## Elevation & Depth

Home OS uses **tonal surface layering** paired with **subtle 1px warm hairline borders** (`border-light-outline-variant` / `border-dark-outline-variant`). Cards sit flat on `surface-container-lowest` (`#FFFFFF`) over a `surface` (`#FDF9F3`) background, avoiding heavy drop shadows. The only elevated element on mobile is the floating Quick Add bar and modal sheets, which use a soft, warm ambient shadow.

## Shapes

"Kitchen Tile" geometry: crisp, friendly, and structured without feeling bubbly or corporate. Cards use `12px` corners, buttons and inputs use `8px` corners, and status/owner tags use `full` (`9999px`) pills.

```yaml
rounded:
  sm: 4px
  DEFAULT: 8px
  md: 12px
  lg: 16px
  xl: 24px
  full: 9999px
```

## Motion & Micro-interaction

Motion is brisk and tactile—like crossing an item off a paper list. Grocery check-offs snap within `100ms` with a subtle strikethrough and row fade, while Quick Add confirmation sheets slide in smoothly over `220ms`. Nothing loops or pulses for decoration; live-sync highlights from the other person use a brief, gentle `150ms` background tint transition.

```yaml
motion:
  state-change:
    duration: 100ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 220ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-exit:
    duration: 150ms
    delay: 0ms
    timingFunction: cubic-bezier(0.3, 0, 1, 1)
```

## Voice & Content Strategy

- **Tone:** Warm, plain-spoken, domestic. Reads like a helpful partner, never a SaaS bot ("Time to leave for Kindy", "Sam added Oat milk", "Red & Yellow bins out tonight").
- **Capitalisation:** Sentence case everywhere—headings, tabs, buttons, and tags.
- **Terminology:** Always use **Groceries**, **Tasks**, **Calendar**, **Inbox**, **Quick add**, **Leave now**, **Bin day**, and **What's on**. Tag tasks as **Mine**, **Yours**, or **Ours** (with Sam / Maia initials).
- **Button labels:** Short verb phrases ("Accept all", "Add to list", "Leave by 2:15 pm", "Undo").
- **Dates & Times:** New Zealand conventions—12-hour time with `am`/`pm` (e.g. `2:15 pm`), `DD MMM` dates (`Fri 12 Dec`), temperatures in `°C`, distances/times in `min`.

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Chip** → `@components/chip.html` — `chip-action`, `chip-input`, `chip-with-icon`
- **Input Field** → `@components/input-field.html` — `input-field-text`, `input-field-icon`
- **List** → `@components/list.html` — `list-single`, `list-two-line`, `list-leading-icon`, `list-trailing-action`, `list-interactive`, `list-interactive-2`
