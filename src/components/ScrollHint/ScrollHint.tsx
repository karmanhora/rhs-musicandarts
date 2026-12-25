import { useEffect, useRef } from "react";
import { ChevronDown } from "lucide-react";
import gsap from "gsap";
import "./ScrollHint.css";

/**
 * The scroll cue that sits at the bottom of the title card once the intro has
 * finished or been skipped. It is a hint, not a control, so it never takes a
 * tap (pointer-events: none) and never changes the card's layout — the Enter
 * button keeps its place. It fades out as soon as the visitor starts scrolling.
 *
 * The chevron bounce is a GSAP loop, stopped when the hint hides, when motion
 * is reduced, or on unmount (gsap.context reverts every tween it made).
 */
export function ScrollHint({ visible, reduced }: { visible: boolean; reduced: boolean }) {
  const chevronRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    if (!visible || reduced) return undefined;
    const ctx = gsap.context(() => {
      gsap.to(chevronRef.current, {
        y: 6,
        duration: 0.65,
        repeat: -1,
        yoyo: true,
        ease: "sine.inOut",
      });
    });
    return () => ctx.revert();
  }, [visible, reduced]);

  return (
    <div
      className={`scroll-hint${visible ? " is-visible" : ""}`}
      aria-hidden={!visible}
    >
      <span className="scroll-hint-label">Scroll down to see more</span>
      <ChevronDown
        className="scroll-hint-chevron"
        ref={chevronRef}
        aria-hidden="true"
        size={24}
        strokeWidth={2.4}
      />
    </div>
  );
}
