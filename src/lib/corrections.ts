import { DEFAULT_CHECKIN_GRACE_MINUTES, correctionWindow, checkinWindow } from "./checkin";
import { ATTENDANCE_STATUS_CHIP, ATTENDANCE_STATUS_LABEL } from "./constants";
import type { CorrectionRequestRow, MyAttendanceRow } from "./types";

/**
 * What the student can do about one attendance row. The server is still the
 * judge (it re-checks the 48-hour window, the pending claim and who is absent);
 * this only picks which control to show.
 */
export type ClaimState =
  | { kind: "none" }
  | { kind: "checkin_open"; closesAt: number }
  | { kind: "claim" }
  | { kind: "pending"; claim: CorrectionRequestRow }
  | { kind: "approved"; claim: CorrectionRequestRow }
  | { kind: "superseded"; claim: CorrectionRequestRow }
  | {
      kind: "denied";
      claim: CorrectionRequestRow;
      canResubmit: boolean;
      locked: boolean;
      windowOpen: boolean;
    }
  | { kind: "closed" };

function newestFirst(a: CorrectionRequestRow, b: CorrectionRequestRow): number {
  return Date.parse(b.created_at) - Date.parse(a.created_at);
}

/**
 * Pick the state for one attendance row from the student's own claims.
 *
 * Rules (mirroring `create_correction_request`):
 *   - only an absent row can be claimed;
 *   - while check-in is still open the row is not claimable yet;
 *   - one pending claim at a time;
 *   - one denied claim may be asked again once, inside the 48-hour window;
 *   - a second denial locks the event.
 */
export function claimState(
  row: Pick<
    MyAttendanceRow,
    "id" | "date" | "end_date" | "all_day" | "status" | "checkin_closes_at" | "correction_window_closes_at"
  >,
  claims: CorrectionRequestRow[],
  now = Date.now(),
  graceMinutes = DEFAULT_CHECKIN_GRACE_MINUTES
): ClaimState {
  if (row.status !== "absent") return { kind: "none" };

  const windowEvent = {
    date: row.date,
    end_date: row.end_date ?? null,
    all_day: row.all_day ?? false,
  };

  const checkinClosesAt = row.checkin_closes_at
    ? Date.parse(row.checkin_closes_at)
    : checkinWindow(windowEvent, now, graceMinutes).closesAt;
  if (Number.isFinite(checkinClosesAt) && now < checkinClosesAt) {
    return { kind: "checkin_open", closesAt: checkinClosesAt };
  }

  const mine = claims.filter((c) => c.event_id === row.id).sort(newestFirst);
  const pending = mine.find((c) => c.status === "pending");
  if (pending) return { kind: "pending", claim: pending };

  const windowClosesAt = row.correction_window_closes_at
    ? Date.parse(row.correction_window_closes_at)
    : correctionWindow(windowEvent, now, graceMinutes).closesAt;
  const windowOpen = Number.isFinite(windowClosesAt) && now <= windowClosesAt;

  const latest = mine[0];
  if (!latest) return windowOpen ? { kind: "claim" } : { kind: "closed" };

  if (latest.status === "denied") {
    if (!windowOpen) {
      return { kind: "denied", claim: latest, canResubmit: false, locked: mine.length >= 2, windowOpen: false };
    }
    if (mine.length >= 2) {
      return { kind: "denied", claim: latest, canResubmit: false, locked: true, windowOpen: true };
    }
    return { kind: "denied", claim: latest, canResubmit: true, locked: false, windowOpen: true };
  }
  if (latest.status === "approved") return { kind: "approved", claim: latest };
  if (latest.status === "superseded") return { kind: "superseded", claim: latest };
  return windowOpen ? { kind: "claim" } : { kind: "closed" };
}

/**
 * The badge an attendance list shows for one row. An unrecorded event whose
 * check-in is still open reads "Check-in open" (not "Absent") so a student
 * inside the grace window is not told they are already missing before they
 * have had their chance to check in.
 */
export function attendanceRowBadge(
  row: Pick<
    MyAttendanceRow,
    "id" | "date" | "end_date" | "all_day" | "status" | "checkin_closes_at" | "correction_window_closes_at"
  >,
  claims: CorrectionRequestRow[],
  now = Date.now(),
  graceMinutes = DEFAULT_CHECKIN_GRACE_MINUTES
): { key: string; label: string; chip: string } {
  if (row.status === "absent") {
    const state = claimState(row, claims, now, graceMinutes);
    if (state.kind === "checkin_open") {
      return {
        key: "checkin_open",
        label: "Check-in open",
        chip: "bg-[var(--cue-late-bg)] text-[var(--cue-late)]",
      };
    }
  }
  return {
    key: row.status,
    label: ATTENDANCE_STATUS_LABEL[row.status],
    chip: ATTENDANCE_STATUS_CHIP[row.status],
  };
}

/** How long ago an event ended, for the reviewer queue ("2 h ago", "3 days ago"). */
export function timeSinceEvent(endIso: string | null | undefined, eventDate: string, now = Date.now()): string {
  const end = endIso ? Date.parse(endIso) : Date.parse(eventDate);
  if (!Number.isFinite(end)) return "";
  const mins = Math.max(0, Math.floor((now - end) / 60_000));
  if (mins < 1) return "just ended";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "1 day ago" : `${days} days ago`;
}

/** Business rules shown next to the student's claim form. */
export const CLAIM_REASON_MAX = 280;
