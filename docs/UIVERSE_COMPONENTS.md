# Uiverse components, adapted

Four surfaces in the app take their shape from elements published on
[uiverse.io](https://uiverse.io). Every one is MIT-licensed. What ships here is
an **adaptation**: the structure and the interaction idea are the reference's,
while colours, type, spacing, motion and states are this app's tokens and
[docs/DESIGN_SYSTEM.md](DESIGN_SYSTEM.md). No third-party palette, gradient, glow
or glass was carried across.

| Where | Reference | Creator | What was kept | What changed |
| --- | --- | --- | --- | --- |
| Feedback form → **Send feedback** | [mi-series/wicked-sloth-7](https://uiverse.io/mi-series/wicked-sloth-7) | mi-series (Md Mainul Islam Satabddo) | A plate on a coloured base, at a slight angle; the press drops it onto its shadow | Green base and panel-coloured plate from the app's tokens instead of `#5cdb95` / `#f1f5f8`; no handwriting font (IBM Plex Sans); 48px plate height; tilt settles on hover; the in-flight state stops being pressable |
| Live check-in → **the code card** | [zeeshan_2112/shy-rattlesnake-3](https://uiverse.io/zeeshan_2112/shy-rattlesnake-3) | zeeshan_2112 (zeeshan khan) | The ticket structure: a head saying what the pass is for, a body, a perforation, and a stub | Purple neon, grid, holographic sweep, 3D tilt and barcode removed; panel surface, gold pass pill, one dashed tear with punched notches. The QR code, its white quiet zone, its size and the session behind it are untouched |
| Account settings → **Delete my account** | [ashif_6672/ordinary-squid-32](https://uiverse.io/ashif_6672/ordinary-squid-32) | ashif_6672 (Ashif) | A red pill that is unmistakably a different kind of action | Re-cut as a full-width tile with a red icon disc and a red left edge; `--cue-absent` instead of `#ef4444`; the countdown and undo are replaced by a typed confirmation in the app's own `ConfirmSheet` |
| `*` → **404 page** | [srinivasaiml/hungry-cheetah-99](https://uiverse.io/srinivasaiml/hungry-cheetah-99) | srinivasaiml (Srinivas Patchipala) | The concept: one tilted card floating on a coloured field, with confetti, rings, a squiggle, speed lines and crosshairs around it | The card is a sheet of music instead of a browser window; the palette is the app's tokens, not `#88dcd5` / `#f62c72` / `#ffe029`; the wrapper's `min-height: 600px` and the entry animation are dropped (motion must explain, not decorate) |

Code lives in:

- `src/index.css` — `.cue-submit-*`, `.cue-ticket-*`, `.cue-danger-*`
- `src/screens/FeedbackScreen.tsx` — the submit
- `src/components/LiveCheckIn.tsx` — the ticket
- `src/screens/AccountSettingsScreen.tsx` and `src/components/ui.tsx` (`ConfirmSheet`) — the deletion flow
- `src/screens/NotFoundScreen.tsx` — the 404, routed in `src/App.tsx` and `src/SignedInApp.tsx`

## Licence

The Uiverse elements named above are published under the MIT License. The
following notice applies to the original elements by the creators listed:

```
MIT License

Copyright (c) 2026 mi-series (Md Mainul Islam Satabddo)
Copyright (c) 2026 zeeshan_2112 (zeeshan khan)
Copyright (c) 2026 ashif_6672 (Ashif)
Copyright (c) 2026 srinivasaiml (Srinivas Patchipala)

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
