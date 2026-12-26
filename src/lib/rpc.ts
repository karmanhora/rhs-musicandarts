import type { PostgrestError } from "@supabase/supabase-js";
import type { AuthAudience } from "./constants";
import { supabase } from "./supabase";
import type {
  AbsenceRequestRow,
  AttendanceAuditEntry,
  AttendanceReportResult,
  CorrectionRequestRow,
  AttendanceStatus,
  BackgroundId,
  DashboardModuleId,
  FeedbackCategory,
  FeedbackStatus,
  InvitationRow,
  MakeupEmailContext,
  MakeupEmailSendResponse,
  MyAbsenceRequestRow,
  MyAttendanceRow,
  RoleAuditEntry,
  RpcResult,
  SectionStatRow,
  TeacherAccessStatus,
  ThemeChoice,
  TrendRow,
} from "./types";

export interface RpcResponse {
  result: RpcResult | null;
  error: PostgrestError | null;
}

export interface GoogleCalendarImportResult {
  ok: boolean;
  inserted?: number;
  updated?: number;
  archived?: number;
  warning?: string | null;
  message?: string;
}

export async function getSignupAccountType(): Promise<{
  accountType: AuthAudience | null;
  error: string | null;
}> {
  const { data, error } = await supabase.rpc("get_signup_account_type");
  if (error) return { accountType: null, error: error.message };
  if (data === "student" || data === "teacher") return { accountType: data, error: null };
  return { accountType: null, error: null };
}

export async function setSignupAccountType(audience: AuthAudience): Promise<{
  accountType: AuthAudience | null;
  error: string | null;
}> {
  const { data, error } = await supabase.rpc("set_signup_account_type", {
    p_account_type: audience,
  });
  if (error) return { accountType: null, error: error.message };
  if (data === "student" || data === "teacher") return { accountType: data, error: null };
  return { accountType: null, error: "The account type could not be confirmed." };
}

async function callRpc(
  fn: string,
  args: Record<string, unknown> = {}
): Promise<RpcResponse> {
  const { data, error } = await supabase.rpc(fn, args);
  return { result: (data ?? null) as RpcResult | null, error };
}

/**
 * The handful of RPCs that answer with a JSON *array* instead of an
 * `{ ok, message }` object. A refusal still comes back as an object, so the
 * shape of the payload tells the two apart — no guessed flags.
 */
export interface RpcListResponse<T> {
  rows: T[];
  error: PostgrestError | null;
  /** Set only when the server refused the call ("Only directors…"). */
  message: string | null;
}

async function callRpcList<T>(
  fn: string,
  args: Record<string, unknown> = {}
): Promise<RpcListResponse<T>> {
  const { data, error } = await supabase.rpc(fn, args);
  if (Array.isArray(data)) return { rows: data as T[], error, message: null };
  const refused = (data ?? null) as RpcResult | null;
  return {
    rows: [],
    error,
    message: refused && refused.ok === false ? (refused.message ?? null) : null,
  };
}

// --- Programs (any signed-in person) ----------------------------------------

/**
 * Join a program from its code alone. The code names the program, so the person
 * never picks one first; the server resolves it, then runs the same join rules.
 * `p_display_name` is only used when the caller has no profile yet (the code is
 * what proves they may be here; the name is just what to call them).
 */
export const joinProgramByCode = (code: string, displayName?: string) =>
  callRpc("join_program_by_code", {
    p_code: code.trim(),
    p_display_name: displayName?.trim() || null,
  });

export async function importGoogleCalendar(
  programId: string,
  calendarUrl: string
): Promise<{ result: GoogleCalendarImportResult | null; error: string | null }> {
  const { data, error } = await supabase.functions.invoke<GoogleCalendarImportResult>(
    "import-google-calendar",
    { body: { ensemble_id: programId, calendar_url: calendarUrl.trim() } }
  );
  if (!error) return { result: data, error: null };

  if (error.context instanceof Response) {
    try {
      const body = (await error.context.clone().json()) as { error?: string };
      if (body.error) return { result: null, error: body.error };
    } catch {
      // Keep the Functions client's message when the response is not JSON.
    }
  }
  return { result: null, error: error.message };
}

