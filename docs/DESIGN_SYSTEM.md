# Cue Desk design system

## Direction

Cue Desk treats the app as a rehearsal-room operations tool: event first, status
clearly labeled, and controls large enough to use between cues. Layouts use
asymmetric editorial/operational hierarchy instead of repeated icon-card grids.
Sample data is labeled as sample, never presented as live attendance.

## Color

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `--cue-page` | `#FAF9F4` | `#111713` | Main page background |
| `--cue-panel` | `#FFFFFF` | `#1B231D` | Main panels and cards |
| `--cue-raised` | `#F1F0E9` | `#242E27` | Form groups, secondary surfaces |
| `--cue-ink` | `#20241F` | `#F4F2E9` | Primary text |
| `--cue-muted` | `#575E57` | `#B7C0B8` | Supporting text |
| `--cue-border` | `#D8D9D0` | `#39443B` | Rules and control boundaries |
| `--cue-green` | `#214D35` | `#79AA82` | Primary action, on-time status |
| `--cue-gold` | `#D5A33A` | `#E5B64F` | RHS heritage accent, attention |
| `--cue-late` | `#A74432` | `#F08B73` | Late/error status; always label it |
| `--cue-focus` | `#79520A` | `#F2C761` | Keyboard focus indicator |

Dark surfaces, borders, and text are chosen independently rather than produced
by inverting the light theme. Program-level colors continue to use the existing
`band-*` semantic variables and `applyThemeTokens`; these names are retained to
avoid changing the many existing utility classes or per-program theming.

## Typography

- **Display:** Barlow Condensed, locally bundled Latin subset, weights 600 and
  700. Use `font-display` for event names, section labels, and large counts.
- **Text/UI:** IBM Plex Sans Variable, locally bundled with Unicode subsets.
  Use the `font-sans` default for body text, forms, and roster names.
- Keep body copy comfortably readable; reserve condensed uppercase text for
  short labels and headings, never long instructions or paragraphs.

The font packages are bundled by Vite. No font stylesheet or font file is
requested from a third-party host at runtime.

## Polish references

- **Flighty:** borrow compact status labels, high-visibility countdowns, and a
  clear distinction between current and upcoming states.
- **Strava:** borrow progress that feels tied to a real personal effort, not a
  decorative dashboard percentage.
- **Apple Sports:** borrow the live counter's strong numerals and the way a
  changing score remains readable at a glance.
- **Mandalora Studios** (studiosmandalora.github.io/web): borrow motion
  structure only — masked line reveals for display headings, left-to-right rule
  draws, arrow nudges, and a slow status breathe, all at app-length durations.
  No branding, gradients, glows, custom cursor, or scroll-linked effects are
  borrowed.

These are references for hierarchy and feedback, not assets or copied layouts.

## Shape, spacing, and elevation

- `--radius-control: 10px`: buttons, inputs, compact status surfaces.
- `--radius-panel: 14px`: major panels. Do not round every nested group.
- `--radius-sheet: 18px`: bottom sheets only.
- Prefer Tailwind's 4px spacing scale. Keep 16px minimum page gutters on phones;
  use 24px at larger widths.
- `--elevation-panel` is a quiet 2px lift in light mode and a restrained shadow
  in dark mode. Borders and hierarchy do most of the work.
- Primary touch controls are at least 44px tall. Icon-only controls use an
  accessible name and a 44px square target.

## Shared components

- Use `Button` for actions (`primary`, `secondary`, `accent`, `ghost`, `danger`).
  `loading` communicates an in-flight action; it does not delay the action.
- Use `Card` for a single content group. Prefer a rule or status edge to nesting
  multiple cards.
- Use `Field`, `Input`, `Select`, and `Textarea` so labels, focus, and contrast
  remain consistent.
- Use `Alert` for recoverable errors and explicit status messages. Never rely on
  color alone.
- Use `Skeleton` for loading layouts, `EmptyState` for empty data with a next
  action, and `ProgressRing` with a text value for percentages.
- Use `Sheet` for focused mobile tasks. It supports Escape, focus containment,
  focus restoration, and touch drag dismissal.
