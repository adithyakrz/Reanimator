---
inclusion: always
---

# Reanimator: Frontend Design Rules

## Concept
Reanimator is a necromancer's terminal that resurrects dead npm packages.
Victorian gothic engraved-print aesthetic. It must look art-directed, never
like a generic SaaS admin template with a Halloween skin.

## Routes
- `/` landing page: header, hero (background + subject image), "How it works"
  (three gravestone steps), closing call to action.
- `/app` the working dashboard: package input, pipeline, runs, history, logs.
- Nav links only point to pages that exist. No pricing/docs/about pages.

## Colors (CSS variables)
- Background: #0a0d0a (base), #101510 (panels), #172017 (raised)
- Phosphor green (primary, alive/success): #6dff9c, dim #2f8a52, with a soft glow
- Orange accent (primary buttons, active highlights only): #ff7a1a
- Amber (pending/warning): #d99a3a
- Crimson (failed/critical): #a3202b
- Parchment (docs/report surfaces): #e6d8b5 text, #2a2418 background
- Brass (frame details only, sparingly): #b08d57
- Status meaning is fixed: green = alive, amber = pending, crimson = failed.
  Orange is never a status color.

## Typography
- Blackletter (UnifrakturCook or Pirata One): main title and section headings
  only. Never below heading size.
- Cormorant Garamond: sub-headings and descriptive text.
- JetBrains Mono: package names, logs, versions, terminal output.
- All fonts are OFL-licensed and self-hosted. Body and data text must stay
  highly readable (WCAG AA contrast).

## Visual language
- Engraved ornamental frames and corner flourishes around key panels, drawn as
  SVG. Square or lightly chamfered corners. No large rounded cards.
- Pipeline stages Analyze, Test, Patch, Prove appear as gravestones that
  change state: dormant, glowing green (active), cracked/crimson (failed),
  stamped/sealed (proved). State comes from real run status.
- A skull is used sparingly as the failure mark. A glowing CRT or the npm
  block is the specimen being revived.
- Gauges and instruments are SVG dials with moving needles bound to real data.
- Texture (halftone, grain, scanlines) is allowed on the hero, frames and empty
  states only. Panels holding logs, tables and results stay flat, solid and
  high contrast.

## Assets
- Raster images live in `/assets` (hero-bg.png, hero-subject.png, and others).
  Reference screenshots live in `/assets/reference/` and are for style inspiration only,
  never shipped.
- Use the background with a dark overlay and fade its bottom edge into the base
  color. Never place it behind data panels, logs or tables.
- Place the subject image in the hero on the right. If it doesn't blend well,
  say so and propose an alternative instead of forcing it.
- Only use assets I provided, public-domain material, or SVG you draw yourself.
  Every external asset is listed in `CREDITS.md` with its source and license.
- Use WebP, lazy-load below the fold, eager-load the hero.

## Forbidden
- ASCII or Unicode characters as artwork or icons (monospace text only for logs)
- Emoji as icons
- Purple/blue gradients, glassmorphism, big rounded cards
- Generic admin-template layouts, a standard KPI-card row with sparklines, or
  default-styled charts (draw charts as engraved or strip-chart style)
- Mock or hardcoded data. Everything comes from real app state.

## States
Design every empty, loading and error state. Empty: an unattended laboratory
table or an empty grave. Loading: the machinery charging. Error: a failed,
cracked experiment. No generic spinners.

## Motion
Subtle only: glow pulses, needle movement, electrical arcs during active runs,
smooth stage transitions, driven by real status. Respect
`prefers-reduced-motion`.

## Quality bar
- Responsive at 1440px, 768px and 390px.
- Visible focus states and keyboard navigation.
- Shared components (frame, gravestone, gauge, badge, button, log view) are
  reused, not redrawn per page.
- Existing features and tests keep passing.

## Working method
- Do only the items asked for in each round, then stop and show a screenshot.
- Don't add pages, features or spec tasks I didn't request.
- Say plainly when something looks bad instead of forcing it.