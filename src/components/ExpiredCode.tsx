import { Timer } from "lucide-react";
import { cn } from "./ui";

/**
 * The one place that says a live code is over. It *replaces* the QR square
 * rather than fading it: a 25%-opacity code is still a square a camera can
 * read, and every scan of it earns the student "that code has expired".
 *
 * The projector card and the wall display both render this, so the words, the
 * sizes and the `data-qr="expired"` marker cannot drift apart.
 */
const LOOK = {
  card: {
    box: "aspect-square w-[15rem] max-w-full gap-2 rounded-[var(--radius-control)] p-4",
    icon: "h-6 w-6",
    title: "text-sm font-semibold",
    detail: "type-meta",
  },
  display: {
    box: "h-[min(48vh,76vw)] max-h-[32rem] w-[min(48vh,76vw)] max-w-[32rem] gap-3 rounded-[var(--radius-panel)] p-6",
    icon: "h-10 w-10",
    title: "text-2xl font-semibold",
    detail: "text-sm text-[var(--cue-muted)]",
  },
} as const;

export function ExpiredCode({
  size,
  detail,
}: {
  size: keyof typeof LOOK;
  /** The card and the wall display word the next step differently. */
  detail?: string;
}) {
  const look = LOOK[size];
  return (
    <div
      data-qr="expired"
      className={cn(
        "flex flex-col items-center justify-center border border-dashed border-[var(--cue-line-strong)] bg-white/70 text-center",
        look.box
      )}
    >
      <Timer aria-hidden="true" className={cn("text-[var(--cue-muted)]", look.icon)} />
      <p className={look.title}>This code has expired</p>
      <p className={look.detail}>{detail ?? "Start a new one to keep checking people in."}</p>
    </div>
  );
}
