# Motion system

Motion gives immediate feedback to a rehearsal action; it is not decoration.
Only `transform` and `opacity` are animated. Actions are never delayed until an
animation finishes.

## Tokens

| Token | Value | Intended use |
| --- | --- | --- |
| `--motion-short` | `110ms` | Press feedback and quick route exit |
| `--motion-base` | `180ms` | Check-in mark, roster arrival, route entry |
| `--motion-long` | `260ms` | Sheet entrance and ring arrival |
| `--motion-tempo` | `80ms` | Shared interval if a short sequence needs staggering |
| `--ease-standard` | `cubic-bezier(0.2, 0.75, 0.25, 1)` | Ordinary state changes |
| `--spring-snappy` | `cubic-bezier(0.2, 1.12, 0.35, 1)` | Small count/mark response |
| `--spring-settle` | `cubic-bezier(0.22, 1, 0.36, 1)` | Arrival and completion |
| `--spring-gentle` | `cubic-bezier(0.2, 0.8, 0.2, 1)` | Sheet arrival |

Timed loops are limited to the low-contrast skeleton sheen and the live view's
slow opacity breathe on the "live" dot — one loop, opacity only, and the word
"live" never depends on it. If a sequence adds
staggered items, derive all intervals from `--motion-tempo`; do not add
independent timings.

## Moments

- **Press:** `motion-press` scales to 0.985 while held. Input is not blocked.
- **Route:** Links that opt into React Router's View Transitions API use a short
  directional root transition. Browsers without the API navigate immediately
  with no dependency or custom animation fallback.
- **Intro door:** Enter on the title card scales the card to 1.08 and fades it
  over 420ms, then opens sign-in on its existing staged entrance. Reduced
  motion opens sign-in at once. This is the landing's one exception to the
  route timings.
- **Sign-out (web):** the deep-green veil is opaque from the first frame. A
  silent 6.0 s clip fades in over it and fills the viewport, played once.
  Skip (or Escape) ends it. "See you soon" fades in at 65% of the clip's real
  duration, in Great Vibes. The covering phase lasts until the session is gone
  and the clip has ended, failed, been skipped, or failed to start within
  2.5 s. Then the overlay fades out over `SIGN_OUT_REVEAL_MS` (800 ms) while
  the intro page is already mounted underneath at `/`. A failed sign-out
  stops the clip and keeps an opaque message cover while the saved session
  restores, so the sign-in screen is never mounted during the restore;   the cover then fades to the person's screen with a clear toast. If the restore is
  impossible, or does not answer within 8 s, the sign-in screen follows with a
  clear toast; a timeout reloads the page to release the hung auth request.
  Reduced motion
  skips the veil and opens the intro at once; the native app keeps its own
  sign-in screen and does not use this veil.
- **Navigation:** The active bottom-tab underline uses one shared element name,
  so it moves between tabs during supported View Transitions. It remains a
  static active-state underline when the API is unavailable.
- **Staged entrance:** one shared ladder reveals a screen's top-level groups
  once, stepped by `--motion-tempo`, and nothing is hidden behind it. The
  student home leads with its header and hero event; the check-in screen lands
  the program header, then the form, then the Today hint; the staff check-in
  screen lands the mode control, then the event picker, then the live view; the
  auth screen lands its audience picker, then the copy, then the form — and the
  copy re-reveals when the student/teacher choice changes, keyed so the form
  underneath never remounts.
- **Segmented control:** the active pill settles between tabs with opacity and
  a small scale instead of a background swap — no layout movement. Each tab
  owns its own pill, so option rows that wrap stay aligned, and keyboard focus
  stays on the tab being pressed.
- **Check-in form:** switching Scan QR / Enter code swaps a pane keyed to the
  tab, which arrives from the side of the choice that was picked in one
  `--motion-base` beat. The code-entry meter under the input fills with
  `scaleX` as characters land — a transform, so typing never reflows the form;
  the hint and the disabled button stay the authoritative signals.
- **Display lines:** headings that carry a moment — the check-in title, both
  confirmation headings, and the projector's event name — reveal from behind a
  static mask: the text slides up inside an `overflow` clip, so only `transform`
  moves. One settle per line, never letter-by-letter.
- **Drawn rule:** a short accent rule draws itself left to right beneath those
  headings, one tempo step behind the line — green on time, gold when late.
- **Arrow nudge:** an icon that promises a direction — the event picker's
  chevron — moves 4px toward it on hover or press.
