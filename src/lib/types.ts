/**
 * Row + RPC types for the multi-program schema.
 *
 * `profiles` is pure person-level identity: roles and section live on
 * `memberships` (per program), which is why nothing here has `roles` on the
 * profile. The database calls a program an `ensemble`; the interface never does
 * — it says **program** (see docs/PLATFORM_PLAN.md §2.4 U14).
 */

export type Role = "student" | "section_leader" | "secretary" | "director";

/** Flexible event type — any text from the database, labelled via EVENT_TYPE_LABEL. */
export type EventType = string;

/** How attendance is collected: QR scan, staff toggles, both, or none. */
export type CheckinMode = "qr" | "toggle" | "both" | "none";

/** Whether the event expects students to check in. */
export type AttendanceRequirement = "required" | "optional" | "none";

/** Where an event came from — the app or the Google Calendar sync. */
export type EventSource = "manual" | "google_calendar";

/**
 * The words a mark can take. `not_required` means the student was not expected
 * at that event: they are left out of its percentage and never chased for a
 * make-up, and it is stored per student per event like every other mark.
 * `absent` is the clear — the schema deletes the row — so a report calls that
 * "not recorded".
 */
export type AttendanceStatus = "present" | "absent" | "excused" | "late" | "not_required";

export interface Profile {
  id: string;
  /** Supabase Auth user id (`auth.uid()`) — how this person is found on sign-in. */
  auth_user_id: string | null;
  /** Legacy Clerk id, kept for audit only. Nothing reads it any more (021). */
  clerk_id: string | null;
  full_name: string;
  display_name: string;
  /** External URL, kept for legacy rows. An uploaded picture lives in avatar_path. */
  avatar_url: string;
  /** Object path in the private `avatars` bucket (030); empty when none. */
  avatar_path: string;
  /** Optional short biography, capped at 500 characters. */
  bio: string;
  must_change_password: boolean;
  deactivated: boolean;
  created_at: string;
}

/**
 * A person's own appearance choice. `system` follows the device, and is what a
 * missing preferences row means.
 */
export type ThemeChoice = "system" | "light" | "dark";

/** A built-in page treatment. Values mirror `BACKGROUNDS` in lib/personalization. */
export type BackgroundId = "paper" | "raised" | "mint" | "ruled" | "grid";

/** A dashboard block a person may show, hide or reorder. */
export type DashboardModuleId =
  | "coming_up"
  | "my_attendance"
  | "my_programs"
  | "program_facts"
  | "quick_links";

/**
 * One row of `profile_preferences` (20261025120000), as `my_preferences()`
 * answers it. Not program-scoped: this is the person, not a membership, so it
 * follows them between programs and devices.
 */
export interface ProfilePreferences {
  theme: ThemeChoice;
  background: BackgroundId;
  /** Ordered; a block that is absent is hidden. The next-event panel is always shown. */
  dashboard_modules: DashboardModuleId[];
  /** When the guided setup was finished; null means it never was. */
  onboarding_completed_at: string | null;
  /**
   * When the short appearance prompt was answered — saved or skipped; null means
   * it has not been shown yet. Deliberately not `onboarding_completed_at`: that
   * is the teacher's setup wizard, and a student answering this must not use it
   * up (20261026120000).
   */
  personalization_prompt_seen_at: string | null;
}

/**
 * One row of `list_program_roles()` (029). System roles carry a `key` matching
 * an `app_role` label; custom roles carry null and belong to one program.
 */
export interface RoleDefinition {
  id: string;
  key: Role | "system_admin" | null;
  name: string;
  description: string;
  /** Where the role's grants may reach. */
  scope: "program" | "section";
  is_system: boolean;
  active: boolean;
  /** Capability codes the role grants (see `lib/permissions.ts`). */
  permissions: string[];
  /** How many people currently hold it — what a change would affect. */
  holder_count: number;
}

/**
 * One row of `user_role_assignments` (029) — an extra role grant beyond
 * `memberships.roles` (custom roles, scoped grants). Revoked rows are kept for
 * the audit trail, so the UI filters on `revoked_at`.
 */