- `ConfirmSheet` may take children instead of a `body` sentence when a
  confirmation needs a second deliberate act, and `confirmDisabled` keeps its
  confirm control inert until that act is done. Account deletion is the only
  flow that uses both: it asks for the word `DELETE`.
- Three borrowed surfaces are styled by scoped classes, never by new tokens:
  `.cue-submit-base` / `.cue-submit-plate` (the feedback form's submit, a plate
  on a base), `.cue-ticket-*` (the live check-in code card: head, body, dashed
  perforation, stub) and `.cue-danger-tile` (account deletion, the one control
  that carries `--cue-absent`). Their sources, creators and MIT notices are in
  [UIVERSE_COMPONENTS.md](UIVERSE_COMPONENTS.md).

## Accessibility

- Visible keyboard focus is required. Keep keyboard operation and semantic
  labels when changing visuals.
- Status colors must be accompanied by text or an icon with an accessible name.
- Avoid truncating essential roster names; long names may wrap in dense views.
- The `prefers-reduced-motion` media query removes movement without removing
  any state change or interaction.

## Avoid

No gradients, glow effects, glass panels, emoji/stock illustrations, scattered
music glyphs, filler welcome copy, or repeated generic feature tiles. The
rehearsal identity comes from the names, schedule, live count, and condensed
instrument-board typography.

## 404 exception: one illustration

`src/screens/NotFoundScreen.tsx` alone may carry an illustration. It is a
deliberate exception to the "no stock illustrations, no scattered music glyphs"
rule above, and it stays inside these limits:

- **It carries no information.** The SVG is `aria-hidden`; the heading, the
  sentence and the button say everything. The page reads and works without it.
- **It is flat.** No gradient, glow, blur, glass or shadow, and no animation of
  its own, so it needs no reduced-motion branch.
- **Every colour is a token** (`--cue-panel`, `--cue-ink`, `--cue-leaf`,
  `--cue-leaf-soft`, `--cue-gold`, `--cue-line-strong`), so the drawing follows
  both themes and a program's palette. Gold is used as a colour, never as text on
  a light surface.
- **The concept is borrowed, the drawing is not.** The composition is an
  adaptation of a Uiverse 404 (MIT, attributed in
  [UIVERSE_COMPONENTS.md](UIVERSE_COMPONENTS.md)): one tilted card on a coloured
  field, with confetti, rings, a squiggle, speed lines and crosshairs. The card
  is a sheet of music, and the field is a plain leaf-green disc.
- **It sits in the real routing.** Unknown addresses reach it from both the
  signed-out tree and the signed-in shell; the signed-out tree lists the app's
  own addresses so a scanned `/checkin?token=…` link still goes to sign-in.

## Loading-screen exception: one musical quote

The loading surfaces — the full-screen `Splash` in `src/components/Splash.tsx`
and the route-level `RouteSkeleton` in `src/SignedInApp.tsx` — carry one short
attributed musical line, picked at random per mount from `src/lib/quotes.ts`.
It is a deliberate exception to the "no filler copy" rule above, and it stays
inside these limits:

- **One line, attributed, at most two lines long** on its 384px column. The
  selection rules (verifiable attribution, no lyrics, no copyrighted excerpts)
  are stated in `src/lib/quotes.ts`; the district's music staff are the people
  to approve any addition to the list.
- **Picked once per mount, never on a timer.** Text does not move under a
  reader's eyes, and being random is decoration rather than information —
  nothing in the product depends on which line appears.
- **No motion of its own,** so it needs no reduced-motion branch; the title's
  glow is the only response. Both loading surfaces use the title card's
  wordmark. The title is fully visible on the first paint: it has no pen reveal
  and no drift. A soft glow sits on the letters and brightens on hover or
  touch. The `Splash` uses the intro's gold gradient on the brand panel; the
  `RouteSkeleton` uses solid `--cue-green` on the page, where it keeps AA
  contrast in both themes.
- **It holds AA contrast on both surfaces:** 8.88:1 for the sentence and
  5.55–6.17:1 for the gold attribution on the green splash, 6.05–9.36:1 and
  4.81–9.12:1 on the app's page, in light and dark (measured on the rendered
  elements, floor 4.5:1).

## Landing-page exception: the opening footage

