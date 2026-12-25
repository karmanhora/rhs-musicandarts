import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import IntroVideo from "../components/IntroVideo/IntroVideo";
import { ScrollHint } from "../components/ScrollHint/ScrollHint";
import { TutorialLaptop } from "../components/TutorialLaptop/TutorialLaptop";
import { TeacherSection } from "../components/TeacherSection/TeacherSection";
import { useReducedMotion } from "../hooks/useReducedMotion";
import { isNativeApp } from "../lib/nativeAuth";

/**
 * The public front door: the owner's packaged title card, the scroll-driven
 * laptop tutorial (web only), and one line of notice under it.
 *
 * The card plays the owner's clip once per session
 * (`sessionStorage['rhs-intro-seen']`), writes the title on, holds its last
 * frame, and its Enter button is the way into the app, so it goes to
 * `/sign-in`. Its own Replay button plays the clip again.
 *
 * When the card finishes or is skipped, a scroll cue pops in at the bottom of
 * the screen and fades out as soon as the visitor scrolls. Below the card, the
 * laptop opens with scroll and plays the check-in tutorial, then the cream
 * director/teacher section and the legal notice close the page. Inside the
 * Capacitor shell none of the new sections render, and the route itself still
 * goes to sign-in (see App.tsx).
 */
const EXIT_MS = 420;
const SEEN_KEY = "rhs-intro-seen";

function introAlreadyDone(): boolean {
  if (typeof window === "undefined") return false;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return true;
  try {
    return sessionStorage.getItem(SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

export function WelcomeScreen() {
  const navigate = useNavigate();
  const { reduced } = useReducedMotion();
  const [leaving, setLeaving] = useState(false);
  const [introDone, setIntroDone] = useState(introAlreadyDone);
  const [atTop, setAtTop] = useState(true);
  const [hintShown, setHintShown] = useState(false);
  const introWrapRef = useRef<HTMLDivElement>(null);

  const nativeShell = isNativeApp();

  // The card zooms toward the viewer, then sign-in opens with its own staged
  // entrance. A timed exit keeps the two animations from stacking.
  useEffect(() => {
    if (!leaving) return undefined;
    const id = window.setTimeout(() => {
      navigate("/sign-in", { viewTransition: false });
    }, EXIT_MS);
    return () => window.clearTimeout(id);
  }, [leaving, navigate]);

  // The intro package owns its own state; it marks the finished card with
  // `is-done` on its section. Watch for that class so the scroll cue follows
  // the clip ending, Skip, Replay (which removes it again) and the static path.
  useEffect(() => {
    const wrap = introWrapRef.current;
    if (!wrap) return undefined;

    const check = () => {
      const section = wrap.querySelector(".iv");
      setIntroDone(Boolean(section && section.classList.contains("is-done")));
    };
    check();

    const observer = new MutationObserver(check);
    observer.observe(wrap, {
      subtree: true,
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => observer.disconnect();
  }, []);

  // The cue is only for the top of the page: it hides once scrolling starts.
  useEffect(() => {
    const onScroll = () => setAtTop(window.scrollY <= 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Let the eye land on Enter first: the card's Enter button fades in over
  // 0.8s after a 0.4s delay, so the scroll cue waits about 1.1s after the card
  // is done before it pops in. It hides at once when scrolling starts or when
  // Replay puts the card back into its video state.
  useEffect(() => {
    if (!introDone || !atTop) {
      setHintShown(false);
      return undefined;
    }
    const id = window.setTimeout(() => setHintShown(true), 1100);
    return () => window.clearTimeout(id);
  }, [introDone, atTop]);

  const onEnter = useCallback(() => {
    if (leaving) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      navigate("/sign-in", { viewTransition: false });
      return;
    }
    setLeaving(true);
  }, [leaving, navigate]);

  return (
    <div className={`welcome-landing${leaving ? " is-leaving" : ""}`}>
      <div ref={introWrapRef} className="welcome-intro">
        <IntroVideo onEnter={onEnter} />
      </div>

      {!nativeShell && (
        <>
          <ScrollHint visible={hintShown && introDone && atTop} reduced={reduced} />
          <TutorialLaptop />
          <TeacherSection />
        </>
      )}

      <footer className="welcome-notice">
        <p>© 2026 Karman Hora. All Rights Reserved.</p>
        <nav aria-label="Legal">
          <Link to="/privacy" viewTransition>
            Privacy Policy
          </Link>
          <Link to="/terms" viewTransition>
            Terms of Use
          </Link>
          <Link to="/license" viewTransition>
            Copyright &amp; Licensing
          </Link>
        </nav>
      </footer>
    </div>
  );
}