export interface RoleAssignmentRow {
  id: string;
  user_id: string;
  ensemble_id: string;
  role_id: string;
  section_id: string | null;
  granted_at: string;
  revoked_at: string | null;
}

/** One row of `list_role_audit()` (029). */
export interface RoleAuditEntry {
  id: number;
  action: "role.assign" | "role.revoke" | "role.create" | "role.update" | "role.delete" | string;
  created_at: string;
  actor_name: string;
  target_name: string | null;
  detail: {
    role?: string;
    system_role?: boolean;
    holders?: number;
    permissions?: string[];
  } | null;
}

export interface EnsembleRow {
  id: string;
  slug: string;
  name: string;
  short_name: string;
  theme_color: string;
  logo_url: string;
  active: boolean;
  /** The section this program belongs to, or null for an unplaced legacy row. */
  program_group_id: string | null;
  created_at: string;
}

/** A section of the music program (RHS Band, RHS Choir …). Holds programs. */
export interface ProgramGroupRow {
  id: string;
  name: string;
  short_name: string;
  sort_order: number;
  active: boolean;
  created_at: string;
}

export interface SectionRow {
  id: string;
  ensemble_id: string;
  name: string;
  sort_order: number;
}

export interface MembershipRow {
  id: string;
  user_id: string;
  ensemble_id: string;
  section_id: string | null;
  roles: Role[];
  active: boolean;
  joined_at: string;
  /**
   * Whether this person receives the scheduled upcoming-events email digest for
   * this program (migration 032). Opt-out: true unless they turned it off, and
   * turned off per program — a student in band and orchestra can quiet one.
   */
  email_upcoming_events: boolean;
}

export interface EventRow {
  id: string;
  ensemble_id: string;
  name: string;
  type: EventType;
  event_type: string;
  date: string;
  end_date: string | null;
  all_day: boolean;
  location: string;
  description: string;
  google_calendar_uid: string | null;
  google_calendar_updated_at: string | null;
  google_calendar_synced_at: string | null;
  checkin_mode: CheckinMode;
  attendance_requirement: AttendanceRequirement;
  event_source: EventSource;
  archived: boolean;
  late_minutes: number;
  reminder_enabled: boolean;
  reminder_minutes_before: number;
  created_by: string | null;
  created_at: string;
}

/**
 * One absent recipient of a make-up email. "Absent" means expected at the event
 * with no present/late/excused record (an absent mark deletes the row), which is
 * why this group cannot be read off a stored status. The address travels with it
 * so the teacher can see who each message goes to before sending.
 */
export interface MakeupEmailRecipient {
  user_id: string;
  name: string;
  email: string;
  section: string;
  status: "absent";
}

/** Why an absent student cannot be emailed — shown, never silently dropped. */
export type MakeupEmailUnreachableReason = "no_sign_in" | "no_address" | "unconfirmed";

/** Expected at the event and absent, but no address can reach them. Never mailed. */
export interface MakeupEmailUnreachable {
  user_id: string;
  name: string;
  section: string;
  reason: MakeupEmailUnreachableReason;
}

/**
 * `makeup_email_context()`: whether the event may be mailed about now, why not
 * when it may not, how many people the event expected, and the two absentee
 * groups — those an address can reach, and those it cannot. Staff-only.
 */
export interface MakeupEmailContext {
  ok: boolean;
  message?: string;
  can_send?: boolean;
  reason?: string | null;
  event?: {
    id: string;
    name: string;
    date: string;
    end_date: string | null;
    all_day: boolean;
    location: string;
    archived: boolean;
  };
  program_name?: string;
  teacher_name?: string;
  /** Active, non-staff members of the event's program. */
  roster_size?: number;
  /** How many of them are absent, reachable or not. */
  absent_count?: number;
  /** Students marked not required at the event: never in the absentee groups. */
  not_required_count?: number;
  recipients?: MakeupEmailRecipient[];
  unreachable?: MakeupEmailUnreachable[];
}

/** One Resend result returned by the `send-makeup-emails` function. */
export interface MakeupEmailSendResult {
  user_id: string;
  name: string;
  status: "accepted" | "failed";
  error?: string;
}

