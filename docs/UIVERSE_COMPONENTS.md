# Uiverse components, adapted

Five surfaces in the app take their shape from elements published on
[uiverse.io](https://uiverse.io). Every one is MIT-licensed. What ships here is
an **adaptation**: the structure and the interaction idea are the reference's,
while colours, type, spacing, motion and states are this app's tokens and
[docs/DESIGN_SYSTEM.md](DESIGN_SYSTEM.md). No third-party palette, glow or glass
was carried across. The landing page's amplifier is the one reference whose
woven face and italic serif are kept, at the owner's request; its colours are
still mixed from the app's tokens.

| Where | Reference | Creator | What was kept | What changed |
| --- | --- | --- | --- | --- |
| Feedback form → **Send feedback** | [mi-series/wicked-sloth-7](https://uiverse.io/mi-series/wicked-sloth-7) | mi-series (Md Mainul Islam Satabddo) | A plate on a coloured base, at a slight angle; the press drops it onto its shadow | Green base and panel-coloured plate from the app's tokens instead of `#5cdb95` / `#f1f5f8`; no handwriting font (IBM Plex Sans); 48px plate height; tilt settles on hover; the in-flight state stops being pressable |
| Live check-in → **the code card** | [zeeshan_2112/shy-rattlesnake-3](https://uiverse.io/zeeshan_2112/shy-rattlesnake-3) | zeeshan_2112 (zeeshan khan) | The ticket structure: a head saying what the pass is for, a body, a perforation, and a stub | Purple neon, grid, holographic sweep, 3D tilt and barcode removed; panel surface, gold pass pill, one dashed tear with punched notches. The QR code, its white quiet zone, its size and the session behind it are untouched |
| Account settings → **Delete my account** | [ashif_6672/ordinary-squid-32](https://uiverse.io/ashif_6672/ordinary-squid-32) | ashif_6672 (Ashif) | A red pill that is unmistakably a different kind of action | Re-cut as a full-width tile with a red icon disc and a red left edge; `--cue-absent` instead of `#ef4444`; the countdown and undo are replaced by a typed confirmation in the app's own `ConfirmSheet` |
| `*` → **404 page** | [srinivasaiml/hungry-cheetah-99](https://uiverse.io/srinivasaiml/hungry-cheetah-99) | srinivasaiml (Srinivas Patchipala) | The concept: one tilted card floating on a coloured field, with confetti, rings, a squiggle, speed lines and crosshairs around it | The card is a sheet of music instead of a browser window; the palette is the app's tokens, not `#88dcd5` / `#f62c72` / `#ffe029`; the wrapper's `min-height: 600px` and the entry animation are dropped (motion must explain, not decorate) |
| Public landing page → **Enter, Skip and Replay** | [dexter-st/red-crab-98](https://uiverse.io/dexter-st/red-crab-98) | dexter-st | The amplifier face: gold piping around a woven grille, with an italic serif label | The Play / Stop switch, the travelling side shadows and the amber lamp are dropped, and the dark body around the face was removed and a soft gold hover glow was added at the owner's request (13 December 2026); the SVG noise filters become layered gradients; the button is styled directly, so the package's markup stays untouched; the colours are mixed from the house and gold tokens; Georgia italic for the labels; 44px, the app's ivory focus ring, the 0.99 press on Skip and Replay, and a darkening press on Enter |

Code lives in:

- `src/index.css` — `.cue-submit-*`, `.cue-ticket-*`, `.cue-danger-*`, `.welcome-landing .iv-*`
- `src/screens/FeedbackScreen.tsx` — the submit
- `src/components/LiveCheckIn.tsx` — the ticket
- `src/screens/AccountSettingsScreen.tsx` and `src/components/ui.tsx` (`ConfirmSheet`) — the deletion flow
- `src/screens/NotFoundScreen.tsx` — the 404, routed in `src/App.tsx` and `src/SignedInApp.tsx`

Each surface is re-written in the app's CSS and tokens rather than pasted:
Uiverse shows a trimmed snippet of the source, so the shape and the interaction
idea are the reference's and the code here is this project's. That is why
nothing in this file claims to reproduce an original file.

The landing page's wide pill (`Replay introduction`) was removed with the
footer that carried it on 13 December 2026, so its reference is no longer in the
shipped code and its notice is dropped below.

## Licence

The Uiverse elements named above are published under the MIT License. The
following notice applies to the original elements by the creators listed:

```
MIT License

Copyright (c) 2026 mi-series (Md Mainul Islam Satabddo)
Copyright (c) 2026 zeeshan_2112 (zeeshan khan)
Copyright (c) 2026 ashif_6672 (Ashif)
Copyright (c) 2026 srinivasaiml (Srinivas Patchipala)
Copyright (c) 2026 dexter-st

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

This notice covers the adapted elements only. The rest of this repository is
governed by [LICENSE](../LICENSE).
