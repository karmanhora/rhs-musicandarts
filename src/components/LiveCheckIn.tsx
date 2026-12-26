import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { QRCodeSVG } from "qrcode.react";
import { CheckCircle2, RefreshCw, Timer, Users, X } from "lucide-react";
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Metric,
  MetricStrip,
  ProgressRing,
  SectionTitle,
  Spinner,
  cn,
} from "./ui";
import { ExpiredCode } from "./ExpiredCode";
import { fetchAttendance, fetchRoster, fetchSessionForEvent } from "../lib/queries";
import { startCheckinSession } from "../lib/rpc";
import { checkinClosesLabel, checkinWindow } from "../lib/checkin";
import type {
  AttendanceRow,
  CheckinSessionRow,
  EventRow,
  RosterMember,
  RpcResult,
} from "../lib/types";
import { usePrograms } from "../hooks/usePrograms";
import { useCheckinGrace } from "../hooks/useCheckinGrace";
import { eventTypeChip, eventTypeLabel } from "../lib/constants";
import {
  endOfDay,
  fmtTime,
  lateByMinutes,
  mmss,
  relativeDay,
  startOfDay,
} from "../lib/date";
import { FullScreenCheckIn } from "./FullScreenCheckIn";
import { FullScreenToggle } from "./FullScreenToggle";

/** Sessions live for five minutes (see `start_checkin_session`). */
const SESSION_MS = 5 * 60 * 1000;
const POLL_MS = 5000;

/**
 * The projector view: a wall-mounted code plus a live count of who is still
 * missing. Legible from the back of the band hall, and it never keeps showing a
 * code that has expired.
 */
