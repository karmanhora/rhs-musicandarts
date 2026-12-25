import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { Link } from "react-router-dom";
import { useReducedMotion } from "../../hooks/useReducedMotion";
import "./TeacherSection.css";

/**
 * The director/teacher act below the cream tutorial section, on the web
 * landing page only. It stays on the site's cream stage and frames the
 * product as a concert program: eyebrow, serif headline, a single product
 * panel with demo attendance numbers, a director-tour frame, a program list
 * with roman numerals and dotted leaders, and a CTA in the landing's own
 * woven-gold Enter style. Demo data only — no real student names.
 *
 * Once the tour clip is supplied at `public/tutorial/director-tour.mp4`
 * (with `director-tour-poster.jpg`), set TOUR_VIDEO_READY to true. Until then
 * a 16:9 placeholder frame holds the same space and no file is requested.
 *
 * Entrance motion is one short rise/fade once the section scrolls into view;
 * reduced motion keeps everything static and the video paused with controls.
 */

/** Flip to true once the tour clip and poster exist in public/tutorial/. */
const TOUR_VIDEO_READY = false;
const TOUR_VIDEO_SRC = "/tutorial/director-tour.mp4";
const TOUR_VIDEO_POSTER = "/tutorial/director-tour-poster.jpg";

/** Demo-only program entries, written as a concert program. */
const PROGRAM_ITEMS = [
  { numeral: "I.", title: "Live Roster", detail: "check-ins in real time" },
  { numeral: "II.", title: "Absence Requests", detail: "approved in one tap" },
  { numeral: "III.", title: "Analytics", detail: "who is slipping, by section" },
  { numeral: "IV.", title: "Roles", detail: "director to student" },
] as const;

/** Demo-only attendance numbers for the product panel. */
const STATS = [
  { value: "42", label: "checked in" },
  { value: "6", label: "on the way" },
  { value: "0", label: "clipboards" },
] as const;

function NoteRule() {
  return (
    <svg
      className="ts-ornament"
      viewBox="0 0 160 24"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M0 12h58M102 12h58" stroke="currentColor" strokeWidth="1" />
      <ellipse cx="73" cy="16.5" rx="4.8" ry="3.6" fill="currentColor" transform="rotate(-18 73 16.5)" />
      <path
        d="M77.4 15.8V4.4l10-2.2v2.6l-6.4 1.4"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <ellipse cx="83" cy="6.9" rx="4.4" ry="3.3" fill="currentColor" transform="rotate(-18 83 6.9)" />
    </svg>
  );
}

function DirectorTour({ reduced }: { reduced: boolean }) {
  const frameRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [blocked, setBlocked] = useState(false);

  // Play while the frame is on screen, pause when it leaves. A refused
  // autoplay reveals native controls so the clip stays reachable.
  useEffect(() => {
    if (!TOUR_VIDEO_READY || reduced) return undefined;
    const frame = frameRef.current;
    const video = videoRef.current;
    if (!frame || !video) return undefined;

    const play = () => {
      const attempt = video.play();
      if (attempt) {
        attempt.catch(() => setBlocked(true));
      }
    };

    if (typeof IntersectionObserver === "undefined") {
      play();
      return () => video.pause();
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (entry.isIntersecting && entry.intersectionRatio >= 0.35) {
          play();
        } else if (!video.paused) {
          video.pause();
        }
      },
      { threshold: [0, 0.35, 0.6] }
    );
    observer.observe(frame);
    return () => {
      observer.disconnect();
      video.pause();
    };
  }, [reduced]);

  if (!TOUR_VIDEO_READY) {
    return (
      <div
        className="ts-tour ts-tour--placeholder"
        role="img"
        aria-label="Director tour preview. Video coming soon."
      >
        <span className="ts-tour-kicker">Director tour</span>
        <span className="ts-tour-soon">Video coming soon</span>
      </div>
    );
  }

  return (
    <div ref={frameRef} className="ts-tour ts-tour--video">
      <video
        ref={videoRef}
        className="ts-video"
        src={TOUR_VIDEO_SRC}
        poster={TOUR_VIDEO_POSTER}
        muted
        playsInline
        loop
        preload="none"
        controls={reduced || blocked}
        disablePictureInPicture
        aria-label="Director tour: attendance in the app"
      />
    </div>
  );
}

export function TeacherSection() {
  const { reduced } = useReducedMotion();
  const sectionRef = useRef<HTMLElement>(null);
  const [inView, setInView] = useState(false);

  useEffect(() => {
    if (reduced) return undefined;
    const el = sectionRef.current;
    if (!el) return undefined;
    if (typeof IntersectionObserver === "undefined") {
      setInView(true);
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { threshold: 0.12 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [reduced]);

  const className = `ts${reduced ? " is-reduced" : ""}${inView ? " is-in" : ""}`;

  return (
    <section ref={sectionRef} className={className} aria-labelledby="ts-title">
      <div className="ts-inner">
        <header className="ts-head">
          <p className="ts-eyebrow">REDMOND HIGH SCHOOL · MUSIC &amp; ARTS</p>
          <h2 id="ts-title" className="ts-title">
            Attendance, handled.
          </h2>
          <p className="ts-sub">For directors who&rsquo;d rather be conducting.</p>
          <NoteRule />
        </header>

        <div className="ts-panel" style={{ "--ts-i": 0 } as CSSProperties}>
          <div className="ts-panel-head">
            <h3 className="ts-ensemble">Jazz Ensemble</h3>
          </div>

          <dl className="ts-stats">
            {STATS.map((stat) => (
              <div key={stat.label} className="ts-stat">
                <dt className="ts-stat-label">{stat.label}</dt>
                <dd className="ts-stat-value">{stat.value}</dd>
              </div>
            ))}
          </dl>

          <DirectorTour reduced={reduced} />
        </div>

        <ol className="ts-program" aria-label="What directors get">
          {PROGRAM_ITEMS.map((item, i) => (
            <li
              key={item.title}
              className="ts-prog-row"
              style={{ "--ts-i": i + 1 } as CSSProperties}
            >
              <span className="ts-prog-num">{item.numeral}</span>
              <span className="ts-prog-title">{item.title}</span>
              <span className="ts-prog-leader" aria-hidden="true" />
              <span className="ts-prog-detail">{item.detail}</span>
            </li>
          ))}
        </ol>

        <div className="ts-action" style={{ "--ts-i": 5 } as CSSProperties}>
          <Link to="/sign-in" viewTransition className="ts-cta">
            Bring it to your program
          </Link>
          <p className="ts-proof">
            Built for Redmond High School Music &amp; Arts · Demo data shown
          </p>
        </div>
      </div>
    </section>
  );
}
