import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  CalendarDays,
  Check,
  ChevronDown,
  ClipboardList,
  QrCode,
  Search,
  StickyNote,
  Users,
} from "lucide-react";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  ConfirmSheet,
  EmptyState,
  Field,
  Input,
  Metric,
  MetricStrip,
  PageHeader,
  Poster,
  SegmentedControl,
  Select,
  Sheet,
  Skeleton,
  Stage,
  TempoBars,
  Textarea,
  Toggle,
  cn,
  useToast,
} from "../components/ui";
import { MakeupEmailPanel } from "../components/MakeupEmailComposer";
import { CheckinGraceSetting } from "../components/CheckinGraceSetting";
import { fetchAttendance, fetchEvents, fetchRoster, fetchStaffNotes } from "../lib/queries";
import { markAttendanceBulk, overrideAttendanceWithReason } from "../lib/rpc";
import { checkinWindow } from "../lib/checkin";
import posthog from "../lib/posthog";
import { useNow } from "../hooks/useNow";
import { useCheckinGrace } from "../hooks/useCheckinGrace";
import type { AttendanceRow, AttendanceStatus, EventRow, RosterMember } from "../lib/types";
import { usePrograms } from "../hooks/usePrograms";
import {
  ATTENDANCE_MEANING,
  ATTENDANCE_STATUS_CHIP,
  ATTENDANCE_STATUS_LABEL,
  eventTypeChip,
  eventTypeLabel,
} from "../lib/constants";
import { endOfDay, fmtTime, relativeDay, startOfDay } from "../lib/date";

/**
 * `/attendance` — the roll.
 *
 * One event, everyone in it, one tap per student. The screen is deliberately a
 * single work surface rather than a column of cards: the figures, the filters
 * and the names all describe the same event, so they share one panel. Passing
 * the existing staff note back through every status change matters:
 * `override_attendance_with_reason` replaces the note wholesale, and saving a
 * status with an empty note would silently erase it. The optional reason rides
 * along into the change history (migration 20261020112000).
 */

const STATUS_OPTIONS: { value: AttendanceStatus; label: string }[] = [
  { value: "present", label: "Present" },
  { value: "late", label: "Late" },
  { value: "excused", label: "Excused" },
  // Not expected at this event: out of its percentage, never chased for a
  // make-up. Stored per student per event, like every other mark.
  { value: "not_required", label: "Not required" },
  { value: "absent", label: "Absent" },
];

/** The three marks a multi-select bulk action can apply in one request. */
const BULK_STATUS_OPTIONS: { value: "present" | "late" | "excused"; label: string }[] = [
  { value: "present", label: "present" },
  { value: "late", label: "late" },
  { value: "excused", label: "excused" },
];

function bulkStatusLabel(status: "present" | "late" | "excused" | null): string {
  return BULK_STATUS_OPTIONS.find((o) => o.value === status)?.label ?? status ?? "";
}

/** Closest to now first, and today always wins — that is the roll you mark. */
function rank(event: EventRow): number {
  const ms = Math.abs(new Date(event.date).getTime() - Date.now());
  const today = new Date(event.date).toDateString() === new Date().toDateString();
  return today ? ms - 1000 * 60 * 60 * 24 * 7 : ms;
}

