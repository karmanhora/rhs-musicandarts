/**
 * The full-screen control for the projected check-in code.
 *
 * The glyph pair is the Uiverse "expand" checkbox (by catraco): two corner
 * icons in one control, the expanded state swapping to the compressed one with
 * a short pop. Re-cut for this app: colour is `currentColor` from the cue
 * tokens (so it follows the surface it sits on), the target is 44px, the focus
 * ring is the shared one, and the pop uses the site's own easing and is removed
 * under reduced motion (`index.css`).
 *
 * It is a `<button aria-pressed>` rather than the original `<input type=checkbox>`:
 * the control opens and closes the classroom display — a dialog that is not
 * persisted anywhere — so a checkbox would promise a saved setting. The
 * accessible name is the action itself ("Full-screen display" / "Exit full
 * screen"), which is also what the QA guard clicks.
 */
export function FullScreenToggle({
  expanded,
  label,
  onToggle,
  autoFocus,
  block,
}: {
  /** True while the display is open: the glyph becomes the "compress" one. */
  expanded: boolean;
  /** The action, used as both the visible text and the accessible name. */
  label: string;
  onToggle: () => void;
  autoFocus?: boolean;
  block?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={expanded}
      autoFocus={autoFocus}
      onClick={onToggle}
      className={`cue-screen-toggle motion-press${block ? " cue-screen-toggle-block" : ""}`}
    >
      <span className="cue-screen-glyphs" aria-hidden="true">
        <svg className="cue-screen-glyph-expand" viewBox="0 0 448 512" focusable="false">
          <path d="M32 32C14.3 32 0 46.3 0 64v96c0 17.7 14.3 32 32 32s32-14.3 32-32V96h64c17.7 0 32-14.3 32-32s-14.3-32-32-32H32zM64 352c0-17.7-14.3-32-32-32s-32 14.3-32 32v96c0 17.7 14.3 32 32 32h96c17.7 0 32-14.3 32-32s-14.3-32-32-32H64V352zM320 32c-17.7 0-32 14.3-32 32s14.3 32 32 32h64v64c0 17.7 14.3 32 32 32s32-14.3 32-32V64c0-17.7-14.3-32-32-32H320zM448 352c0-17.7-14.3-32-32-32s-32 14.3-32 32v64H320c-17.7 0-32 14.3-32 32s14.3 32 32 32h96c17.7 0 32-14.3 32-32V352z" />
        </svg>
        <svg className="cue-screen-glyph-compress" viewBox="0 0 448 512" focusable="false">
          <path d="M160 64c0-17.7-14.3-32-32-32s-32 14.3-32 32v64H32c-17.7 0-32 14.3-32 32s14.3 32 32 32h96c17.7 0 32-14.3 32-32V64zM32 320c-17.7 0-32 14.3-32 32s14.3 32 32 32H96v64c0 17.7 14.3 32 32 32s32-14.3 32-32V352c0-17.7-14.3-32-32-32H32zM352 64c0-17.7-14.3-32-32-32s-32 14.3-32 32v96c0 17.7 14.3 32 32 32h96c17.7 0 32-14.3 32-32s-14.3-32-32-32H352V64zM320 320c-17.7 0-32 14.3-32 32v96c0 17.7 14.3 32 32 32s32-14.3 32-32V384h64c17.7 0 32-14.3 32-32s-14.3-32-32-32H320z" />
        </svg>
      </span>
      {label}
    </button>
  );
}