- **Check-in:** only a server-confirmed *new* check-in draws the confirmation.
  The ring traces itself in 620ms, the check draws behind it in 360ms, and the
  copy and event details fade in as they finish — the whole sequence settles in
  about a second, and nothing waits on it. On-time uses green; late uses gold
  and explicit late text. The RPC is idempotent, so a repeat scan answers `ok`
  without a new row: that gets the calm already-checked-in card with no draw,
  and refusal/error keeps the error treatment and a distinct optional haptic
  pattern. Reduced motion shows the finished mark and copy immediately.
- **Live view:** starting a check-in lands the code panel first and the roster
  column second. The code panel is keyed to the session token, so a refreshed
  code re-arrives as an arrival rather than swapping pixels silently. The
  checked-in meter grows with `scaleX` instead of a width change, and both the
  checked-in and the missing count roll into place. The status dot breathes
  slowly while the roster polls.
- **Live roster:** a newly keyed check-in row arrives with a short upward move;
  the changed live count rolls into place. The waiting-for-the-first-scan label
  settles once into "live", and "Everyone's here" settles in when the last
  section empties. Polling and check-in remain usable throughout.
- **Attendance ring:** the ring settles in on first display; the numeric
  percentage remains visible and authoritative.
- **Sheet:** the panel settles upward. On touch, a downward drag dismisses it
  after 120px or a quick downward release; otherwise it snaps back. Escape and
  the close button remain available.
- **Skeleton:** a slow, subtle sheen uses a single transform-only sweep.
- **The packaged title card (public landing page, the whole page, once per
  session).** The owner-supplied `src/components/IntroVideo/IntroVideo.jsx`
  plays the owner's 10 s silent clip, writes the title on from 7.0 s to 9.2 s by
  moving a   mask, shows the subtitle at 9.2 s, and freezes on its last frame. After that
  the finished title drifts 7px over a 7 s cycle, and lifts 5px while the
  pointer is over its stage; the letters, a soft light and a small 3D tilt
  follow the pointer, and touch stops them on release. Reduced motion removes
  the drift and the lift. Skip is on screen from the first frame, and the card's own
  Replay plays it again. Reduced motion starts on the last frame and turns the
  pointer effects off. Its motion is self-contained in `IntroVideo.jsx` /
  `IntroVideo.css` (no shared tokens, no animation library); the colour
  exception is recorded in [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md). Its three
  controls take the app's control states from `src/index.css`: the amp face
  lightens and a soft gold glow answers hover or keyboard focus (owner request,
  13 December 2026), the 0.99 press, no lift and no backdrop blur. The
  reference's travelling shadows, amber lamp and Play / Stop switch are not
  carried over. Enter keeps the package's own short fade-in.
- **The full-screen loading splash and route skeleton.** Both use the title
  card's wordmark, fully visible on the first paint. There is no pen reveal and
  no drift: a soft glow sits on the letters and brightens on hover or touch.
  The splash and native opening use gold on the brand panel; the skeleton uses
  `--cue-green` on the page. Reduced motion makes the glow change instant; the
  title stays visible. The quote stays static.
- **The landing page has nothing else to animate.** The one line of notice under
  the card is static (owner request, 13 December 2026).

## Reference note

The reveal structure — masked title lines, left-to-right rule draws, arrow
nudges, a slow status breathe, and a `scaleX` progress fill — follows the
Mandalora Studios reference site (studiosmandalora.github.io/web). Only the
technique is borrowed: durations and travel are cut to app tempo (a 520ms
reveal from a 125% start against the reference's ~1.15s reveals), and its
branding, gradients, glows, custom cursor, and scroll-linked effects are not
used.

## Reduced motion and haptics

`prefers-reduced-motion: reduce` disables movement and transitions globally;
staggered groups mount immediately, because their delays are cleared along with
the animation, and all controls and state changes still work. Haptics use the browser's optional
`navigator.vibrate` API and are a no-op when unavailable. They are feedback,
never the only signal that an action succeeded or failed.

## Budget and validation

No animation library is added. CSS cubic-bezier presets and a small
`navigator.vibrate` guard cover the implemented needs without a runtime motion
dependency. The packaged title card brings its own CSS and adds no library.
Both camera paths are dynamically imported — the web reader by `QrScanner`, and
the iOS ML Kit plugin by `NativeQrScanner`; screen routes are lazy-loaded.

The hero and the programme band below it are static markup and a token palette;
they add no animation and no runtime cost.

Device frame pacing, haptic behavior, and the 60fps target still require
physical-device recording and review.
