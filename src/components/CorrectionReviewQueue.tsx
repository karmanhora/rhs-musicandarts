import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Hand, Timer, X } from "lucide-react";
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  Field,
  List,
  Poster,
  SectionTitle,
  SegmentedControl,
  Select,
  Sheet,
  Skeleton,
  Stage,
  Textarea,
  cn,
  useToast,
} from "./ui";
import { decideCorrectionRequest, listCorrectionRequests } from "../lib/rpc";
import type { CorrectionRequestRow, CorrectionStatus, EventRow } from "../lib/types";
import posthog from "../lib/posthog";
import {
  ATTENDANCE_STATUS_LABEL,
  CLAIMED_ARRIVAL_LABEL,
  CORRECTION_STATUS_CHIP,
  CORRECTION_STATUS_LABEL,
} from "../lib/constants";
import { relativeDay } from "../lib/date";
import { timeSinceEvent } from "../lib/corrections";

const CLAIM_STATUS_OPTIONS: { value: string; label: string }[] = [
  { value: "pending", label: "Pending" },
  { value: "approved", label: "Approved" },
  { value: "denied", label: "Denied" },
  { value: "superseded", label: "Resolved" },
  { value: "all", label: "All" },
];

function ClaimStatusBadge({ status }: { status: CorrectionStatus }) {
  return (
    <Badge className={cn(CORRECTION_STATUS_CHIP[status], "px-2 py-1")}>
      {CORRECTION_STATUS_LABEL[status]}
    </Badge>
  );
}

interface CorrectionReviewQueueProps {
  programId: string;
  events: EventRow[] | null;
  sectionOptions: { value: string; label: string }[];
  refreshKey: number;
}

/**
 * The reviewer's "I was here" check-in claims queue and its decision sheet.
 * Lives on `/absences` beside the absence queue; visible only to holders of
 * `correction.review`, and every RPC re-checks that capability.
 */