/**
 * Start a program. A teacher becomes its director; a system administrator gets
 * no membership and keeps every capability through `program_admins`. Teacher
 * accounts can do this without approval or a code; student accounts are refused
 * by the server.
 *
 * The name is the only thing the caller controls: the RPC always creates a
 * **new** program with the caller as its only director — or, for a system
 * administrator, with no roster row at all — so this can never be pointed at an
 * existing one. It also handles their first-ever `profiles` row (which is
 * why `displayName` matters when they have none), gives the program a join code
 * to start with, and refuses a blank name or a sixth program inside an hour.
 *
 * `instruments` become the new program's `sections` — the director names what
 * is in it so students can be put in the right place from the start.
 */
export const createProgram = (
  name: string,
  opts?: { shortName?: string; displayName?: string; instruments?: string[] }
) => {
  const instruments = (opts?.instruments ?? [])
    .map((value) => value.trim())
    .filter(Boolean);
  return callRpc("create_program", {
    p_name: name.trim(),
    p_short_name: opts?.shortName?.trim() || null,
    p_display_name: opts?.displayName?.trim() || null,
    p_instruments: instruments.length > 0 ? instruments : null,
  });
};

// --- Sections / instruments (director) --------------------------------------

/**
 * System administrator only: create a section — the grouping row that holds
 * programs (RHS Band, RHS Choir …). A section has no roster or join code.
 */
export const createProgramGroup = (name: string, opts?: { shortName?: string }) =>
  callRpc("create_program_group", {
    p_name: name.trim(),
    p_short_name: opts?.shortName?.trim() || null,
  });

/**
 * Create a program inside a section. A verified teacher becomes its director;
 * a system administrator gets no roster row and keeps every capability.
 */
export const createProgramInGroup = (
  groupId: string,
  name: string,
  opts?: { shortName?: string; displayName?: string; instruments?: string[] }
) => {
  const instruments = (opts?.instruments ?? [])
    .map((value) => value.trim())
    .filter(Boolean);
  return callRpc("create_program_in_group", {
    p_group: groupId,
    p_name: name.trim(),
    p_short_name: opts?.shortName?.trim() || null,
    p_display_name: opts?.displayName?.trim() || null,
    p_instruments: instruments.length ? instruments : null,
  });
};

/**
 * System administrator only: put a program in a section, or leave it ungrouped
 * when `groupId` is null. Memberships, events and attendance are untouched.
 */
export const moveProgramToGroup = (programId: string, groupId: string | null) =>
  callRpc("move_program_to_group", { p_program: programId, p_group: groupId });

/** Director-only: add one instrument/section to the program. */
export const addProgramSection = (programId: string, name: string) =>
  callRpc("add_program_section", { p_ensemble: programId, p_name: name.trim() });

/**
 * A member with no section yet names their own instrument and is placed in it.
 * The section is created when the program does not have it, and an existing one
 * (in any case) is reused rather than duplicated. Once they have a section they
 * can only move between the ones that exist — a new instrument is a director's
 * call. Only the caller's own membership moves, and a section leader is refused
 * because their section is what they are allowed to mark.
 */
export const addMyProgramSection = (programId: string, name: string) =>
  callRpc("add_my_program_section", { p_ensemble: programId, p_name: name.trim() });

/** Director-only: rename a section; the people in it stay in it. */
export const renameProgramSection = (sectionId: string, name: string) =>
  callRpc("rename_program_section", { p_section: sectionId, p_name: name.trim() });

/** Director-only: delete a section; its members fall under "No section". */
export const removeProgramSection = (sectionId: string) =>
  callRpc("remove_program_section", { p_section: sectionId });

/** Director-only: archive a program from new joins or restore it. */
export const setProgramActive = (programId: string, active: boolean) =>
  callRpc("set_program_active", { p_ensemble: programId, p_active: active });

