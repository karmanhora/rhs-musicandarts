import { useEffect, useRef, useState } from "react";
import { pickMusicQuote } from "../lib/quotes";
import { cn, StaffMotif } from "./ui";

const SPLASH_TITLE = "RHS Attendance";
const SPLASH_NOTE_INDEX = SPLASH_TITLE.indexOf("H");
const WRITE_MS = 1500;

const prefersReducedMotion = () =>
  typeof window !== "undefined" &&
  !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** The title card's beamed-note "H", so the splash uses the same wordmark. */
function SplashBeamedNotes() {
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
 * The title card's wordmark, written on like the opening title.
 *
 * The pen reveal is the same gesture as `IntroVideo`: a mask sweeps left to
 * right, and a small gold light follows it. On the loading splash there is no
 * video clock to drive it, so it runs once on mount. Reduced motion starts
 * with the finished title and no drift.
 */
function SplashTitle() {
  const [done, setDone] = useState(() => prefersReducedMotion());
  const titleRef = useRef<HTMLDivElement>(null);
  const penRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (prefersReducedMotion()) return undefined;

    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / WRITE_MS);
      const eased = t * t * (3 - 2 * t);
      titleRef.current?.style.setProperty("--reveal", `${(eased * 112).toFixed(2)}%`);

      const pen = penRef.current;
      if (pen) {
        pen.style.opacity = t > 0 && t < 1 ? "1" : "0";
        pen.style.top = `${58 + Math.sin(t * 38) * 14 + Math.sin(t * 17) * 9}%`;
      }

      if (t < 1) {
        raf = requestAnimationFrame(tick);
      } else {
        setDone(true);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <div className={`loading-title${done ? " is-done" : ""}`} ref={titleRef}>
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
                {i === SPLASH_NOTE_INDEX ? <SplashBeamedNotes /> : ch}
              </span>
            )
          )}
        </h1>
        <span className="loading-title-pen" ref={penRef} aria-hidden="true" />
      </div>
    </div>
  );
}

export function MusicLoader() {
  return (
    <div className="music-loader" role="status" aria-label="Loading">
      {Array.from({ length: 3 }, (_, index) => (
        <span key={index} className="music-loader-icon" aria-hidden="true">
          {/* A metronome, not a note glyph: it is the app's own tempo/beat
              vocabulary, and the landing page keeps the musical notation.
              `currentColor` themes it from the surface that holds it — green
              on the app's page, white on the brand splash, brand ink in the
              native opening — so it never introduces a second palette. */}
          <svg viewBox="0 0 100 100" fill="currentColor">
            <ellipse
              transform="rotate(-21.283 49.994 75.642)"
              cx="50"
              cy="75.651"
              rx="19.347"
              ry="16.432"
            />
            <path d="M58.474 7.5h10.258v63.568H58.474z" />
          </svg>
        </span>
      ))}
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
 * No animation: it is text on a loading screen, and the loader or splash title
 * beside it is already moving. It therefore needs no reduced-motion branch.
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
 * loader and staff motif as the in-app loading surfaces, which keeps the app
 * feeling like one product rather than a separate shell.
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
        <div aria-hidden="true">
          <MusicLoader />
        </div>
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
        <SplashTitle />
        <p className="mt-1 text-sm text-white/70">{label}</p>
      </div>
      <LoadingQuote />
    </div>
  );
}