### The packaged title card (13 December 2026)

The page's first full-screen section is the owner-supplied intro package
(`src/components/IntroVideo/IntroVideo.jsx`, kept as shipped except the owner's
replacement clip and its 7.0–9.2 s write-on; see `src/components/IntroVideo/`). It is a title card, not a second art direction:
its gold-on-dark sky, with "RHS Attendance" written on over the last frame in
Great Vibes and the program line under it in Cinzel. It is a deliberate
exception to the literal-colour rule: those colours and the two title fonts
(both OFL) live in `IntroVideo.css` and `public/fonts/`. The loading surfaces
reuse the same wordmark in `loading-title-*` in `src/index.css` (owner request,
13 December 2026): gold on the brand panel, `--cue-green` on the page. That
block is the one other place the title colours appear; Great Vibes is used
there and Cinzel stays with the title card. Its
three controls are its second recorded exception: since the owner chose the
[amplifier reference](UIVERSE_COMPONENTS.md) on 13 December 2026,
`src/index.css` builds them as a small amp — a woven, gold-piped face for
Enter, and matching leather plaques for Skip and Replay, every label in Georgia
italic. That is the only place the app allows a woven texture and an italic
serif label. The dark body that framed the face in the reference was removed at
the owner's request (13 December 2026), which also leaves a soft gold glow as
the only light on hover and keyboard focus. The colours are mixed from the
house and gold tokens, and the 44px target and ivory focus ring are the app's;
Skip and Replay keep the 0.99 press, while Enter darkens its face. The
package's markup is unchanged. Enter is the 20px control;
Skip and Replay are the 14px pair. It
plays once per session
(`sessionStorage['rhs-intro-seen']`); reduced motion gets the final frame and no
pointer effects; Skip is always on screen.

### The sign-out outro (14 December 2026)

The web sign-out stays in the same film world while the session clears. The
brand panel is the opaque veil; the owner's silent 6.0 s clip fills it; and
"See you soon" uses Great Vibes in `--cue-gold`. The Skip control is a 44 px
plaque built from the same house and gold tokens; its hover, focus and press
states are the app's. No new palette or hardcoded colour is added — the
clip's own colours belong to the footage. This reuses the title card's
recorded gold and font exception above.

### The scroll-driven device tutorial (24 December 2026)

Below the title card, a web-only section teaches student check-in. A scroll cue
("Scroll down to see more" with a chevron) pops in at the bottom of the first
screen once the intro finishes or is skipped, and fades out as soon as scrolling
starts. It is a hint, not a control: fixed, pointer-events none, so it never
moves Enter or takes a tap. Under reduced motion it is static (no bounce).

`src/components/TutorialLaptop/` is a 180svh section with a sticky stage
(position: sticky only — nothing is pinned and scroll is never hijacked). One
device renders per screen size, chosen with `matchMedia("(min-width: 1024px)")`.

At 1024px and up it is the laptop. As the visitor scrolls, a CSS 3D laptop opens:
the lid rotates from -116deg (closed, flat over and hiding the keyboard) to
-8deg (open, slight tilt) about its bottom hinge, driven by GSAP + ScrollTrigger
scrub. The base is a real keyboard deck and trackpad under the lid. The lid has
two faces: the screen is on the inside face only, and a dark shell with a small
gold RHS ring backs it, so the video is never seen from the top or back of the
lid.

Below 1024px it is a phone mockup: rounded frame, thin dark bezel, side buttons
and a soft shadow, with no drawn status bar or notch because the video fills the
screen. Scroll scrubs it from a tilted, scaled-down pose (`rotateX`/`rotateY`,
lower and smaller) to a settled, flat stance. It shares the laptop's sticky
stage, green/gold glow, shadow and scroll trigger.

Each device has its own video in `public/tutorial/`: desktop at
`student-check-in-desktop.mp4` (silent, 16:9, about 17 s) and mobile at
`student-check-in-mobile.mp4` (silent, vertical, about 15 s), each with a
matching `-poster.jpg`. Only the active device's `<video>` is in the DOM, so
phones never download the desktop file and desktops never download the mobile
file. Both are real `<video>` elements: muted, `playsInline`, `loop`,
`preload="none"` with a poster. A video starts only when its device is open and
the stage is in view (IntersectionObserver plus scroll progress), pauses when the
stage leaves view, and resumes when it comes back. If autoplay is refused, native
controls appear. Crossing 1024px, by resize or rotation, swaps the device and
video and rebuilds the timeline.

