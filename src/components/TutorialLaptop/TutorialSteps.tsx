import type { MutableRefObject } from "react";

/**
 * The four check-in steps shown beside (desktop) or under (phone) the tutorial
 * video. They are plain text in the DOM; the arrows are decorative SVGs.
 */
export const STEPS = [
  { title: "Open the app", line: "Your next rehearsal, front and center" },
  { title: "Tap Check in", line: "Scan the QR or type the 8-character code" },
  { title: "You're in", line: "Instant confirmation, no paper sign-in sheet" },
  { title: "Done", line: "Your attendance record updates itself" },
] as const;

/**
 * When each step starts and ends, in seconds of the matching video. Measured
 * from the two real clips:
 *
 * - laptop (17.03s): splash and home loading until the Check in tap (~4.6s),
 *   code entry until the check-in transition (~11.6s), "You're checked in!"
 *   until the Done tap (~13.5s), then the checked-in home screen to the end.
 * - phone (14.67s): splash and home until the Check in tap (~4.8s), code entry
 *   with the keyboard until the check-in transition (~9.9s), "You're checked
 *   in!" until the Done tap (~11.45s), then the checked-in home to the end.
 */
export const STEP_RANGES: Record<
  "laptop" | "phone",
  readonly (readonly [number, number])[]
> = {
  laptop: [
    [0, 4.6],
    [4.6, 11.6],
    [11.6, 13.5],
    [13.5, 17.033],
  ],
  phone: [
    [0, 4.8],
    [4.8, 9.9],
    [9.9, 11.45],
    [11.45, 14.667],
  ],
};

function StepNumber({ n }: { n: number }) {
  return (
    <span className="tl-step-num" aria-hidden="true">
      {n}
    </span>
  );
}

/**
 * A hand-drawn-feel curved arrow pointing toward the device. The left arrow
 * points right and the right arrow is its mirror. pathLength={1} lets the
 * draw-in animation use stroke-dashoffset without measuring the path.
 */
export function StepArrow({ side }: { side: "left" | "right" }) {
  return (
    <svg
      className={`tl-arrow tl-arrow--${side}`}
      viewBox="0 0 72 44"
      aria-hidden="true"
      focusable="false"
    >
      <path className="tl-arrow-line" pathLength={1} d="M5 31 C 19 16, 39 8, 63 16" />
      <path
        className="tl-arrow-head"
        pathLength={1}
        d="M50 6 C 55 10, 59 13, 64 16 C 59 20, 54 25, 50 32"
      />
    </svg>
  );
}

function StepItem({
  index,
  side,
  active,
}: {
  index: number;
  side: "left" | "right";
  active: boolean;
}) {
  const step = STEPS[index];
  return (
    <li
      className={`tl-step tl-step--${side}${active ? " is-active" : ""}`}
      aria-current={active ? "step" : undefined}
    >
      {side === "right" ? <StepArrow side="right" /> : null}
      <div className="tl-step-text">
        <StepNumber n={index + 1} />
        <p className="tl-step-title">{step.title}</p>
        <p className="tl-step-line">{step.line}</p>
      </div>
      {side === "left" ? <StepArrow side="left" /> : null}
    </li>
  );
}

/** Steps 1 and 3 sit left of the laptop; steps 2 and 4 sit right. */
export function DesktopStepList({
  side,
  activeStep,
}: {
  side: "left" | "right";
  activeStep: number;
}) {
  const indexes = side === "left" ? [0, 2] : [1, 3];
  return (
    <ol className={`tl-steps tl-steps--${side}`}>
      {indexes.map((index) => (
        <StepItem key={index} index={index} side={side} active={index === activeStep} />
      ))}
    </ol>
  );
}

/**
 * Phone layout: a four-segment progress bar and only the active caption,
 * cross-fading as the video moves between steps. The progress fills are
 * written straight to the DOM (transform only) from the video's currentTime.
 */
export function MobileStepSync({
  activeStep,
  fillRefs,
}: {
  activeStep: number;
  fillRefs: MutableRefObject<(HTMLSpanElement | null)[]>;
}) {
  return (
    <div className="tl-mobile-sync">
      <div className="tl-progress" aria-hidden="true">
        {STEPS.map((_, i) => (
          <span key={i} className="tl-progress-seg">
            <span
              className="tl-progress-fill"
              ref={(el) => {
                fillRefs.current[i] = el;
              }}
            />
          </span>
        ))}
      </div>
      <div className="tl-mobile-captions">
        {STEPS.map((step, i) => {
          const active = i === activeStep;
          return (
            <div
              key={i}
              className={`tl-step tl-step--mobile${active ? " is-active" : ""}`}
              aria-hidden={!active}
            >
              <StepNumber n={i + 1} />
              <p className="tl-step-title">{step.title}</p>
              <p className="tl-step-line">{step.line}</p>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Reduced motion on the phone: all four captions stacked, static. */
export function StackedSteps() {
  return (
    <ol className="tl-steps tl-steps--stack">
      {STEPS.map((step, i) => (
        <li key={i} className="tl-step tl-step--stack">
          <StepNumber n={i + 1} />
          <div className="tl-step-text">
            <p className="tl-step-title">{step.title}</p>
            <p className="tl-step-line">{step.line}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}