export function CorrectionReviewQueue({
  programId,
  events,
  sectionOptions,
  refreshKey,
}: CorrectionReviewQueueProps) {
  const { toast } = useToast();
  const [queue, setQueue] = useState<CorrectionRequestRow[] | null>(null);
  const [statusFilter, setStatusFilter] = useState("pending");
  const [eventFilter, setEventFilter] = useState("all");
  const [sectionFilter, setSectionFilter] = useState("all");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [deciding, setDeciding] = useState<CorrectionRequestRow | null>(null);
  const [decision, setDecision] = useState<"approved" | "denied">("approved");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  const loadQueue = useCallback(async () => {
    setLoading(true);
    try {
      const response = await listCorrectionRequests(programId, {
        status: statusFilter,
        event: eventFilter === "all" ? null : eventFilter,
        section: sectionFilter === "all" ? null : sectionFilter,
      });
      setQueue(response.rows);
      setMessage(response.message || null);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Could not load the check-in claims queue.");
      setQueue([]);
    } finally {
      setLoading(false);
    }
  }, [programId, statusFilter, eventFilter, sectionFilter]);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue, refreshKey]);

  const pendingCount = useMemo(
    () => (queue ?? []).filter((r) => r.status === "pending").length,
    [queue]
  );

  function openDecision(row: CorrectionRequestRow, choice: "approved" | "denied") {
    setDeciding(row);
    setDecision(choice);
    setNote("");
  }

  async function saveDecision() {
    if (!deciding) return;
    setSaving(true);
    const { result, error: rpcError } = await decideCorrectionRequest(deciding.id, decision, note);
    setSaving(false);
    if (rpcError || !result?.ok) {
      toast.error(rpcError?.message || result?.message || "Could not save that decision.");
      return;
    }
    posthog.capture("correction_request_decided", { decision });
    toast.success(
      decision === "approved"
        ? `${result?.message ?? "Check-in claim approved."} It is saved under the Approved tab.`
        : `${result?.message ?? "Check-in claim denied."} It is saved under the Denied tab.`
    );
    setDeciding(null);
    await loadQueue();
  }

  return (
    <>
      <section aria-labelledby="claim-queue">
        <SectionTitle
          className="mb-2"
          action={
            <span className="type-meta">
              {statusFilter === "pending" ? `${pendingCount} waiting` : `${queue?.length ?? 0} shown`}
            </span>
          }
        >
          <span id="claim-queue">Review queue</span>
        </SectionTitle>
        <p className="type-meta mb-2">
          Absent students can ask for a correction for 48 hours after the event. Approving marks
          them Present or Late as claimed; denying changes nothing.
        </p>

        <div className="mb-2 space-y-2">
          <SegmentedControl value={statusFilter} onChange={setStatusFilter} options={CLAIM_STATUS_OPTIONS} />
          <div className="flex gap-2">
            <Select
              aria-label="Filter claims by event"
              className="w-auto min-w-0 flex-1 basis-0"
              value={eventFilter}
              onChange={(e) => setEventFilter(e.target.value)}
            >
              <option value="all">All events</option>
              {(events ?? []).map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name} — {relativeDay(e.date)}
                </option>
              ))}
            </Select>
            {sectionOptions.length > 0 ? (
              <Select
                aria-label="Filter claims by section"
                className="w-auto min-w-0 flex-1 basis-0"
                value={sectionFilter}
                onChange={(e) => setSectionFilter(e.target.value)}
              >
                <option value="all">All sections</option>
                {sectionOptions.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </Select>
            ) : null}
          </div>
        </div>

        {message ? <Alert tone="error">{message}</Alert> : null}

        {queue === null || loading ? (
          <Skeleton className="h-48 w-full" />
        ) : queue.length === 0 ? (
          <div className="cue-card rounded-[var(--radius-panel)]">
            <EmptyState
              icon={<Hand className="h-4 w-4" />}
              title={statusFilter === "pending" ? "No check-in claims waiting" : "No claims match"}
              body={
                statusFilter === "pending"
                  ? "Students who were marked absent can claim a correction for 48 hours after the event. New claims land here for review."
                  : "Nothing matches this status, event and section. Widen the filters to see more."
              }
            />
          </div>
        ) : (
          <List>
            {queue.map((row) => {
              const endedMs = row.event_ended_at ?? row.event_end_date ?? row.event_date;
              return (
                <div key={row.id} className="px-4 py-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="flex min-w-0 flex-wrap items-baseline gap-2">
                      <span className="truncate font-semibold">{row.student_name}</span>
                      <span className="type-meta">{row.section || "No section"}</span>
                    </p>
                    <ClaimStatusBadge status={row.status} />
                  </div>
                  <p className="type-meta mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span>
                      {row.event_name} · {relativeDay(row.event_date)}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[var(--cue-muted)]">
                      <Timer className="h-3.5 w-3.5" aria-hidden="true" />
                      {timeSinceEvent(endedMs, row.event_date)}
                    </span>
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Badge
                      className={
                        row.claimed_arrival === "late"
                          ? "bg-[var(--cue-late-bg)] text-[var(--cue-late)]"
                          : "bg-[var(--cue-present-bg)] text-[var(--cue-present)]"
                      }
                    >
                      Claimed {CLAIMED_ARRIVAL_LABEL[row.claimed_arrival].toLowerCase()}
                    </Badge>
                    {row.current_attendance ? (
                      <span className="type-meta">
                        Roll now: {ATTENDANCE_STATUS_LABEL[row.current_attendance]}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-2 text-sm whitespace-pre-wrap">“{row.reason}”</p>

                  {row.decision_note ? (
                    <p className="type-meta mt-2">
                      {row.reviewed_by_name ? `${row.reviewed_by_name} wrote: ` : "Response: "}
                      “{row.decision_note}”
                    </p>
                  ) : null}

                  {row.status === "pending" ? (
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        icon={<Check className="h-4 w-4" />}
                        onClick={() => openDecision(row, "approved")}
                      >
                        Approve
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        icon={<X className="h-4 w-4" />}
                        onClick={() => openDecision(row, "denied")}
                      >
                        Deny
                      </Button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </List>
        )}
      </section>

      <Sheet
        open={deciding !== null}
        onClose={() => {
          if (!saving) setDeciding(null);
        }}
        title={deciding ? `${deciding.student_name}'s check-in claim` : "Check-in claim"}
        description={
          deciding
            ? `${deciding.section || "No section"} · ${deciding.event_name} · ${relativeDay(deciding.event_date)}`
            : undefined
        }
        footer={
          <>
            <Button variant="secondary" block onClick={() => setDeciding(null)} disabled={saving}>
              Cancel
            </Button>
            <Button block loading={saving} onClick={() => void saveDecision()}>
              Save decision
            </Button>
          </>
        }
      >
        {deciding ? (
          <div className="space-y-4">
            <Stage motif className="px-4 py-4">
              <p className="type-kicker text-[var(--cue-gold-on-brand)]">
                {CLAIMED_ARRIVAL_LABEL[deciding.claimed_arrival]} arrival claimed
              </p>
              <Poster tone="stage" className="mt-2 text-[1.45rem]">
                {deciding.student_name}
              </Poster>
              <p className="mt-1.5 text-[0.8125rem] text-[var(--cue-stage-ink)] opacity-80">
                {deciding.event_name} · {relativeDay(deciding.event_date)}
                {deciding.student_name
                  ? ` · ${timeSinceEvent(
                      deciding.event_ended_at ?? deciding.event_end_date ?? deciding.event_date,
                      deciding.event_date
                    )}`
                  : ""}
              </p>
            </Stage>

            <div className="cue-card rounded-[var(--radius-panel)] p-3">
              <p className="type-label">What the student wrote</p>
              <p className="mt-1 text-sm whitespace-pre-wrap">{deciding.reason}</p>
            </div>

            <Field label="Decision">
              <SegmentedControl
                value={decision}
                onChange={(value) => setDecision(value as "approved" | "denied")}
                options={[
                  { value: "approved", label: "Approve" },
                  { value: "denied", label: "Deny" },
                ]}
              />
            </Field>

            <Field label="Response (optional)" hint="The student sees this. It is not a staff note.">
              <Textarea
                value={note}
                maxLength={1000}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Approved — your section leader confirmed you were at warm-ups."
              />
            </Field>

            {decision === "approved" ? (
              <ul className="type-meta list-disc space-y-1 pl-4">
                <li>
                  Marks {deciding.student_name ?? "the student"}{" "}
                  {deciding.claimed_arrival === "late" ? "Late" : "Present"} for{" "}
                  {deciding.event_name} and recalculates their attendance percentage.
                </li>
                <li>Writes an audit entry with your name and notifies the student.</li>
                <li>
                  An excused or not-required mark stays as it is, and a roll staff already fixed is
                  not changed again.
                </li>
              </ul>
            ) : (
              <p className="type-meta">
                Denying changes no attendance. The student is notified with your response. They may
                ask one more time within the 48-hour window if this is their first denial.
              </p>
            )}
          </div>
        ) : null}
      </Sheet>
    </>
  );
}
