import { Link } from "react-router-dom";
import { Home } from "lucide-react";

/**
 * The 404.
 *
 * Every address the app does not own ends here rather than being quietly sent
 * home: a person who mistypes a link deserves to know the page is missing, not
 * to be left wondering why they landed somewhere else.
 *
 * The illustration follows the concept of the Uiverse 404 by srinivasaiml
 * ("hungry-cheetah-99", MIT — see docs/UIVERSE_COMPONENTS.md): one tilted card
 * floating on a coloured field, confetti, rings and a squiggle around it. The
 * card is a sheet of music here instead of a browser window, its palette is the
 * app's own tokens rather than the reference's cyan and pink, and the field is
 * flat: no gradient, no glow, no animation.
 */
export function NotFoundScreen() {
  return (
    <main className="safe-b mx-auto w-full max-w-2xl px-4 pb-10 pt-8 sm:px-6">
      <div className="cue-stagger flex flex-col items-center text-center">
        <p className="type-kicker">Error 404</p>
        <h1 className="type-title mt-1.5">This page isn&rsquo;t in the score</h1>
        <p className="type-meta mt-2 max-w-md">
          The address you opened is not part of the site. It may have been
          mistyped, or the page it belonged to has moved.
        </p>

        <NotFoundArt />

        <Link
          to="/"
          className="motion-press mt-6 inline-flex min-h-12 items-center justify-center gap-2 rounded-[var(--radius-control)] bg-[var(--cue-action)] px-5 text-[0.9375rem] font-semibold text-white hover:bg-[var(--cue-action-hover)]"
        >
          <Home aria-hidden="true" className="h-4 w-4" />
          Back to the home page
        </Link>
      </div>
    </main>
  );
}

/**
 * The illustration.
 *
 * Decorative and `aria-hidden` on purpose: it carries no text a screen reader
 * would need, and the heading above already says what happened. It is drawn
 * with the page's own tokens, so it follows both themes and any program
 * palette. A printed copy costs ink only for the paper-coloured card.
 */
function NotFoundArt() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 750 520"
      className="mx-auto mt-5 block h-auto w-full max-w-[26rem]"
    >
      {/* The field the card floats on. */}
      <circle cx="352" cy="248" r="196" className="fill-[var(--cue-leaf-soft)]" />

      {/* Rings, in the reference's spirit and in the app's leaf green. */}
      <g
        fill="none"
        strokeWidth="8"
        strokeLinecap="round"
        className="stroke-[var(--cue-leaf)]"
      >
        <path d="M610 196a62 62 0 0 1 62-62" />
        <path d="M634 222a86 86 0 0 1 86-86" opacity="0.55" />
      </g>
      <g
        fill="none"
        strokeWidth="8"
        className="stroke-[var(--cue-line-strong)]"
      >
        <path d="M96 330a48 48 0 0 0-48 48" />
      </g>

      {/* Confetti: gold and leaf dots, no third decorative colour. */}
      <g className="fill-[var(--cue-gold)]">
        <circle cx="150" cy="140" r="9" />
        <circle cx="205" cy="108" r="5" />
        <circle cx="596" cy="392" r="9" />
        <circle cx="638" cy="336" r="5" />
        <circle cx="252" cy="424" r="6" />
      </g>
      <g className="fill-[var(--cue-leaf)]">
        <circle cx="112" cy="222" r="6" />
        <circle cx="640" cy="150" r="7" />
        <circle cx="560" cy="452" r="5" />
      </g>

      {/* Speed lines, the reference's `left-lines`. */}
      <g strokeWidth="6" strokeLinecap="round" className="stroke-[var(--cue-gold)]">
        <path d="M176 352 96 412" />
        <path d="M186 368 106 428" />
        <path d="M196 384 116 444" />
      </g>

      {/* Crosshairs at the corners of the composition. */}
      <g strokeWidth="7" strokeLinecap="round" className="stroke-[var(--cue-gold)]">
        <path d="M658 96v-4M658 108v4M652 102h-4M664 102h4" />
        <path d="M120 468h-4M112 470h-4M116 460v-4M116 476v4" />
      </g>

      {/* The squiggle. */}
      <path
        d="M300 470c14 0 22-16 34-16s20 16 34 16 22-16 34-16 20 16 34 16"
        fill="none"
        strokeWidth="9"
        strokeLinecap="round"
        className="stroke-[var(--cue-leaf)]"
      />

      {/* The card: one sheet of music, tilted the way the reference tilts its. */}
      <g transform="rotate(-6 375 260)">
        <rect
          x="196"
          y="150"
          width="358"
          height="228"
          rx="12"
          className="fill-[var(--cue-panel)] stroke-[var(--cue-ink)]"
          strokeWidth="4"
        />
        {/* Five staff lines, held back so the numeral reads over them. */}
        <g strokeWidth="1.5" className="stroke-[var(--cue-line-strong)]">
          <path d="M222 214h306" />
          <path d="M222 232h306" />
          <path d="M222 250h306" />
          <path d="M222 268h306" />
          <path d="M222 286h306" />
        </g>
        <text
          x="375"
          y="318"
          textAnchor="middle"
          className="fill-[var(--cue-ink)] font-display"
          fontSize="132"
          fontWeight="600"
          letterSpacing="-4"
        >
          404
        </text>
        {/* One note on the staff, and its flag clear of the numeral. */}
        <g transform="translate(262 250) rotate(-10)">
          <ellipse rx="15" ry="11" className="fill-[var(--cue-gold)]" />
          <rect x="11" y="-84" width="4" height="84" className="fill-[var(--cue-gold)]" />
          <path
            d="M15-84c20 6 27 17 18 32"
            fill="none"
            strokeWidth="6"
            strokeLinecap="round"
            className="stroke-[var(--cue-gold)]"
          />
        </g>
        <g transform="translate(488 268) rotate(-10)">
          <ellipse rx="15" ry="11" className="fill-[var(--cue-leaf)]" />
          <rect x="11" y="-84" width="4" height="84" className="fill-[var(--cue-leaf)]" />
        </g>
      </g>
    </svg>
  );
}