/** Program staff: invite a new student by email through the server function. */
export async function inviteProgramStudent(
  programId: string,
  email: string,
  studentName: string
): Promise<{ message: string | null; error: string | null }> {
  const { data, error } = await supabase.functions.invoke<{
    ok: boolean;
    message?: string;
    error?: string;
  }>("invite-student", {
    body: {
      ensemble_id: programId,
      email: email.trim(),
      student_name: studentName.trim(),
    },
  });

  if (error) {
    if (error.context instanceof Response) {
      const body = await error.context.clone().text();
      if (body) {
        try {
          const payload: unknown = JSON.parse(body);
          if (
            typeof payload === "object" &&
            payload !== null &&
            "error" in payload &&
            typeof payload.error === "string"
          ) {
            return { message: null, error: payload.error };
          }
        } catch (parseError) {
          if (!(parseError instanceof SyntaxError)) throw parseError;
        }
      }
    }
    return { message: null, error: error.message };
  }

  if (!data?.ok) {
    return {
      message: null,
      error: data?.error ?? "Could not send the student invitation.",
    };
  }
  return { message: data.message ?? "Invitation sent.", error: null };
}

// --- Join code (director) ---------------------------------------------------

/** Director-only: the program's current join code. */
export const getJoinCode = (programId: string) =>
  callRpc("get_join_code", { p_ensemble: programId });

/** Director-only: replace the program's join code. */
export const setJoinCode = (programId: string, code: string) =>
  callRpc("set_join_code", { p_ensemble: programId, p_code: code });

// --- Roster -----------------------------------------------------------------

/**
 * Director-only, and complete: the person's membership, custom role grants and
 * attendance in *this* program go. Their account (and any other program they
 * belong to) is untouched. `memberId` must be on this program's roster.
 */
export const removeMember = (programId: string, memberId: string) =>
  callRpc("remove_member", { p_ensemble: programId, p_member_id: memberId });

/** Director-only. */
export const reactivateMember = (programId: string, memberId: string) =>
  callRpc("reactivate_member", { p_ensemble: programId, p_member_id: memberId });

/**
 * Directors move anyone in the program; a member may move *themselves*
 * (that is what the Profile screen's section picker calls).
 */
export const setMemberSection = (
  programId: string,
  memberId: string,
  sectionId: string | null
) =>
  callRpc("set_member_section", {
    p_ensemble: programId,
    p_member_id: memberId,
    p_section_id: sectionId,
  });

// --- Check-in ---------------------------------------------------------------

/** Staff (director, secretary or section leader): mint a fresh QR + code. */
export const startCheckinSession = (eventId: string) =>
  callRpc("start_checkin_session", { p_event_id: eventId });

/** Student: check in with the token in a QR code (deep link `/checkin?token=…`). */
export const recordAttendance = (token: string) =>
  callRpc("record_attendance", { p_token: token });

/** Student: check in with the 8-character code shown on screen. */
export const recordAttendanceByCode = (code: string) =>
  callRpc("record_attendance_by_code", { p_code: code });

// --- Teacher access (any signed-in account, for itself) ----------------------

/**
 * The caller's own teacher-credential state (migration 035). Used to render
 * "pending until verification" and to decide whether to offer the
 * start-a-program form or the invitation-code form — it never grants anything:
 * `create_program()` asks the database again.
 */
export async function getTeacherAccessStatus(): Promise<TeacherAccessStatus> {
  const { data, error } = await supabase.rpc("teacher_access_status");
  const result = (data ?? null) as RpcResult | null;

  // Fail closed: an unreadable status is "not verified", never a guess.
  if (error) return { verified: false, pending: false, admin: false, error: error.message };
  if (!result?.ok) {
    return {
      verified: false,
      pending: false,
      admin: false,
      error: result?.message ?? "Could not check teacher access.",
    };
  }
  return {
    verified: result.verified === true,
    pending: result.pending === true,
    admin: result.admin === true,
    error: null,
  };
}

/**
 * Redeem a teacher invitation code. The code is normalized, hashed, checked for
 * expiry and email binding and consumed atomically on the server (migration
 * 035) — this call is a request, never a decision, and the plaintext is never
 * stored or logged anywhere. A code an administrator issued for one program
 * also puts the caller on that roster with its role (20261027120000); the
 * answer says which, so the screen can show it.
 */
export const redeemTeacherInvitation = (code: string) =>
  callRpc("redeem_teacher_invitation", { p_code: code.trim() });

// --- Staff invitations (system administrator; 035 + 20261027120000) ---------

/** `list_teacher_invitations()` answers `{ ok, invitations }`, never a code. */
export interface InvitationListResult extends RpcResult {
  invitations?: InvitationRow[];
}

