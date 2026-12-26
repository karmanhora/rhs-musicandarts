import { useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { Clock, Lock, MessageSquarePlus, RotateCcw, Send } from "lucide-react";
import {
  Alert,
  Badge,
  Button,
  Field,
  Poster,
  SegmentedControl,
  Sheet,
  Stage,
  Textarea,
  useToast,
} from "./ui";
import { useNow } from "../hooks/useNow";
import { CLAIM_REASON_MAX, claimState } from "../lib/corrections";
import {
  DEFAULT_CHECKIN_GRACE_MINUTES,
  checkinClosesLabel,
  correctionWindowLabel,
} from "../lib/checkin";
import { CORRECTION_STATUS_CHIP, CORRECTION_STATUS_LABEL, CLAIMED_ARRIVAL_LABEL } from "../lib/constants";
import { relativeDay } from "../lib/date";
import { createCorrectionRequest } from "../lib/rpc";
import posthog from "../lib/posthog";
import type { ClaimedArrival, CorrectionRequestRow, MyAttendanceRow } from "../lib/types";

/**
 * The student's "I was here" control for one absent event.
 *
 * It owns its sheet and its refusal messages; the parent only passes the row
 * and the student's claims, and re-reads both when `onChanged` resolves.
 * Nothing here can edit attendance — a claim only asks a reviewer to look.
 */
export function AttendanceClaim({
  row,
  claims,
  graceMinutes = DEFAULT_CHECKIN_GRACE_MINUTES,
  canClaim = true,
  onChanged,
}: {
  row: MyAttendanceRow;
  claims: CorrectionRequestRow[];
  graceMinutes?: number;
  /** Students only; staff previews and read-only views never see the button. */
  canClaim?: boolean;
  onChanged: () => Promise<void> | void;
}) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const now = useNow(30_000);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [arrival, setArrival] = useState<ClaimedArrival>("on_time");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  const state = useMemo(() => claimState(row, claims, now, graceMinutes), [row, claims, now, graceMinutes]);

  if (!canClaim || state.kind === "none") return null;

  const isResubmit = state.kind === "denied";
  const trimmed = reason.trim();

  function openSheet() {
    setReason("");
    setArrival("on_time");
    setError(null);
    setOpen(true);
  }

  function closeSheet() {
    if (submitting) return;
    setOpen(false);
  }

  async function submit() {
    if (inFlight.current) return;
    if (!trimmed) {
      setError("Add a short note so the director knows what happened.");
      return;
    }
    if (trimmed.length > CLAIM_REASON_MAX) {
      setError(`Keep it to ${CLAIM_REASON_MAX} characters or fewer.`);
      return;
    }
    inFlight.current = true;
    setSubmitting(true);
    setError(null);
    const { result, error: rpcError } = await createCorrectionRequest(row.id, trimmed, arrival);
    inFlight.current = false;
    setSubmitting(false);
    if (rpcError || !result?.ok) {
      const message = rpcError?.message || result?.message || "Could not send that request. Try again.";
      setError(message);
      // A stale screen (window just closed, staff already fixed it, someone
      // else submitted) is best repaired by re-reading the truth.
      if (/window|already|pending|recorded|resolved|archived|ended|closed|denied|extra/i.test(message)) {
        void onChanged();
      }
      return;
    }
    posthog.capture("correction_request_submitted", {
      event_id: row.id,
      claimed_arrival: arrival,
      resubmission: isResubmit,
    });
    toast.success(result.message || "Request sent to the director.");
    setOpen(false);
    await onChanged();
  }

  const windowClosesAt = row.correction_window_closes_at
    ? Date.parse(row.correction_window_closes_at)
    : NaN;

  let body: ReactNode = null;

  if (state.kind === "checkin_open") {
    body = (
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="inline-flex items-center gap-1.5 text-[0.8125rem] font-semibold text-[var(--cue-late)]">
          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
          {checkinClosesLabel(state.closesAt, now)}
        </span>
        <Button size="sm" variant="secondary" onClick={() => navigate("/checkin")}>
          Check in
        </Button>
      </div>
    );
  } else if (state.kind === "claim") {
    body = (
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <Button size="sm" variant="secondary" icon={<MessageSquarePlus className="h-4 w-4" />} onClick={openSheet}>
          I was here
        </Button>
        {Number.isFinite(windowClosesAt) ? (
          <span className="type-meta">{correctionWindowLabel(windowClosesAt, now)}</span>
        ) : null}
      </div>
    );
  } else if (state.kind === "pending") {
    body = (
      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
        <Badge className={CORRECTION_STATUS_CHIP.pending}>{CORRECTION_STATUS_LABEL.pending}</Badge>
        <span className="type-meta">{CLAIMED_ARRIVAL_LABEL[state.claim.claimed_arrival]} arrival claimed</span>
      </div>
    );
  } else if (state.kind === "approved") {
    body = (
      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
        <Badge className={CORRECTION_STATUS_CHIP.approved}>{CORRECTION_STATUS_LABEL.approved}</Badge>
        <span className="type-meta">{CLAIMED_ARRIVAL_LABEL[state.claim.claimed_arrival]}</span>
      </div>
    );
  } else if (state.kind === "superseded") {
    body = (
      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
        <Badge className={CORRECTION_STATUS_CHIP.superseded}>{CORRECTION_STATUS_LABEL.superseded}</Badge>
      </div>
    );
  } else if (state.kind === "denied") {
    body = (
      <div className="mt-1.5 space-y-1.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Badge className={CORRECTION_STATUS_CHIP.denied}>{CORRECTION_STATUS_LABEL.denied}</Badge>
          {state.claim.decision_note ? (
            <span className="type-meta">“{state.claim.decision_note}”</span>
          ) : null}
        </div>
        {state.canResubmit ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <Button size="sm" variant="secondary" icon={<RotateCcw className="h-3.5 w-3.5" />} onClick={openSheet}>
              Ask again
            </Button>
            {Number.isFinite(windowClosesAt) ? (
              <span className="type-meta">{correctionWindowLabel(windowClosesAt, now)} · one extra request</span>
            ) : null}
          </div>
        ) : (
          <p className="type-meta inline-flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            {state.locked && state.windowOpen
              ? "Second request used — no more requests for this event."
              : "Correction window closed."}
          </p>
        )}
      </div>
    );
  } else if (state.kind === "closed") {
    body = (
      <p className="type-meta mt-1.5 inline-flex items-center gap-1.5">
        <Lock className="h-3.5 w-3.5" aria-hidden="true" />
        Correction window closed
      </p>
    );
  }

  return (
    <>
      {body}
      <Sheet
        open={open}
        onClose={closeSheet}
        title={isResubmit ? "Ask again" : "I was here"}
        description={
          isResubmit
            ? "You can send one more request with a new note. The director will look at both."
            : "Tell the director how you arrived. They review every request by hand."
        }
        footer={
          <>
            <Button variant="secondary" block onClick={closeSheet} disabled={submitting}>
              Cancel
            </Button>
            <Button block loading={submitting} disabled={!trimmed} icon={<Send className="h-4 w-4" />} onClick={submit}>
              {isResubmit ? "Send again" : "Send to director"}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Stage motif className="px-4 py-4">
            <p className="type-kicker text-[var(--cue-gold-on-brand)]">Check-in correction</p>
            <Poster tone="stage" className="mt-2 text-[1.45rem]">
              {row.name}
            </Poster>
            <p className="mt-1.5 text-[0.8125rem] text-[var(--cue-stage-ink)] opacity-80">
              {relativeDay(row.date)}
              {Number.isFinite(windowClosesAt) ? ` · ${correctionWindowLabel(windowClosesAt, now)}` : ""}
            </p>
          </Stage>

          {isResubmit && state.kind === "denied" && state.claim.decision_note ? (
            <Alert tone="warn">
              The director wrote: “{state.claim.decision_note}”
            </Alert>
          ) : null}

          <Field label="When did you arrive?">
            <SegmentedControl<ClaimedArrival>
              options={[
                { value: "on_time", label: "On time" },
                { value: "late", label: "Late" },
              ]}
              value={arrival}
              onChange={setArrival}
              className="w-full"
            />
          </Field>

          <Field
            label="What happened?"
            hint={`${trimmed.length}/${CLAIM_REASON_MAX}`}
            error={error}
          >
            <Textarea
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                if (error) setError(null);
              }}
              maxLength={CLAIM_REASON_MAX}
              placeholder="I was at rehearsal but my phone was in my bag and I missed the QR code."
              rows={4}
            />
          </Field>
          <p className="type-meta">
            Only your directors and secretaries see this. It does not change your attendance until they approve it.
          </p>
        </div>
      </Sheet>
    </>
  );
}