/** The sending function's answer for one chunk of recipients. */
export interface MakeupEmailSendResponse {
  ok: boolean;
  message?: string;
  campaign_id?: string;
  accepted?: number;
  failed?: number;
  results?: MakeupEmailSendResult[];
}

export interface CheckinSessionRow {
  id: string;
  event_id: string;
  token: string;
  entry_code: string;
  created_by: string;
  expires_at: string;
  created_at: string;
}

export interface AttendanceRow {
  id: string;
  event_id: string;
  student_id: string;
  attended: boolean;
  checked_in_at: string | null;
  status: AttendanceStatus;
  excuse_reason: string;
  is_late: boolean;
  marked_by: string | null;
}

export interface AttendanceStaffNoteRow {
  attendance_record_id: string;
  staff_note: string;
  created_by: string | null;
  updated_at: string;
}

export interface PersonalEventRow {
  id: string;
  owner_id: string;
  name: string;
  date: string;
  location: string;
  created_at: string;
}

export type NotificationType =
  | "new_event"
  | "checkin_open"
  | "absence_request"
  | "absence_decision"
  | "event_changed"
  | "event_cancelled"
  | "workflow_failed"
  | "feedback_received"
  | "correction_request"
  | "correction_decision";

/**
 * The caller's own teacher-credential state (migration 035), as the screens read
 * it. `verified` is the server's answer to `has_teacher_access()`; `pending`
 * means they said they were a teacher at sign-up and have not redeemed a code
 * yet. Nothing here carries a code or a digest — there is no API that returns
 * one.
 */
export interface TeacherAccessStatus {
  verified: boolean;
  pending: boolean;
  admin: boolean;
  /** Set only when the status could not be read; `verified` is then false. */
  error: string | null;
}

/**
 * One row of `list_teacher_invitations()` (035 + 20261027120000), as the
 * administrator's screen reads it. A code is never part of this: the plaintext
 * exists only where it was written down when it was issued.
 */
export interface InvitationRow {
  id: string;
  label: string;
  /** The address the code is bound to, or null when it is not bound. */
  intended_email: string | null;
  expires_at: string | null;
  redeemed_at: string | null;
  /** The address on the account that redeemed it. */
  redeemed_email: string | null;
  /** That person's name, when their profile can be resolved. */
  redeemed_by_name: string | null;
  revoked_at: string | null;
  created_at: string;
  /** The program the code also joins, or null for a plain teacher code. */
  program_id: string | null;
  program_name: string | null;
  /** The role granted on that roster. */
  role_name: string | null;
  /** `student`, `director`, … for a system role; null for a custom one. */
  role_key: Role | "system_admin" | null;
  role_is_system: boolean | null;
  status: "available" | "redeemed" | "expired" | "revoked";
}

export interface NotificationRow {
  id: string;
  user_id: string;
  type: NotificationType;
  title: string;
  body: string;
  payload: {
    event_id?: string;
    event_name?: string;
    request_id?: string;
    claim_id?: string;
    feedback_id?: string;
    category?: string;
  } | null;
  read: boolean;
  created_at: string;
  /** Idempotency key; null for one-off rows. */
  dedupe_key?: string | null;
}

/** Pending / Approved / Denied / Withdrawn — the whole vocabulary (migration 20261020113000). */
export type AbsenceStatus = "pending" | "approved" | "denied" | "withdrawn";

/** One request as its own student sees it. */
export interface MyAbsenceRequestRow {
  id: string;
  event_id: string;
  event_name: string;
  event_date: string;
  attendance_requirement: AttendanceRequirement;
  reason: string;
  status: AbsenceStatus;
  decision_note: string;
  decided_at: string | null;
  decided_by_name: string | null;
  /** True once a reviewer has reopened the event for a new ask. */
  resubmission_allowed: boolean;
  created_at: string;
  updated_at: string;
}

/** One request in the reviewer's queue, with the student and section. */
export interface AbsenceRequestRow {
  id: string;
  event_id: string;
  event_name: string;
  event_date: string;
  attendance_requirement: AttendanceRequirement;
  student_id: string;
  student_name: string;
  section_id: string | null;
  section: string;
  reason: string;
  status: AbsenceStatus;
  decision_note: string;
  decided_at: string | null;
  decided_by_name: string | null;
  resubmission_allowed: boolean;
  created_at: string;
  updated_at: string;
}

