import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import IntroVideo from "../components/IntroVideo/IntroVideo";

/**
 * The public front door: the owner's packaged title card, and one line of
 * notice under it.
 *
 * The card is the whole page. It plays the owner's clip once per session
 * (`sessionStorage['rhs-intro-seen']`), writes the title on, holds its last
 * frame, and its Enter button is the way into the app, so it goes to
 * `/sign-in`. Its own Replay button plays the clip again.
 *
 * The marketing page that used to sit below it — the still hero with the
 * masthead and the two ways in, the member list, the program cards and the
 * footer band — was removed on 13 December 2026 at the owner's request ("I just
 * want this as one web landing page"). The notices stay: the line under the
 * card carries the copyright and the three public pages, which must be one tap
 * from the front door (docs/privacy/WEBSITE_LEGAL_CHANGES.md).
 */
const EXIT_MS = 420;

export function WelcomeScreen() {
  const navigate = useNavigate();
  const [leaving, setLeaving] = useState(false);

  // The card zooms toward the viewer, then sign-in opens with its own staged
  // entrance. A timed exit keeps the two animations from stacking.
  useEffect(() => {
    if (!leaving) return undefined;
    const id = window.setTimeout(() => {
      navigate("/sign-in", { viewTransition: false });
    }, EXIT_MS);
    return () => window.clearTimeout(id);
  }, [leaving, navigate]);

  const onEnter = () => {
    if (leaving) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      navigate("/sign-in", { viewTransition: false });
      return;
    }
    setLeaving(true);
  };

  return (
    <div className={`welcome-landing${leaving ? " is-leaving" : ""}`}>
      <IntroVideo onEnter={onEnter} />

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
