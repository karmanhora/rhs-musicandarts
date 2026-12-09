import { useEffect, useRef, useState } from "react";
import { isNativeApp } from "../lib/nativeAuth";
import { Button } from "./ui";
import { NativeQrScanner } from "./NativeQrScanner";

const ELEMENT_ID = "band-qr-reader";

/**
 * The same code, scanned twice within this window, is one scan. It absorbs the
 * decoder firing on consecutive frames; the parent's in-flight guard is what
 * makes the *submission* exactly once.
 */
const REPEAT_MS = 3000;

function cameraErrorMessage(error: unknown): string {
  if (!window.isSecureContext && !["localhost", "127.0.0.1"].includes(window.location.hostname)) {
    return "Camera scanning requires a secure HTTPS connection. Open the public school attendance website and allow camera access.";
  }

  /*
   * html5-qrcode does not pass `getUserMedia`'s rejection through unchanged: it
   * wraps it in its own error, which drops `DOMException.name`. Classifying on
   * the name alone therefore sent a blocked camera to the generic message.
   * Both the name and the text are read, so either shape is recognised.
   */
  const errorName =
    error && typeof error === "object" && "name" in error && typeof error.name === "string"
      ? error.name
      : "";
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const haystack = `${errorName} ${message}`.toLowerCase();

  if (/notallowed|permissiondenied|securityerror|permission|denied|not allowed/.test(haystack)) {
    return "Camera access is blocked. Allow camera access for this website in your browser or phone settings, then try again.";
  }
  if (/overconstrained/.test(haystack)) {
    return "The rear camera could not be opened. Try again or enter the check-in code instead.";
  }
  if (/notreadable|trackstarterror|in use|busy/.test(haystack)) {
    return "The camera is busy in another app. Close other camera apps and try again.";
  }
  if (/notfound|notsupported|no camera|devices not found/.test(haystack)) {
    return "No usable camera was found. Enter the check-in code instead.";
  }
  return "The camera could not start. Check this website’s camera permission, then try again or enter the check-in code.";
}

/**
 * Choose the camera implementation once per render. The iOS shell uses ML Kit's
 * native scanner; the website keeps the html5-qrcode fallback below.
 */
export function QrScanner(props: {
  active: boolean;
  onDecode: (text: string) => void;
  onError?: (message: string) => void;
  /** The camera is open and can see. Lets the parent drop a stale failure. */
  onReady?: () => void;
}) {
  if (isNativeApp()) return <NativeQrScanner {...props} />;
  return <WebQrScanner {...props} />;
}

/**
 * Web camera QR reader. `html5-qrcode` is imported lazily so the ~300 kB library
 * never lands in the initial bundle, and the camera is torn down the moment
 * `active` goes false (leaving a screen must always release the camera).
 *
 * `onDecode` and `onError` are read through refs on purpose: a parent that hands
 * over a new function identity on every render (a `useCallback` whose own deps
 * changed) used to restart the camera mid-scan, which is why a code under the
 * lens could stop being recognised. Only `active` — and an explicit retry —
 * start or stop the camera.
 */
function WebQrScanner({
  active,
  onDecode,
  onError,
  onReady,
}: {
  active: boolean;
  onDecode: (text: string) => void;
  onError?: (message: string) => void;
  onReady?: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const teardown = useRef<Promise<void>>(Promise.resolve());
  const lastHit = useRef<{ text: string; at: number }>({ text: "", at: 0 });
  const onDecodeRef = useRef(onDecode);
  const onErrorRef = useRef(onError);
  const onReadyRef = useRef(onReady);
  onDecodeRef.current = onDecode;
  onErrorRef.current = onError;
  onReadyRef.current = onReady;
  const [cameraState, setCameraState] = useState<"starting" | "ready" | "unavailable">("starting");
  /** Bumped by "Try again", so a failed camera start can be retried in place. */
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let instance: import("html5-qrcode").Html5Qrcode | null = null;
    setCameraState("starting");

    const previousTeardown = teardown.current;
    const start = (async () => {
      await previousTeardown;
      if (cancelled || !host.current) return;

      const { Html5Qrcode } = await import("html5-qrcode");
      if (cancelled || !host.current) return;

      instance = new Html5Qrcode(ELEMENT_ID, {
        verbose: false,
        // Chrome, Edge, Android and newer Safari expose a native barcode
        // detector. It decodes small or slightly blurred codes far better than
        // the JavaScript decoder, and html5-qrcode falls back by itself.
        experimentalFeatures: { useBarCodeDetectorIfSupported: true },
      });

      await instance.start(
        { facingMode: { ideal: "environment" } },
        {
          fps: 10,
          aspectRatio: 1,
          disableFlip: true,
          // WKWebView needs explicit, modest constraints; an unbounded request
          // can return a stream the inline video never renders.
          videoConstraints: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1280 },
            height: { ideal: 1280 },
          },
          qrbox: (width, height) => {
            const edge = Math.floor(Math.min(width, height) * 0.72);
            return { width: Math.min(edge, 320), height: Math.min(edge, 320) };
          },
        },
        (decoded) => {
          const now = Date.now();
          // The camera fires continuously; ignore the same code for 3s.
          if (decoded === lastHit.current.text && now - lastHit.current.at < REPEAT_MS) return;
          lastHit.current = { text: decoded, at: now };
          onDecodeRef.current(decoded);
        },
        () => {
          /* Per-frame "no QR found" is expected while the camera is searching. */
        }
      );

      // html5-qrcode creates the video element itself. On iOS it must carry the
      // playsinline attribute (not only the property) and fill the square well,
      // or Safari may open a native player or render a zero-height frame.
      const video = host.current?.querySelector<HTMLVideoElement>("video");
      if (video) {
        video.setAttribute("playsinline", "");
        video.setAttribute("webkit-playsinline", "true");
        video.muted = true;
        video.style.width = "100%";
        video.style.height = "100%";
        video.style.objectFit = "cover";
      }

      if (!cancelled) {
        setCameraState("ready");
        // A retry that works must also clear the error the first attempt left
        // on the form, or the camera is live under a red "access is blocked".
        onReadyRef.current?.();
      }
    })();

    void start.catch((error: unknown) => {
      if (!cancelled) {
        setCameraState("unavailable");
        onErrorRef.current?.(cameraErrorMessage(error));
      }
    });

    return () => {
      cancelled = true;
      teardown.current = (async () => {
        await start.catch(() => undefined);
        if (!instance) return;
        // A stop that fails (the stream already ended, the element unmounted)
        // must never leave the next scanner waiting: the chain continues, and
        // the error is reported rather than swallowed.
        try {
          if (instance.isScanning) await instance.stop();
        } finally {
          instance.clear();
        }
      })().catch((error: unknown) => {
        console.error("Could not stop the QR scanner cleanly.", error);
      });
    };
  }, [active, attempt]);

  return (
    <div
      className="relative mx-auto aspect-square w-full max-w-sm overflow-hidden rounded-[var(--radius-panel)] border border-[var(--cue-border)] bg-[#111713] text-center text-sm text-white"
      data-camera-state={cameraState}
    >
      <div
        id={ELEMENT_ID}
        ref={host}
        className="h-full w-full [&_video]:h-full [&_video]:w-full [&_video]:object-cover"
      />
      {cameraState !== "ready" ? (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 py-8">
          <p role="status">{cameraState === "starting" ? "Opening camera…" : "Camera unavailable. Enter the code instead."}</p>
          {cameraState === "unavailable" ? (
            <div className="pointer-events-auto">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setAttempt((value) => value + 1)}
              >
                Try camera again
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
