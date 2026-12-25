import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useReducedMotion } from "../../hooks/useReducedMotion";
import {
  DesktopStepList,
  MobileStepSync,
  StackedSteps,
  STEP_RANGES,
} from "./TutorialSteps";
import "./TutorialLaptop.css";

gsap.registerPlugin(ScrollTrigger);

/** Scroll progress after which the device counts as open and the video may start. */
const OPEN_AT = 0.68;

/** The desktop laptop serves tablet landscape and up; everything smaller gets the phone. */
const DESKTOP_QUERY = "(min-width: 1024px)";

type Device = "laptop" | "phone";

function readDesktop(): boolean {
  if (typeof window === "undefined") return true;
  return window.matchMedia?.(DESKTOP_QUERY).matches ?? true;
}

/** A single keycap. `w` is its width in key units (MacBook rows total 14.5). */
type Key = { label?: string; w: number; kind?: "power" };
const K = (label: string, w = 1, kind?: Key["kind"]): Key => ({ label, w, kind });
const letters = (s: string): Key[] => Array.from(s, (ch) => K(ch));

/** A MacBook-style key layout: function row, number row, QWERTY rows, arrows. */
const KEY_ROWS: Key[][] = [
  [
    K("esc", 1.5),
    ...Array.from({ length: 12 }, (_, i) => K(`F${i + 1}`)),
    K("", 1.5, "power"),
  ],
  [
    ...letters("`1234567890-="),
    K("delete", 1.5),
  ],
  [
    K("tab", 1.5),
    ...letters("qwertyuiop"),
    K("["),
    K("]"),
    K("\\"),
  ],
  [
    K("caps", 1.75),
    ...letters("asdfghjkl"),
    K(";"),
    K("'"),
    K("return", 1.75),
  ],
  [
    K("shift", 2.25),
    ...letters("zxcvbnm"),
    K(","),
    K("."),
    K("/"),
    K("shift", 2.25),
  ],
];

function Keycap({ k }: { k: Key }) {
  return (
    <span
      className={`tl-key${k.kind === "power" ? " tl-key--power" : ""}`}
      style={{ flex: `${k.w} 1 0` }}
    >
      {k.label ? <span className="tl-key-label">{k.label}</span> : null}
    </span>
  );
}

function MacKeyboard() {
  return (
    <div className="tl-keyboard" aria-hidden="true">
      <span className="tl-speaker tl-speaker--left" />
      <div className="tl-keyboard-well">
        {KEY_ROWS.map((row, r) => (
          <div key={r} className="tl-key-row">
            {row.map((k, i) => (
              <Keycap key={i} k={k} />
            ))}
          </div>
        ))}
        <div className="tl-key-row">
          <Keycap k={K("fn")} />
          <Keycap k={K("⌃")} />
          <Keycap k={K("⌥")} />
          <Keycap k={K("⌘", 1.25)} />
          <Keycap k={K("", 5)} />
          <Keycap k={K("⌘", 1.25)} />
          <Keycap k={K("⌥")} />
          <span className="tl-key tl-key--arrow" style={{ flex: "1 1 0" }}>
            <span className="tl-key-label">◀</span>
          </span>
          <span className="tl-key-stack">
            <span className="tl-key tl-key--arrow">
              <span className="tl-key-label">▲</span>
            </span>
            <span className="tl-key tl-key--arrow">
              <span className="tl-key-label">▼</span>
            </span>
          </span>
          <span className="tl-key tl-key--arrow" style={{ flex: "1 1 0" }}>
            <span className="tl-key-label">▶</span>
          </span>
        </div>
      </div>
      <span className="tl-speaker tl-speaker--right" />
    </div>
  );
}