/** Every invitation with its program, role, state and — once used — its redeemer. */
export async function listTeacherInvitations(): Promise<{
  result: InvitationListResult | null;
  error: PostgrestError | null;
}> {
  const { data, error } = await supabase.rpc("list_teacher_invitations");
  return { result: (data ?? null) as InvitationListResult | null, error };
}

/**
 * Issue a code, or re-bind/re-label/reschedule one that has not been used.
 *
 * The code travels in plaintext here and is hashed by the server: it is never
 * stored, never returned and cannot be shown again, so the screen that calls
 * this has to show it to the administrator once. Naming a program *and* a role
 * makes it a staff invitation; leaving both out makes it a plain teacher code.
 */
export const configureTeacherInvitation = (input: {
  code: string;
  label?: string;
  intendedEmail?: string | null;
  expiresAt?: string | null;
  programId?: string | null;
  roleId?: string | null;
}) =>
  callRpc("configure_teacher_invitation", {
    p_code: input.code.trim(),
    p_label: input.label?.trim() ?? "",
    p_intended_email: input.intendedEmail?.trim() || null,
    p_expires_at: input.expiresAt ?? null,
    p_ensemble_id: input.programId ?? null,
    p_role_id: input.roleId ?? null,
  });

/**
 * Cancel a code, and — when it had already been used — the teacher access it
 * granted, on the holder's very next request. A redeemed program invitation
 * leaves the roster place it created alone: that is the roster's business, and
 * `revoke_role()` is the tool for it.
 */
export const revokeTeacherInvitation = (invitationId: string) =>
  callRpc("revoke_teacher_invitation", { p_invitation_id: invitationId });

// --- My own numbers (any member) -------------------------------------------

/**
 * The caller's own attendance percentage. Same formula as the director-facing
 * analytics, so a student and their director can never see different numbers.
 * Unlike the analytics RPCs this one needs no staff role — it is always about
 * you.
 */
export const getMyAttendancePct = (programId: string) =>
  callRpc("my_attendance_pct", { p_ensemble: programId });

/** The caller's own recent required events, newest first. */
export const getMyAttendanceTrend = (programId: string, limit = 8) =>
  callRpcList<MyAttendanceRow>("my_attendance_trend", { p_ensemble: programId, p_limit: limit });

// --- Roles & capabilities (029) ---------------------------------------------

/**
 * Is this account a system administrator (`program_admins`)? The answer is the
 * server's own `is_program_admin()` — the same function `has_permission()` and
 * every policy compose on — never a client-side guess. A cross-program account
 * uses it to reach programs it is not a member of; everybody else gets `false`.
 */
export async function getIsProgramAdmin(): Promise<boolean> {
  const { data, error } = await supabase.rpc("is_program_admin");
  return !error && data === true;
}

/**
 * The caller's own effective capabilities in one program. The frontend uses
 * this to decide what to render; every rule behind it is enforced again, per
 * request, by `has_permission()` inside RLS and the RPCs below.
 */
export const getMyPermissions = (programId: string) =>
  callRpc("my_permissions", { p_ensemble: programId });

/** Every role available in the program (system + custom) and what each grants. */
export const listProgramRoles = (programId: string) =>
  callRpc("list_program_roles", { p_ensemble: programId });

/**
 * Grant a role. The server refuses a role the caller does not hold in full, a
 * self-assignment, `system_admin`, and any target who is not on this roster.
 */
export const assignRole = (
  programId: string,
  userId: string,
  roleId: string,
  sectionId?: string | null
) =>
  callRpc("assign_role", {
    p_ensemble: programId,
    p_user: userId,
    p_role: roleId,
    p_section_id: sectionId ?? null,
  });

/** Remove a role, subject to the same authority checks (and never the last director). */
export const revokeRole = (programId: string, userId: string, roleId: string) =>
  callRpc("revoke_role", { p_ensemble: programId, p_user: userId, p_role: roleId });

/** Build a per-program role from delegable capabilities the caller already holds. */
export const createCustomRole = (
  programId: string,
  name: string,
  description: string,
  permissions: string[],
  scope: "program" | "section" = "program"
) =>
  callRpc("create_custom_role", {
    p_ensemble: programId,
    p_name: name,
    p_description: description,
    p_permissions: permissions,
    p_scope: scope,
  });