/**
 * One attendance change. `old_status` / `new_status` are null to mean "no
 * record": an absent mark deletes the row, so the audit never claims a stored
 * "absent" that the schema does not keep.
 */
export interface AttendanceAuditEntry {
  id: number;
  created_at: string;
  action: "marked" | "changed" | "cleared";
  old_status: AttendanceStatus | null;
  new_status: AttendanceStatus | null;
  old_late: boolean | null;
  new_late: boolean | null;
  source: "manual" | "bulk" | "check_in" | "absence_request" | "correction_request" | "system";
  /** Set when an approved check-in claim caused the change. */
  correction_request_id?: string | null;
  reason: string;
  attendance_record_id: string | null;
  event_id: string;
  event_name: string;
  event_date: string;
  student_id: string;
  student_name: string;
  section: string;
  actor_id: string | null;
  actor_name: string | null;
}

/** One row of `attendance_report_rows()`. No address, auth id or excuse text. */
export interface AttendanceReportRow {
  event_id: string;
  event_name: string;
  event_date: string;
  event_end_date: string | null;
  all_day: boolean;
  event_type: string;
  attendance_requirement: AttendanceRequirement;
  student_id: string;
  student_name: string;
  student_ref: string;
  section_id: string | null;
  section: string;
  status: AttendanceStatus | "not_recorded";
  checked_in_at: string | null;
  late: boolean;
}

export interface AttendanceReportResult {
  ok: boolean;
  message?: string;
  rows?: AttendanceReportRow[];
  total?: number;
  returned?: number;
  truncated?: boolean;
  limit?: number;
}

/** `get_event_requirement_stats()` — required average vs optional turnout. */
export interface EventRequirementStats {
  ok: boolean;
  message?: string;
  students?: number;
  measured_students?: number;
  required_events?: number;
  required_average_pct?: number | null;
  optional_events?: number;
  optional_marks?: number;
  optional_attended?: number;
  optional_turnout_pct?: number | null;
  excluded_events?: number;
  basis?: string;
}

/**
 * Shape returned by every security-definer RPC. One optional bag is simpler than
 * a union per function, and the RPCs themselves always answer `{ ok, message }`
 * on failure.
 */
export interface RpcResult {
  ok: boolean;
  message?: string;
  token?: string;
  entry_code?: string;
  expires_at?: string;
  event_id?: string;
  event_name?: string;
  checked_in_at?: string | null;
  is_late?: boolean;
  /** `record_checkin_for_session`: whole minutes late from the event start. */
  minutes_late?: number;
  enabled?: boolean;
  code?: string;
  percentage?: number;
  present?: number;
  late?: number;
  excused?: number;
  absent?: number;
  total?: number;
  /** Sync only: set when a suspicious feed was refused instead of archived. */
  warning?: string | null;
  /** `my_permissions()`: the caller's effective capability codes in one program. */
  permissions?: string[];
  /** `list_program_roles()`: every role available in the program. */
  roles?: RoleDefinition[];
  /** `create_custom_role()` / `update_custom_role()`: the role that was written. */
  role_id?: string;
  /** `update_custom_role()`: capability widening needs an explicit acknowledgement. */
  needs_confirmation?: boolean;
  /** `update_custom_role()` / `delete_custom_role()`: how many people hold the role. */
  holders?: number;
  /** `update_custom_role()`: the capabilities that would be added. */
  added?: string[];
  /** `join_program()`: which program and roster row the call landed in. */
  profile_id?: string;
  program_id?: string;
  program_name?: string;
  membership_id?: string;
  /** `create_program()`: the slug minted for the program that was just started. */
  slug?: string;
  /** `create_program()`: the join code it began with, for its director to share. */
  join_code?: string;
  /** `join_program()`: true when the caller added a program they were in already. */
  existing?: boolean;
  /** `redeem_teacher_invitation()`: the code also put them on a roster. */
  joined?: boolean;
  /** `redeem_teacher_invitation()`: the role it granted, when it granted one. */
  role_name?: string;
  /** `create_program()`: how many sections its instruments produced. */
  section_count?: number;
  /** `create_program_group()` / `create_program_in_group()`: the section row. */
  group_id?: string;
  /** `create_program_in_group()`: the section's display name. */
  group_name?: string;
  /** `add_program_section()` / `rename_program_section()`: the written section. */
  section_id?: string;
  /** `add_program_section()` / `rename_program_section()`: its name. */
  name?: string;
  /** `remove_program_section()`: members who moved to "No section". */
  moved_to_no_section?: number;
  /** `remove_member()`: attendance rows deleted with the membership. */
  attendance_deleted?: number;

