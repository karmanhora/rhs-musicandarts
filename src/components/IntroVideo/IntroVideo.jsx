import { useCallback, useEffect, useRef, useState } from 'react';
import './IntroVideo.css';

const TITLE = 'RHS Attendance';
const SUBTITLE = 'Redmond Performing Arts & Music';

// Seconds into the video when the pen starts / finishes writing the title.
const WRITE_START = 7.0;
const WRITE_END = 9.2;
const SUBTITLE_AT = 9.2;

const SEEN_KEY = 'rhs-intro-seen';

// The "H" in the title is drawn as a gold beamed pair of notes.
const NOTE_INDEX = TITLE.indexOf('H');

function BeamedNotes() {
  return (
    <svg viewBox="20 12 330 412" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="iv-note-grad" gradientUnits="userSpaceOnUse" x1="0" y1="12" x2="0" y2="424">
          <stop offset="0" stopColor="#fff3c6" />
          <stop offset="0.45" stopColor="#f0cd78" />
          <stop offset="1" stopColor="#c4902f" />
        </linearGradient>
      </defs>
      <g fill="url(#iv-note-grad)">
        <ellipse cx="82.3" cy="365.4" rx="64.9" ry="51.8" transform="rotate(149.7 82.3 365.4)" />
        <ellipse cx="287.4" cy="333.4" rx="64.7" ry="51.7" transform="rotate(149.9 287.4 333.4)" />
        <rect x="134.5" y="46" width="8" height="330" />
        <rect x="339.5" y="16" width="8" height="330" />
        <polygon points="134.5,47 347.5,15 347.5,43 134.5,75" />
      </g>
    </svg>
  );
}

const clamp01 = (n) => Math.min(1, Math.max(0, n));

