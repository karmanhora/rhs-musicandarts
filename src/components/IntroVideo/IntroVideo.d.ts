import type { ReactElement } from "react";

/**
 * Types for the intro package's `IntroVideo.jsx` (kept as shipped, per
 * rhs-intro-package/README.txt). The props mirror that file's signature: the
 * folder inside /public, the once-per-session rule, and the Enter action.
 */
export default function IntroVideo(props: {
  basePath?: string;
  playOnce?: boolean;
  onEnter?: () => void;
}): ReactElement;