/**
 * Edit a custom role. Widening a role that people already hold answers with
 * `needs_confirmation` (+ `holders` and `added`) until the caller passes
 * `confirm = true`, so nobody silently gains a capability.
 */
export const updateCustomRole = (
  roleId: string,
  name: string,
  description: string,
  permissions: string[],
  scope: "program" | "section" = "program",
  confirm = false
) =>
  callRpc("update_custom_role", {
    p_role: roleId,
    p_name: name,
    p_description: description,
    p_permissions: permissions,
    p_scope: scope,
    p_confirm: confirm,
  });

/** Delete a custom role; refused while anybody still holds it. */
export const deleteCustomRole = (roleId: string) =>
  callRpc("delete_custom_role", { p_role: roleId });

/** `list_role_audit()` answers `{ ok, entries }`; the entries are typed here. */
export interface RoleAuditResult extends RpcResult {
  entries?: RoleAuditEntry[];
}

/** Recent role/permission changes in one program. */
export async function listRoleAudit(
  programId: string,
  limit = 40
): Promise<{ result: RoleAuditResult | null; error: PostgrestError | null }> {
  const { data, error } = await supabase.rpc("list_role_audit", {
    p_ensemble: programId,
    p_limit: limit,
  });
  return { result: (data ?? null) as RoleAuditResult | null, error };
}

// --- Analytics (director of that program, or a program admin) ---------------

/** Percentage for one student. The program travels with the student id. */
export const getStudentAttendancePct = (studentId: string, programId: string) =>
  callRpc("get_student_attendance_pct", {
    p_student_id: studentId,
    p_ensemble: programId,
  });

/** Per-section averages, canonical order, `[]` when there is nothing yet. */
export const getSectionAttendanceStats = (programId: string) =>
  callRpcList<SectionStatRow>("get_section_attendance_stats", { p_ensemble: programId });

/** The program is derived from the event — a client cannot name another one. */
export const getEventAttendanceSummary = (eventId: string) =>
  callRpc("get_event_attendance_summary", { p_event_id: eventId });

/** Last N required events that have already happened, newest first. */
export const getAttendanceTrend = (programId: string, limit = 10) =>
  callRpcList<TrendRow>("get_attendance_trend", { p_ensemble: programId, p_limit: limit });

// --- Event requirements (20261020111000) -----------------------------------

/**
 * Required attendance average, optional-event turnout and the count of
 * no-attendance events, with the calculation rules in `basis`. Directors only.
 */
export const getEventRequirementStats = (programId: string) =>
  callRpc("get_event_requirement_stats", { p_ensemble: programId });

// --- Attendance history (20261020112000) -----------------------------------

/**
 * Recent attendance changes. Program-wide readers see the whole program; a
 * section leader sees only their section. A student is refused, and has no
 * direct-table path either.
 */
/** `list_attendance_history()` answers `{ ok, entries, limit }`, not a bare list. */
export interface AttendanceHistoryResult extends RpcResult {
  entries?: AttendanceAuditEntry[];
}

export async function listAttendanceHistory(
  programId: string,
  filters: {
    event?: string | null;
    student?: string | null;
    from?: string | null;
    to?: string | null;
    oldStatus?: string | null;
    newStatus?: string | null;
    actor?: string | null;
    limit?: number;
  } = {}
): Promise<{ result: AttendanceHistoryResult | null; error: PostgrestError | null }> {
  const { data, error } = await supabase.rpc("list_attendance_history", {
    p_ensemble: programId,
    p_event: filters.event ?? null,
    p_student: filters.student ?? null,
    p_from: filters.from ?? null,
    p_to: filters.to ?? null,
    p_old_status: filters.oldStatus ?? null,
    p_new_status: filters.newStatus ?? null,
    p_actor: filters.actor ?? null,
    p_limit: filters.limit ?? 100,
  });
  return { result: (data ?? null) as AttendanceHistoryResult | null, error };
}

/**
 * One staff mark with an optional short reason, recorded on the audit entry.
 * Every permission and section rule is inherited from `override_attendance`.
 */
export const overrideAttendanceWithReason = (
  eventId: string,
  studentId: string,
  status: AttendanceStatus,
  excuseReason: string,
  staffNote: string,
  reason: string
) =>
  callRpc("override_attendance_with_reason", {
    p_event_id: eventId,
    p_student_id: studentId,
    p_status: status,
    p_excuse_reason: excuseReason,
    p_staff_note: staffNote,
    p_reason: reason,
  });