export function AttendanceScreen() {
  const app = usePrograms();
  const navigate = useNavigate();
  const { toast } = useToast();
  const programId = app.program?.id ?? null;

  /**
   * Whose marks this person may write.
   *
   * A section leader marks their own section and nothing else: `sections` are
   * per program, and the database refuses any other student
   * (`can_mark_attendance_for()`, migration 20261201040000). The roll has to
   * draw the same boundary, or it invites a mark the server will refuse. A
   * program-wide marker — director, secretary, or a custom role deliberately
   * granted `attendance.mark_present` — still sees the whole program.
   */
  const canMarkProgram = app.can("attendance.mark_present");
  const scopedToSection = !canMarkProgram && app.can("attendance.mark_section");
  const sectionScope = scopedToSection ? app.membership?.section ?? null : null;

  const [events, setEvents] = useState<EventRow[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);

  const [roster, setRoster] = useState<RosterMember[] | null>(null);
  const [attendance, setAttendance] = useState<AttendanceRow[]>([]);
  const [notes, setNotes] = useState<Map<string, string>>(new Map());
  const [error, setError] = useState<string | null>(null);
  /**
   * Bumped whenever the marks themselves change. The make-up composer watches
   * it, so a student the roll has just marked present drops off the list the
   * teacher is about to email. It never moves for a poll that found nothing new.
   */
  const [rollVersion, setRollVersion] = useState(0);
  const rollSignature = useRef<string | null>(null);

  const [section, setSection] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [onlyUnmarked, setOnlyUnmarked] = useState(false);

  const [editing, setEditing] = useState<RosterMember | null>(null);
  const [draftStatus, setDraftStatus] = useState<AttendanceStatus>("present");
  const [draftExcuse, setDraftExcuse] = useState("");
  const [draftNote, setDraftNote] = useState("");
  const [draftReason, setDraftReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [busyStudent, setBusyStudent] = useState<string | null>(null);
  const [bulking, setBulking] = useState(false);

  // Multi-select bulk action: tick students, then mark them Present / Late /
  // Excused in one `mark_attendance_bulk` call (each change audit-logged).
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [selectedBulkStatus, setSelectedBulkStatus] = useState<
    "present" | "late" | "excused" | null
  >(null);

  // Program check-in grace window (director-adjustable, 5–240 min, default 60).
  const { graceMinutes, setGraceMinutes } = useCheckinGrace(programId);
  const canManageGrace = app.can("program.manage_settings");

  const selected = useMemo(
    () => (events ?? []).find((e) => e.id === selectedId) ?? null,
    [events, selectedId]
  );

  // --- load the event list + the roster ------------------------------------
  const loadBase = useCallback(async () => {
    if (!programId) return;
    try {
      setError(null);
      const [list, people] = await Promise.all([fetchEvents(programId), fetchRoster(programId)]);
      setEvents(list);
      setRoster(people);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the roll.");
      setEvents([]);
      setRoster([]);
    }
  }, [programId]);

  useEffect(() => {
    void loadBase();
  }, [loadBase]);

  // A new event is a new roll: never carry a selection across events.
  useEffect(() => {
    setSelection(new Set());
  }, [selectedId]);

  // Pick a sensible default once, then leave the choice alone.
  useEffect(() => {
    if (selectedId || !events || events.length === 0) return;
    const sorted = [...events].sort((a, b) => rank(a) - rank(b));
    setSelectedId(sorted[0].id);
  }, [events, selectedId]);

  // --- load that event's attendance ---------------------------------------
  const loadAttendance = useCallback(async () => {
    if (!programId || !selected) {
      setAttendance([]);
      setNotes(new Map());
      return;
    }
    try {
      const rows = await fetchAttendance(programId, {
        from: startOfDay(selected.date).toISOString(),
        to: endOfDay(selected.date).toISOString(),
      });
      const mine = rows.filter((r) => r.event_id === selected.id);
      setAttendance(mine);
      const signature = mine
        .map((r) => `${r.student_id}:${r.status}:${r.checked_in_at ?? ""}`)
        .sort()
        .join("|");
      if (rollSignature.current !== signature) {
        rollSignature.current = signature;
        setRollVersion((value) => value + 1);
      }

      const noteRows = await fetchStaffNotes(mine.map((r) => r.id));
      const map = new Map<string, string>();
      for (const n of noteRows) map.set(n.attendance_record_id, n.staff_note);
      setNotes(map);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load this event's marks.");
      setAttendance([]);
      setNotes(new Map());
    }
  }, [programId, selected]);

  useEffect(() => {
    void loadAttendance();
  }, [loadAttendance]);

  const nowMs = useNow(30_000);
  /** Still taking check-ins, so the roll is a live surface rather than a record. */
  const liveRoll = selected ? checkinWindow(selected, nowMs, graceMinutes).open : false;

  // While the event can still take check-ins, the roll re-reads itself: a scan
  // from the room, or a mark another staff member made, lands without anyone
  // having to refresh the page. A quiet poll changes nothing and sends nothing.
  useEffect(() => {
    if (!liveRoll || !selected) return;
    const id = window.setInterval(() => void loadAttendance(), 10_000);
    return () => window.clearInterval(id);
  }, [liveRoll, selected, loadAttendance]);

  // --- derived -------------------------------------------------------------
  // Only people who are actually in the program take the roll — someone a
  // director removed must not sit in the denominator as "not marked" forever.
  const students = useMemo(() => {
    const everyone = (roster ?? []).filter((m) => m.active && !m.roles.includes("director"));
    // A section leader's roll is their own section; see `sectionScope` above.
    const mine = scopedToSection
      ? everyone.filter((m) => sectionScope !== null && m.section_id === sectionScope.id)
      : everyone;
    return mine.sort((a, b) =>
      a.section_name === b.section_name
        ? (a.profile.display_name || a.profile.full_name).localeCompare(
            b.profile.display_name || b.profile.full_name
          )
        : a.section_name.localeCompare(b.section_name)
    );
  }, [roster, scopedToSection, sectionScope]);

  const byStudent = useMemo(() => {
    const map = new Map<string, AttendanceRow>();
    for (const a of attendance) map.set(a.student_id, a);
    return map;
  }, [attendance]);

  const counts = useMemo(() => {
    let present = 0;
    let late = 0;
    let excused = 0;
    let notRequired = 0;
    for (const s of students) {
      const row = byStudent.get(s.user_id);
      if (!row) continue;
      if (row.status === "present") present += 1;
      else if (row.status === "late") late += 1;
      else if (row.status === "excused") excused += 1;
      else if (row.status === "not_required") notRequired += 1;
    }
    const marked = present + late + excused;
    // A student marked not required is not expected at this event, so they are
    // not part of the "marked of N" denominator either — the same rule the
    // database applies to the percentage (attendance_pct_for).
    const expected = Math.max(0, students.length - notRequired);
    return {
      present,
      late,
      excused,
      notRequired,
      marked,
      expected,
      unmarked: Math.max(0, expected - marked),
    };
  }, [students, byStudent]);

  /**
   * The roll as it is worked: students with no mark for this event first, so
   * whoever is still missing is never scrolled past, then everybody who has a
   * record. Nothing is removed by checking in. `students` is already ordered
   * (section, then name) and `sort` is stable, so both groups keep that order.
   */
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = students.filter((s) => {
      if (section !== "all" && (s.section_name || "none") !== section) return false;
      if (onlyUnmarked && byStudent.has(s.user_id)) return false;
      if (!q) return true;
      return (
        s.profile.full_name.toLowerCase().includes(q) ||
        s.profile.display_name.toLowerCase().includes(q)
      );
    });
    return filtered.sort(
      (a, b) => Number(byStudent.has(a.user_id)) - Number(byStudent.has(b.user_id))
    );
  }, [students, section, onlyUnmarked, query, byStudent]);

  const sectionOptions = useMemo(() => {
    const countsBySection = new Map<string, number>();
    for (const s of students) {
      const key = s.section_name || "none";
      countsBySection.set(key, (countsBySection.get(key) ?? 0) + 1);
    }
    const options = app.sections
      .map((sec) => ({ key: sec.name, label: sec.name, n: countsBySection.get(sec.name) ?? 0 }))
      .filter((c) => c.n > 0);
    if ((countsBySection.get("none") ?? 0) > 0) {
      options.push({ key: "none", label: "No section", n: countsBySection.get("none") ?? 0 });
    }
    return options;
  }, [students, app.sections]);

  const allVisibleSelected =
    visible.length > 0 && visible.every((s) => selection.has(s.user_id));

  function toggleStudent(studentId: string) {
    setSelection((prev) => {
      const next = new Set(prev);
      if (next.has(studentId)) next.delete(studentId);
      else next.add(studentId);
      return next;
    });
  }

  function toggleAllVisible() {
    setSelection((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const s of visible) next.delete(s.user_id);
      } else {
        for (const s of visible) next.add(s.user_id);
      }
      return next;
    });
  }

  // --- writes --------------------------------------------------------------
  const existingNote = useCallback(
    (studentId: string) => {
      const row = byStudent.get(studentId);
      return row ? (notes.get(row.id) ?? "") : "";
    },
    [byStudent, notes]
  );

  async function mark(
    studentId: string,
    status: AttendanceStatus,
    excuse = "",
    note = "",
    reason = ""
  ): Promise<boolean> {
    if (!selected) return false;
    const { result, error: rpcError } = await overrideAttendanceWithReason(
      selected.id,
      studentId,
      status,
      excuse,
      note,
      reason
    );
    if (rpcError || !result?.ok) {
      toast.error(rpcError?.message || result?.message || "Could not save that mark.");
      return false;
    }
    return true;
  }

  /** One-tap present — keeps any staff note that was already there. */
  async function quickPresent(student: RosterMember) {
    setBusyStudent(student.user_id);
    const ok = await mark(student.user_id, "present", "", existingNote(student.user_id));
    setBusyStudent(null);
    if (ok) await loadAttendance();
  }

  /**
   * One-tap unmark. Absent is the schema's clear: it deletes the record, so the
   * student returns to "Not recorded" without opening the editor and choosing
   * Absent there. The button sits beside the saved status for exactly that
   * reason; the server still applies the caller's section rule.
   */
  async function quickUnmark(student: RosterMember) {
    setBusyStudent(student.user_id);
    const ok = await mark(student.user_id, "absent", "", "", "Unmarked from the roll");
    setBusyStudent(null);
    if (ok) await loadAttendance();
  }

  /**
   * One-tap "Required": takes back a Not required mark. The schema's clear is
   * the absent choice (it deletes the row), so the student returns to "Not
   * recorded" and counts for this event again.
   */
  async function quickRequire(student: RosterMember) {
    setBusyStudent(student.user_id);
    const ok = await mark(student.user_id, "absent", "", "", "No longer marked not required");
    setBusyStudent(null);
    if (ok) await loadAttendance();
  }

  function openEditor(student: RosterMember) {
    const row = byStudent.get(student.user_id);
    setEditing(student);
    setDraftStatus(row?.status ?? "present");
    setDraftExcuse(row?.excuse_reason ?? "");
    setDraftNote(row ? (notes.get(row.id) ?? "") : "");
    setDraftReason("");
  }

  async function saveEditor() {
    if (!editing) return;
    setSaving(true);
    const ok = await mark(
      editing.user_id,
      draftStatus,
      draftStatus === "excused" ? draftExcuse : "",
      draftNote,
      draftReason
    );
    setSaving(false);
    if (!ok) return;
    setEditing(null);
    toast.success("Saved.");
    await loadAttendance();
  }

  /**
   * The stage's "Mark N present" shortcut now feeds the same multi-select bulk
   * action as ticking students by hand: it selects everyone still unmarked and
   * opens the Present confirmation. Cancelling leaves them selected, so the
   * director can switch to Late or Excused instead of using a second flow.
   */
  function selectUnmarkedForPresent() {
    const ids = students.filter((s) => !byStudent.has(s.user_id)).map((s) => s.user_id);
    if (ids.length === 0) return;
    setSelection(new Set(ids));
    setSelectedBulkStatus("present");
  }

  /**
   * Multi-select bulk fix (for the days the QR display fails): one request marks
   * every ticked student with the chosen status. The RPC records each change
   * with source = bulk in the audit table, and a saved mark auto-resolves that
   * student's pending "I was here" claims.
   */
  async function markSelected(status: "present" | "late" | "excused") {
    if (!selected || selection.size === 0) return;
    const ids = [...selection];
    const word = bulkStatusLabel(status);
    setBulking(true);
    const { result, error: rpcError } = await markAttendanceBulk(
      selected.id,
      ids,
      status,
      `Bulk marked ${word} from the roll`
    );
    setBulking(false);
    setSelectedBulkStatus(null);
    await loadAttendance();
    if (rpcError || !result?.ok) {
      const updated = result?.updated ?? 0;
      toast.error(
        rpcError?.message ||
          result?.message ||
          (updated > 0
            ? `Marked ${updated}, but ${result?.failed ?? "some"} would not save.`
            : `Could not mark the selected students ${word}.`)
      );
      return;
    }
    posthog.capture("attendance_bulk_marked", {
      event_id: selected.id,
      student_count: ids.length,
      status,
    });
    toast.success(`Marked ${ids.length} ${ids.length === 1 ? "student" : "students"} ${word}.`);
    setSelection(new Set());
  }

  if (!programId) {
    return (
      <div className="mx-auto max-w-6xl space-y-3 px-4 py-5 sm:px-6">
        <Skeleton className="h-16 w-48" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const pct = counts.expected ? Math.round((counts.marked / counts.expected) * 100) : 0;

  return (
    <div className="mx-auto max-w-6xl px-4 py-5 pb-10 sm:px-6 sm:py-6">
      <div className="cue-stagger space-y-5">
        {error ? <Alert tone="error">{error}</Alert> : null}

        {/* The roll gets a stage rather than a title bar: the event you are
            marking is the page, and the one action worth taking — mark the
            rest present — belongs next to it, not buried in a filter row. */}
        {selected ? (
          <Stage motif className="px-5 py-6 sm:px-7">
            <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-5">
              <div className="min-w-0">
                <p className="type-kicker text-[var(--cue-gold-on-brand)]">
                  {app.program?.short_name || app.program?.name || "Program"} · the roll
                </p>
                <h1 className="mt-2.5 text-[var(--cue-stage-ink)]">
                  <Poster tone="stage" rule>
                    {selected.name}
                  </Poster>
                </h1>
                <p className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-[0.8125rem] text-[var(--cue-stage-ink)]/80">
                  <span className="inline-flex items-center gap-1.5 tabular">
                    <CalendarDays aria-hidden="true" className="h-4 w-4 opacity-70" />
                    {relativeDay(selected.date)} ·{" "}
                    {selected.all_day ? "All day" : fmtTime(selected.date)}
                  </span>
                  <Badge className="border border-[var(--cue-stage-line)] bg-white/10 text-[var(--cue-stage-ink)]">
                    {eventTypeLabel(selected.event_type)}
                  </Badge>
                </p>
              </div>

              <div className="flex w-full flex-col gap-4 sm:w-auto sm:min-w-[15rem]">
                <div>
                  <p className="type-kicker text-[var(--cue-stage-ink)]/60">Marked</p>
                  {/* Keyed on the count, so every mark that lands shows itself. */}
                  <p className="type-figure mt-1 flex items-baseline gap-1.5 text-4xl text-[var(--cue-stage-ink)] tabular">
                    <span key={counts.marked} className="cue-odometer">
                      {counts.marked}
                    </span>
                    <span className="text-xl text-[var(--cue-stage-ink)]/55">
                      of {counts.expected}
                    </span>
                    {counts.unmarked > 0 ? (
                      <TempoBars className="ml-1 self-center text-[var(--cue-gold-on-brand)]" />
                    ) : null}
                  </p>
                  <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-white/15">
                    <div
                      className="cue-meter-fill h-full rounded-full bg-[var(--cue-gold-on-brand)]"
                      style={{ transform: `scaleX(${pct / 100})` }}
                    />
                  </div>
                  {counts.notRequired > 0 ? (
                    <p className="mt-2 text-[0.8125rem] text-[var(--cue-stage-ink)]/75">
                      {counts.notRequired} not required — left out of this event's percentage
                    </p>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {counts.unmarked > 0 ? (
                    <button
                      type="button"
                      onClick={selectUnmarkedForPresent}
                      className="motion-press inline-flex min-h-11 items-center gap-2 rounded-[var(--radius-control)] bg-[var(--cue-stage-ink)] px-4 text-sm font-semibold text-[var(--cue-forest)] hover:-translate-y-px hover:bg-white"
                    >
                      <Check aria-hidden="true" className="h-4 w-4" />
                      Mark {counts.unmarked} present
                    </button>
                  ) : null}
                  {events && events.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => setPickerOpen(true)}
                      className="motion-press inline-flex min-h-11 items-center gap-2 rounded-[var(--radius-control)] border border-[var(--cue-stage-line)] px-4 text-sm font-semibold text-[var(--cue-stage-ink)] hover:-translate-y-px hover:bg-white/10"
                    >
                      <CalendarDays aria-hidden="true" className="h-4 w-4" />
                      Change event
                    </button>
                  ) : null}
                  {selected.checkin_mode === "qr" || selected.checkin_mode === "both" ? (
                    <button
                      type="button"
                      onClick={() => navigate(`/checkin?event=${selected.id}`)}
                      className="motion-press inline-flex min-h-11 items-center gap-2 rounded-[var(--radius-control)] border border-[var(--cue-stage-line)] px-4 text-sm font-semibold text-[var(--cue-stage-ink)] hover:-translate-y-px hover:bg-white/10"
                    >
                      <QrCode aria-hidden="true" className="h-4 w-4" />
                      Students scan instead
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
          </Stage>
        ) : (
          <PageHeader
            kicker={`${app.program?.short_name || app.program?.name || "Program"} · the roll`}
            title="Attendance"
            note="Pick the event you are taking attendance for."
            actions={
              events && events.length > 0 ? (
                <Button
                  variant="secondary"
                  icon={<CalendarDays className="h-4 w-4" />}
                  iconAfter={<ChevronDown className="h-4 w-4" />}
                  onClick={() => setPickerOpen(true)}
                >
                  Choose event
                </Button>
              ) : null
            }
          />
        )}

        {scopedToSection ? (
          <Alert tone={sectionScope ? "info" : "warn"}>
            {sectionScope ? (
              `You can mark the ${sectionScope.name} section only. Every other section is read-only for you.`
            ) : (
              <>
                <strong>No section assigned.</strong> You can't mark anyone until a director adds
                you to your section. Ask a director to assign one.
              </>
            )}
          </Alert>
        ) : null}

        {canManageGrace ? (
          <CheckinGraceSetting
            programId={programId}
            programName={app.program?.name ?? "This program"}
            graceMinutes={graceMinutes}
            onSaved={setGraceMinutes}
          />
        ) : null}

        {events === null ? (
          <Skeleton className="h-64 w-full" />
        ) : events.length === 0 ? (
          <div className="cue-card rounded-[var(--radius-panel)]">
            <EmptyState
              icon={<CalendarDays className="h-4 w-4" />}
              title="No events to mark yet"
              body="Add a rehearsal or performance on the Calendar screen and the roll appears here."
              action={
                <Button variant="secondary" onClick={() => navigate("/calendar")}>
                  Open the calendar
                </Button>
              }
            />
          </div>
        ) : !selected ? null : (
          <>
          <section aria-label="The roll">
            <div className="cue-card overflow-hidden rounded-[var(--radius-panel)]">
              {/* --- the figures, then the meter --- */}
              <MetricStrip columns={4}>
                <Metric label="Present" value={counts.present} tone="present" />
                <Metric label="Late" value={counts.late} tone={counts.late ? "late" : "muted"} />
                <Metric
                  label="Excused"
                  value={counts.excused}
                  tone={counts.excused ? "excused" : "muted"}
                />
                {/* "Not recorded", not "absent" and not "not marked": the export
                    and the report use that word for a student with no saved mark,
                    and an explicit absent is a different decision. Gold, because
                    it is work still to do — not the red an absence carries. */}
                <Metric
                  label="Not recorded"
                  value={counts.unmarked}
                  tone={counts.unmarked ? "late" : "muted"}
                />
              </MetricStrip>

              {/* --- filters --- */}
              {students.length > 0 ? (
                <div className="hairline-t flex flex-wrap items-center gap-2 px-4 py-3">
                  <div className="relative min-w-[10rem] flex-1">
                    <Search
                      aria-hidden="true"
                      className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--cue-subtle)]"
                    />
                    <Input
                      className="pl-9"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Find a student"
                      aria-label="Find a student"
                    />
                  </div>

                  {sectionOptions.length > 1 ? (
                    <Select
                      aria-label="Filter by section"
                      className="w-auto min-w-[9rem] flex-none"
                      value={section}
                      onChange={(e) => setSection(e.target.value)}
                    >
                      <option value="all">All sections ({students.length})</option>
                      {sectionOptions.map((c) => (
                        <option key={c.key} value={c.key}>
                          {c.label} ({c.n})
                        </option>
                      ))}
                    </Select>
                  ) : null}

                  <div className="flex items-center gap-2 rounded-[var(--radius-control)] border border-[var(--cue-line)] px-3">
                    <Toggle
                      checked={onlyUnmarked}
                      onChange={setOnlyUnmarked}
                      label="Only students without a mark"
                    />
                    <span className="text-[0.8125rem] font-semibold">Unmarked only</span>
                  </div>
                </div>
              ) : null}

              {/* --- the names --- */}
              {roster === null ? (
                <div className="hairline-t space-y-2 p-4">
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                </div>
              ) : scopedToSection && !sectionScope ? (
                <div className="hairline-t">
                  <EmptyState
                    icon={<Users className="h-4 w-4" />}
                    title="No section assigned"
                    body="A section leader marks the students in their own section. Ask your director to add you to yours."
                  />
                </div>
              ) : students.length === 0 ? (
                <div className="hairline-t">
                  <EmptyState
                    icon={<Users className="h-4 w-4" />}
                    title="Nobody on the roster yet"
                    body="Once students join this program they show up here ready to be marked."
                    action={
                      <Button variant="secondary" onClick={() => navigate("/roster")}>
                        Open the roster
                      </Button>
                    }
                  />
                </div>
              ) : visible.length === 0 ? (
                <div className="hairline-t">
                  <EmptyState
                    icon={<Check className="h-4 w-4" />}
                    title="Nothing left here"
                    body="Everyone matching this filter already has a mark for this event."
                  />
                </div>
              ) : (
                <>
                {selection.size > 0 ? (
                  <div
                    role="group"
                    aria-label="Bulk actions"
                    className="hairline-t flex flex-wrap items-center gap-x-3 gap-y-1 bg-[var(--cue-raised)] px-4 py-2"
                  >
                    <div className="mr-auto flex items-center gap-1">
                      <span className="type-label" aria-live="polite">
                        {selection.size} selected
                      </span>
                      <Button size="sm" variant="ghost" onClick={() => setSelection(new Set())}>
                        Clear
                      </Button>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        icon={<Check className="h-4 w-4" />}
                        onClick={() => setSelectedBulkStatus("present")}
                      >
                        Present
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setSelectedBulkStatus("late")}
                      >
                        Late
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setSelectedBulkStatus("excused")}
                      >
                        Excused
                      </Button>
                    </div>
                  </div>
                ) : null}
                <table className="hairline-t w-full table-fixed text-left">
                  <thead className="table-header-group">
                    <tr className="border-b border-[var(--cue-line)]">
                      <th scope="col" className="w-9 px-1 py-1 sm:w-10">
                        <label className="flex min-h-11 cursor-pointer items-center justify-center">
                          <input
                            type="checkbox"
                            checked={allVisibleSelected}
                            onChange={toggleAllVisible}
                            aria-label="Select everyone shown"
                            className="h-4 w-4 accent-[var(--cue-green)]"
                          />
                        </label>
                      </th>
                      <th scope="col" className="type-label px-2 py-2 font-semibold">
                        Student
                      </th>
                      <th
                        scope="col"
                        className="type-label hidden w-52 px-3 py-2 font-semibold sm:table-cell"
                      >
                        Section
                      </th>
                      <th
                        scope="col"
                        className="type-label w-[10.5rem] px-2 py-2 text-right font-semibold sm:w-[13rem] sm:px-3"
                      >
                        Mark
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((student) => {
                      const row = byStudent.get(student.user_id);
                      const name = student.profile.display_name || student.profile.full_name;
                      const note = row ? notes.get(row.id) : undefined;
                      const picked = selection.has(student.user_id);
                      return (
                        <tr
                          key={student.user_id}
                          className={cn(
                            "border-t border-[var(--cue-line)] first:border-t-0 hover:bg-[var(--cue-raised)]",
                            picked && "bg-[var(--cue-raised)]"
                          )}
                        >
                          <td className="w-10 px-1 py-1.5 align-middle">
                            <label className="flex min-h-11 cursor-pointer items-center justify-center">
                              <input
                                type="checkbox"
                                checked={picked}
                                onChange={() => toggleStudent(student.user_id)}
                                aria-label={`Select ${name}`}
                                className="h-4 w-4 accent-[var(--cue-green)]"
                              />
                            </label>
                          </td>
                          <td className="min-w-0 px-1.5 py-1.5 sm:px-2">
                            <button
                              type="button"
                              onClick={() => openEditor(student)}
                              className="flex min-h-11 w-full min-w-0 items-center gap-2 rounded-[var(--radius-control)] px-1 py-1 text-left sm:gap-3 sm:px-2"
                            >
                              <span className="hidden sm:inline-flex">
                                <Avatar
                                  name={name}
                                  path={student.profile.avatar_path}
                                  url={student.profile.avatar_url}
                                  size={28}
                                />
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="flex min-w-0 items-center gap-1.5">
                                  <span className="truncate font-semibold">{name}</span>
                                  {note ? (
                                    <StickyNote
                                      aria-hidden="true"
                                      className="h-3.5 w-3.5 shrink-0 text-[var(--cue-subtle)]"
                                    />
                                  ) : null}
                                </span>
                                <span className="type-meta block truncate sm:hidden">
                                  {student.section_name || "No section"}
                                </span>
                              </span>
                            </button>
                          </td>
                          <td className="type-meta hidden px-3 py-2 sm:table-cell">
                            {student.section_name || "No section"}
                          </td>
                          <td className="px-2 py-2 text-right sm:px-3">
                            {row ? (
                              <div className="flex flex-wrap items-center justify-end gap-1.5 sm:gap-2">
                                <button
                                  type="button"
                                  onClick={() => openEditor(student)}
                                  aria-label={`Change ${name}'s mark — currently ${ATTENDANCE_STATUS_LABEL[row.status]}`}
                                  className="motion-press rounded-[var(--radius-chip)]"
                                >
                                  {/* Keyed by status so a corrected mark visibly lands. */}
                                  <Badge
                                    key={row.status}
                                    className={cn(
                                      "cue-status-pop",
                                      ATTENDANCE_STATUS_CHIP[row.status],
                                      "px-2 py-1"
                                    )}
                                  >
                                    {ATTENDANCE_STATUS_LABEL[row.status]}
                                  </Badge>
                                </button>
                                {row.status === "not_required" ? (
                                  <Button
                                    size="sm"
                                    variant="secondary"
                                    aria-label={`Mark ${name} required again`}
                                    loading={busyStudent === student.user_id}
                                    onClick={() => void quickRequire(student)}
                                  >
                                    Required
                                  </Button>
                                ) : (
                                  <Button
                                    size="sm"
                                    variant="secondary"
                                    aria-label={`Unmark ${name}`}
                                    loading={busyStudent === student.user_id}
                                    onClick={() => void quickUnmark(student)}
                                  >
                                    Unmark
                                  </Button>
                                )}
                              </div>
                            ) : (
                              <Button
                                size="sm"
                                variant="secondary"
                                loading={busyStudent === student.user_id}
                                icon={<Check className="h-4 w-4" />}
                                onClick={() => void quickPresent(student)}
                              >
                                Present
                              </Button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                </>
              )}
            </div>

            <p className="type-meta mt-2 px-1">
              Whoever has no mark closer to the top, so the students still missing are the ones you
              see first. A student left unmarked has no record for this event — a report says “not
              recorded”, which is what the make-up email treats as a miss. Tap anyone to mark them
              late, excused, not required or absent, or to leave a staff note. A saved mark also has
              a one-tap button that clears it. “Not required” tells the app this student was not
              expected at this event: it leaves them out of the percentage and the make-up email,
              and Required takes it back.
            </p>
            <p className="type-meta mt-1.5 px-1">
              Tick students to mark several Present, Late or Excused in one action — each change is
              written to the change history.
            </p>
          </section>

          {/* Staff of the program only. The server refuses everyone else, and
              re-checks the event's latest end time before a single send. */}
          {app.can("attendance.mark_present") ? (
            <MakeupEmailPanel event={selected} refreshKey={rollVersion} />
          ) : null}
          </>
        )}
      </div>

      {/* --- event picker --- */}
      <Sheet open={pickerOpen} onClose={() => setPickerOpen(false)} title="Which event?" size="tall">
        {events && events.length > 0 ? (
          <ul className="cue-card cue-list overflow-hidden rounded-[var(--radius-panel)]">
            {[...events]
              .sort((a, b) => rank(a) - rank(b))
              .map((e) => {
                const here = e.id === selectedId;
                return (
                  <li key={e.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedId(e.id);
                        setPickerOpen(false);
                      }}
                      aria-current={here}
                      className={cn(
                        "flex min-h-14 w-full items-center gap-3 px-3 py-2.5 text-left",
                        here ? "bg-[var(--cue-raised)]" : "hover:bg-[var(--cue-raised)]"
                      )}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline gap-2">
                          <span className="truncate font-semibold">{e.name}</span>
                          <Badge className={eventTypeChip(e.event_type)}>
                            {eventTypeLabel(e.event_type)}
                          </Badge>
                        </span>
                        <span className="type-meta mt-0.5 block tabular">
                          {relativeDay(e.date)} · {e.all_day ? "All day" : fmtTime(e.date)}
                        </span>
                      </span>
                      {here ? (
                        <Check aria-hidden="true" className="h-5 w-5 shrink-0 text-[var(--cue-green)]" />
                      ) : null}
                    </button>
                  </li>
                );
              })}
          </ul>
        ) : (
          <EmptyState
            icon={<ClipboardList className="h-4 w-4" />}
            title="No events yet"
            body="Add one on the calendar first."
          />
        )}
      </Sheet>

      {/* --- one student --- */}
      <Sheet
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing ? editing.profile.display_name || editing.profile.full_name : "Student"}
        description={
          editing
            ? `${editing.section_name || "No section"} · ${
                byStudent.get(editing.user_id)
                  ? ATTENDANCE_STATUS_LABEL[byStudent.get(editing.user_id)!.status]
                  : "Not recorded"
              }`
            : undefined
        }
        footer={
          <>
            <Button variant="secondary" block onClick={() => setEditing(null)} disabled={saving}>
              Cancel
            </Button>
            <Button block loading={saving} onClick={() => void saveEditor()}>
              Save mark
            </Button>
          </>
        }
      >
        {editing ? (
          <div className="space-y-4">
            <SegmentedControl
              value={draftStatus}
              onChange={setDraftStatus}
              options={STATUS_OPTIONS}
              className="flex-wrap"
            />
            {/* What the chosen mark means, in the same words the report and the
                export use — so "Absent" and "Not recorded" cannot be mistaken
                for each other at the moment the mark is made. */}
            <p className="type-meta">{ATTENDANCE_MEANING[draftStatus]}</p>

            {draftStatus === "excused" ? (
              <Field
                label="Why excused?"
                hint="Shown to the director; excused absences don't count against them."
              >
                <Textarea
                  value={draftExcuse}
                  onChange={(e) => setDraftExcuse(e.target.value)}
                  placeholder="Doctor's appointment"
                />
              </Field>
            ) : null}

            <Field
              label="Staff note"
              hint="Only directors, secretaries and section leaders can read this — students never see it."
            >
              <Textarea
                value={draftNote}
                onChange={(e) => setDraftNote(e.target.value)}
                placeholder="Talked to them about being late."
              />
            </Field>

            <Field
              label="Why is this changing?"
              hint="Optional. Kept on the change history so the correction can be explained later — never shown to students."
            >
              <Input
                value={draftReason}
                onChange={(e) => setDraftReason(e.target.value)}
                maxLength={500}
                placeholder="Spoke to them after rehearsal"
              />
            </Field>

            <p className="type-meta">
              Choosing Absent removes any mark for this event, so the event counts as a miss.
              Choosing Not required keeps them off this event's percentage and out of the make-up
              email. Only a real change is recorded, and nothing is recorded if the save fails.
            </p>
          </div>
        ) : null}
      </Sheet>

      <ConfirmSheet
        open={selectedBulkStatus !== null}
        title={
          selectedBulkStatus
            ? `Mark ${selection.size} ${selection.size === 1 ? "student" : "students"} ${bulkStatusLabel(
                selectedBulkStatus
              )}?`
            : "Mark selected students?"
        }
        body={`This saves the same mark for ${selection.size} selected ${
          selection.size === 1 ? "student" : "students"
        } in one action. Every change is audit-logged, and any pending “I was here” claim for them is resolved as staff already fixed the roll.`}
        confirmLabel={selectedBulkStatus ? `Mark ${bulkStatusLabel(selectedBulkStatus)}` : "Mark"}
        tone="accent"
        loading={bulking}
        onCancel={() => {
          if (!bulking) setSelectedBulkStatus(null);
        }}
        onConfirm={() => {
          if (selectedBulkStatus) void markSelected(selectedBulkStatus);
        }}
      />
    </div>
  );
}