export function LiveCheckIn({ event, onExit }: { event: EventRow; onExit: () => void }) {
  const app = usePrograms();
  const programId = app.program?.id ?? null;
  const { graceMinutes } = useCheckinGrace(programId);

  const [session, setSession] = useState<RpcResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** No Start button until one session read has succeeded. */
  const [sessionChecked, setSessionChecked] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [attendance, setAttendance] = useState<AttendanceRow[]>([]);
  const [roster, setRoster] = useState<RosterMember[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  /**
   * The poll's bookkeeping, in refs: it must survive a re-render without
   * restarting the interval, and a second request must never overtake the one
   * already running.
   */
  const poll = useRef({ inFlight: false, queued: false, started: 0, applied: 0 });
  /**
   * The code this screen is showing, compared by the poll without re-creating
   * it. The expiry is kept beside the token because a *newer* code always
   * expires later: that is how a read that started before this screen's own
   * start is recognised as older and ignored.
   */
  const sessionShown = useRef<{ token: string; expiresAt: number } | null>(null);
  /**
   * Session reads are numbered. `shown` is the number of the newest read (or
   * start) that established or confirmed the code on screen. An empty read
   * takes the code down only when it is newer than that: a request that began
   * before start() must not clear the code start() just made.
   */
  const sessionRead = useRef({ next: 0, shown: 0 });
  useEffect(() => {
    sessionShown.current =
      session?.token && session.expires_at
        ? { token: session.token, expiresAt: Date.parse(session.expires_at) }
        : null;
  }, [session]);
  // The smartboard view reuses this component's session and polling; it is a
  // presentation of the same live code, never a second one.
  const [display, setDisplay] = useState(false);
  const openDisplay = useCallback(() => {
    setDisplay(true);
    // Ask here, synchronously inside the click: Chrome and Safari reject a
    // `requestFullscreen()` issued from an effect, after the gesture is spent.
    // A refusal is not an error the staff can act on — the display overlay
    // covers the viewport either way.
    try {
      if (typeof document.documentElement.requestFullscreen === "function") {
        void document.documentElement.requestFullscreen().catch(() => undefined);
      }
    } catch {
      /* the overlay alone is the display */
    }
  }, []);
  const closeDisplay = useCallback(() => {
    setDisplay(false);
    // Leaving the overlay leaves the browser's fullscreen mode with it.
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
  }, []);

  const canRunCode = event.checkin_mode === "qr" || event.checkin_mode === "both";
  // The event's own check-in close, not a session's five-minute timer: start +
  // the program's grace window for a timed event, the saved end for an all-day
  // one. At that instant the projector stops being a check-in and becomes the
  // roll. The same rule is enforced by `record_checkin_for_session`, so no code
  // shown here would work after it either.
  const checkinWin = checkinWindow(event, nowMs, graceMinutes);
  const ended = !checkinWin.open;
  const inGrace = !ended && !event.all_day && nowMs >= Date.parse(event.date);

  /**
   * Adopt the session the database currently holds.
   *
   * `start_checkin_session` keeps exactly one live code per event, so a staff
   * member who starts one on another device replaces the code on this wall. A
   * poll that finds a different live token switches this display to it instead
   * of leaving a dead code that answers "That code was not recognized". A read
   * that finds no session takes the code down — the server no longer has it.
   * Only a read newer than the code on screen may do that; a failed read throws
   * before it gets here and leaves the screen as it was.
   */
  const adoptSession = useCallback((live: CheckinSessionRow | null, read: number) => {
    if (!live?.token || !live.entry_code || !live.expires_at) {
      if (sessionShown.current && read > sessionRead.current.shown) {
        sessionShown.current = null;
        sessionRead.current.shown = read;
        setSession(null);
      }
      return;
    }
    const expiresAt = Date.parse(live.expires_at);
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return;

    const shown = sessionShown.current;
    if (shown?.token === live.token) {
      sessionRead.current.shown = Math.max(sessionRead.current.shown, read);
      return;
    }
    // A new code is minted later and lives the same five minutes, so it always
    // expires after the code it replaced. An earlier expiry is an older row
    // read by a request that began before this screen started its own code.
    if (shown && expiresAt <= shown.expiresAt) return;

    sessionShown.current = { token: live.token, expiresAt };
    sessionRead.current.shown = Math.max(sessionRead.current.shown, read);
    setSession({
      ok: true,
      token: live.token,
      entry_code: live.entry_code,
      expires_at: live.expires_at,
    });
  }, []);

  /**
   * One read of the room, and never two at once.
   *
   * The projector polls every five seconds. A slow request used to overlap the
   * next tick and whichever answered last won, so a stale answer could erase a
   * check-in that had just appeared. Calls now serialise: a tick that arrives
   * while a read is running is coalesced into one follow-up, and an answer
   * older than the last applied one is discarded.
   */
  const refreshLive = useCallback(async () => {
    if (!programId) return;
    if (poll.current.inFlight) {
      poll.current.queued = true;
      return;
    }
    poll.current.inFlight = true;
    setRefreshing(true);
    try {
      do {
        poll.current.queued = false;
        const mine = (poll.current.started += 1);
        const read = (sessionRead.current.next += 1);
        try {
          const [att, people, live] = await Promise.all([
            fetchAttendance(programId, {
              from: startOfDay(event.date).toISOString(),
              to: endOfDay(event.date).toISOString(),
            }),
            fetchRoster(programId),
            fetchSessionForEvent(event.id),
          ]);
          // Single-flight already makes out-of-order answers impossible; this
          // comparison is a cheap invariant kept so a future second caller
          // cannot quietly reintroduce the overlap that lost a check-in.
          if (mine < poll.current.applied) continue;
          poll.current.applied = mine;
          setAttendance(att.filter((a) => a.event_id === event.id));
          setRoster(people);
          setError(null);
          setSessionChecked(true);
          adoptSession(live, read);
        } catch (e) {
          // Keep the last good figures on screen and say what failed. A failed
          // read never replaces them with zeroes.
          if (mine >= poll.current.applied) {
            setError(e instanceof Error ? e.message : "Could not refresh the live roster.");
          }
        }
      } while (poll.current.queued);
    } finally {
      poll.current.inFlight = false;
      setRefreshing(false);
    }
  }, [programId, event.id, event.date, adoptSession]);

  // Adopt a session that is already running (e.g. the projector page reloaded).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const read = (sessionRead.current.next += 1);
      try {
        const existing = await fetchSessionForEvent(event.id);
        if (!cancelled) {
          setSessionChecked(true);
          adoptSession(existing, read);
        }
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : "Could not check for an active session.");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [event.id, adoptSession]);

  useEffect(() => {
    void refreshLive();
    const id = window.setInterval(() => {
      // A hidden tab (a sleeping wall display) pauses the poll; coming back to
      // it reads immediately instead of waiting out the next five seconds.
      if (document.visibilityState === "visible") void refreshLive();
    }, POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshLive();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refreshLive]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // A code must never stay on the wall for an event that has ended.
  useEffect(() => {
    if (ended && display) closeDisplay();
  }, [ended, display, closeDisplay]);

  const start = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const { result, error: rpcError } = await startCheckinSession(event.id);
      if (rpcError) {
        setError(rpcError.message);
        return;
      }
      if (!result?.ok) {
        setError(result?.message ?? "Could not start a check-in.");
        return;
      }
      // Record the code before the render, so a poll that read the previous
      // session cannot adopt it back over the code we just started.
      if (result.token && result.expires_at) {
        const expiresAt = Date.parse(result.expires_at);
        if (Number.isFinite(expiresAt)) {
          sessionShown.current = { token: result.token, expiresAt };
          // Any read already in flight began before this code existed.
          sessionRead.current.shown = sessionRead.current.next;
        }
      }
      setSessionChecked(true);
      setSession(result);
      void refreshLive();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start a check-in.");
    } finally {
      setBusy(false);
    }
  }, [event.id, refreshLive]);

  const expiresMs = session?.expires_at ? new Date(session.expires_at).getTime() : null;
  const remainingMs = expiresMs ? Math.max(0, expiresMs - nowMs) : 0;
  const expired = expiresMs !== null && remainingMs <= 0;
  const ringPct = expiresMs ? (remainingMs / SESSION_MS) * 100 : 0;
  const expiringSoon = remainingMs > 0 && remainingMs <= 60_000;

  const students = useMemo(
    () => roster.filter((m) => m.active && !m.roles.includes("director")),
    [roster]
  );

  /**
   * Who counts as here: an attended mark, never an excused one, and only for
   * somebody the wall is actually showing. A paused member's old row (or a
   * director's) must not be counted against a roster it is not on — that is
   * what made "still missing" go negative.
   */
  const studentIds = useMemo(() => new Set(students.map((m) => m.user_id)), [students]);
  const checkedIn = useMemo(
    () =>
      attendance.filter(
        (a) => a.attended && a.status !== "excused" && studentIds.has(a.student_id)
      ),
    [attendance, studentIds]
  );

  const missingBySection = useMemo(() => {
    const done = new Set(checkedIn.map((a) => a.student_id));
    const groups = new Map<string, RosterMember[]>();
    for (const member of students) {
      if (done.has(member.user_id)) continue;
      const key = member.section_name || "No section";
      const list = groups.get(key) ?? [];
      list.push(member);
      groups.set(key, list);
    }
    return [...groups.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [checkedIn, students]);

  const recent = useMemo(
    () =>
      [...checkedIn]
        .filter((a) => a.checked_in_at)
        .sort(
          (a, b) =>
            new Date(b.checked_in_at as string).getTime() -
            new Date(a.checked_in_at as string).getTime()
        )
        .slice(0, 6),
    [checkedIn]
  );

  const nameOf = useCallback(
    (userId: string) => {
      const member = roster.find((m) => m.user_id === userId);
      return member ? member.profile.display_name || member.profile.full_name : "Someone";
    },
    [roster]
  );

  const pctCheckedIn = students.length
    ? Math.round((checkedIn.length / students.length) * 100)
    : 0;

  const missingCount = Math.max(0, students.length - checkedIn.length);
  const waitingForFirstScan = attendance.length === 0 && checkedIn.length === 0;

  const checkinUrl = session?.token
    ? `${window.location.origin}/checkin?token=${session.token}`
    : null;

  /*
   * The full-screen control is portalled to the body and sits above both the
   * page and the display overlay, so it is one mounted control for the whole
   * session: pressing it swaps the glyph in place and opens the display, and
   * the same control (now the compress glyph) closes it. While the code has
   * expired there is nothing to enlarge, but an already-open display keeps its
   * way out.
   */
  const showDisplayToggle =
    !ended && session?.ok === true && Boolean(checkinUrl) && (display || !expired);

  return (
    <div className="space-y-5">
      {/* --- what this screen is running --- */}
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 border-b border-[var(--cue-line)] pb-3">
        <div className="min-w-0">
          <p className="type-label mb-1">Live check-in</p>
          <h2 className="type-title truncate">{event.name}</h2>
          <p className="type-meta mt-1 flex flex-wrap items-center gap-x-2 tabular">
            <Badge className={eventTypeChip(event.event_type)}>
              {eventTypeLabel(event.event_type)}
            </Badge>
            <span>
              {relativeDay(event.date)} · {event.all_day ? "All day" : fmtTime(event.date)}
            </span>
            {inGrace ? (
              <span className="font-semibold text-[var(--cue-late)] tabular">
                {checkinClosesLabel(checkinWin.closesAt, nowMs)}
              </span>
            ) : null}
          </p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          onClick={onExit}
          icon={<X className="h-4 w-4" />}
        >
          Stop
        </Button>
      </header>

      {error ? (
        <Alert tone="warn">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <span>{error}</span>
            <Button
              size="sm"
              variant="secondary"
              loading={refreshing}
              onClick={() => void refreshLive()}
              icon={<RefreshCw className="h-4 w-4" />}
            >
              Try again
            </Button>
          </div>
        </Alert>
      ) : null}

      {!canRunCode ? (
        <Alert tone="info">
          This event uses {event.checkin_mode === "none" ? "no check-in" : "staff marking the roll"}
          {" — "}mark it from the Attendance screen instead.
        </Alert>
      ) : ended ? (
        <Card className="space-y-3 p-5">
          <div className="flex items-center gap-2">
            <Timer aria-hidden="true" className="h-4 w-4 text-[var(--cue-muted)]" />
            <p className="type-title">Check-in has ended</p>
          </div>
          <p className="text-sm">
            {event.all_day
              ? `This event closed at its end time${event.end_date ? ` (${fmtTime(event.end_date)})` : ""}`
              : Number.isFinite(checkinWin.closesAt)
                ? `Check-in closed at ${fmtTime(new Date(checkinWin.closesAt).toISOString())} — ${graceMinutes} minutes after the event started`
                : "Check-in for this event has closed"}
            , so no code can be started or scanned for it any more. Anyone who checked in before then
            is already on the roll below.
          </p>
          <p className="type-meta">
            Still need to mark people? The Attendance screen takes the roll for this event, and the
            make-up email for whoever missed it is unlocked there.
          </p>
        </Card>
      ) : !session || session.ok !== true || !checkinUrl ? (
        error && !sessionChecked ? (
          <Card className="space-y-2 p-5">
            <p className="type-title">Could not check for a live code</p>
            <p className="type-meta">
              Try again above before you start one — another staff member&rsquo;s code may still
              be live.
            </p>
          </Card>
        ) : (
          <Card className="space-y-4 p-5">
            <div>
              <p className="type-title">Ready when you are</p>
              <p className="type-meta mt-1">
                A code runs for five minutes and students scan it or type the eight characters.
                Start a new one whenever you need to.
              </p>
            </div>
            <Button size="lg" loading={busy} onClick={() => void start()} icon={<Timer className="h-4 w-4" />}>
              Start check-in
            </Button>
          </Card>
        )
      ) : (
        <div className="cue-stagger grid items-start gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          {/* --- the code itself --- */}
          {/* Keyed to the session: a refreshed code lands as a fresh arrival
              instead of silently swapping pixels.

              It is shaped like a ticket (see `.cue-ticket-*` in index.css and
              docs/UIVERSE_COMPONENTS.md): a head saying what the pass is for, a
              body holding the code, a perforation, and a stub with the eight
              characters a student types. The card, its white QR pad and the
              session it shows are unchanged — only the arrangement is. */}
          <Card key={session.token} className="cue-ticket p-0">
            <div className="flex items-center justify-between gap-3 px-4 pt-3 pb-2">
              <p className="type-label">Check-in code</p>
              <span className="cue-ticket-pill">
                {app.program?.short_name || app.program?.name || "Check-in"}
              </span>
            </div>

            <div className="flex flex-col items-center gap-5 px-4 pt-2 pb-5">
              {/* An expired code is not a code. It used to stay on screen at
                  25% opacity, so a student could still scan a square that the
                  server would refuse; now the field itself says the code is
                  over. The white pad is the code's quiet zone — a dark page
                  edge directly against the modules is what makes a projected
                  code fail to decode. */}
              {expired ? (
                <ExpiredCode size="card" detail="Start a new one below." />
              ) : (
                <div
                  data-qr="live"
                  className="rounded-[var(--radius-control)] bg-white p-4 ring-1 ring-[var(--cue-line-strong)] sm:p-5"
                >
                  <QRCodeSVG
                    value={checkinUrl}
                    size={256}
                    level="M"
                    fgColor="#173b28"
                    bgColor="#ffffff"
                    className="block h-auto w-full max-w-[16rem]"
                  />
                </div>
              )}

              {expired ? (
                <Alert tone="warn">Code expired — get a fresh one.</Alert>
              ) : (
                <div className="flex items-center gap-4">
                  <ProgressRing value={ringPct} size={64} stroke={7}>
                    <span className="font-mono text-xs font-bold">{mmss(session.expires_at!, nowMs)}</span>
                  </ProgressRing>
                  <div className="text-left">
                    <p className={cn("text-sm font-semibold", expiringSoon && "text-[var(--cue-late)]")}>
                      {expiringSoon ? "Refresh soon" : "Live for"} {mmss(session.expires_at!, nowMs)}
                    </p>
                    <p className="type-meta">
                      {checkedIn.length} of {students.length} checked in
                    </p>
                  </div>
                </div>
              )}
            </div>

            {/* The tear: everything above is the code, everything below is the
                stub you read out loud. */}
            <div className="cue-ticket-tear w-full" aria-hidden="true">
              <span className="cue-ticket-notch cue-ticket-notch--l" />
              <span className="cue-ticket-notch cue-ticket-notch--r" />
            </div>

            {/* The code is one unbreakable token, so its size is the only thing
                that keeps it inside the card. Eight characters at 3rem measure
                ~288px, which fits the ~370px two-column card; the old 3.75rem
                measured 408px and the neighbouring column covered its last
                character. Keep the sizes in step with the test in
                `e2e/qa-guard.spec.ts` that measures this box. */}
            <div className="flex w-full min-w-0 flex-col items-center px-4 pt-2 pb-5 text-center">
              <p className="type-label">Or type this code</p>
              <p
                className={cn(
                  "mt-1.5 max-w-full font-mono text-[2.25rem] leading-none font-semibold tracking-[0.2em] sm:text-5xl lg:text-[3rem]",
                  expired && "text-[var(--cue-subtle)] line-through"
                )}
              >
                {session.entry_code}
              </p>
              <Button
                variant={expired ? "primary" : "ghost"}
                size="sm"
                className="mt-2"
                loading={busy}
                onClick={() => void start()}
                icon={<RefreshCw className="h-4 w-4" />}
              >
                New code
              </Button>
            </div>
          </Card>

          <div className="space-y-4">
            <div className="cue-card overflow-hidden rounded-[var(--radius-panel)]">
              <div className="flex items-center justify-between gap-3 px-4 pt-3">
                <p className="type-label">Checked in</p>
                <span
                  key={waitingForFirstScan ? "waiting" : "live"}
                  className="type-meta flex items-center gap-1.5"
                >
                  {waitingForFirstScan ? (
                    <>
                      <Spinner className="h-3.5 w-3.5" /> waiting for the first scan
                    </>
                  ) : (
                    <>
                      <CheckCircle2
                        aria-hidden="true"
                        className="cue-live-breathe h-4 w-4 text-[var(--cue-present)]"
                      />
                      live
                    </>
                  )}
                </span>
              </div>
              <MetricStrip columns={2} className="mt-1">
                <Metric
                  label="Present"
                  value={
                    <span key={checkedIn.length} className="cue-odometer">
                      {checkedIn.length}
                    </span>
                  }
                  hint={`of ${students.length} on the roster`}
                  tone="present"
                />
                <Metric
                  label="Still missing"
                  value={
                    <span key={missingCount} className="cue-odometer">
                      {missingCount}
                    </span>
                  }
                  hint={`${pctCheckedIn}% checked in`}
                  tone={missingCount > 0 ? "late" : "muted"}
                />
              </MetricStrip>
              <div className="px-4 pt-1 pb-4">
                <div
                  role="progressbar"
                  aria-valuenow={pctCheckedIn}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label={`${checkedIn.length} of ${students.length} checked in`}
                  className="h-1.5 overflow-hidden rounded-full bg-[var(--cue-raised)]"
                >
                  <div
                    className="cue-meter-fill h-full w-full rounded-full bg-[var(--cue-present)]"
                    style={{ transform: `scaleX(${pctCheckedIn / 100})` }}
                  />
                </div>
              </div>
            </div>

          {recent.length > 0 ? (
            <Card className="p-0">
              <SectionTitle className="px-4 pt-4 pb-2">Just checked in</SectionTitle>
              <ul>
                {recent.map((a) => {
                  const minutesLate = a.is_late
                    ? lateByMinutes(event.date, a.checked_in_at)
                    : null;
                  return (
                    <li
                      key={a.id}
                      className="roster-arrive flex min-h-12 items-center justify-between gap-3 border-t border-[var(--cue-line)] px-4 py-2 text-sm"
                    >
                      <span className="truncate font-medium">{nameOf(a.student_id)}</span>
                      <span className="type-meta shrink-0 tabular">
                        {a.checked_in_at ? fmtTime(a.checked_in_at) : ""}
                        {a.is_late
                          ? minutesLate !== null
                            ? ` · late by ${minutesLate} min`
                            : " · late"
                          : ""}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </Card>
          ) : null}

          <Card className="p-0">
            <SectionTitle className="px-4 pt-4 pb-2"
              action={
                <span className="flex items-center gap-1.5 text-xs text-[var(--cue-muted)]">
                  <Users className="h-4 w-4" />
                  <span>
                    <span key={missingCount} className="cue-odometer">{missingCount}</span> missing
                  </span>
                </span>
              }
            >
              Still missing
            </SectionTitle>
            {/* The empty-roster label carries `roster-arrive`, the documented
                "settles in" entrance. It used to carry `animate-in`, which no
                rule in the stylesheet matches — so it never moved at all.
                docs/QA_REPORT.md QA-05. */}
            {missingBySection.length === 0 ? (
              <p className="roster-arrive px-4 py-5 text-sm font-semibold text-[var(--cue-present)]">
                Everyone&rsquo;s here.
              </p>
            ) : (
              <div className="divide-y divide-[var(--cue-line)] border-t border-[var(--cue-line)]">
                {missingBySection.map(([section, members]) => (
                  <div key={section} className="px-4 py-3">
                    <div className="flex items-baseline justify-between gap-2">
                      <p className="text-sm font-semibold">{section}</p>
                      <span className="type-meta tabular">{members.length}</span>
                    </div>
                    <p className="type-meta mt-1 leading-relaxed">
                      {members
                        .map((m) => m.profile.display_name || m.profile.full_name)
                        .join(" · ")}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </Card>
          </div>
        </div>
      )}

      {students.length === 0 && roster.length > 0 ? (
        <EmptyState
          title="No students on the roster yet"
          body="Add members from the Roster screen and they'll show up here."
        />
      ) : null}

      {display && !ended && session?.token && session.entry_code && checkinUrl ? (
        <FullScreenCheckIn
          event={event}
          checkinUrl={checkinUrl}
          entryCode={session.entry_code}
          expiresAt={session.expires_at ?? null}
          nowMs={nowMs}
          checkedIn={checkedIn.length}
          total={students.length}
          expired={expired}
          onExit={closeDisplay}
        />
      ) : null}

      {showDisplayToggle
        ? createPortal(
            <div className="cue-screen-dock">
              <FullScreenToggle
                expanded={display}
                label="Full-screen display"
                onToggle={display ? closeDisplay : openDisplay}
              />
            </div>,
            document.body
          )
        : null}
    </div>
  );
}