/**
 * Many students in one action. Each still passes the caller's own capability
 * and section checks; the answer says how many saved and how many were refused.
 */
export const markAttendanceBulk = (
  eventId: string,
  studentIds: string[],
  status: AttendanceStatus,
  reason = ""
) =>
  callRpc("mark_attendance_bulk", {
    p_event_id: eventId,
    p_student_ids: studentIds,
    p_status: status,
    p_reason: reason,
  });

// --- Check-in grace window + "I was here" corrections (20261226120000) -------

/** Any member: the program's check-in grace window and the fixed windows. */
export const getCheckinSettings = (programId: string) =>
  callRpc("get_checkin_settings", { p_ensemble: programId });

/** Program manager: set how many minutes after a timed event starts check-in closes. */
export const setCheckinGraceMinutes = (programId: string, minutes: number) =>
  callRpc("set_checkin_grace_minutes", { p_ensemble: programId, p_minutes: minutes });

/** Student: file an "I was here" claim for an absent event. */
export const createCorrectionRequest = (
  eventId: string,
  reason: string,
  claimedArrival: "on_time" | "late"
) =>
  callRpc("create_correction_request", {
    p_event_id: eventId,
    p_reason: reason,
    p_claimed_arrival: claimedArrival,
  });

/** Student: the caller's own correction requests in one program, newest first. */
export const listMyCorrectionRequests = (programId: string, limit = 50) =>
  callRpcList<CorrectionRequestRow>("list_my_correction_requests", {
    p_ensemble: programId,
    p_limit: limit,
  });

/** Reviewer queue for check-in claims. Requires `correction.review`. */
export const listCorrectionRequests = (
  programId: string,
  filters: {
    status?: string;
    event?: string | null;
    section?: string | null;
    limit?: number;
  } = {}
) =>
  callRpcList<CorrectionRequestRow>("list_correction_requests", {
    p_ensemble: programId,
    p_status: filters.status ?? "pending",
    p_event: filters.event ?? null,
    p_section: filters.section ?? null,
    p_limit: filters.limit ?? 200,
  });

/** Reviewer: approve or deny one pending check-in claim, with an optional note. */
export const decideCorrectionRequest = (
  requestId: string,
  decision: "approved" | "denied",
  note = ""
) =>
  callRpc("decide_correction_request", {
    p_request_id: requestId,
    p_decision: decision,
    p_note: note,
  });

// --- Absence requests (20261020113000) --------------------------------------

/** Student: ask to miss one future event. Duplicates are refused by the server. */
export const createAbsenceRequest = (eventId: string, reason: string) =>
  callRpc("create_absence_request", { p_event_id: eventId, p_reason: reason });

/** Student: withdraw one of my own pending requests. */
export const withdrawAbsenceRequest = (requestId: string) =>
  callRpc("withdraw_absence_request", { p_request_id: requestId });

/** The caller's own requests in one program, newest first. */
export const listMyAbsenceRequests = (programId: string, limit = 25) =>
  callRpcList<MyAbsenceRequestRow>("list_my_absence_requests", {
    p_ensemble: programId,
    p_limit: limit,
  });

/** Reviewer queue, with server-side filters. Requires `absence.review`. */
export const listAbsenceRequests = (
  programId: string,
  filters: {
    status?: string;
    event?: string | null;
    section?: string | null;
    student?: string | null;
    limit?: number;
  } = {}
) =>
  callRpcList<AbsenceRequestRow>("list_absence_requests", {
    p_ensemble: programId,
    p_status: filters.status ?? "pending",
    p_event: filters.event ?? null,
    p_section: filters.section ?? null,
    p_student: filters.student ?? null,
    p_limit: filters.limit ?? 200,
  });

/** Reviewer: approve or deny one pending request, with an optional response. */
export const decideAbsenceRequest = (
  requestId: string,
  decision: "approved" | "denied",
  note = ""
) =>
  callRpc("decide_absence_request", {
    p_request_id: requestId,
    p_decision: decision,
    p_note: note,
  });