Four numbered step captions (`src/components/TutorialLaptop/TutorialSteps.tsx`)
follow the video's own `currentTime` — never a separate timer: "Open the app",
"Tap Check in", "You're in" and "Done" (see `STEP_RANGES` for the per-video beat
times, measured from the two clips). At 1024px and up, steps 1 and 3 sit left of
the laptop and steps 2 and 4 sit right, staggered vertically on the cream stage
with a faint staff-line texture behind. Each has a curved SVG arrow (decorative,
`aria-hidden`) pointing at the screen. The active caption is full opacity, nudged
toward the laptop, and its arrow draws in gold via `stroke-dashoffset`; inactive
captions sit at 35% opacity with faded arrows. Pausing the video freezes them;
play resumes the sync; the loop wrap to 0 resets to step 1. Below 1024px there
are no side captions: under the phone a four-segment bar fills with the active
step's progress and only the active caption (number, title, one line) shows,
cross-fading between steps. The old single caption line ("Check in in seconds —
scan or type the code") was removed as redundant.

Reduced motion shows the laptop already open or the phone settled, paused, with
native video controls, no scrub and no dead scroll height. All four captions are
static and fully visible in their positions, with no arrow draw animation; on
the phone they stack under the device instead of the progress bar. Inside the Capacitor
iOS shell the section and the scroll cue do not render (the route goes to
sign-in), and the page never mounts them.

Above the stage, in normal flow on the same cream, a section heading rises and
fades in once on scroll: eyebrow "HOW CHECK-IN WORKS" over the Fraunces display
line "Check-in, without the paper sheet". Under the device and captions, an
Enter link to `/sign-in` repeats the intro's woven-gold face (the
`.welcome-landing .tl-enter` rules in `src/index.css`) and fades and rises in
once the device has settled open (`progress >= 0.68`), so a visitor never
scrolls back up to act. It is not tabbable or visible before then; reduced
motion shows it static and focusable.

A viewing always starts at t=0 (the splash) with step 1 active, and a paused
video in the final "Done" step restarts from 0 on resume rather than resuming
at the loop boundary. The captions remain derived only from `currentTime`.

### The director and teacher section (25 December 2026)

Below the cream tutorial stage and above the legal notice, a web-only section
(`src/components/TeacherSection/`) keeps the cream stage and frames the product
as a concert program. A hairline gold rule separates it from the tutorial; a
faint staff-line texture continues behind it. The centred header carries the
gold letterspaced eyebrow "REDMOND HIGH SCHOOL · MUSIC & ARTS", the Fraunces
display headline "Attendance, handled.", the subline "For directors who'd rather
be conducting." and a small gold staff-line-and-note ornament.

One product panel follows: a warm-white card with a thin border, large radius
and soft shadow. Its header row is "Jazz Ensemble";
the stats row reads 42 checked in / 6 on the way / 0 clipboards (three across at
every width); below sits the director-tour frame, 16:9 and rounded. The clip is
not supplied yet, so a placeholder frame with the same dimensions holds the
space and no file is requested; setting `TOUR_VIDEO_READY` in
`TeacherSection.tsx` swaps in `public/tutorial/director-tour.mp4` (muted,
`playsInline`, `loop`, `preload="none"`, poster, plays in view and pauses
off-screen, native controls when autoplay is refused or motion is reduced).
All numbers are demo data; no student names and no privacy or compliance claims
appear.

Under the panel the features are set as a concert program in serif with roman
numerals, dotted leaders and one line each: Live Roster, Absence Requests,
Analytics, Roles. On phones the detail line drops under its title while the
leader shortens to the row edge. The CTA "Bring it to your program" goes to
`/sign-in` and reuses the landing's woven-gold Enter face
(`.welcome-landing .ts-cta` in `src/index.css`), full-width on phones, with the
proof line "Built for Redmond High School Music & Arts · Demo data shown" below.
The header, panel, program rows and CTA rise and fade in once when the section
scrolls into view; reduced motion shows them static.