/**
 * Scroll-driven check-in tutorial for the web landing page.
 *
 * One device renders per screen size. At 1024px and up it is the laptop: a
 * tall section holds a sticky stage, and scroll scrubs the lid from closed
 * (-116deg) to open (-8deg). Below 1024px it is a phone: scroll scrubs it up
 * from a tilted, scaled-down pose to a settled, flat stance. In both cases the
 * glow, the shadow and the screen light come up with it, and once the device is
 * open and the stage is in view, the matching <video> plays (muted, inline,
 * looped). Scrolling away pauses it; scrolling back resumes it.
 *
 * Only the active device's video is ever in the DOM, so phones never download
 * the desktop file and desktops never download the mobile file. Crossing the
 * breakpoint swaps the device, the video and the ScrollTrigger timeline.
 *
 * The laptop lid has two faces: the screen is on the inside only, and a dark
 * shell backs it, so the poster or video is never seen from the back of the
 * lid. The base is a real keyboard deck under the lid, not a flat strip.
 *
 * Step captions follow the video's own currentTime (never a separate timer):
 * on desktop two steps sit on each side of the laptop with curved arrows that
 * draw in when active; on the phone a four-segment progress bar fills under
 * the phone with one cross-fading caption. The loop restart resets to step 1,
 * and a viewing always starts at t=0 (splash, step 1), never inside the final
 * "Done" step where a loop can leave the video paused.
 *
 * Above the section is a short scroll-revealed heading; below the device and
 * captions is an Enter button (styled like the intro's) that fades and rises
 * in once the device has settled open, so visitors never scroll back up to
 * act. Reduced motion shows the heading static and the button visible.
 *
 * Only position: sticky is used — nothing is pinned and scroll is never
 * hijacked. Reduced motion gets a static open laptop or settled phone, all
 * four captions static, and a video with native controls, paused, no scrub.
 *
 * Mounted only on the web landing page (WelcomeScreen gates it on
 * !isNativeApp()).
 */