/** Reviewer: let a student ask again after a decision. */
export const allowAbsenceResubmission = (requestId: string) =>
  callRpc("allow_absence_resubmission", { p_request_id: requestId });

// --- Attendance reports (20261020114000) ------------------------------------

/**
 * Permission-checked report rows. `p_from` is inclusive and `p_to` exclusive, so
 * a day range should be [start of first day, start of day after the last].
 */
export async function getAttendanceReport(params: {
  programId: string;
  event?: string | null;
  from?: string | null;
  to?: string | null;
  student?: string | null;
  section?: string | null;
  status?: string | null;
  requirement?: string | null;
  limit?: number;
}): Promise<{ report: AttendanceReportResult | null; error: string | null }> {
  const { data, error } = await supabase.rpc("attendance_report_rows", {
    p_ensemble: params.programId,
    p_event: params.event ?? null,
    p_from: params.from ?? null,
    p_to: params.to ?? null,
    p_student: params.student ?? null,
    p_section: params.section ?? null,
    p_status: params.status ?? null,
    p_requirement: params.requirement ?? null,
    p_limit: params.limit ?? 5000,
  });
  if (error) return { report: null, error: error.message };
  return { report: (data ?? null) as AttendanceReportResult | null, error: null };
}

// --- Notification centre (20261020110000) ----------------------------------

/** Mark every one of the caller's own unread notifications read. */
export const markAllNotificationsRead = () => callRpc("mark_all_notifications_read");

// --- Email (any signed-in member, for themselves) ---------------------------

/**
 * Turn the upcoming-events email digest for one program on or off.
 *
 * The server writes only the caller's own membership for the program named
 * here — there is no user id in the request, so this cannot be pointed at
 * somebody else. Refused with a message when the caller is not on that roster.
 */
export const setEmailUpcomingEvents = (programId: string, enabled: boolean) =>
  callRpc("set_email_upcoming_events", { p_ensemble: programId, p_enabled: enabled });

/**
 * Staff of one program: who the scheduled upcoming-events email will reach, and
 * the reason each member it misses is missed.
 *
 * It answers with the *state* of an address — confirmed, unconfirmed, absent —
 * and never the address itself, which is why staff may ask it at all. The server
 * refuses anyone who is not staff of that program, and `days` is clamped to
 * 1–30 server-side just like the sender's own window.
 */
export const getDigestReachability = (programId: string, days = 7) =>
  callRpc("digest_reachability", { p_ensemble: programId, p_days: days });

// --- Post-event make-up email (migration 036) -------------------------------

/**
 * Staff-only context for the make-up composer: whether the event has ended and
 * may be mailed about, the event/program/teacher names, the confirmed-absent
 * recipients, and — separately — students with no attendance record.
 *
 * It returns no addresses; the sending function resolves those on the server.
 * Refused for anyone who is not staff of the event's program.
 */
export async function getMakeupEmailContext(
  eventId: string
): Promise<{ context: MakeupEmailContext | null; error: string | null }> {
  const { data, error } = await supabase.rpc("makeup_email_context", { p_event: eventId });
  if (error) return { context: null, error: error.message };
  return { context: (data ?? null) as MakeupEmailContext | null, error: null };
}

/**
 * Send one chunk of a make-up operation. The Edge Function re-checks the
 * caller's staff role, the event's latest end time and the eligible absentees,
 * so `recipientIds` can only narrow the server's list. Passing the same
 * `operationId` again resumes the same campaign and skips anyone already
 * accepted; that is what makes a retry safe.
 */
export async function sendMakeupEmailChunk(payload: {
  eventId: string;
  operationId: string;
  subject: string;
  instructions: string;
  bodyTemplate: string;
  recipientIds?: string[];
}): Promise<{ result: MakeupEmailSendResponse | null; error: string | null }> {
  const { data, error } = await supabase.functions.invoke<MakeupEmailSendResponse>(
    "send-makeup-emails",
    {
      body: {
        event_id: payload.eventId,
        client_operation_id: payload.operationId,
        subject: payload.subject,
        instructions: payload.instructions,
        body_template: payload.bodyTemplate,
        ...(payload.recipientIds ? { recipient_ids: payload.recipientIds } : {}),
      },
    }
  );

  if (!error) return { result: data ?? null, error: null };

  if (error.context instanceof Response) {
    try {
      const body = (await error.context.clone().json()) as { error?: string };
      if (body.error) return { result: null, error: body.error };
    } catch {
      // Keep the Functions client's message when the response is not JSON.
    }
  }
  return { result: null, error: error.message };
}

