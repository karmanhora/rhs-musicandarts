/**
 * The full-screen control for the projected check-in code.
 *
 * A bare icon, not a pill: the Uiverse "expand" checkbox (by catraco) reduced
 * to its glyph pair. One control holds both states — `aria-pressed` swaps the
 * corner glyphs and the incoming one pops in — so the expand/compress change
 * happens where the eye already is, not on a second button in the overlay.
 * Themed with the cue tokens: the glyph is `currentColor`, a 44px target, the
 * shared focus ring, and the site's own easing (reduced motion stops the pop).
 *
 * It is a `<button aria-pressed>` rather than the original `<input type=checkbox>`:
 * the control opens and closes the classroom display, a dialog that is not
 * persisted anywhere, so a checkbox would promise a saved setting. The name
 * stays "Full-screen display" in both states — the pressed state is what says
 * the display is on, so the name never contradicts it.
 */
export function FullScreenToggle({
  expanded,
  label,
  onToggle,
}: {
  /** True while the display is open: the glyph becomes the "compress" one. */
  expanded: boolean;
  /** The control's accessible name and tooltip; it does not change with state. */
  label: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={expanded}
      onClick={onToggle}
      className="cue-screen-toggle motion-press"
    >
      <span className="cue-screen-glyphs" aria-hidden="true">
        <svg className="cue-screen-glyph-expand" viewBox="0 0 448 512" focusable="false">
          <path d="M32 32C14.3 32 0 46.3 0 64v96c0 17.7 14.3 32 32 32s32-14.3 32-32V96h64c17.7 0 32-14.3 32-32s-14.3-32-32-32H32zM64 352c0-17.7-14.3-32-32-32s-32 14.3-32 32v96c0 17.7 14.3 32 32 32h96c17.7 0 32-14.3 32-32s-14.3-32-32-32H64V352zM320 32c-17.7 0-32 14.3-32 32s14.3 32 32 32h64v64c0 17.7 14.3 32 32 32s32-14.3 32-32V64c0-17.7-14.3-32-32-32H320zM448 352c0-17.7-14.3-32-32-32s-32 14.3-32 32v64H320c-17.7 0-32 14.3-32 32s14.3 32 32 32h96c17.7 0 32-14.3 32-32V352z" />
        </svg>
        <svg className="cue-screen-glyph-compress" viewBox="0 0 448 512" focusable="false">
          <path d="M160 64c0-17.7-14.3-32-32-32s-32 14.3-32 32v64H32c-17.7 0-32 14.3-32 32s14.3 32 32 32h96c17.7 0 32-14.3 32-32V64zM32 320c-17.7 0-32 14.3-32 32s14.3 32 32 32H96v64c0 17.7 14.3 32 32 32s32-14.3 32-32V352c0-17.7-14.3-32-32-32H32zM352 64c0-17.7-14.3-32-32-32s-32 14.3-32 32v96c0 17.7 14.3 32 32 32h96c17.7 0 32-14.3 32-32s-14.3-32-32-32H352V64zM320 320c-17.7 0-32 14.3-32 32v96c0 17.7 14.3 32 32 32s32-14.3 32-32V384h64c17.7 0 32-14.3 32-32s-14.3-32-32-32H320z" />
        </svg>
      </span>
    </button>
  );
}