const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function shouldSkipIntro(playOnce) {
  if (prefersReducedMotion()) return true;
  if (!playOnce) return false;
  try {
    return sessionStorage.getItem(SEEN_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Full-screen intro: plays a silent video, writes the title on in the last
 * seconds, freezes on the final frame, then lets the title react to the cursor.
 *
 * Props
 *  - basePath: folder (inside /public) holding the intro files. Default "/intro".
 *  - playOnce: only play the video once per browser session. Default true.
 *  - onEnter:  if provided, an "Enter" button appears after the intro.
 */
export default function IntroVideo({ basePath = '/intro', playOnce = true, onEnter }) {
  const [mode, setMode] = useState(() => (shouldSkipIntro(playOnce) ? 'static' : 'video'));
  const [done, setDone] = useState(() => shouldSkipIntro(playOnce));
  const [skipped, setSkipped] = useState(false);

  const videoRef = useRef(null);
  const titleRef = useRef(null);
  const stageRef = useRef(null);
  const innerRef = useRef(null);
  const orbRef = useRef(null);
  const penRef = useRef(null);
  const subRef = useRef(null);
  const lettersRef = useRef([]);
  const fx = useRef({
    x: 0, y: 0, ox: 0, oy: 0,
    active: false, orb: 0, rx: 0, ry: 0,
    cur: [], centers: [], stageW: 1, stageH: 1, raf: 0,
  });

  /* ---------- finishing the intro ---------- */

  const finish = useCallback((viaSkip = false) => {
    if (viaSkip) {
      setSkipped(true);
      videoRef.current?.pause();
    }
    setDone(true);
    try {
      sessionStorage.setItem(SEEN_KEY, '1');
    } catch {
      /* private mode etc. */
    }
  }, []);

  const replay = useCallback(() => {
    const v = videoRef.current;
    if (v) v.currentTime = 0;
    setSkipped(false);
    setDone(false);
    setMode('video');
  }, []);

  /* ---------- drive the write-on from the video clock ---------- */

  useEffect(() => {
    if (mode !== 'video' || done) return undefined;
    const v = videoRef.current;
    if (!v) return undefined;

    v.muted = true;
    const playing = v.play();
    if (playing && playing.catch) playing.catch(() => finish(true)); // autoplay blocked

    let raf = 0;
    const tick = () => {
      const t = v.currentTime || 0;
      const w = clamp01((t - WRITE_START) / (WRITE_END - WRITE_START));
      const eased = w * w * (3 - 2 * w);

      titleRef.current?.style.setProperty('--reveal', `${(eased * 112).toFixed(2)}%`);

      const pen = penRef.current;
      if (pen) {
        pen.style.opacity = w > 0 && w < 1 ? '1' : '0';
        pen.style.top = `${58 + Math.sin(t * 38) * 14 + Math.sin(t * 17) * 9}%`;
      }
      subRef.current?.classList.toggle('is-on', t >= SUBTITLE_AT);

      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [mode, done, finish]);

  /* ---------- cursor-reactive title ---------- */

  const measure = useCallback(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const f = fx.current;
    const sr = stage.getBoundingClientRect();
    f.stageW = sr.width || 1;
    f.stageH = sr.height || 1;
    f.centers = lettersRef.current.map((el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left - sr.left + r.width / 2, y: r.top - sr.top + r.height / 2 };
    });
  }, []);

  const runFx = useCallback(() => {
    const f = fx.current;
    if (f.raf) return;

    const step = () => {
      f.raf = 0;
      const R = Math.max(70, f.stageW * 0.12); // radius of influence
      let busy = f.active;

      lettersRef.current.forEach((el, i) => {
        const c = f.centers[i];
        if (!el || !c) return;
        const dx = f.x - c.x;
        const dy = f.y - c.y;
        const target = f.active ? Math.exp(-(dx * dx + dy * dy) / (R * R)) : 0;
        const prev = f.cur[i] || 0;
        const v = prev + (target - prev) * 0.18;
        f.cur[i] = v;

        if (v < 0.003 && !f.active) {
          el.style.transform = '';
          el.style.filter = '';
          return;
        }
        busy = true;
        const lean = Math.max(-1, Math.min(1, dx / R));
        el.style.transform =
          `translateY(${(-v * 18).toFixed(2)}px) scale(${(1 + v * 0.35).toFixed(3)}) ` +
          `rotate(${(-lean * v * 9).toFixed(2)}deg)`;
        el.style.filter =
          `brightness(${(1 + v * 0.6).toFixed(3)}) ` +
          `drop-shadow(0 0 ${(5 + v * 24).toFixed(1)}px rgba(255,196,90,${(0.35 + v * 0.6).toFixed(2)}))`;
      });

      // soft light that follows the cursor
      f.orb += ((f.active ? 1 : 0) - f.orb) * 0.12;
      f.ox += (f.x - f.ox) * 0.2;
      f.oy += (f.y - f.oy) * 0.2;
      const orb = orbRef.current;
      if (orb) {
        orb.style.opacity = (f.orb * 0.85).toFixed(3);
        orb.style.transform = `translate(${f.ox.toFixed(1)}px, ${f.oy.toFixed(1)}px) translate(-50%, -50%)`;
      }

      // gentle 3D tilt toward the cursor
      const ryT = f.active ? (f.x / f.stageW - 0.5) * 10 : 0;
      const rxT = f.active ? -(f.y / f.stageH - 0.5) * 8 : 0;
      f.ry += (ryT - f.ry) * 0.1;
      f.rx += (rxT - f.rx) * 0.1;
      const inner = innerRef.current;
      if (inner) {
        inner.style.transform = `perspective(900px) rotateX(${f.rx.toFixed(2)}deg) rotateY(${f.ry.toFixed(2)}deg)`;
      }

      if (f.orb > 0.01 || Math.abs(f.rx) > 0.02 || Math.abs(f.ry) > 0.02) busy = true;
      if (busy) {
        f.raf = requestAnimationFrame(step);
      } else {
        if (inner) inner.style.transform = '';
        if (orb) orb.style.opacity = '0';
      }
    };

    f.raf = requestAnimationFrame(step);
  }, []);

  useEffect(() => {
    if (!done) return undefined;
    const run = () => measure();
    const id = requestAnimationFrame(run);
    document.fonts?.ready.then(run);
    window.addEventListener('resize', run);
    return () => {
      cancelAnimationFrame(id);
      window.removeEventListener('resize', run);
    };
  }, [done, measure]);

  useEffect(() => {
    const f = fx.current;
    return () => cancelAnimationFrame(f.raf);
  }, []);

  const onMove = (e) => {
    if (!done || prefersReducedMotion()) return;
    const f = fx.current;
    const stage = stageRef.current;
    if (!stage) return;
    const r = stage.getBoundingClientRect();
    f.x = e.clientX - r.left;
    f.y = e.clientY - r.top;
    if (!f.active) {
      if (!f.raf) measure(); // letters are at rest, safe to re-measure
      f.ox = f.x;
      f.oy = f.y;
      f.active = true;
    }
    runFx();
  };

  const onLeave = () => {
    fx.current.active = false;
    runFx();
  };

  const onPointerUp = (e) => {
    if (e.pointerType !== 'mouse') onLeave(); // touch: stop when the finger lifts
  };

  /* ---------- render ---------- */

  return (
    <section className={`iv${done ? ' is-done' : ''}`} aria-label="RHS Attendance intro">
      {done && (
        <div className="iv-bg" style={{ backgroundImage: `url(${basePath}/last.jpg)` }} />
      )}

      {mode === 'video' && (
        <video
          ref={videoRef}
          className={`iv-video${skipped ? ' is-hidden' : ''}`}
          poster={`${basePath}/first.jpg`}
          muted
          playsInline
          autoPlay
          preload="auto"
          disablePictureInPicture
          onEnded={() => finish(false)} /* stays frozen on the final frame */
        >
          <source src={`${basePath}/rhs-intro.webm`} type='video/webm; codecs="vp9"' />
          <source
            src={`${basePath}/rhs-intro.mp4`}
            type="video/mp4"
            onError={() => finish(true)}
          />
        </video>
      )}

      <div className="iv-title" ref={titleRef}>
        <div
          className="iv-stage"
          ref={stageRef}
          onPointerMove={onMove}
          onPointerDown={onMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onLeave}
          onPointerLeave={onLeave}
        >
          <div className="iv-orb" ref={orbRef} aria-hidden="true" />
          <div className="iv-inner" ref={innerRef}>
            <h1 className="iv-text" aria-label={TITLE}>
              {Array.from(TITLE).map((ch, i) =>
                ch === ' ' ? (
                  <span key={i} className="iv-space" aria-hidden="true">{'\u00A0'}</span>
                ) : (
                  <span
                    key={i}
                    className={i === NOTE_INDEX ? 'iv-letter iv-note' : 'iv-letter'}
                    aria-hidden="true"
                    ref={(el) => { lettersRef.current[i] = el; }}
                  >
                    {i === NOTE_INDEX ? <BeamedNotes /> : ch}
                  </span>
                ),
              )}
            </h1>
            <span className="iv-pen" ref={penRef} aria-hidden="true" />
          </div>
        </div>

        <p className="iv-sub" ref={subRef}>{SUBTITLE}</p>

        {onEnter && (
          <button type="button" className="iv-enter" onClick={onEnter}>
            Enter
          </button>
        )}
      </div>

      {!done && (
        <button type="button" className="iv-skip" onClick={() => finish(true)}>
          Skip intro
        </button>
      )}
      {done && (
        <button type="button" className="iv-replay" onClick={replay}>
          Replay intro
        </button>
      )}
    </section>
  );
}