  /** `digest_reachability()`: the window the counts below cover, in days. */
  window_days?: number;
  /** `digest_reachability()`: false for an archived program, which mails nobody. */
  program_active?: boolean;
  /** `digest_reachability()`: events in that window — zero means a quiet week. */
  events?: number;
  /** `digest_reachability()`: active members considered. */
  members?: number;
  /** `digest_reachability()`: how many of them the email can actually reach. */
  reachable?: number;
  /** `digest_reachability()`: every active member and why they are (not) reached. */
  people?: DigestReachabilityRow[];

  /** `create_absence_request()`: the row that was written. */
  request_id?: string;
  /** `mark_all_notifications_read()`: how many rows were marked. */
  updated?: number;
  /** `get_checkin_settings()` / `set_checkin_grace_minutes()`: the grace window. */
  grace_minutes?: number;
  /** `create_correction_request()`: repeating a pending request returns the same claim. */
  already_pending?: boolean;
  /** `mark_attendance_bulk()`: how many marks saved and how many were refused. */
  failed?: number;
  /** `list_attendance_history()`: the clamped page size. */
  limit?: number;
  /** `attendance_report_rows()`: the report payload. */
  rows?: AttendanceReportRow[];
  returned?: number;
  truncated?: boolean;

  /** `get_event_requirement_stats()`: the required/optional breakdown. */
  students?: number;
  measured_students?: number;
  required_events?: number;
  required_average_pct?: number | null;
  optional_events?: number;
  optional_marks?: number;
  optional_attended?: number;
  optional_turnout_pct?: number | null;
  excluded_events?: number;
  basis?: string;
  /** `get_event_attendance_summary()`: roster members with no record at all. */
  unrecorded?: number;
  /** `get_event_attendance_summary()`: students marked not required at the event. */
  not_required?: number;
  /** `get_event_requirement_stats()`: not-required marks in the program. */
  not_required_marks?: number;
  /** `makeup_email_context()`: students marked not required at the event. */
  not_required_count?: number;
  attendance_requirement?: AttendanceRequirement;
  checkin_mode?: CheckinMode;

  /**
   * `teacher_access_status()`: whether this account holds a redeemed teacher
   * invitation (migration 035). There is deliberately no other "is a teacher"
   * flag on the account — the redeemed invitation row is the whole credential.
   */
  verified?: boolean;
  /** `teacher_access_status()`: declared a teacher at sign-up, not yet verified. */
  pending?: boolean;
  /** `teacher_access_status()`: a system administrator, who needs no code. */
  admin?: boolean;
  /** `teacher_access_status()`: the caller's own declared sign-up type. */
  account_type?: string | null;
  /** `teacher_access_status()`: when their invitation was redeemed. */
  redeemed_at?: string | null;
  /** `redeem_teacher_invitation()`: set when too many attempts have failed. */
  rate_limited?: boolean;
}

/**
 * One entry of `list_active_programs()` — what the join screen offers. A join
 * code is never part of this: only whether the program has one set.
 */
export interface ProgramOption {
  slug: string;
  name: string;
  short_name: string;
  theme_color: string;
  logo_url: string;
  has_join_code: boolean;
}

/** One row of `get_attendance_trend`. */
export interface TrendRow {
  id: string;
  name: string;
  type: string;
  date: string;
  event_type: string;
  roster_size: number;
  present_count: number;
  excused_count: number;
  late_count: number;
  /** Students marked not required for this event; subtract from `roster_size`. */
  not_required_count: number;
}

