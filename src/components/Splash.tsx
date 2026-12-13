import { useState } from "react";
import { pickMusicQuote } from "../lib/quotes";
import { cn, StaffMotif } from "./ui";

const SPLASH_TITLE = "RHS Attendance";
const SPLASH_NOTE_INDEX = SPLASH_TITLE.indexOf("H");

/** The title card's beamed-note "H", shared by both loading titles. */
function LoadingBeamedNotes() {
  return (
    <svg viewBox="20 12 330 412" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient
          id="splash-note-grad"
          gradientUnits="userSpaceOnUse"
          x1="0"
          y1="12"
          x2="0"
          y2="424"
        >
          <stop offset="0" stopColor="#fff3c6" />
          <stop offset="0.45" stopColor="#f0cd78" />
          <stop offset="1" stopColor="#c4902f" />
        </linearGradient>
      </defs>
      <g fill="url(#splash-note-grad)">
        <ellipse
          cx="82.3"
          cy="365.4"
          rx="64.9"
          ry="51.8"
          transform="rotate(149.7 82.3 365.4)"
        />
        <ellipse
          cx="287.4"
          cy="333.4"
          rx="64.7"
          ry="51.7"
          transform="rotate(149.9 287.4 333.4)"
        />
        <rect x="134.5" y="46" width="8" height="330" />
        <rect x="339.5" y="16" width="8" height="330" />
        <polygon points="134.5,47 347.5,15 347.5,43 134.5,75" />
      </g>
    </svg>
  );
}

/**
 * The title card's wordmark, always visible on a loading screen.
 *
 * The opening title writes itself on with a pen. A loading screen can leave
 * before that finishes, so this copy has no reveal and no drift: the title is
 * complete on the first paint. A soft glow keeps it alive at rest and
 * brightens under a pointer or a finger.
 *
 * The brand tone is gold on the green splash. The page tone is solid
 * `--cue-green`, so it keeps AA contrast on the app's page in both themes.
 */
export function LoadingTitle({ tone = "brand" }: { tone?: "brand" | "page" }) {
  const page = tone === "page";
  const [lit, setLit] = useState(false);
  const clear = () => setLit(false);

  return (
    <div
      className={`loading-title${page ? " loading-title--page" : ""}${
        lit ? " is-lit" : ""
      }`}
      onPointerDown={(event) => {
        if (event.pointerType !== "mouse") setLit(true);
      }}
      onPointerUp={clear}
      onPointerLeave={clear}
      onPointerCancel={clear}
    >
      <div className="loading-title-inner">
        <h1 className="loading-title-text" aria-label={SPLASH_TITLE}>
          {Array.from(SPLASH_TITLE).map((ch, i) =>
            ch === " " ? (
              <span key={i} className="loading-title-space" aria-hidden="true">
                {"\u00A0"}
              </span>
            ) : (
              <span
                key={i}
                className={
                  i === SPLASH_NOTE_INDEX
                    ? "loading-title-letter loading-title-note"
                    : "loading-title-letter"
                }
                aria-hidden="true"
              >
                {i === SPLASH_NOTE_INDEX ? <LoadingBeamedNotes /> : ch}
              </span>
            )
          )}
        </h1>
      </div>
    </div>
  );
}

/**
 * A musical line to read while something loads, one per mount.
 *
 * Picked once, in a state initialiser, rather than on every render: a quote
 * that reshuffles while you are reading it is worse than no quote at all. A
 * new mount is a new line — so a route change on the loading skeleton shows a
 * different one, which is the closest thing to "random" that does not move
 * text under a reader's eyes. `min-h-20` reserves two lines plus the
 * attribution, so switching between a short line and a long one does not jog
 * the logo above it.
 *
 * No animation: it is text on a loading screen. The title's glow is the only
 * response, so the quote needs no reduced-motion branch.
 */
export function LoadingQuote({
  tone = "onBrand",
  className,
}: {
  /** `onBrand` sits on the green splash; `onPage` sits on the app's own page. */
  tone?: "onBrand" | "onPage";
  className?: string;
}) {
  const [quote] = useState(() => pickMusicQuote());
  const onBrand = tone === "onBrand";

  return (
    <figure className={cn("mt-2 min-h-20 w-full max-w-sm", className)}>
      <blockquote
        className={cn(
          "text-sm leading-relaxed",
          onBrand ? "text-white/85" : "text-[var(--cue-muted)]"
        )}
      >
        &ldquo;{quote.text}&rdquo;
      </blockquote>
      {/* `.type-kicker` sets its own colour from an unlayered rule, so the
          utility needs `!` to take effect — same as the landing page's gold
          kicker on the green hero. */}
      <figcaption
        className={cn(
          "type-kicker mt-2",
          onBrand ? "text-[var(--cue-gold-on-brand)]!" : "text-[var(--cue-leaf)]!"
        )}
      >
        {quote.author}
      </figcaption>
    </figure>
  );
}

/**
 * The native app's opening moment.
 *
 * iOS cannot animate its launch storyboard, so the first thing the app can own
 * is this short branded handoff once the web view is alive. It uses the same
 * title and staff motif as the in-app loading surfaces. The title is visible
 * at once, so the short handoff always shows it.
 */
export function NativeOpeningScreen({ leaving = false }: { leaving?: boolean }) {
  return (
    <div
      aria-label="Opening RHS Music & Arts"
      aria-busy="true"
      className={cn(
        "app-opening fixed inset-0 z-[9999] flex flex-col items-center justify-center overflow-hidden bg-[var(--cue-brand-panel)] px-8 text-center text-[var(--cue-brand-ink)]",
        leaving && "pointer-events-none"
      )}
      data-leaving={leaving ? "true" : undefined}
      role="status"
    >
      <StaffMotif className="text-[var(--cue-brand-ink)] opacity-[0.14]" />
      <div className="app-opening-mark relative z-10 flex flex-col items-center gap-5">
        <img src="/logo.svg" alt="" className="h-16 w-16" />
        <div>
          <p className="type-wordmark text-lg leading-tight">RHS Music &amp; Arts</p>
          <p className="type-meta mt-1 text-[var(--cue-brand-ink)]/70!">
            Attendance · Events · Check-in
          </p>
        </div>
        {/* The overlay already has the status role and its own label. */}
        <LoadingTitle />
        <LoadingQuote className="mt-1 max-w-xs" />
      </div>
    </div>
  );
}

/** Brand-tinted splash used while we resolve the Supabase Auth session or the roster. */
export function Splash({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="safe-t flex h-full flex-col items-center justify-center gap-4 bg-band px-8 text-center text-white">
      <img src="/logo.svg" alt="" className="h-16 w-16 opacity-95" />
      <div>
        <LoadingTitle />
        <p className="mt-1 text-sm text-white/70">{label}</p>
      </div>
      <LoadingQuote />
    </div>
  );
}
