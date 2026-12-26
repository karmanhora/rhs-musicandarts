import { useState } from "react";
import { Timer } from "lucide-react";
import { Button, Field, Input, Sheet, useToast } from "./ui";
import { setCheckinGraceMinutes } from "../lib/rpc";
import { MAX_CHECKIN_GRACE_MINUTES, MIN_CHECKIN_GRACE_MINUTES } from "../lib/checkin";

interface CheckinGraceSettingProps {
  programId: string;
  programName: string;
  graceMinutes: number;
  onSaved: (minutes: number) => void;
}

/**
 * Compact "Check-in window: N min" line and its edit sheet for a director.
 * Saves the per-program grace window; the hook's current value is passed in so
 * the screen and this control never hold two copies of the setting.
 */
export function CheckinGraceSetting({
  programId,
  programName,
  graceMinutes,
  onSaved,
}: CheckinGraceSettingProps) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("60");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function openSheet() {
    setDraft(String(graceMinutes));
    setError(null);
    setOpen(true);
  }

  async function save() {
    const minutes = Number(draft);
    if (
      !Number.isInteger(minutes) ||
      minutes < MIN_CHECKIN_GRACE_MINUTES ||
      minutes > MAX_CHECKIN_GRACE_MINUTES
    ) {
      setError(
        `Enter a whole number of minutes from ${MIN_CHECKIN_GRACE_MINUTES} to ${MAX_CHECKIN_GRACE_MINUTES}.`
      );
      return;
    }
    setSaving(true);
    setError(null);
    const { result, error: rpcError } = await setCheckinGraceMinutes(programId, minutes);
    setSaving(false);
    if (rpcError || !result?.ok) {
      setError(rpcError?.message || result?.message || "Could not save that check-in window.");
      return;
    }
    onSaved(typeof result?.grace_minutes === "number" ? result.grace_minutes : minutes);
    setOpen(false);
    toast.success(`Check-in now closes ${minutes} minutes after a timed event starts.`);
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-1">
        <p className="inline-flex items-center gap-2 text-[0.8125rem] text-[var(--cue-muted)]">
          <Timer aria-hidden="true" className="h-4 w-4 shrink-0 text-[var(--cue-gold)]" />
          <span>
            Check-in window:{" "}
            <span className="font-semibold text-[var(--cue-ink)]">{graceMinutes} min</span>
            <span className="hidden sm:inline"> after a timed event starts</span>
          </span>
        </p>
        <Button size="sm" variant="ghost" onClick={openSheet}>
          Adjust
        </Button>
      </div>

      <Sheet
        open={open}
        onClose={() => {
          if (!saving) setOpen(false);
        }}
        title="Check-in grace window"
        description={`${programName} · all timed events · default 60 minutes`}
        footer={
          <>
            <Button variant="secondary" block onClick={() => setOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button block loading={saving} onClick={() => void save()}>
              Save window
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field
            label="Minutes after a timed event starts"
            hint="5 to 240 minutes. Present for the first 10 minutes, Late after that until the window closes. All-day events use their end time (or 24 hours)."
            error={error}
          >
            <Input
              type="number"
              inputMode="numeric"
              min={MIN_CHECKIN_GRACE_MINUTES}
              max={MAX_CHECKIN_GRACE_MINUTES}
              step={1}
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                if (error) setError(null);
              }}
              aria-label="Check-in grace window in minutes"
            />
          </Field>
          <p className="type-meta">
            Students see a live “Check-in closes in …” countdown during the window. When it closes,
            anyone still marked absent can send an “I was here” claim for 48 hours after the event
            ends. Changing this affects every timed event in this program, including a check-in that
            is open right now. Saved attendance and decisions are not changed.
          </p>
        </div>
      </Sheet>
    </>
  );
}