/**
 * One row of the caller's own `my_attendance_trend` — their past required
 * events, newest first, with the status the percentage is built from.
 */
export interface MyAttendanceRow {
  id: string;
  name: string;
  event_type: string;
  date: string;
  end_date?: string | null;
  all_day?: boolean;
  attendance_requirement?: AttendanceRequirement;
  status: AttendanceStatus;
  attended: boolean;
  checked_in_at: string | null;
  /** When check-in closed for this event (migration 20261226120000). */
  checkin_closes_at?: string | null;
  /** When the 48-hour "I was here" claim window closes. */
  correction_window_closes_at?: string | null;
}

/** Pending / Approved / Denied / Superseded — the correction-request vocabulary. */
export type CorrectionStatus = "pending" | "approved" | "denied" | "superseded";
/** What the student says their arrival was. */
export type ClaimedArrival = "on_time" | "late";

/** One correction request as the student or a reviewer sees it. */
export interface CorrectionRequestRow {
  id: string;
  program_id: string;
  event_id: string;
  event_name: string;
  event_date: string;
  event_end_date: string | null;
  /** Reviewer queue only: the effective end the elapsed-time label counts from. */
  event_ended_at?: string | null;
  event_archived?: boolean;
  student_id: string;
  /** Reviewer queue only. */
  student_name?: string;
  section_id?: string | null;
  section?: string;
  reason: string;
  claimed_arrival: ClaimedArrival;
  status: CorrectionStatus;
  decision_note: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  reviewed_by_name: string | null;
  /** Reviewer queue only: the roll's current mark (absent when no record). */
  current_attendance?: AttendanceStatus;
  created_at: string;
  updated_at: string;
}

/** One row of `get_section_attendance_stats`. */
export interface SectionStatRow {
  section: string;
  member_count: number;
  avg_attendance_pct: number;
  sort_order: number;
}

/**
 * Why one member will, or will not, receive the scheduled upcoming-events email
 * (migration 033). These are the filters `due_event_digests()` applies, in the
 * order it applies them, so a label here and a silent skip there cannot disagree.
 */
export type DigestReachabilityStatus =
  /** None of the reasons below: this person gets the email. */
  | "reachable"
  /** They turned the email off for this program — their choice, not a fault. */
  | "opted_out"
  /** On the roster, but no sign-in account is linked to them. */
  | "no_sign_in"
  /** The account exists but carries no address. */
  | "no_address"
  /** The address exists but was never confirmed. */
  | "unconfirmed"
  /** A deactivated account is muted. */
  | "account_deactivated";

/** One entry of `digest_reachability()` (033): who, and why not. Never an address. */
export interface DigestReachabilityRow {
  user_id: string;
  status: DigestReachabilityStatus;
}

/**
 * What a feedback message is about. Mirrors the table's allow-list in migration
 * 20261108150000 — a value the server would refuse never reaches the interface.
 */
export type FeedbackCategory = "bug" | "feature" | "suggestion" | "broken" | "other";

/** The owner's triage state for one message. */
export type FeedbackStatus = "new" | "reviewing" | "resolved";

/**
 * One row of `feedback_submissions` (20261108150000), as the owner's inbox reads
 * it. `submitted_by` is carried for completeness but never shown: the person is
 * not what the message is about, and the form does not collect a name.
 */
export interface FeedbackSubmission {
  id: string;
  category: FeedbackCategory;
  message: string;
  affected_feature: string | null;
  contact_email: string | null;
  submitted_by: string | null;
  status: FeedbackStatus;
  created_at: string;
  updated_at: string;
}

/** A member of the band: the person plus their membership and section. */
export interface RosterMember {
  user_id: string;
  section_id: string | null;
  section_name: string;
  roles: Role[];
  active: boolean;
  joined_at: string;
  profile: Pick<
    Profile,
    | "id"
    | "full_name"
    | "display_name"
    | "avatar_url"
    | "avatar_path"
    | "bio"
    | "deactivated"
    | "created_at"
  >;
}