// --- Per-person preferences (migration 20261025120000) -----------------------

/**
 * The caller's own appearance and dashboard choices.
 *
 * A missing row is not an error: the RPC answers with the shipped defaults, so
 * the app never has to write a row just to read one. `data` is the raw jsonb —
 * `parsePreferences()` in `lib/personalization.ts` is what turns it into
 * something a screen can render, so this file stays free of the catalogue.
 */
export async function getMyPreferences(): Promise<{
  data: Record<string, unknown> | null;
  error: string | null;
}> {
  const { data, error } = await supabase.rpc("my_preferences");
  if (error) return { data: null, error: error.message };

  const payload = data as (Record<string, unknown> & { ok?: boolean; message?: string }) | null;
  if (!payload || payload.ok !== true) {
    return { data: null, error: payload?.message ?? "Could not read your preferences." };
  }
  return { data: payload, error: null };
}

/**
 * Save one or more of the caller's own choices. Every field is optional and a
 * field left out is left alone — the theme control, the background picker and
 * the dashboard editor each send only what they change.
 *
 * The server validates against the same allow-lists this build renders from, so
 * a refusal is a sentence rather than a silently ignored value.
 */
export async function setMyPreferences(patch: {
  theme?: ThemeChoice | null;
  background?: BackgroundId | null;
  dashboardModules?: DashboardModuleId[] | null;
  onboardingCompleted?: boolean | null;
  /** The first-run appearance prompt was answered — saved or skipped. */
  personalizeSeen?: boolean | null;
}): Promise<{ data: Record<string, unknown> | null; error: string | null }> {
  const { data, error } = await supabase.rpc("set_my_preferences", {
    p_theme: patch.theme ?? null,
    p_background: patch.background ?? null,
    p_dashboard_modules: patch.dashboardModules ?? null,
    p_onboarding_completed: patch.onboardingCompleted ?? null,
    p_personalize_seen: patch.personalizeSeen ?? null,
  });
  if (error) return { data: null, error: error.message };

  const payload = data as (Record<string, unknown> & { ok?: boolean; message?: string }) | null;
  if (!payload || payload.ok !== true) {
    return { data: null, error: payload?.message ?? "Your preferences could not be saved." };
  }
  return { data: payload, error: null };
}

// --- Feedback (every signed-in member; management by the site owner) ---------

/**
 * Send one feedback message to the site owner.
 *
 * The RPC is the only insert path: it derives `submitted_by` from the token,
 * validates the category, lengths and required contact address, refuses an
 * immediate repeat and a burst, and stores nothing when any check fails. The
 * browser never names a profile.
 */
export const submitFeedback = (input: {
  category: FeedbackCategory;
  message: string;
  affectedFeature?: string | null;
  /** Required: the owner needs an address to answer. */
  contactEmail: string;
}) =>
  callRpc("submit_feedback", {
    p_category: input.category,
    p_message: input.message,
    p_affected_feature: input.affectedFeature?.trim() || null,
    p_contact_email: input.contactEmail.trim(),
  });

/** Owner only: move one submission between new, reviewing and resolved. */
export const setFeedbackStatus = (id: string, status: FeedbackStatus) =>
  callRpc("set_feedback_status", { p_id: id, p_status: status });

/** Owner only: permanently delete one submission. */
export const deleteFeedback = (id: string) => callRpc("delete_feedback", { p_id: id });

/**
 * The caller's owner status — `{ owner: false }` on any failure, so a broken
 * request can never open the inbox. This drives the account-sheet entry and the
 * route gate; `feedback_submissions` and the management RPCs are the boundary.
 */
export async function getFeedbackOwnerStatus(): Promise<{
  owner: boolean;
  error: string | null;
}> {
  const { data, error } = await supabase.rpc("feedback_owner_status");
  if (error) return { owner: false, error: error.message };

  const result = data as { ok?: boolean; owner?: boolean } | null;
  if (!result || result.ok !== true) {
    return { owner: false, error: "Could not confirm owner access." };
  }
  return { owner: result.owner === true, error: null };
}