This section and the tutorial stage are the second recorded colour exception,
narrow on purpose: both sit on the site cream (`#f7f5ee`) with deep-green
(`#17402b`, `#143324`) and gold (`#c7912c`) accents hard-coded inside
their own CSS files. The palette is the site's existing green/cream/gold. The
Enter face reuses the landing's `--amp-*` variables. Two house colours remain in
`:root` — `--cue-house-ink` and `--cue-house-dark` — as channel triples, for the
title card and the legal notice. No other section adds colour, glow or a second
art direction.

### The legal notice closes the page

The still hero, the member list, the program cards and the footer band were
removed on 13 December 2026 at the owner's request ("I just want this as one web
landing page"). One legal line now sits below the laptop tutorial: the
copyright, then Privacy Policy, Terms of Use and Copyright & Licensing. It is on
the near-black house, in both themes. On phones the title card keeps the full
first screen and the notice is reached by scrolling to the bottom. The ombudsman
note in [privacy/WEBSITE_LEGAL_CHANGES.md](privacy/WEBSITE_LEGAL_CHANGES.md)
that the notices be one tap from the front door predates this section; the
landing guard in `e2e/qa-guard.spec.ts` now checks the notice closes the page
below the tutorial at 390×664.

## Page treatments (personal background)

Account settings → Preferences offers four page treatments, stored per person in
`profile_preferences.background` (migration 20261025120000). A treatment is one
attribute on `<html>` — `data-background` — that `src/index.css` turns into
`--app-page-color` and `--app-page-image`; `.app-page` on the signed-in shell
paints them. `src/lib/personalization.ts` is the catalogue, and the database's
allow-list mirrors it.

| id | What it is | Where the colour comes from |
| --- | --- | --- |
| `paper` | the shipped page | `--cue-page` |
| `mint` | a green wash behind the panels | `--cue-leaf-soft` |
| `ruled` | 1px rules every 32px | `--cue-line` on `--cue-page` |
| `grid` | a 1px grid every 32px | `--cue-line` on `--cue-page` |

Rules, and the reasons for them:

- **Tokens only.** Each treatment names an existing variable; nothing here adds a
  hex value or a second palette. Both themes follow automatically.
- **No gradient, glow, blur or image.** The two patterns are single-colour lines
  with hard stops from the same `--cue-line` token as every hairline in the app.
  Below a panel it reads as a rule, which is the design system's own vocabulary.
- **Panels stay opaque.** `--cue-panel` is untouched, so a treatment never sits
  behind a name, a form, a roster row or a QR code. Nothing moves under text.
- **There is no "raised" treatment.** `--cue-leaf` (the colour of the page's text
  links) measures 4.47:1 on `--cue-raised`, under AA, so that surface is not
  offered as a page rather than shipped failing.
- **Contrast was measured, not assumed.** On the surfaces a treatment uses, in
  light: ink 16.13:1 on paper and 15.20:1 on mint; muted 5.63:1 on raised and
  5.71:1 on mint; subtle 4.99:1 on paper, 4.64:1 on raised and 4.71:1 on mint;
  leaf 4.81:1 on paper and 4.53:1 on mint. `--cue-subtle` was deepened from
  `#697268` to `#636c63` for the raised and mint cases (it had measured 4.25:1
  and 4.31:1 there). Dark-mode pairs are 7.39:1 or better for muted, and 4.74:1
  or better for subtle, on the same surfaces.
- **The first frame is already themed.** `index.html` reads the cached treatment
  (and the cached light/dark choice) before React starts, so a reload never
  flashes paper over a chosen background. The cache is per device and is cleared
  when the session ends — on a shared phone the next person never sees the last
  one's page.
- **Previews are the real thing.** A picker swatch is a `.app-page` element with
  that treatment's own `data-background`, so it is the same CSS that will be
  applied, in the theme currently on screen.
- **Scope is the signed-in shell.** The public pages, the splash and the
  full-screen check-in keep their own surfaces: a page treatment must never
  compete with a QR code, a form or the brand panel.