export function TutorialLaptop() {
  const { reduced } = useReducedMotion();
  const [desktop, setDesktop] = useState(readDesktop);
  const device: Device = desktop ? "laptop" : "phone";

  const sectionRef = useRef<HTMLElement>(null);
  const stickyRef = useRef<HTMLDivElement>(null);
  const lidRef = useRef<HTMLDivElement>(null);
  const phoneRef = useRef<HTMLDivElement>(null);
  const glowRef = useRef<HTMLDivElement>(null);
  const shadowRef = useRef<HTMLDivElement>(null);
  const screenLightRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const headRef = useRef<HTMLElement>(null);

  const progressRef = useRef(reduced ? 1 : 0);
  const inViewRef = useRef(false);
  const startedRef = useRef(false);
  const [playbackBlocked, setPlaybackBlocked] = useState(false);
  const [step, setStep] = useState(0);
  const [settled, setSettled] = useState(false);
  const [headIn, setHeadIn] = useState(false);
  const fillRefs = useRef<(HTMLSpanElement | null)[]>([]);

  // Follow the breakpoint so a resize or a rotation across 1024px swaps the
  // device. The effect below then rebuilds the ScrollTrigger timeline.
  useEffect(() => {
    const media = window.matchMedia?.(DESKTOP_QUERY);
    if (!media) return undefined;
    const onChange = (event: MediaQueryListEvent) => setDesktop(event.matches);
    setDesktop(media.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  // A new device starts from a clean state: the timeline sets its pose again,
  // the video gets one fresh play attempt and the observer reports view again.
  useEffect(() => {
    setPlaybackBlocked(false);
    setStep(0);
    setSettled(false);
    startedRef.current = false;
    progressRef.current = reduced ? 1 : 0;
    inViewRef.current = false;
  }, [device, reduced]);

  /** Start or pause the video from the current lid progress and visibility. */
  const syncVideo = useCallback(() => {
    if (reduced) return;
    const video = videoRef.current;
    if (!video) return;
    const shouldPlay = progressRef.current >= OPEN_AT && inViewRef.current;
    if (shouldPlay) {
      if (video.paused) {
        // A viewing always opens on the splash at t=0. The only other place a
        // paused video can sit is the end of the loop, inside the final "Done"
        // step, so never resume from there: restart at 0 with step 1 active.
        const ranges = STEP_RANGES[device];
        const finalStepStart = ranges[ranges.length - 1][0];
        const atFinalStep =
          video.readyState >= 1 &&
          (video.currentTime >= finalStepStart ||
            (Number.isFinite(video.duration) && video.currentTime >= video.duration - 0.05));
        if (!startedRef.current || atFinalStep) {
          if (video.readyState >= 1) {
            try {
              video.currentTime = 0;
            } catch {
              // Not seekable yet: a fresh video already starts at 0.
            }
          }
          setStep(0);
        }
        startedRef.current = true;
        const attempt = video.play();
        if (attempt) {
          attempt.catch(() => {
            // Autoplay was refused (for example by a strict browser setting):
            // show the native controls so the video is still reachable.
            setPlaybackBlocked(true);
          });
        }
      }
    } else if (!video.paused) {
      video.pause();
    }
  }, [reduced, device]);

  /** Scrub the device, glow, shadow, screen light and caption with scroll. */
  useEffect(() => {
    if (reduced) {
      progressRef.current = 1;
      syncVideo();
      return undefined;
    }

    const ctx = gsap.context(() => {
      const timeline = gsap.timeline({
        scrollTrigger: {
          trigger: sectionRef.current,
          // Begin as the section scrolls into view, so the closed laptop or
          // tilted phone is already there and moves with the first real scroll.
          start: "top 70%",
          end: "bottom bottom",
          scrub: 0.6,
          invalidateOnRefresh: true,
          onUpdate: (self) => {
            progressRef.current = self.progress;
            syncVideo();
            const open = self.progress >= OPEN_AT;
            setSettled((prev) => (prev === open ? prev : open));
          },
        },
      });

      if (device === "laptop") {
        timeline.fromTo(
          lidRef.current,
          // -116deg lays the lid flat on the deck plane (deck at 64deg), so a
          // closed laptop covers its keyboard; -8deg is the open stance.
          { rotationX: -116 },
          { rotationX: -8, ease: "power1.inOut", duration: 0.7 },
          0
        );
      } else {
        timeline.fromTo(
          phoneRef.current,
          // The phone starts tilted back and to the side, smaller and lower,
          // then rises and settles flat in the hand as the page scrolls.
          { rotationX: 24, rotationY: -12, rotationZ: 0, y: 72, scale: 0.84, opacity: 0.35 },
          {
            rotationX: 0,
            rotationY: 0,
            rotationZ: 0,
            y: 0,
            scale: 1,
            opacity: 1,
            ease: "power2.out",
            duration: 0.7,
          },
          0
        );
      }

      timeline
        .fromTo(
          glowRef.current,
          { opacity: 0, scale: 0.82 },
          { opacity: 1, scale: 1, duration: 0.7, ease: "power1.out" },
          0
        )
        .fromTo(
          shadowRef.current,
          { opacity: 0.12, scaleX: 0.55, scaleY: 0.55 },
          { opacity: 1, scaleX: 1, scaleY: 1, duration: 0.7, ease: "power1.out" },
          0
        )
        .fromTo(
          screenLightRef.current,
          { opacity: 0 },
          { opacity: device === "laptop" ? 0.55 : 0.45, duration: 0.7, ease: "power1.out" },
          0
        )
        // Hold the full timeline at 1.0 so the device finishes opening at 70%
        // of the scrub (and the video starts at OPEN_AT = 0.68), not at 100%.
        .to({}, { duration: 0.3 }, 0.7);
    }, sectionRef);

    return () => ctx.revert();
  }, [reduced, syncVideo, device]);

  /** Reveal the heading once, when it scrolls into view. */
  useEffect(() => {
    if (reduced) return undefined;
    const head = headRef.current;
    if (!head) return undefined;
    if (typeof IntersectionObserver === "undefined") {
      setHeadIn(true);
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setHeadIn(true);
          observer.disconnect();
        }
      },
      { threshold: 0.35 }
    );
    observer.observe(head);
    return () => observer.disconnect();
  }, [reduced]);

  /** Only play while the sticky stage is on screen. */
  useEffect(() => {
    const sticky = stickyRef.current;
    if (!sticky) return undefined;
    if (typeof IntersectionObserver === "undefined") {
      inViewRef.current = true;
      syncVideo();
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        inViewRef.current = entry.isIntersecting && entry.intersectionRatio >= 0.35;
        syncVideo();
      },
      { threshold: [0, 0.35, 0.6] }
    );
    observer.observe(sticky);
    return () => observer.disconnect();
  }, [syncVideo, device]);

  // Sync the step captions to the playing video: read currentTime on each
  // animation frame while it plays, and once on every play, pause, seek and
  // metadata event. A paused (scrolled-away) video freezes the captions as
  // they are; the loop wrap to currentTime 0 returns to step 1 on its own.
  useEffect(() => {
    if (reduced) return undefined;
    const video = videoRef.current;
    if (!video) return undefined;
    const ranges = STEP_RANGES[device];
    let frame = 0;
    let running = false;

    const apply = () => {
      const time = Number.isFinite(video.currentTime) ? Math.max(0, video.currentTime) : 0;
      let active = 0;
      for (let i = 0; i < ranges.length; i += 1) {
        if (time >= ranges[i][0]) active = i;
      }
      setStep((prev) => (prev === active ? prev : active));
      fillRefs.current.forEach((fill, i) => {
        if (!fill) return;
        const [start, end] = ranges[i];
        const last = i === ranges.length - 1;
        const span =
          last && Number.isFinite(video.duration) && video.duration > end
            ? video.duration - start
            : Math.max(0.001, end - start);
        const fraction = Math.min(1, Math.max(0, (time - start) / span));
        fill.style.transform = `scaleX(${fraction})`;
      });
    };

    const tick = () => {
      running = false;
      apply();
      if (!video.paused && !video.ended) {
        running = true;
        frame = requestAnimationFrame(tick);
      }
    };
    const startLoop = () => {
      if (running) return;
      running = true;
      frame = requestAnimationFrame(tick);
    };
    const onPause = () => {
      if (running) {
        running = false;
        cancelAnimationFrame(frame);
      }
      apply();
    };
    const onSeek = () => apply();

    video.addEventListener("play", startLoop);
    video.addEventListener("pause", onPause);
    video.addEventListener("timeupdate", onSeek);
    video.addEventListener("seeked", onSeek);
    video.addEventListener("loadedmetadata", onSeek);
    apply();
    if (!video.paused) startLoop();

    return () => {
      if (running) cancelAnimationFrame(frame);
      video.removeEventListener("play", startLoop);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("timeupdate", onSeek);
      video.removeEventListener("seeked", onSeek);
      video.removeEventListener("loadedmetadata", onSeek);
    };
  }, [device, reduced]);

  return (
    <>
    <header ref={headRef} className={`tl-head${headIn ? " is-in" : ""}`}>
      <div className="tl-head-inner">
        <p className="tl-eyebrow">HOW CHECK-IN WORKS</p>
        <h2 className="tl-heading">Check-in, without the paper sheet</h2>
      </div>
    </header>
    <section
      ref={sectionRef}
      className={`tl${reduced ? " is-reduced" : ""}`}
      aria-label="Check in with RHS Attendance"
    >
      <div ref={stickyRef} className="tl-sticky">
        <div ref={glowRef} className="tl-glow" aria-hidden="true" />

        {device === "laptop" ? (
          <div className="tl-layout">
            <DesktopStepList side="left" activeStep={reduced ? -1 : step} />
            <div className="tl-stage tl-stage--laptop">
            <div className="tl-laptop">
              <div ref={lidRef} className="tl-lid">
                <div className="tl-lid-front">
                  <div className="tl-bezel">
                    <div className="tl-screen">
                      <video
                        ref={videoRef}
                        className="tl-video"
                        src="/tutorial/student-check-in-desktop.mp4"
                        poster="/tutorial/student-check-in-desktop-poster.jpg"
                        muted
                        playsInline
                        loop
                        preload="none"
                        controls={reduced || playbackBlocked}
                        disablePictureInPicture
                        aria-label="Student check-in tutorial"
                      />
                      <div ref={screenLightRef} className="tl-screen-light" aria-hidden="true" />
                    </div>
                    <span className="tl-camera" aria-hidden="true" />
                  </div>
                </div>

                <div className="tl-lid-back" aria-hidden="true">
                  <span className="tl-lid-mark">RHS</span>
                </div>
              </div>

              <div className="tl-deck">
                <div className="tl-base" aria-hidden="true">
                  <span className="tl-hinge" />
                  <MacKeyboard />
                  <span className="tl-trackpad" />
                </div>
              </div>

              <div ref={shadowRef} className="tl-shadow" aria-hidden="true" />
            </div>
            </div>
            <DesktopStepList side="right" activeStep={reduced ? -1 : step} />
          </div>
        ) : (
          <>
            <div className="tl-stage tl-stage--phone">
            <div className="tl-phone">
              <div ref={phoneRef} className="tl-phone-body">
                <span className="tl-phone-btn tl-phone-btn--silent" aria-hidden="true" />
                <span className="tl-phone-btn tl-phone-btn--volup" aria-hidden="true" />
                <span className="tl-phone-btn tl-phone-btn--voldown" aria-hidden="true" />
                <span className="tl-phone-btn tl-phone-btn--power" aria-hidden="true" />
                <div className="tl-phone-screen">
                  <video
                    ref={videoRef}
                    className="tl-video"
                    src="/tutorial/student-check-in-mobile.mp4"
                    poster="/tutorial/student-check-in-mobile-poster.jpg"
                    muted
                    playsInline
                    loop
                    preload="none"
                    controls={reduced || playbackBlocked}
                    disablePictureInPicture
                    aria-label="Student check-in tutorial"
                  />
                  <div ref={screenLightRef} className="tl-screen-light" aria-hidden="true" />
                </div>
              </div>

              <div ref={shadowRef} className="tl-shadow tl-shadow--phone" aria-hidden="true" />
            </div>
            </div>
            {reduced ? <StackedSteps /> : <MobileStepSync activeStep={step} fillRefs={fillRefs} />}
          </>
        )}

        <Link
          to="/sign-in"
          viewTransition
          className={`tl-enter tl-cta${reduced || settled ? " is-open" : ""}`}
          tabIndex={reduced || settled ? undefined : -1}
          aria-hidden={reduced || settled ? undefined : true}
        >
          Enter
        </Link>
      </div>
    </section>
    </>
  );
}
