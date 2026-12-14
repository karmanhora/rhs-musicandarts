import { useCallback, useEffect, useRef, useState } from "react";
import { isNativeApp } from "../lib/nativeAuth";

const OUTRO_WEBM = "/outro/outro.webm";
const OUTRO_MP4 = "/outro/outro.mp4";
const OUTRO_POSTER = "/outro/first.jpg";
const START_FALLBACK_MS = 2500;
const CLOSING_LINE_AT = 0.65;

let outroPrefetched = false;

/**
 * Warm the one source this browser can play while the account sheet is open.
 * The outro runs only on the web; native has its own sign-in screen and never
 * pays for this download.
 */
export function prefetchOutro(): void {
  if (outroPrefetched || isNativeApp() || typeof document === "undefined") return;
  const reduced =
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ||
    document.documentElement.classList.contains("reduce-motion");
  if (reduced) return;
  outroPrefetched = true;

  const probe = document.createElement("video");
  const canWebm = probe.canPlayType('video/webm; codecs="vp9"') !== "";
  const link = document.createElement("link");
  link.rel = "prefetch";
  link.as = "video";
  link.href = canWebm ? OUTRO_WEBM : OUTRO_MP4;
  link.type = canWebm ? "video/webm" : "video/mp4";
  document.head.append(link);
}

type SignOutOutroProps = {
  phase: "covering" | "revealing";
  /** The session can leave the covering phase only after this fires. */
  onFinished: () => void;
};

type OutroOutcome = "ended" | "failed" | "skipped" | "timeout";

/**
 * The silent clip inside the sign-out veil.
 *
 * The veil is already opaque before this mounts. The video stays invisible
 * until it is actually playing, so a slow request shows the brand veil rather
 * than a poster. Every ending — natural, failed, skipped or the 2.5 s start
 * fallback — goes through one `settle` path and stops the video.
 */
export function SignOutOutro({ phase, onFinished }: SignOutOutroProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const skipRef = useRef<HTMLButtonElement>(null);
  const fallbackTimer = useRef<number | null>(null);
  const startedRef = useRef(false);
  const finishedRef = useRef(false);
  const [ready, setReady] = useState(false);
  const [outcome, setOutcome] = useState<OutroOutcome | null>(null);
  const [lineVisible, setLineVisible] = useState(false);

  const clearFallback = useCallback(() => {
    if (fallbackTimer.current !== null) {
      window.clearTimeout(fallbackTimer.current);
      fallbackTimer.current = null;
    }
  }, []);

  const settle = useCallback(
    (next: OutroOutcome) => {
      if (finishedRef.current) return;
      finishedRef.current = true;
      clearFallback();
      videoRef.current?.pause();
      setOutcome(next);
      if (next !== "ended") setLineVisible(false);
      onFinished();
    },
    [clearFallback, onFinished]
  );

  // Start from the first frame. A rejected autoplay is a failure, not a silent
  // wait: the veil fallback is better than a frozen poster.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return undefined;
    let cancelled = false;
    let attempted = false;

    const attempt = () => {
      if (cancelled || attempted || finishedRef.current) return;
      attempted = true;
      void video.play().catch(() => {
        if (!cancelled) settle("failed");
      });
    };

    if (video.readyState >= 2) {
      attempt();
    } else {
      video.addEventListener("loadeddata", attempt);
      video.addEventListener("canplay", attempt);
    }

    return () => {
      cancelled = true;
      video.removeEventListener("loadeddata", attempt);
      video.removeEventListener("canplay", attempt);
      video.pause();
    };
  }, [settle]);

  // If the clip has not started by 2.5 s, the old veil takes over.
  useEffect(() => {
    if (startedRef.current) return undefined;
    fallbackTimer.current = window.setTimeout(() => {
      if (!startedRef.current) settle("timeout");
    }, START_FALLBACK_MS);
    return clearFallback;
  }, [clearFallback, settle]);

  useEffect(() => {
    if (phase !== "covering") return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // The account sheet also listens for Escape. The outro is the topmost
      // surface, so it takes the key and ends itself instead of closing the
      // sheet underneath.
      event.preventDefault();
      event.stopPropagation();
      settle("skipped");
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [phase, settle]);

  // The sheet can still be mounted for a frame or two. Put the keyboard on the
  // one control the overlay offers instead of leaving it behind the veil.
  useEffect(() => {
    if (phase !== "covering") return;
    skipRef.current?.focus({ preventScroll: true });
  }, [phase]);

  const handlePlaying = () => {
    if (finishedRef.current) {
      videoRef.current?.pause();
      return;
    }
    startedRef.current = true;
    clearFallback();
    setReady(true);
  };

  const handleTimeUpdate = () => {
    const video = videoRef.current;
    if (!video || finishedRef.current || lineVisible) return;
    const duration = video.duration;
    if (
      Number.isFinite(duration) &&
      duration > 0 &&
      video.currentTime >= duration * CLOSING_LINE_AT
    ) {
      setLineVisible(true);
    }
  };

  const videoFailed = outcome === "failed" || outcome === "timeout";

  return (
    <>
      {!videoFailed ? (
        <video
          ref={videoRef}
          className={`signout-outro-video${ready ? " is-ready" : ""}`}
          autoPlay
          muted
          playsInline
          preload="auto"
          poster={OUTRO_POSTER}
          aria-hidden="true"
          onPlaying={handlePlaying}
          onTimeUpdate={handleTimeUpdate}
          onEnded={() => settle("ended")}
          onError={() => settle("failed")}
        >
          <source src={OUTRO_WEBM} type="video/webm" />
          <source src={OUTRO_MP4} type="video/mp4" />
        </video>
      ) : null}
      <p className={`signout-see-you${lineVisible ? " is-visible" : ""}`} aria-hidden="true">
        See you soon
      </p>
      {phase === "covering" && outcome === null ? (
        <button
          ref={skipRef}
          type="button"
          className="signout-skip"
          onClick={() => settle("skipped")}
        >
          Skip
        </button>
      ) : null}
    </>
  );
}
