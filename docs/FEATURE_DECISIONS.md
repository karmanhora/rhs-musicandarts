# Feature decisions

What this project has decided, removed, deferred, and left genuinely unsettled.
It exists because the repository's documents were written at different times and
several describe a product that no longer exists — a reader who starts in the
wrong file can rebuild something the owner already rejected.

**Verified against the working tree on 2026-10-24.** Every entry names its
evidence. This log records decisions; it does not outrank the code. If an entry
and the code disagree, the code is right and this entry needs a dated correction.

## How to use it

- **Decided** — settled and implemented. Do not reverse without the owner.
- **Removed / retired** — built once, deliberately taken out. Do not restore
  without the owner's explicit approval.
- **Deferred** — not built yet and **not rejected**. Needs the owner's go-ahead;
  do not treat absence as an invitation.
- **Unresolved** — the documents disagree or the fact cannot be established from
  the repository. Stop and ask; do not pick a side.

Add new entries with a date and evidence. Do not rewrite an old report to match a
new decision — append here instead.

---

## 1. Verified decisions

| Decision | Status | Evidence |
| --- | --- | --- |
| **Supabase Auth is the only identity provider.** Identity resolves through `public.current_profile_id()` → `profiles.auth_user_id`. | Decided, live | [AUTH_MIGRATION.md](AUTH_MIGRATION.md) ("done and live", checked 2026-10-17); [DEV.md §4](DEV.md); `package.json` has no Clerk dependency |
| **Clerk was removed, not paused.** No Clerk provider, webhook, proxy, rewrite, env vars, or `profiles.clerk_id`. | Removed 2026-10-09 | [PLATFORM_PLAN.md](PLATFORM_PLAN.md) status note and historical labels; `20261016230715_move_pg_net_drop_clerk_id.sql`; `021_supabase_auth.sql` |
| **No `auth.users` signup trigger.** The join code is collected in the app by `join_program()`; re-adding the trigger would create a second profile per account. | Removed (migration 018) | [018_retire_legacy.sql](../supabase/migrations/018_retire_legacy.sql); [DEV.md §4](DEV.md) |
| **Chat is retired.** Tables survive with a deny-all policy and no `ensemble_id`; no UI, no access helper, no notification trigger. | Removed (migration 018) | [018_retire_legacy.sql](../supabase/migrations/018_retire_legacy.sql); [FEATURE_GAP_REPORT.md](FEATURE_GAP_REPORT.md) ("chat was retired in 018") |
| **Removing a member is `remove_member()`**, scoped to one program: membership, custom role grants and that program's attendance are deleted; the profile and sign-in account stay. | Decided | [DEV.md §5, §7](DEV.md); `031_program_sections_and_removal.sql` |
| **A program can sit inside a team, one level deep, and only a system administrator says which.** `ensembles.parent_ensemble_id` links a program to the team that holds it, so RHS Band can contain Jazz Ensemble, Jazz Band and Pit Band — each still a full program with its own roster, events, attendance and join code. `create_team()` starts an empty team, and `create_program_in_team()` / `move_program_to_team()` fill and rearrange it; all three refuse any caller without a `program_admins` row, while directors keep every right inside their own program and gain none over the structure. A team holding programs cannot be moved inside another team, and deleting a team detaches its programs rather than deleting them. | **Superseded 2026-11-08** by the section model below; the old RPCs are revoked from clients but stay for history and rollback | [20261104013553_program_teams.sql](../supabase/migrations/20261104013553_program_teams.sql) and [20261104014155_create_team.sql](../supabase/migrations/20261104014155_create_team.sql); [20261108180000_program_sections.sql](../supabase/migrations/20261108180000_program_sections.sql) |
| **Sections hold programs; a team is not a program.** `program_groups` is the section (RHS Band, RHS Choir, RHS Drama, RHS Orchestra): a grouping row with no roster, events, attendance or join code. `ensembles.program_group_id` places a program in a section. A system administrator creates sections and moves programs (`create_program_group()` / `move_program_to_group()`); a verified teacher starts a program inside a section (`create_program_in_group()`) and becomes its director. Existing data was migrated without deleting history: RHS Band stays the active program inside the RHS Band section because it owns the band's events, Jazz and Choir stay programs in their sections, Mean Girls Pit is in RHS Drama, and the RHS Choir/RHS Drama/RHS Orchestra shells are archived (no events; the Choir shell's only member also directs the active Choir program). The old `create_team()` / `create_program_in_team()` / `move_program_to_team()` client paths are revoked. | Decided 2026-11-08 by owner request ("When I create a team, it shouldn't be a program. It's just a section"); applied to hosted and verified 2026-11-08 (four sections, seven programs, 162 events and one attendance row preserved, no unplaced programs) | [20261108180000_program_sections.sql](../supabase/migrations/20261108180000_program_sections.sql) and its verification block; [ProgramsScreen.tsx](../src/screens/ProgramsScreen.tsx); [NewProgramScreen.tsx](../src/screens/NewProgramScreen.tsx); [ProgramSwitcher.tsx](../src/components/ProgramSwitcher.tsx); [DEV.md](DEV.md) |
| **There is no member-deactivation button.** `deactivate_member()` remains as a reversible pause but is unreachable from the UI. | Decided | [DEV.md §7](DEV.md); no `deactivate_member` call exists in `src/` |
| **An approved absence request marks the student excused on that event's roll.** `decide_absence_request()` writes an `excused` record for (event, student) when none exists, signed by the reviewer and attributed in `attendance_audit` with `source = 'absence_request'`; it never replaces a recorded present, late or excused mark, and a denial writes no attendance. | Decided 2026-10-24 by owner request, reversing the earlier "approval writes nothing" rule | [20261024225639_absence_approval_marks_excused.sql](../supabase/migrations/20261024225639_absence_approval_marks_excused.sql), its verification block, and [absence_requests.sql](../supabase/tests/absence_requests.sql) §G/§O; the superseded rule is still written in [FEATURE_IMPLEMENTATION_REPORT.md](FEATURE_IMPLEMENTATION_REPORT.md) Feature 1 and [FEATURE_GAP_REPORT.md](FEATURE_GAP_REPORT.md), which are dated reports and are left as written |
| **Teacher onboarding shows only the invitation form.** A teacher who creates an account and confirms their email lands on `/teacher` and sees no student join-code field and no join-a-program option; `/join` redirects an unverified teacher who is not on a roster to that form. A student still lands on the student join form, and a verified teacher (or a teacher already on a roster) can still use `/join`. | Decided 2026-11-04 by owner request ("There should be NO student join-code form … on that screen") | [SignedInApp.tsx](../src/SignedInApp.tsx) no-roster routes; [teacher-onboarding.spec.ts](../e2e/teacher-onboarding.spec.ts); [DEV.md §4](DEV.md) |
| **"Absent" and "not recorded" are the same stored state.** An absent mark deletes the row; exports say "Not recorded". Changing this would raise existing percentages. | Decided (documented limitation) | [FEATURE_IMPLEMENTATION_REPORT.md §7](FEATURE_IMPLEMENTATION_REPORT.md) |
| **Section leaders hold `attendance.edit_records`, scoped to their own section.** The grant names the correction/clear action (choosing Absent deletes the mark), but it grants no program-wide reach: every write still passes `override_attendance()` → `can_mark_attendance_for()`, which refuses anyone outside the leader's active section. | Decided 2026-12-02 by owner request ("mark and unmark anyone in their own section") | [20261202090000_section_leader_edit_records.sql](../supabase/migrations/20261202090000_section_leader_edit_records.sql) and its verification block; [security_verification_v2.sql](../supabase/tests/security_verification_v2.sql) L2b–L2c; [records-absences.spec.ts](../e2e/records-absences.spec.ts) |
| **Secretaries may place people in sections, and nothing more.** A secretary holds the narrow `roster.assign_sections` capability: they can move a member between this program's existing sections (or out to “No section”) from the roster. Adding, renaming or removing sections, removing members, the join code and program settings stay director-only. The memberships guard permits a section-only update for this capability and still refuses role or access changes and another director's membership. | Decided 2026-12-02 by owner request ("give secretary the ability to put people into sections like the director") | [20261202103000_secretary_assign_sections.sql](../supabase/migrations/20261202103000_secretary_assign_sections.sql) and its verification block; [security_verification_v2.sql](../supabase/tests/security_verification_v2.sql) S2d; [roster-sections.spec.ts](../e2e/roster-sections.spec.ts); [RosterScreen.tsx](../src/screens/RosterScreen.tsx) |
| **The make-up email's absentees are derived, not read.** Migration 036 filtered recipients on `attendance_records.status = 'absent'`, a status this schema can never store, so the list was always empty — the suite passed only because its fixtures inserted that status directly. `makeup_email_context()` and `begin_makeup_email_campaign()` now compute *expected roster − present/late/excused records*, keep "no record" distinct from a stored mark exactly where the report and export do (they still say "Not recorded"), and report the absentees they cannot reach separately, with the reason. The composer now also receives each recipient's **address**, reversing 036's "no addresses to the browser" note: the read stays staff-only. | Decided 2026-10-28 by owner request (the make-up email never listed anyone) | [20261028120000_makeup_email_absentees.sql](../supabase/migrations/20261028120000_makeup_email_absentees.sql) and its verification block; [event_emails.sql](../supabase/tests/event_emails.sql) §6–§7 (roster/absent counts, unreachable reasons, a correction removing a recipient); [EMAIL_SETUP.md §6c](EMAIL_SETUP.md) |
| **"Not required" is a per-student, per-event attendance status.** `attendance_records.status` gains a fifth value, `not_required`: one row for that student at that event, written through `override_attendance()` (so directors and secretaries mark anyone, a section leader their own section) and removed by the existing Absent choice, which deletes the row. Such a student is left out of that event's percentage denominator — `attendance_pct_for()`, the event summary, the trend row and optional turnout — and out of both make-up email recipient queries, so a student who was not expected is never chased. A QR scan still overwrites the mark with present or late. Nothing writes an absence automatically, so no other notification is affected. | Decided 2026-12-10 by owner request ("not every student is necessarily expected to attend") | [20261210120000_attendance_not_required.sql](../supabase/migrations/20261210120000_attendance_not_required.sql) and its verification block; [not_required.sql](../supabase/tests/not_required.sql) A–K; [AttendanceScreen.tsx](../src/screens/AttendanceScreen.tsx); [constants.ts](../src/lib/constants.ts) |
| **The public landing page opens with one film, once per session.** Four acts (dark → lights → wordmark → the finished hero), driven by one `data-act` attribute; the picture is the owner's one video clip — gold light and music notes over a dark sky (`src/components/house/reel.ts`, 1280×720, no audio track, 10 s, 12 December 2026) — and the film holds its last frame while the copy lands on it. Its colour is graded to the page's forest-green shadows and gold highlights; the page's own colours were not changed (owner request, 12 December 2026). The three earlier clips and the generated plates were removed at the owner's request on 12 December 2026. Skip is always on screen, `Replay introduction` is in the footer, and reduced motion gets the finished frame. No animation library, no audio. The old green hero panel and the numbered call sheet survive, in this order: hero, call sheet, programs. | Decided 2026-12-12 by owner request ("Entering a beautiful performing arts auditorium before a concert begins") | [HouseHero.tsx](../src/components/house/HouseHero.tsx); [useIntroFilm.ts](../src/hooks/useIntroFilm.ts); [WelcomeScreen.tsx](../src/screens/WelcomeScreen.tsx); [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) landing-page exception; [MOTION.md](MOTION.md); `e2e/qa-guard.spec.ts` landing-page guards |
| **The public landing page opens with the owner's packaged title card.** The 2nd package was copied as shipped into `public/intro/`, `public/fonts/` and `src/components/IntroVideo/`; its placeholder clip was replaced with the owner's 10 s `intro-flow-3rd.mp4` (1920×1080, no audio, no letterbox bars) on 13 December 2026. `IntroVideo` is the page's first full-screen section; the page supplies only `onEnter`, which goes to `/sign-in`. The component plays that clip once per session (`sessionStorage['rhs-intro-seen']`), writes the title on, holds the last frame and offers Skip and Replay. `src/components/IntroVideo/IntroVideo.d.ts` types the untyped `.jsx` for the TypeScript build. This supersedes the opening described in the 2026-12-12 film row. The film hero from that row is now a still: its video, clock and Skip were removed, and `public/intro/hero.jpg` is its only picture. The title card is the page's only intro and only Skip. The footer's `Replay introduction` remounts the title card. The package's code is unchanged except the three write-on constants (7.0 / 9.2 / 9.2 s), which the owner's clip required. | Decided 2026-12-13 by owner request ("add <IntroVideo … /> as the first full-screen section … wired to our login/main route") | [WelcomeScreen.tsx](../src/screens/WelcomeScreen.tsx); [IntroVideo.jsx](../src/components/IntroVideo/IntroVideo.jsx); [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) opening-footage exception; [MOTION.md](MOTION.md) |
| **The public landing page is one screen: the packaged title card, and one line of notice.** The still hero, the masthead, the member list, the program cards, the "Coming soon" card and the footer band were removed at the owner's request ("I just want this as one web landing page"). `src/components/house/HouseHero.tsx` and `public/intro/hero.jpg` went with them, as did the landing palette overrides, the staff ornament, the `cue-pill` and the Instagram chip styles and the theme toggle that only the masthead used. The card's own Replay button is now the only replay; the footer's remount and its `sessionStorage` reset are gone. The line under the card carries the copyright and links to `/privacy`, `/terms` and `/license`, because the public notices must stay one tap from the front door. Its three controls are restyled in `src/index.css` as the Uiverse amp reference the owner chose (dexter-st, "Amplifier play button"): a woven, gold-piped face for Enter, matching leather plaques for Skip and Replay, Georgia italic labels, 44px targets and the app's focus ring; Skip and Replay keep the 0.99 press, while Enter darkens its face. The reference's Play / Stop switch, travelling shadows and amber lamp are dropped, the dark body around the face was removed, and a soft gold glow answers hover and keyboard focus, at the owner's request (13 December 2026). This is a recorded landing-only exception; the package's markup is unchanged. The packaged component was still not rewritten. This supersedes the footer replay described in the row above. | Decided 2026-12-13 by owner request | [WelcomeScreen.tsx](../src/screens/WelcomeScreen.tsx); [index.css](../src/index.css); [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md); [MOTION.md](MOTION.md); [qa-guard.spec.ts](../e2e/qa-guard.spec.ts) |
| **The landing page below the hero is a static programme band, not a note field.** The forest-green band carries the film's palette into the page — the same brand panel, ivory text and gold rules, with one static five-line staff of three notes at its head — and nothing in it moves. The animated note canvas, its WebGPU and Canvas2D engines, both shaders and the `vgpu` dependencies were removed at the owner's request on 12 December 2026 ("remove the background notes … add a design that matches the theme of the video"). | Decided 2026-12-12 by owner request | [WelcomeScreen.tsx](../src/screens/WelcomeScreen.tsx); [index.css](../src/index.css); [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) landing-page exception; [qa-guard.spec.ts](../e2e/qa-guard.spec.ts) |
| **Attendance history exists and excludes personal explanation.** `attendance_audit` is append-only, has no client write path, and never copies `excuse_reason` or staff notes. | Decided | [20261020112000_attendance_history.sql](../supabase/migrations/20261020112000_attendance_history.sql) |
| **Reports/exports carry no email address, auth id or excuse text**, and neutralise spreadsheet formulas. | Decided | [FEATURE_IMPLEMENTATION_REPORT.md](FEATURE_IMPLEMENTATION_REPORT.md) Feature 3; `src/lib/csv.ts` |
| **Required-only attendance rates.** Only `attendance_requirement = 'required'` past events feed the required rate; `excused` is removed from the denominator; optional events are shown separately and never subtracted. | Decided | [FEATURE_GAP_REPORT.md](FEATURE_GAP_REPORT.md); [FEATURE_IMPLEMENTATION_REPORT.md](FEATURE_IMPLEMENTATION_REPORT.md) Feature 4 |
| **Analytics access is director-level per program** (plus program admins), not program-wide. | Decided 2026-10-05 | [PLATFORM_PLAN.md §12](PLATFORM_PLAN.md); enforced by the capability layer in `029_roles_and_permissions.sql` |
| **A check-in session stays five minutes, and an expired code is not shown as a scannable QR.** The projector and the wall display replace an expired code with a plain notice and a "New code" action; nothing lengthens or shortens the session. | Decided 2026-12-09 (reliability sprint; the duration was already the server's rule and is unchanged) | `start_checkin_session` in [20261209120000_checkin_reliability.sql](../supabase/migrations/20261209120000_checkin_reliability.sql) (`interval '5 minutes'`); [LiveCheckIn.tsx](../src/components/LiveCheckIn.tsx); [FullScreenCheckIn.tsx](../src/components/FullScreenCheckIn.tsx); [ExpiredCode.tsx](../src/components/ExpiredCode.tsx) (one panel for both views); [checkin-reliability.spec.ts](../e2e/checkin-reliability.spec.ts) |
| **A scan never overwrites an excuse, and one code is live per event.** The scan upsert skips an `excused` row in the statement itself (a concurrent excuse survives), and `start_checkin_session` locks the event row so two simultaneous starts leave exactly one session, the later code. | Decided 2026-12-09 (reliability sprint); applied to hosted 2026-12-09 and verified there: both function bodies are byte-identical to the tested local database (same `md5(prosrc)`), the excuse guard is tested before the attempt is marked successful, grants are unchanged, and no fixture rows were left behind | [20261209120000_checkin_reliability.sql](../supabase/migrations/20261209120000_checkin_reliability.sql) and its verification block; [checkin_reliability.sql](../supabase/tests/checkin_reliability.sql) A–H for the ordinary paths; [check_checkin_race.sh](../scripts/dev/check_checkin_race.sh) for the two-connection race (it fails against the earlier ordering) |
| **One scan is one submission.** The client blocks a second submission while one is in flight, the web scanner ignores the same code for three seconds, and `attendance_records` keeps one row per (event, student). Duplicate scans are answered, not duplicated. | Decided 2026-12-09 (reliability sprint) | [CheckInScreen.tsx](../src/screens/CheckInScreen.tsx); [QrScanner.tsx](../src/components/QrScanner.tsx); [checkin_reliability.sql](../supabase/tests/checkin_reliability.sql) A–B; [checkin-reliability.spec.ts](../e2e/checkin-reliability.spec.ts) |
| **A failed poll keeps the last good figures and says what failed.** The projector never overwrites a live count with an empty list from a dropped request; reads are serialised and a stale answer cannot overtake a newer one. | Decided 2026-12-09 (reliability sprint) | [LiveCheckIn.tsx](../src/components/LiveCheckIn.tsx); [queries.ts](../src/lib/queries.ts) (`fetchRoster`/`fetchAttendance` throw instead of returning empty); [checkin-reliability.spec.ts](../e2e/checkin-reliability.spec.ts) |
| **Roster visibility is co-membership based**: members see only programs they belong to. | Decided 2026-10-05 | [PLATFORM_PLAN.md §12](PLATFORM_PLAN.md); RLS via `013`/`015` helpers |
| **In-app notifications are independent of email.** No email is marked sent because a notification exists; no per-user in-app notification preference yet. | Decided | [FEATURE_IMPLEMENTATION_REPORT.md](FEATURE_IMPLEMENTATION_REPORT.md) Feature 5 and §7 |
| **No generic notification builder** for workflows that do not exist. Types are added only where a real writer exists. | Decided | [FEATURE_GAP_REPORT.md](FEATURE_GAP_REPORT.md) non-goals |
| **No demo seed and no demo accounts.** Test fixtures run inside transactions that roll back. | Decided | [PLATFORM_PLAN.md §1](PLATFORM_PLAN.md); commit `fab4d01` removed obsolete demo-account references; `supabase/tests/*` |
| **The weekly digest is deliberately unscheduled** until the shared Resend quota is settled. | Decided (operational) | [DEV.md §7](DEV.md); `scripts/migrate/04_functions_config.md` |
| **No push/web-push notifications.** The in-app bell is the only channel beyond email. | Decided (deferred feature set) | [PLATFORM_PLAN.md §11](PLATFORM_PLAN.md) |
| **One system administrator administers every program.** `program_admins` holds the owner's account (`lebronyuh64@gmail.com`); `is_program_admin()` gives that account every capability in every program, existing or future, and the app lists those programs in its switcher. A program director still cannot change a co-director's roles — only the system administrator can, which is why the grant exists. | Decided 2026-10-24 by owner request | [20261025010444_system_administrator_grant.sql](../supabase/migrations/20261025010444_system_administrator_grant.sql); [system_admin.sql](../supabase/tests/system_admin.sql) §A–§F; `src/hooks/usePrograms.tsx` (`isSystemAdmin`) |
| **A system administrator is never on a roster, including one they just created.** `create_program_in_team()` / `create_team()` (and `create_program()`) write no membership for an account with a `program_admins` row, so creating a team does not make the administrator its director or put them on its roster; `has_permission()` already gives that account every capability, so nothing is lost. The memberships earlier creations left on administrator accounts were removed by the same migration. A teacher still becomes director of the program they start. | Decided 2026-11-08 by owner request ("it shouldn't make me a role, or it shouldn't even add me to the roster. I should be invisible") | [20261108032109_system_admin_off_rosters.sql](../supabase/migrations/20261108032109_system_admin_off_rosters.sql) and its verification block; [system_admin.sql](../supabase/tests/system_admin.sql) §B (an administrator "is not on this program's roster"); `src/screens/ProgramsScreen.tsx` |
| **Personal appearance and dashboard choices are per person.** `profile_preferences` holds theme, page treatment, dashboard block order and setup state; RLS shows one row to one person and `set_my_preferences()` is the only write path. `ensemble_theme_tokens` remains the *program palette* and stays read-only to clients — there is no program-wide default appearance. | Decided 2026-10-24 by owner request | [20261025120000_profile_preferences.sql](../supabase/migrations/20261025120000_profile_preferences.sql); [profile_preferences.sql](../supabase/tests/profile_preferences.sql); `src/lib/personalization.ts`; [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) (page treatments) |
| **Guided setup is offered, never enforced.** `/setup` (join code → sections → workspace) is gated on `program.manage_settings`, skippable at every step, and `onboarding_completed_at` only decides whether it is offered again — it never gates a screen, a capability or a check-in. | Decided 2026-10-24 by owner request | `src/screens/SetupScreen.tsx`; `src/screens/NewProgramScreen.tsx` (creation lands there); `src/components/AppShell.tsx` (the offer) |
| **A staff invitation is one code that grants a roster place.** A system administrator issues a single-use code that either verifies a teacher (their own program) or also names one program and one role. Redeeming it grants teacher access *and* that membership and role in the same transaction. It cannot grant `system_admin`, cannot re-activate a membership a director removed (it is refused, and the code is not spent), and is refused unspent when the program or role is no longer usable. A used code leaves the ready list and is kept with the name and address of the account that redeemed it. | Decided 2026-10-27 by owner request | [20261027120000_invitation_program_roles.sql](../supabase/migrations/20261027120000_invitation_program_roles.sql); [invitation_program_roles.sql](../supabase/tests/invitation_program_roles.sql) IR-1…IR-11; `src/screens/InvitationsScreen.tsx`; [TEACHER_VERIFICATION.md §2a](TEACHER_VERIFICATION.md) |
| **Teacher onboarding is the invitation form only.** An account that chose "teacher" at sign-up and has not verified an invitation lands on the teacher screen and sees no student join-code form, join field or join copy there; a student still lands on the join screen. The two codes stay two flows — a program join code is only ever collected by the join form, a teacher invitation code only by the teacher form. | Decided 2026-11-04 by owner request | `src/SignedInApp.tsx` (the no-roster route), `src/screens/TeacherVerifyScreen.tsx`, `src/components/TeacherVerification.tsx`; `e2e/teacher-onboarding.spec.ts`; [DEV.md §4](DEV.md) |
| **A student is offered the appearance prompt once, after joining.** On the dashboard, a non-staff person who has never answered it gets a two-choice sheet — light/dark and the page background — with Skip and Done. Either answer stamps `personalization_prompt_seen_at`, kept separate from the setup wizard's `onboarding_completed_at` so a student answering it cannot consume a director's future setup. Nothing is gated on it, and both settings stay editable in Account settings. | Decided 2026-10-26 by owner request | [20261026120000_personalization_prompt.sql](../supabase/migrations/20261026120000_personalization_prompt.sql); [profile_preferences.sql](../supabase/tests/profile_preferences.sql) §G; `src/components/PersonalizationPrompt.tsx` |
| **A connected Google Calendar keeps syncing, one way.** A scheduled function (`sync-google-calendars`, every 15 minutes) re-fetches each `calendar_sources` feed and diffs it through `sync_google_calendar_events`: an event added or edited in Google is created or updated in the app, and one removed in Google is **archived** (never deleted — attendance history keeps the row). Human-made events are untouched, nothing is ever written back to Google, and the RPC suppresses event notifications so a pull never mails the roster. A feed that answers with zero events archives nothing. The pull is deliberately best-effort: Google throttles the anonymous `basic.ics` endpoint by IP and the Edge runtime's egress is shared, so a run can be refused with `429` and the next quarter hour picks it up — a refused run writes nothing, so it can never archive or lose an event. | Decided 2026-10-27 by owner request ("if they add something to the Google Calendar itself, it should also sync") | `supabase/functions/sync-google-calendars/index.ts`; `supabase/functions/_shared/google-calendar.ts` (shared with the manual import); `[functions.sync-google-calendars]` in [config.toml](../supabase/config.toml); `sync_google_calendar_events` in [017_calendar_sync.sql](../supabase/migrations/017_calendar_sync.sql); the deploy, secret and cron steps in [04_functions_config.md](../scripts/migrate/04_functions_config.md) §1–§2 |
| **The school's logo artwork stays out.** An original placeholder mark ships and is expected to be replaced by an original design, not the school's. | Removed 2026-10-09 | [BRAND_ASSETS.md](BRAND_ASSETS.md); `public/logo.svg` header comment |
| **Feedback is a member-to-owner channel, and its inbox belongs to one verified account.** Students, teachers and program administrators may only call `submit_feedback()`; none holds a write grant on the table, and the only SELECT policy is the owner's, so even a direct PostgREST read returns no rows. `is_feedback_owner()` checks that the session resolves through `profiles.auth_user_id` to a confirmed `auth.users` address of `lebronyuh64@gmail.com` — a `program_admins` row, a profile field or a client-supplied email cannot open it. Status changes and deletes are definer functions that re-check the same predicate, and the account sheet's inbox row carries a count of `new` submissions. Every stored message also writes one unread in-app notification to that account — no email is sent — and tapping it opens the inbox. A contact email is required — the owner needs an address to answer — and is used only for a reply. | Decided 2026-11-08 by owner request | [20261108150000_feedback_submissions.sql](../supabase/migrations/20261108150000_feedback_submissions.sql), [20261108160000_feedback_owner_notifications.sql](../supabase/migrations/20261108160000_feedback_owner_notifications.sql) and [20261108170000_feedback_requires_contact_email.sql](../supabase/migrations/20261108170000_feedback_requires_contact_email.sql), with their verification blocks; [feedback.sql](../supabase/tests/feedback.sql) §A–§G (a program administrator is refused a real row id, directly and through both functions); [FeedbackScreen.tsx](../src/screens/FeedbackScreen.tsx), [FeedbackInboxScreen.tsx](../src/screens/FeedbackInboxScreen.tsx), [AppShell.tsx](../src/components/AppShell.tsx) |
| **PostHog analytics is installed with student-data defaults.** The owner ran `npx -y @posthog/wizard@latest` on 2026-12-09 (PostHog project 756717). `posthog-js` initializes in `main.tsx` and captures pageviews, uncaught errors and explicit events for sign-in/sign-up, program create/join, check-in, absence requests, bulk attendance, teacher verification and feedback. Session replay, surveys and autocapture are disabled in [posthog.ts](../src/lib/posthog.ts); `identify()` sends the opaque `auth.uid()` only, and person profiles are off, so no email or name is sent; URL query strings and fragments are stripped from every event URL (including the session-entry URL and `$set`/`$set_once`), and the analytics identifier lives in page memory only, so a check-in code or auth token never reaches PostHog; structured log capture is off because its context URL cannot be sanitized; automated browsers are skipped. Error tracking has no source-map upload yet, so stack traces point at minified chunks. | Decided 2026-12-09 by owner request. The owner approved the production environment variables on 2026-12-09, and the policy source for the public `/privacy` page and the privacy package were updated in the working tree the same day to disclose PostHog (sections 3, 5, 7, 9 and 12; effective 2026-12-09); the live page updates on the next deployment. The policy states that analytics event metadata can include check-in lateness and absence decisions, that the analytics identifier is kept in memory only, that no person profile is created, and that replay, autocapture and surveys are off. This is a disclosure of the implementation, not a legal opinion or a compliance claim. | [posthog.ts](../src/lib/posthog.ts); [useAuth.tsx](../src/hooks/useAuth.tsx); [main.tsx](../src/main.tsx); [vercel.json](../vercel.json); [SECURITY_HEADERS.md](SECURITY_HEADERS.md); PostHog dashboard 2479167 and notebook a5a8eb7d6ee3 |
| **The web sign-out plays one short silent outro before the landing.** The veil is opaque from the tap; a 6.0 s, 16:9 clip plays once full-screen (WebM first, MP4 fallback), with a 44 px Skip control and Escape. "See you soon" fades in at 65% of the clip's real duration in Great Vibes. The covering phase ends when the session is gone and the clip has ended, failed, been skipped, or failed to start within 2.5 s; then the overlay fades to `/` while the landing is mounted underneath. A failed sign-out stops the video at once and keeps an opaque message cover until the saved session is restored, so the sign-in screen is never mounted during that restore; the cover then fades to the person's screen with a clear toast. If the session cannot be restored, or the restore does not answer within 8 s (the page reloads to release the hung auth request), the sign-in screen follows with a clear toast, and the appearance cache is cleared. The request to open `/` is made only after a successful sign-out. No normal sign-out, query, RPC or database behaviour changed. Reduced motion and the native app keep today's behaviour. | Decided 2026-12-14 by owner request ("when a user signs out on the WEB, a short silent video plays full-screen … then hands off to the landing page") | [SignOutOutro.tsx](../src/components/SignOutOutro.tsx); [useAuth.tsx](../src/hooks/useAuth.tsx); [AppShell.tsx](../src/components/AppShell.tsx); [public/outro/](../public/outro); [MOTION.md](MOTION.md); [qa-guard.spec.ts](../e2e/qa-guard.spec.ts) |

## 2. Platform direction: umbrella site, one program

**Current direction (verified in the repository — DEV.md, the shipped UI and
migration 020):** the site is the **Redmond High School Music and
Arts Program** — one umbrella containing each program's attendance tracker. The
interface says "program"; the database says `ensemble`. Only `band` ships today,
and the schema is multi-program-ready by design.

- [DEV.md §1](DEV.md) states the umbrella framing and that band is currently the
  only program, with nothing in the code assuming it is the only one.
- [PLATFORM_PLAN.md §11](PLATFORM_PLAN.md) records that the umbrella repositioning
  pulled the program switcher, the choose-a-program join landing and joining a
  second program forward — they ship (`usePrograms.tsx`, `ProgramSwitcher.tsx`,
  `JoinProgramScreen.tsx`, migration 020).
- The public landing page used to show a "Coming soon: more music and arts
  programs" card. It was removed with the rest of the page on 13 December 2026
  (`src/screens/WelcomeScreen.tsx`).

**What is deferred, not rejected:** a second program's actual data, sections,
screens and copy; a program-admin **console**; `/e/:slug` routing; per-program themes
beyond the token structure; cross-program analytics, calendar overlays and member
management; per-program email branding and PWA manifests. The governing sentence
is PLATFORM_PLAN §11: nothing until the owner says that work has started.

**What is historical:** the 2026-10-05 line "RHS Band is the only program" was an
owner scope correction written before the umbrella repositioning. It is
**superseded**, not a rejection of other programs. Do not cite it to refuse
multi-program work, and no screen now promises a second program. Only the owner
settles this.

## 3. Deferred, not rejected

These are absent on purpose. They need an explicit owner decision, not an
inference from a stale document or an empty table.

| Item | Note |
| --- | --- |
| Second program data/screens (Orchestra, Choir, Drama, Jazz) | No seed rows, no screens, no copy |
| A program-admin console | One `program_admins` account ships (2026-10-24) and can open every program's existing screens; since 2026-10-27 it also has a staff-invitation desk (`/invitations`). A dedicated cross-program console — every program's rosters, analytics and settings in one place — is still unbuilt, and the invitation screen is not it |
| `/e/:slug` route mount | `/`, `/checkin`, `/roster`, … stay as they are; QR deep links in the wild must keep working |
| Per-program themes | Token structure exists; one theme ships |
| Program-wide appearance defaults | Deliberately not built (2026-10-24): a person's own choice is the only one, and `ensemble_theme_tokens` has no editor or write RPC |
| Custom background uploads | Built-in page treatments only (2026-10-24); no bucket, upload path, validation or signed-URL story exists |
| Cross-program analytics / calendar overlay / member management | Explicitly out of scope |
| Push notifications / web push | In-app bell + email only |
| Per-user in-app notification preferences | Email preferences exist; in-app has no opt-out |
| Server-side PDF reports | Printing opens a pop-up window |
| A `special` value for `attendance_requirement` | Documented extension point only |
| MFA, social/SSO providers beyond Google, self-service account deletion | Not built |

## 4. Conflicts and their current status

Recorded because an agent that reads only one side would act incorrectly. Each
entry says whether the conflict was resolved in the documents on 2026-10-24 or is
still open. None of these is settled by this file.

### 4.1 The Privacy Policy Contact section — removed, then apparently restored

- [docs/privacy/WEBSITE_LEGAL_CHANGES.md](privacy/WEBSITE_LEGAL_CHANGES.md) says
  §12 "Contact" **was removed on the owner's instruction on 2026-10-11**, must be
  added back later, and that a `TODO(add-back)` block sits in
  `PRIVACY.sections` in `src/screens/LegalScreen.tsx`.
- The working tree contradicts that: `LegalScreen.tsx` renders a Contact block for
  the privacy policy with the address `privacy@rhsattendance.org`, and the legal
  pages carry an effective date of **2026-10-18**.
- That address and the Contact block were introduced by commit **`8a3765d`
  ("Publish a complete privacy policy for Google OAuth verification",
  2026-10-18)** — after the changes doc was written.
- No `TODO(add-back)` marker exists anywhere in `src/`.
- [QA_REPORT.md §7](QA_REPORT.md) (2026-10-12) still describes `[CONTACT EMAIL]`
  as an unresolved placeholder; the shipped page now uses a real address, while
  [privacy/PRIVACY_POLICY.md](privacy/PRIVACY_POLICY.md) still has its own
  `## Contact` section.

**Needed:** the owner confirms which is canonical. Until then: do not add, remove
or reword the Contact section, and do not "fix" the placeholder by inventing an
address.

### 4.2 The five-feature report contradicts itself about deployment

- [FEATURE_IMPLEMENTATION_REPORT.md](FEATURE_IMPLEMENTATION_REPORT.md) opens with
  "**nothing has been applied to the production Supabase project or deployed to
  Vercel**".
- §6a and §6b of the same file record the six migrations applied on 2026-10-21
  and the frontend deployed to `rhsattendance.org` the same day, with verification
  detail.

**Resolved in the document (2026-10-24):** a dated status note now sits directly
under the stale sentence, pointing at §6a/§6b and the matching commits. The
sentence is left as written so the report's own history stays intact. Production
state is still not independently verified here — do **not** use the header as a
reason to apply those migrations again.

### 4.3 DEV.md's "Not done yet" is partly a stale backlog

Before 2026-10-24, [DEV.md §7](DEV.md) asked for migration 021 to be applied before
anyone signs in and listed 029/030 as applied-but-not-deployed. That description
was stale: [AUTH_MIGRATION.md](AUTH_MIGRATION.md) recorded 021 as done and live, and
[FEATURE_IMPLEMENTATION_REPORT.md §6a](FEATURE_IMPLEMENTATION_REPORT.md) recorded
local and remote migrations in step on 2026-10-21. Acting on §7 as it then read
would have meant re-running migrations against production.

**Addressed in DEV.md (2026-10-24):** §7 now opens with a status note, and the
stale entries state what is *recorded* versus what an operator must still verify.
Live state is still not verified from this document; check the project before
acting.

### 4.4 Migration counts disagree across documents

**Documented, not resolved (2026-10-24).** DEV.md no longer states a stale range
(it names the tree's 39 files). The gap report's "33 migrations" and the
implementation report's "39 applied" are snapshots of their own dates, left as
written. The tree holds **39** files in `supabase/migrations/` and **24** suites in
`supabase/tests/`. Any count in prose is unreliable — use the directory or
`supabase migration list --linked`.

### 4.5 PLATFORM_PLAN's Clerk sections (now labeled historical)

The decision itself was never unresolved — Supabase Auth is live — but the
document's status line, §12 decision 3 and all of §13 used to read as approved
architecture, and §8–§9 described `clerk_id` personas and a `03b_clerk_import.sh`
step.

**Resolved in the documents (2026-10-24):** PLATFORM_PLAN opens with the current
decision and labels those sections historical and non-executable;
[AUTH_MIGRATION.md](AUTH_MIGRATION.md) §3 is marked applied and §8 is marked
historical and prohibited without owner approval. The text is preserved, not
deleted.

## 5. Open questions that belong to the owner

From [QA_REPORT.md §7](QA_REPORT.md), still unanswered in the repository:

1. The district help contact — who or what address the policy, terms, browser
   support page and `index.html` fallbacks should point at (entangled with 4.1).
2. Whether to keep the two accepted 8px-gap exceptions (bottom tab bar, calendar
   day grid).
3. Closed 2026-12-12: the note canvas was removed, so there is no WebGPU
   drawing left to verify.
4. A real-device pass for iOS safe areas, standalone PWA, input zoom, camera
   permission and forced-colors mode.
5. Firefox and WebKit have not been measured; the Chromium guard suite is the only
   browser evidence.

## 6. What this log is not

- It is not a roadmap. Deferred items are not commitments.
- It is not permission. Nothing here authorises a migration, a deploy, a data
  change or a new dependency.
- It is not complete. Absence of an entry is not evidence that something was
  approved — check the canonical docs and ask.
