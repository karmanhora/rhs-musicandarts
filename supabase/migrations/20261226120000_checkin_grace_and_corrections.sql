-- ============================================================================
-- RHS Music Platform — check-in grace window + "I was here" corrections
-- ============================================================================
-- Idempotent — safe to re-run.
--
-- Why this exists
--   A student who attends but forgets to scan used to be marked absent with no
--   path back except asking a director by hand. This adds two layers:
--
--   1. CHECK-IN GRACE WINDOW. The old rule accepted a check-in until the
--      event's end time (or 24 h after the start). A timed event now stops
--      accepting check-ins `checkin_grace_minutes` after its start:
--         0–10 min after start        → present
--         after 10 min, inside grace  → late (actual checked_in_at is kept)
--         after the grace window       → refused; no record = absent
--      The 10-minute threshold is `events.late_minutes` (default 10, per
--      event); the grace window is per program in `ensemble_settings`
--      (default 60; 5–240). All-day events keep the old end-time rule.
--      The five-minute rotating check-in session is UNCHANGED.
--
--   2. CORRECTION REQUESTS ("I was here"). A student marked absent may ask
--      once for review within 48 hours of the event ending, claiming they
--      arrived on time or late. A director or secretary reviews it alongside
--      absence requests. Approval flips the missing mark to present/late,
--      writes an attendance_audit row (source 'correction_request', with the
--      claim id), recalculates percentages through the normal formula, and
--      notifies the student. Denial changes no attendance and notifies the
--      student. A denied claim may be resubmitted once with a new reason; a
--      second denial locks the event for that student.
--
-- Deliberate boundaries
--   * Absent still means "no record" (or a legacy 'absent' row). No background
--     job writes absent rows: "no check-in by window close" is the stored
--     state already.
--   * Claim time windows use timestamptz arithmetic against now(), so the
--     48-hour and grace windows are absolute instants and cannot drift across
--     a DST change or a midnight boundary. Display strings stay in
--     America/Los_Angeles, the same school clock the rest of the app uses.
--   * Writes are RPC-only, mirroring absence_requests: SELECT is scoped by
--     RLS exactly like absence_requests (own claims, or correction.review for
--     the program), while insert/update happen only inside SECURITY DEFINER
--     functions that enforce the rules.
--   * A staff edit to a pending claim's event auto-resolves the claim as
--     'superseded' instead of flipping attendance twice. Archiving an event
--     resolves its pending claims the same way; deleting an event cascades.
--   * Notifications reuse the existing in-app notifications table and dedupe
--     keys, exactly like absence requests and decisions. No new email path.
--
-- New capability
--   correction.review — program scope, delegable. Seeded to director and
--   secretary. Section leaders and secretaries hold nothing extra until a
--   director grants it, exactly like absence.review.
--
-- Rollback
--   Drop the new triggers and functions; drop correction_requests; drop the
--   checkin_grace_minutes column; restore the previous bodies of
--   start_checkin_session, record_checkin_for_session, log_attendance_change,
--   my_attendance_trend and the notifications/audit check constraints from
--   their last applied migrations (20261209120000, 20261020112000,
--   20261020111000, 20261108160000, 20261210120000); delete the
--   'correction.review' permission (cascades role_permissions). Nothing else
--   depends on the new objects.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Named constants and per-program grace window
-- ---------------------------------------------------------------------------
-- The defaults live in one place here and in src/lib/checkin.ts:
--   late threshold   10 minutes   (events.late_minutes default, per event)
--   grace window     60 minutes   (ensemble_settings.checkin_grace_minutes)
--   claim window     48 hours     (after the event ends)
alter table public.ensemble_settings
  add column if not exists checkin_grace_minutes integer not null default 60;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.ensemble_settings'::regclass
       and conname = 'ensemble_settings_checkin_grace_range'
  ) then
    alter table public.ensemble_settings
      add constraint ensemble_settings_checkin_grace_range
      check (checkin_grace_minutes between 5 and 240);
  end if;
end
$$;

comment on column public.ensemble_settings.checkin_grace_minutes is
  'Minutes after a timed event starts that its check-in stays open. Default 60; set by a director through set_checkin_grace_minutes().';

create or replace function public.checkin_grace_minutes(p_ensemble uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select s.checkin_grace_minutes from public.ensemble_settings s where s.ensemble_id = p_ensemble),
    60
  )
$$;

-- When check-in for one event closes. Timed: start + grace window. All-day:
-- the saved end time, or 24 hours after the date (no call time to measure
-- from). Used by the check-in RPCs and by my_attendance_trend().
create or replace function public.event_checkin_closes_at(
  p_ensemble uuid,
  p_date timestamptz,
  p_end_date timestamptz,
  p_all_day boolean
)
returns timestamptz
language sql
stable
security definer
set search_path = public
as $$
  select case
    when p_all_day then coalesce(p_end_date, p_date + interval '24 hours')
    else p_date + make_interval(mins => public.checkin_grace_minutes(p_ensemble))
  end
$$;

-- The claim filing deadline: 48 hours after the event ends. For a timed event
-- with no saved end time, the check-in window close is the event's end — the
-- moment the student's missing mark became final.
create or replace function public.correction_window_closes_at(
  p_ensemble uuid,
  p_date timestamptz,
  p_end_date timestamptz,
  p_all_day boolean
)
returns timestamptz
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    p_end_date,
    public.event_checkin_closes_at(p_ensemble, p_date, p_end_date, p_all_day)
  ) + interval '48 hours'
$$;

revoke all on function public.checkin_grace_minutes(uuid) from public, anon, authenticated;
revoke all on function public.event_checkin_closes_at(uuid, timestamptz, timestamptz, boolean) from public, anon, authenticated;
revoke all on function public.correction_window_closes_at(uuid, timestamptz, timestamptz, boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Settings RPCs — read for any member, change for program managers
-- ---------------------------------------------------------------------------
create or replace function public.get_checkin_settings(p_ensemble uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_me uuid := public.current_profile_id();
begin
  if v_me is null then
    return jsonb_build_object('ok', false, 'message', 'Sign in to read check-in settings.');
  end if;
  if not public.is_member_of(p_ensemble) then
    return jsonb_build_object('ok', false, 'message', 'You are not on this program''s roster.');
  end if;

  return jsonb_build_object(
    'ok', true,
    'grace_minutes', public.checkin_grace_minutes(p_ensemble),
    'late_minutes_default', 10,
    'correction_window_hours', 48
  );
end
$$;

comment on function public.get_checkin_settings(uuid) is
  'The program''s check-in grace window (minutes) plus the fixed defaults (10-minute late threshold, 48-hour correction window). Any member may read; nobody''s personal data is returned.';

create or replace function public.set_checkin_grace_minutes(p_ensemble uuid, p_minutes integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := public.current_profile_id();
begin
  if v_me is null then
    return jsonb_build_object('ok', false, 'message', 'Sign in to change check-in settings.');
  end if;
  if not exists (select 1 from public.ensembles e where e.id = p_ensemble) then
    return jsonb_build_object('ok', false, 'message', 'Unknown program.');
  end if;
  if not public.has_permission(p_ensemble, 'program.manage_settings') then
    return jsonb_build_object('ok', false, 'message', 'Only directors can change check-in settings.');
  end if;
  if p_minutes is null or p_minutes < 5 or p_minutes > 240 then
    return jsonb_build_object('ok', false, 'message', 'The grace window must be between 5 and 240 minutes.');
  end if;

  insert into public.ensemble_settings (ensemble_id, checkin_grace_minutes)
  values (p_ensemble, p_minutes)
  on conflict (ensemble_id)
  do update set checkin_grace_minutes = excluded.checkin_grace_minutes;

  return jsonb_build_object(
    'ok', true,
    'grace_minutes', p_minutes,
    'message', format('Check-in now closes %s minutes after each timed event starts.', p_minutes)
  );
end
$$;

comment on function public.set_checkin_grace_minutes(uuid, integer) is
  'Sets the program''s check-in grace window (5–240 minutes). Requires program.manage_settings; the default is 60 minutes for timed events.';

revoke all on function public.get_checkin_settings(uuid) from public, anon;
grant execute on function public.get_checkin_settings(uuid) to authenticated, service_role;

revoke all on function public.set_checkin_grace_minutes(uuid, integer) from public, anon;
grant execute on function public.set_checkin_grace_minutes(uuid, integer) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Capability: correction.review (director + secretary)
-- ---------------------------------------------------------------------------
insert into public.permissions (code, category, label, description, scope, delegable, sort_order)
values
  ('correction.review', 'absence', 'Review check-in requests',
   'See, approve and deny students'' "I was here" check-in requests for this program.',
   'program', true, 62)
on conflict (code) do update set
  category    = excluded.category,
  label       = excluded.label,
  description = excluded.description,
  scope       = excluded.scope,
  delegable   = excluded.delegable,
  sort_order  = excluded.sort_order;

insert into public.role_permissions (role_id, permission)
select r.id, 'correction.review'
  from public.roles r
 where r.is_system
   and r.key in ('director', 'secretary')
on conflict (role_id, permission) do nothing;

-- ---------------------------------------------------------------------------
-- 4. The table
-- ---------------------------------------------------------------------------
create table if not exists public.correction_requests (
  id              uuid primary key default gen_random_uuid(),
  program_id      uuid not null references public.ensembles (id) on delete cascade,
  event_id        uuid not null references public.events (id) on delete cascade,
  student_id      uuid not null references public.profiles (id) on delete cascade,
  reason          text not null,
  claimed_arrival text not null check (claimed_arrival in ('on_time', 'late')),
  status          text not null default 'pending'
                    check (status in ('pending', 'approved', 'denied', 'superseded')),
  decision_note   text not null default '',
  reviewed_by     uuid references public.profiles (id) on delete set null,
  reviewed_at     timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint correction_requests_reason_len check (char_length(btrim(reason)) between 1 and 280),
  constraint correction_requests_note_len   check (char_length(decision_note) <= 500)
);

comment on table public.correction_requests is
  'A student''s "I was here" claim for an event where they have no present/late/excused/not_required mark. One pending claim per student per event; one extra try after a denial; 48-hour filing window after the event ends. Written only through the RPCs in this migration.';
comment on column public.correction_requests.status is
  'pending = waiting for review; approved = reviewer accepted it (attendance flipped unless already recorded); denied = reviewer refused it; superseded = attendance changed by staff or the event was archived, so the claim closed without a flip.';

-- One pending claim per student per event — the duplicate guard.
create unique index if not exists correction_requests_one_pending
  on public.correction_requests (event_id, student_id)
  where status = 'pending';

create index if not exists correction_requests_program_idx
  on public.correction_requests (program_id, status, created_at desc);
create index if not exists correction_requests_student_idx
  on public.correction_requests (student_id, created_at desc);
create index if not exists correction_requests_event_idx
  on public.correction_requests (event_id);

-- ---------------------------------------------------------------------------
-- 5. Shape guard — the program comes from the event, never from the caller
-- ---------------------------------------------------------------------------
create or replace function public.guard_correction_request()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ensemble uuid;
  v_archived boolean;
  v_required text;
begin
  select e.ensemble_id, e.archived, e.attendance_requirement
    into v_ensemble, v_archived, v_required
    from public.events e
   where e.id = new.event_id;

  if v_ensemble is null then
    raise exception 'That event no longer exists.';
  end if;

  new.program_id := v_ensemble;
  new.reason := btrim(coalesce(new.reason, ''));
  new.decision_note := btrim(coalesce(new.decision_note, ''));

  if tg_op = 'INSERT' then
    if new.status <> 'pending' then
      raise exception 'A claim always starts pending.';
    end if;
    if new.reviewed_by is not null or new.reviewed_at is not null then
      raise exception 'A new claim cannot carry a decision.';
    end if;
    if not exists (
      select 1 from public.memberships m
       where m.user_id = new.student_id
         and m.ensemble_id = v_ensemble
         and m.active
    ) then
      raise exception 'That student is not on this roster.';
    end if;
    if v_archived then
      raise exception 'That event has been archived.';
    end if;
    if v_required = 'none' then
      raise exception 'That event does not take attendance.';
    end if;
    return new;
  end if;

  if new.event_id <> old.event_id
     or new.student_id <> old.student_id
     or new.program_id <> old.program_id then
    raise exception 'A claim cannot be moved to another student or event.';
  end if;

  if new.status <> old.status then
    if old.status <> 'pending' then
      raise exception 'Only a pending claim can change status.';
    end if;
    if new.status not in ('approved', 'denied', 'superseded') then
      raise exception 'Unknown claim status.';
    end if;
  end if;

  if new.status in ('approved', 'denied')
     and (new.reviewed_by is null or new.reviewed_at is null) then
    raise exception 'A decision needs a reviewer and a time.';
  end if;

  if new.status in ('approved', 'denied', 'superseded') and new.reviewed_at is null then
    new.reviewed_at := now();
  end if;

  if new.status = 'pending'
     and (new.reviewed_by is not null or new.reviewed_at is not null) then
    raise exception 'A pending claim carries no decision.';
  end if;

  new.updated_at := now();
  return new;
end
$$;

drop trigger if exists correction_requests_guard on public.correction_requests;
create trigger correction_requests_guard
  before insert or update on public.correction_requests
  for each row execute function public.guard_correction_request();

-- ---------------------------------------------------------------------------
-- 6. RLS — own rows or program reviewers, the same boundary as absence_requests
-- ---------------------------------------------------------------------------
alter table public.correction_requests enable row level security;

drop policy if exists correction_requests_read_scoped on public.correction_requests;
create policy correction_requests_read_scoped on public.correction_requests
  for select to authenticated
  using (
    student_id = public.current_profile_id()
    or public.has_permission(program_id, 'correction.review')
  );

-- No INSERT/UPDATE/DELETE policy or grant: the only writers are the definer
-- RPCs below (the same boundary absence_requests uses). A direct write is
-- refused by privileges, so a client cannot approve its own claim.
revoke all on table public.correction_requests from public, anon, authenticated;
grant select on table public.correction_requests to authenticated;
grant select on table public.correction_requests to service_role;

-- ---------------------------------------------------------------------------
-- 7. Audit trail: link a change to the claim that caused it
-- ---------------------------------------------------------------------------
alter table public.attendance_audit
  add column if not exists correction_request_id uuid
    references public.correction_requests (id) on delete set null;

do $$
declare
  c record;
begin
  for c in
    select conname
      from pg_constraint
     where conrelid = 'public.attendance_audit'::regclass
       and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%''absence_request''%'
  loop
    execute format('alter table public.attendance_audit drop constraint %I', c.conname);
  end loop;
end
$$;

alter table public.attendance_audit
  add constraint attendance_audit_source_values check (
    source in ('manual', 'bulk', 'check_in', 'absence_request', 'correction_request', 'system')
  );

create or replace function public.log_attendance_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_record_id  uuid;
  v_event_id   uuid;
  v_student_id uuid;
  v_ensemble   uuid;
  v_actor      uuid := public.current_profile_id();
  v_source     text;
  v_reason     text;
  v_action     text;
  v_old_status text;
  v_new_status text;
  v_old_late   boolean;
  v_new_late   boolean;
  v_marked_by  uuid;
  v_claim_id   uuid;
begin
  if tg_op = 'UPDATE' then
    if new.status is not distinct from old.status
       and new.is_late is not distinct from old.is_late
       and new.attended is not distinct from old.attended then
      return new;
    end if;
  end if;

  if tg_op = 'DELETE' then
    v_record_id := old.id;
    v_event_id := old.event_id;
    v_student_id := old.student_id;
    v_marked_by := old.marked_by;
    v_old_status := old.status;
    v_new_status := null;
    v_old_late := old.is_late;
    v_new_late := null;
    v_action := 'cleared';
  else
    v_record_id := new.id;
    v_event_id := new.event_id;
    v_student_id := new.student_id;
    v_marked_by := new.marked_by;
    v_old_status := case when tg_op = 'INSERT' then null else old.status end;
    v_new_status := new.status;
    v_old_late := case when tg_op = 'INSERT' then null else old.is_late end;
    v_new_late := new.is_late;
    v_action := case when tg_op = 'INSERT' then 'marked' else 'changed' end;
  end if;

  select e.ensemble_id into v_ensemble from public.events e where e.id = v_event_id;

  if v_ensemble is null then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;

  v_source := nullif(current_setting('app.attendance_source', true), '');
  if v_source is null or v_source not in ('manual', 'bulk', 'check_in', 'absence_request', 'correction_request', 'system') then
    v_source := case when v_marked_by is null then 'check_in' else 'manual' end;
  end if;

  v_reason := left(btrim(coalesce(current_setting('app.attendance_reason', true), '')), 500);

  begin
    v_claim_id := nullif(current_setting('app.correction_request_id', true), '')::uuid;
  exception
    when others then
      v_claim_id := null;
  end;

  insert into public.attendance_audit (
    attendance_record_id, event_id, ensemble_id, student_id, actor_id,
    action, old_status, new_status, old_late, new_late, source, reason,
    correction_request_id
  )
  values (
    v_record_id, v_event_id, v_ensemble, v_student_id, v_actor,
    v_action, v_old_status, v_new_status, v_old_late, v_new_late, v_source, v_reason,
    v_claim_id
  );

  if tg_op = 'DELETE' then return old; end if;
  return new;
end
$$;

comment on function public.log_attendance_change() is
  'Appends one attendance_audit row per real status change. Skips no-op updates, never copies excuse reasons or staff notes, and records the correction request id when a claim caused the change.';

revoke all on function public.log_attendance_change() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 8. Notifications — reviewers on submit, student on decision
-- ---------------------------------------------------------------------------
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications
  add constraint notifications_type_check check (
    type = any (array[
      'new_event',
      'checkin_open',
      'absence_request',
      'absence_decision',
      'event_changed',
      'event_cancelled',
      'workflow_failed',
      'feedback_received',
      'correction_request',
      'correction_decision'
    ]::text[])
  );

create or replace function public.notify_correction_request()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event_name text;
  v_student    text;
begin
  select e.name into v_event_name from public.events e where e.id = new.event_id;
  select coalesce(nullif(p.display_name, ''), p.full_name)
    into v_student
    from public.profiles p where p.id = new.student_id;

  insert into public.notifications (user_id, type, title, body, payload, dedupe_key)
  select m.user_id,
         'correction_request',
         'Check-in request to review',
         format('%s says they were at %s and asked for a correction.',
                coalesce(v_student, 'A student'), coalesce(v_event_name, 'an event')),
         jsonb_build_object(
           'event_id', new.event_id,
           'event_name', v_event_name,
           'request_id', new.id
         ),
         'correction:request:' || new.id::text
    from public.memberships m
   where m.ensemble_id = new.program_id
     and m.active
     and m.user_id <> new.student_id
     and public.user_has_permission(m.user_id, new.program_id, 'correction.review')
  on conflict (user_id, dedupe_key) do nothing;

  return new;
end
$$;

drop trigger if exists correction_requests_notify_reviewers on public.correction_requests;
create trigger correction_requests_notify_reviewers
  after insert on public.correction_requests
  for each row execute function public.notify_correction_request();

create or replace function public.notify_correction_decision()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event_name text;
begin
  if old.status <> 'pending' or new.status not in ('approved', 'denied', 'superseded') then
    return new;
  end if;

  select e.name into v_event_name from public.events e where e.id = new.event_id;

  insert into public.notifications (user_id, type, title, body, payload, dedupe_key)
  values (
    new.student_id,
    'correction_decision',
    case new.status
      when 'approved' then 'Check-in request approved'
      when 'denied' then 'Check-in request denied'
      else 'Check-in request resolved'
    end,
    format(
      '%s — %s%s',
      coalesce(v_event_name, 'Your event'),
      case new.status
        when 'approved' then 'your check-in request was approved.'
        when 'denied' then 'your check-in request was denied.'
        else 'your attendance was updated by staff, so your check-in request is closed.'
      end,
      case when new.decision_note <> '' then ' ' || new.decision_note else '' end
    ),
    jsonb_build_object(
      'event_id', new.event_id,
      'event_name', v_event_name,
      'request_id', new.id
    ),
    'correction:decision:' || new.id::text
  )
  on conflict (user_id, dedupe_key) do nothing;

  return new;
end
$$;

drop trigger if exists correction_requests_notify_decision on public.correction_requests;
create trigger correction_requests_notify_decision
  after update of status on public.correction_requests
  for each row execute function public.notify_correction_decision();

-- ---------------------------------------------------------------------------
-- 9. Check-in RPCs — grace window, enabled by the per-program setting
-- ---------------------------------------------------------------------------
-- `start_checkin_session` keeps the existing event-end message first (so a
-- long-over event still says "already ended"), then refuses once the grace
-- window has closed. The five-minute session and last-code-wins are unchanged.
create or replace function public.start_checkin_session(p_event_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid     uuid := public.current_profile_id();
  v_event   public.events%rowtype;
  v_token   text;
  v_entry   text;
  v_expires timestamptz;
  v_closes  timestamptz;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'message', 'Sign in to generate a code.');
  end if;

  select * into v_event from public.events where id = p_event_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'message', 'That event no longer exists.');
  end if;

  if not public.has_permission(v_event.ensemble_id, 'attendance.manage_checkin_sessions') then
    return jsonb_build_object('ok', false, 'message', 'Only directors, secretaries and section leaders can generate codes.');
  end if;

  if v_event.checkin_mode = 'toggle' then
    return jsonb_build_object('ok', false, 'message', 'This event uses toggle check-in — mark attendance with the buttons on the Check-In screen.');
  end if;
  if v_event.checkin_mode = 'none' then
    return jsonb_build_object('ok', false, 'message', 'This event doesn''t collect attendance.');
  end if;

  v_closes := public.event_checkin_closes_at(
    v_event.ensemble_id, v_event.date, v_event.end_date, v_event.all_day
  );
  if (v_closes is not null and now() > v_closes)
     or (v_closes is null and now() > coalesce(v_event.end_date, v_event.date + interval '24 hours')) then
    -- A finished long-over event keeps the original wording; a timed event
    -- still running but past its grace window gets the grace message.
    if now() > coalesce(v_event.end_date, v_event.date + interval '24 hours') then
      return jsonb_build_object('ok', false, 'message', 'That event has already ended — check-in is closed.');
    end if;
    return jsonb_build_object('ok', false, 'message', 'Check-in has closed for this event — no new code can be started.');
  end if;

  delete from public.checkin_sessions where event_id = p_event_id;

  v_entry := (
    select string_agg(
      substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', (random() * 32)::int + 1, 1), ''
    )
    from generate_series(1, 8)
  );

  insert into public.checkin_sessions (event_id, created_by, token, entry_code, expires_at)
  values (
    p_event_id,
    v_uid,
    encode(gen_random_bytes(24), 'hex'),
    v_entry,
    now() + interval '5 minutes'
  )
  returning token, entry_code, expires_at into v_token, v_entry, v_expires;

  return jsonb_build_object(
    'ok', true,
    'token', v_token,
    'entry_code', v_entry,
    'expires_at', v_expires
  );
end
$$;

comment on function public.start_checkin_session(uuid) is
  'Mints the program''s one five-minute check-in code for an event. Refuses after the event ends or the program''s check-in grace window closes. The event row is locked first, so two simultaneous starts leave exactly one live session.';

-- `record_checkin_for_session` adds the grace-window gate after the existing
-- end-time gate. The late threshold stays events.late_minutes (default 10).
-- A timed event's check-in closes at start + grace; all-day events keep the
-- end-time rule. Everything else is carried over from 20261209120000.
create or replace function public.record_checkin_for_session(p_session_id uuid, p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c_default_late_minutes constant integer := 10;
  v_session   record;
  v_record    public.attendance_records%rowtype;
  v_event_id  uuid;
  v_attempt   uuid;
  v_is_late   boolean := false;
  v_status    text;
  v_late_mins int;
  v_closes    timestamptz;
begin
  if p_actor is null then
    return jsonb_build_object('ok', false, 'message', 'You are not signed in.');
  end if;

  select cs.id, cs.event_id, cs.expires_at,
         ev.name as event_name, ev.date as event_date, ev.end_date as event_end,
         ev.late_minutes, ev.checkin_mode, ev.ensemble_id, ev.all_day
    into v_session
    from public.checkin_sessions cs
    join public.events ev on ev.id = cs.event_id
   where cs.id = p_session_id
   limit 1;

  v_event_id := v_session.event_id;

  if v_session.id is not null then
    if public.has_role_in(v_session.ensemble_id, 'director') then
      return jsonb_build_object('ok', false, 'message', 'Directors don''t check in.');
    end if;
    if not public.is_member_of(v_session.ensemble_id) then
      return jsonb_build_object('ok', false, 'message', 'You are not on this roster.');
    end if;
  end if;

  if (select count(*) from public.checkin_attempts
       where actor_id = p_actor
         and event_id is not distinct from v_event_id
         and success = false
         and created_at > now() - interval '2 minutes') >= 5 then
    insert into public.checkin_attempts (event_id, actor_id, success)
    values (v_event_id, p_actor, false);
    return jsonb_build_object('ok', false, 'message', 'Too many attempts — try again in a minute.');
  end if;

  insert into public.checkin_attempts (event_id, actor_id, success)
  values (v_event_id, p_actor, false)
  returning id into v_attempt;

  if v_session.id is null then
    return jsonb_build_object('ok', false, 'message', 'That code was not recognized.');
  end if;

  if v_session.expires_at <= now() then
    return jsonb_build_object('ok', false, 'message', 'That code has expired — ask for a fresh one.');
  end if;

  if v_session.checkin_mode not in ('qr', 'both') then
    return jsonb_build_object('ok', false, 'message', 'This event doesn''t use QR check-in.');
  end if;

  -- One close rule: timed events close at start + grace (so a short event's
  -- code still works inside its grace window); all-day events close at end.
  -- A finished long-over event keeps the original end-time wording and tests.
  v_closes := public.event_checkin_closes_at(
    v_session.ensemble_id, v_session.event_date, v_session.event_end, v_session.all_day
  );
  if (v_closes is not null and now() > v_closes)
     or (v_closes is null and now() > coalesce(v_session.event_end, v_session.event_date + interval '24 hours')) then
    if now() > coalesce(v_session.event_end, v_session.event_date + interval '24 hours') then
      return jsonb_build_object('ok', false, 'message', 'That event has already ended — attendance is closed.');
    end if;
    return jsonb_build_object('ok', false, 'message', 'Check-in has closed for this event — attendance is closed.');
  end if;

  if exists (
    select 1 from public.attendance_records ar
     where ar.event_id = v_session.event_id
       and ar.student_id = p_actor
       and ar.status = 'excused'
  ) then
    return jsonb_build_object('ok', false, 'message', 'You''ve been excused for this event — no check-in needed.');
  end if;

  v_late_mins := coalesce(v_session.late_minutes, c_default_late_minutes);
  if not v_session.all_day
     and v_session.event_date + make_interval(mins => v_late_mins) < now() then
    v_is_late := true;
    v_status := 'late';
  else
    v_status := 'present';
  end if;

  insert into public.attendance_records (
    event_id, student_id, attended, checked_in_at, status, is_late
  )
  values (
    v_session.event_id, p_actor, true, now(), v_status, v_is_late
  )
  on conflict (event_id, student_id)
  do update set
    status = case
      when attendance_records.status in ('present', 'late') then attendance_records.status
      else excluded.status
    end,
    is_late = case
      when attendance_records.status in ('present', 'late') then attendance_records.is_late
      else excluded.is_late
    end,
    attended = true,
    checked_in_at = case
      when attendance_records.status in ('present', 'late')
        then coalesce(attendance_records.checked_in_at, now())
      else now()
    end
  where attendance_records.status <> 'excused'
  returning * into v_record;

  if v_record.id is null then
    return jsonb_build_object('ok', false, 'message', 'You''ve been excused for this event — no check-in needed.');
  end if;

  update public.checkin_attempts set success = true where id = v_attempt;

  return jsonb_build_object(
    'ok', true,
    'message', case when v_record.status = 'late' then 'Checked in (late)' else 'Checked in' end,
    'event_id', v_session.event_id,
    'event_name', v_session.event_name,
    'checked_in_at', v_record.checked_in_at,
    'is_late', v_record.status = 'late',
    'minutes_late', case
      when v_record.status = 'late' and v_record.checked_in_at is not null
        then greatest(0, floor(extract(epoch from (v_record.checked_in_at - v_session.event_date)) / 60)::int)
      else 0
    end
  );
end
$$;

comment on function public.record_checkin_for_session(uuid, uuid) is
  'Records one QR or typed-code check-in. Present within the late threshold; late inside the program''s check-in grace window; refused after it. First check-in wins, an excuse is never overwritten, and the actual checked_in_at is kept.';

revoke all on function public.start_checkin_session(uuid) from public, anon;
revoke all on function public.record_checkin_for_session(uuid, uuid) from public, anon, authenticated;
grant execute on function public.start_checkin_session(uuid) to authenticated, service_role;
grant execute on function public.record_checkin_for_session(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 10. Claim RPCs
-- ---------------------------------------------------------------------------
create or replace function public.create_correction_request(
  p_event_id uuid,
  p_reason text,
  p_claimed_arrival text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me         uuid := public.current_profile_id();
  v_event      record;
  v_reason     text := btrim(coalesce(p_reason, ''));
  v_closes     timestamptz;
  v_deadline   timestamptz;
  v_att_status text;
  v_count      integer;
  v_pending    uuid;
  v_latest     text;
  v_existing   uuid;
  v_id         uuid;
begin
  if v_me is null then
    return jsonb_build_object('ok', false, 'message', 'Sign in to ask for a correction.');
  end if;

  select e.id, e.ensemble_id, e.date, e.end_date, e.all_day, e.archived,
         e.attendance_requirement
    into v_event
    from public.events e
   where e.id = p_event_id;
  if v_event.id is null then
    return jsonb_build_object('ok', false, 'message', 'That event no longer exists.');
  end if;

  if not public.has_permission(v_event.ensemble_id, 'absence.request_self') then
    return jsonb_build_object('ok', false, 'message', 'You cannot request a correction in this program.');
  end if;

  if not exists (
    select 1 from public.memberships m
     where m.user_id = v_me and m.ensemble_id = v_event.ensemble_id and m.active
  ) then
    return jsonb_build_object('ok', false, 'message', 'You are not on this roster.');
  end if;

  if exists (
    select 1 from public.memberships m
     where m.user_id = v_me and m.ensemble_id = v_event.ensemble_id
       and 'director' = any (m.roles)
  ) then
    return jsonb_build_object('ok', false, 'message', 'Directors don''t file check-in corrections.');
  end if;

  if v_event.archived then
    return jsonb_build_object('ok', false, 'message', 'That event has been archived.');
  end if;
  if v_event.attendance_requirement = 'none' then
    return jsonb_build_object('ok', false, 'message', 'That event does not take attendance.');
  end if;

  if p_claimed_arrival is null or p_claimed_arrival not in ('on_time', 'late') then
    return jsonb_build_object('ok', false, 'message', 'Choose whether you arrived on time or late.');
  end if;
  if char_length(v_reason) < 1 then
    return jsonb_build_object('ok', false, 'message', 'Say briefly what happened.');
  end if;
  if char_length(v_reason) > 280 then
    return jsonb_build_object('ok', false, 'message', 'Keep the reason under 280 characters.');
  end if;

  -- The student must already be absent: no present, late, excused or
  -- not-required record for this event.
  select ar.status::text into v_att_status
    from public.attendance_records ar
   where ar.event_id = p_event_id and ar.student_id = v_me;
  if v_att_status is not null and v_att_status <> 'absent' then
    return jsonb_build_object('ok', false, 'message', 'Your attendance for this event is already recorded.');
  end if;

  v_closes := public.event_checkin_closes_at(
    v_event.ensemble_id, v_event.date, v_event.end_date, v_event.all_day
  );
  v_deadline := public.correction_window_closes_at(
    v_event.ensemble_id, v_event.date, v_event.end_date, v_event.all_day
  );

  if v_closes is not null and now() < v_closes then
    return jsonb_build_object('ok', false, 'message', 'Check-in is still open for this event — check in instead of filing a correction.');
  end if;
  if v_deadline is not null and now() > v_deadline then
    return jsonb_build_object('ok', false, 'message', 'The correction window has closed for this event.');
  end if;

  -- One pending claim per event; return it again instead of erroring so a
  -- double-tap or a retried request is harmless.
  select cr.id into v_pending
    from public.correction_requests cr
   where cr.event_id = p_event_id and cr.student_id = v_me and cr.status = 'pending'
   limit 1;
  if v_pending is not null then
    return jsonb_build_object(
      'ok', true, 'already_pending', true, 'request_id', v_pending,
      'message', 'Your check-in request is already waiting for review.'
    );
  end if;

  select count(*) into v_count
    from public.correction_requests cr
   where cr.event_id = p_event_id and cr.student_id = v_me;

  if v_count > 0 then
    select cr.status into v_latest
      from public.correction_requests cr
     where cr.event_id = p_event_id and cr.student_id = v_me
     order by cr.created_at desc
     limit 1;

    if v_latest in ('approved', 'superseded') then
      return jsonb_build_object('ok', false, 'message', 'Your check-in request for this event is already resolved.');
    end if;
    if v_count >= 2 then
      return jsonb_build_object('ok', false, 'message', 'You have already used your one extra request for this event. Ask your director to correct the roll directly.');
    end if;
    -- v_count = 1 and v_latest = 'denied': the single resubmission is allowed.
  end if;

  begin
    insert into public.correction_requests (program_id, event_id, student_id, reason, claimed_arrival)
    values (v_event.ensemble_id, p_event_id, v_me, v_reason, p_claimed_arrival)
    returning id into v_id;
  exception
    when unique_violation then
      select cr.id into v_existing
        from public.correction_requests cr
       where cr.event_id = p_event_id and cr.student_id = v_me and cr.status = 'pending'
       limit 1;
      return jsonb_build_object(
        'ok', true, 'already_pending', true, 'request_id', v_existing,
        'message', 'Your check-in request is already waiting for review.'
      );
    when others then
      return jsonb_build_object('ok', false, 'message', sqlerrm);
  end;

  return jsonb_build_object(
    'ok', true,
    'request_id', v_id,
    'message', 'Check-in request sent — a director will review it.'
  );
end
$$;

comment on function public.create_correction_request(uuid, text, text) is
  'A student asks for an absent event to be corrected. Allowed only after check-in closes, within 48 hours of the event ending, when no present/late/excused/not-required record exists, and at most twice (one resubmission after a denial). Repeating a pending request returns the existing claim.';

create or replace function public.list_my_correction_requests(
  p_ensemble uuid,
  p_limit integer DEFAULT 50
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_me    uuid := public.current_profile_id();
  v_limit integer;
begin
  if v_me is null then
    return jsonb_build_object('ok', false, 'message', 'Sign in to see your check-in requests.');
  end if;
  if not public.is_member_of(p_ensemble) then
    return jsonb_build_object('ok', false, 'message', 'You are not on this roster.');
  end if;

  v_limit := greatest(1, least(coalesce(p_limit, 50), 100));

  return coalesce((
    select jsonb_agg(row_to_json(x) order by x.created_at desc)
      from (
        select c.id,
               c.program_id,
               c.event_id,
               e.name as event_name,
               e.date as event_date,
               e.end_date as event_end_date,
               e.archived as event_archived,
               c.student_id,
               c.reason,
               c.claimed_arrival,
               c.status,
               c.decision_note,
               c.reviewed_by,
               c.reviewed_at,
               coalesce(nullif(rp.display_name, ''), rp.full_name) as reviewed_by_name,
               c.created_at,
               c.updated_at
          from public.correction_requests c
          join public.events e on e.id = c.event_id
          left join public.profiles rp on rp.id = c.reviewed_by
         where c.student_id = v_me
           and c.program_id = p_ensemble
         order by c.created_at desc
         limit v_limit
      ) x
  ), '[]'::jsonb);
end
$$;

comment on function public.list_my_correction_requests(uuid, integer) is
  'The caller''s own check-in correction requests in one program, newest first. Never returns anybody else''s.';

create or replace function public.list_correction_requests(
  p_ensemble uuid,
  p_status text DEFAULT 'pending',
  p_event uuid DEFAULT null,
  p_section uuid DEFAULT null,
  p_limit integer DEFAULT 200
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_me    uuid := public.current_profile_id();
  v_limit integer;
begin
  if v_me is null then
    return jsonb_build_object('ok', false, 'message', 'Sign in to review check-in requests.');
  end if;
  if not public.has_permission(p_ensemble, 'correction.review') then
    return jsonb_build_object('ok', false, 'message', 'You are not authorized to review check-in requests for this program.');
  end if;
  if p_status is not null and p_status <> 'all'
     and p_status not in ('pending', 'approved', 'denied', 'superseded') then
    return jsonb_build_object('ok', false, 'message', 'Unknown request status.');
  end if;

  v_limit := greatest(1, least(coalesce(p_limit, 200), 500));

  return coalesce((
    select jsonb_agg(row_to_json(x) order by x.created_at desc)
      from (
        select c.id,
               c.program_id,
               c.event_id,
               e.name as event_name,
               e.date as event_date,
               e.end_date as event_end_date,
               e.archived as event_archived,
               coalesce(
                 e.end_date,
                 public.event_checkin_closes_at(e.ensemble_id, e.date, e.end_date, e.all_day)
               ) as event_ended_at,
               c.student_id,
               coalesce(nullif(sp.display_name, ''), sp.full_name) as student_name,
               m.section_id,
               coalesce(sec.name, '') as section,
               c.reason,
               c.claimed_arrival,
               c.status,
               c.decision_note,
               c.reviewed_by,
               c.reviewed_at,
               coalesce(nullif(rp.display_name, ''), rp.full_name) as reviewed_by_name,
               c.created_at,
               coalesce(ar.status::text, 'absent') as current_attendance
          from public.correction_requests c
          join public.events e on e.id = c.event_id
          join public.profiles sp on sp.id = c.student_id
          left join public.memberships m
                 on m.user_id = c.student_id and m.ensemble_id = c.program_id
          left join public.sections sec on sec.id = m.section_id
          left join public.profiles rp on rp.id = c.reviewed_by
          left join public.attendance_records ar
                 on ar.event_id = c.event_id and ar.student_id = c.student_id
         where c.program_id = p_ensemble
           and (p_status is null or p_status = 'all' or c.status = p_status)
           and (p_event is null or c.event_id = p_event)
           and (p_section is null or m.section_id = p_section)
         order by (c.status = 'pending') desc, c.created_at desc
         limit v_limit
      ) x
  ), '[]'::jsonb);
end
$$;

comment on function public.list_correction_requests(uuid, text, uuid, uuid, integer) is
  'The correction-review queue for one program, pending first then newest. Requires correction.review (director, secretary, or a custom role granted it).';

create or replace function public.decide_correction_request(
  p_request_id uuid,
  p_decision text,
  p_note text DEFAULT ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me     uuid := public.current_profile_id();
  v_row    public.correction_requests%rowtype;
  v_event  public.events%rowtype;
  v_att    public.attendance_records%rowtype;
  v_note   text := left(btrim(coalesce(p_note, '')), 500);
  v_status text;
begin
  if v_me is null then
    return jsonb_build_object('ok', false, 'message', 'Sign in to review check-in requests.');
  end if;
  if p_decision not in ('approved', 'denied') then
    return jsonb_build_object('ok', false, 'message', 'Choose approved or denied.');
  end if;

  select * into v_row from public.correction_requests where id = p_request_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'message', 'That request no longer exists.');
  end if;

  if not public.has_permission(v_row.program_id, 'correction.review') then
    return jsonb_build_object('ok', false, 'message', 'You are not authorized to review check-in requests for this program.');
  end if;

  if v_row.student_id = v_me then
    return jsonb_build_object('ok', false, 'message', 'You cannot decide your own request.');
  end if;

  if v_row.status <> 'pending' then
    return jsonb_build_object(
      'ok', false,
      'message', case v_row.status
        when 'approved' then 'That request is already approved.'
        when 'denied' then 'That request is already denied.'
        when 'superseded' then 'That request was already resolved by a staff attendance change or an archived event.'
        else 'That request is not open for a decision.'
      end
    );
  end if;

  if p_decision = 'denied' then
    update public.correction_requests
       set status = 'denied',
           decision_note = v_note,
           reviewed_by = v_me,
           reviewed_at = now()
     where id = p_request_id
       and status = 'pending';
    if not found then
      return jsonb_build_object('ok', false, 'message', 'That request changed while you were deciding it. Reload and try again.');
    end if;
    return jsonb_build_object(
      'ok', true,
      'message', 'Check-in request denied. Attendance is unchanged.',
      'attendance_changed', false
    );
  end if;

  select * into v_event from public.events where id = v_row.event_id;
  if v_event.id is null or v_event.archived then
    return jsonb_build_object('ok', false, 'message', 'That event has been archived, so this request cannot be approved.');
  end if;

  select * into v_att
    from public.attendance_records
   where event_id = v_row.event_id and student_id = v_row.student_id
   for update;

  -- Already recorded: resolve the claim without a second flip.
  if v_att.id is not null and v_att.status in ('present', 'late') then
    update public.correction_requests
       set status = 'approved',
           decision_note = v_note,
           reviewed_by = v_me,
           reviewed_at = now()
     where id = p_request_id
       and status = 'pending';
    if not found then
      return jsonb_build_object('ok', false, 'message', 'That request changed while you were deciding it. Reload and try again.');
    end if;
    return jsonb_build_object(
      'ok', true,
      'message', format(
        'Already marked %s. The request is approved and attendance was not changed.',
        case v_att.status when 'late' then 'Late' else 'Present' end
      ),
      'attendance_changed', false
    );
  end if;

  -- An excuse or a not-required mark is a deliberate staff decision; a claim
  -- must not overwrite it. Deny it, or change the roll directly first.
  if v_att.id is not null and v_att.status in ('excused', 'not_required') then
    return jsonb_build_object(
      'ok', false,
      'message', format(
        'Attendance is already marked %s. Change the roll directly if that is wrong.',
        case v_att.status when 'excused' then 'Excused' else 'Not required' end
      )
    );
  end if;

  v_status := case when v_row.claimed_arrival = 'late' then 'late' else 'present' end;

  -- The audit trigger reads these transaction-local settings, so the change
  -- is attributed to the claim and this reviewer.
  perform set_config('app.attendance_source', 'correction_request', true);
  perform set_config('app.attendance_reason', 'Approved check-in claim', true);
  perform set_config('app.correction_request_id', v_row.id::text, true);

  if v_att.id is null then
    insert into public.attendance_records (
      event_id, student_id, attended, checked_in_at, status, excuse_reason, is_late, marked_by
    )
    values (
      v_row.event_id, v_row.student_id, true, now(), v_status, '', v_status = 'late', v_me
    );
  else
    -- A legacy 'absent' row becomes the approved mark in place.
    update public.attendance_records
       set attended = true,
           checked_in_at = now(),
           status = v_status,
           excuse_reason = '',
           is_late = (v_status = 'late'),
           marked_by = v_me
     where id = v_att.id;
  end if;

  perform set_config('app.attendance_source', '', true);
  perform set_config('app.attendance_reason', '', true);
  perform set_config('app.correction_request_id', '', true);

  update public.correction_requests
     set status = 'approved',
         decision_note = v_note,
         reviewed_by = v_me,
         reviewed_at = now()
   where id = p_request_id
     and status = 'pending';
  if not found then
    return jsonb_build_object('ok', false, 'message', 'That request changed while you were deciding it. Reload and try again.');
  end if;

  return jsonb_build_object(
    'ok', true,
    'message', case
      when v_status = 'late' then 'Check-in request approved — marked Late.'
      else 'Check-in request approved — marked Present.'
    end,
    'attendance_changed', true,
    'status', v_status
  );
end
$$;

comment on function public.decide_correction_request(uuid, text, text) is
  'Approves or denies one pending check-in request. Approval turns a missing (absent) mark into present or late, writes an attendance_audit row with source correction_request and the claim id, and never double-flips an existing present/late mark. Denial changes no attendance.';

revoke all on function public.create_correction_request(uuid, text, text) from public, anon;
grant execute on function public.create_correction_request(uuid, text, text) to authenticated, service_role;

revoke all on function public.list_my_correction_requests(uuid, integer) from public, anon;
grant execute on function public.list_my_correction_requests(uuid, integer) to authenticated, service_role;

revoke all on function public.list_correction_requests(uuid, text, uuid, uuid, integer) from public, anon;
grant execute on function public.list_correction_requests(uuid, text, uuid, uuid, integer) to authenticated, service_role;

revoke all on function public.decide_correction_request(uuid, text, text) from public, anon;
grant execute on function public.decide_correction_request(uuid, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 11. Auto-resolve pending claims when staff fix attendance, or archive
-- ---------------------------------------------------------------------------
-- A manual/check-in write to a pending claim's event resolves the claim as
-- 'superseded' so approving it later cannot flip attendance a second time.
-- The claim's own approval sets app.correction_request_id, which skips this.
create or replace function public.supersede_claims_on_attendance_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then
    return new;
  end if;
  if nullif(current_setting('app.correction_request_id', true), '') is not null then
    return new;
  end if;
  if new.status not in ('present', 'late', 'excused', 'not_required') then
    return new;
  end if;

  update public.correction_requests
     set status = 'superseded',
         decision_note = 'Attendance was updated directly by staff.',
         reviewed_by = coalesce(public.current_profile_id(), reviewed_by),
         reviewed_at = now()
   where event_id = new.event_id
     and student_id = new.student_id
     and status = 'pending';

  return new;
end
$$;

drop trigger if exists attendance_records_supersede_claims on public.attendance_records;
create trigger attendance_records_supersede_claims
  after insert or update on public.attendance_records
  for each row execute function public.supersede_claims_on_attendance_change();

revoke all on function public.supersede_claims_on_attendance_change() from public, anon, authenticated;

create or replace function public.supersede_claims_on_event_archive()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not (new.archived and not old.archived) then
    return new;
  end if;

  update public.correction_requests
     set status = 'superseded',
         decision_note = 'The event was cancelled.',
         reviewed_by = coalesce(public.current_profile_id(), reviewed_by),
         reviewed_at = now()
   where event_id = new.id
     and status = 'pending';

  return new;
end
$$;

drop trigger if exists events_supersede_claims on public.events;
create trigger events_supersede_claims
  after update of archived on public.events
  for each row execute function public.supersede_claims_on_event_archive();

revoke all on function public.supersede_claims_on_event_archive() from public, anon, authenticated;
revoke all on function public.guard_correction_request() from public, anon, authenticated;
revoke all on function public.notify_correction_request() from public, anon, authenticated;
revoke all on function public.notify_correction_decision() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 12. Student trend gains window deadlines (additive keys)
-- ---------------------------------------------------------------------------
create or replace function public.my_attendance_trend(p_ensemble uuid, p_limit integer DEFAULT 8)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_me uuid := public.current_profile_id();
begin
  if v_me is null then
    return jsonb_build_object('ok', false, 'message', 'Not signed in.');
  end if;
  if not public.is_member_of(p_ensemble) then
    return jsonb_build_object('ok', false, 'message', 'You are not on this roster.');
  end if;

  return coalesce((
    select jsonb_agg(row_to_json(x) order by x.date desc)
      from (
        select e.id,
               e.name,
               e.event_type,
               e.date,
               e.end_date,
               e.all_day,
               e.attendance_requirement,
               coalesce(ar.status::text, 'absent') as status,
               ar.attended,
               ar.checked_in_at,
               public.event_checkin_closes_at(e.ensemble_id, e.date, e.end_date, e.all_day) as checkin_closes_at,
               public.correction_window_closes_at(e.ensemble_id, e.date, e.end_date, e.all_day) as correction_window_closes_at
          from public.events e
          left join public.attendance_records ar
                 on ar.event_id = e.id and ar.student_id = v_me
         where e.ensemble_id = p_ensemble
           and e.archived = false
           and e.attendance_requirement = 'required'
           and e.date < now()
         order by e.date desc
         limit greatest(coalesce(p_limit, 0), 0)
      ) x
  ), '[]'::jsonb);
end
$$;

comment on function public.my_attendance_trend(uuid, integer) is
  'The caller''s own past required events with their status, check-in and correction deadlines, newest first.';

revoke all on function public.my_attendance_trend(uuid, integer) from public, anon;
grant execute on function public.my_attendance_trend(uuid, integer) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 13. Verification — structural checks, then a rolled-back behavioural suite
-- ---------------------------------------------------------------------------
do $$
declare
  v_bad text;
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'ensemble_settings'
       and column_name = 'checkin_grace_minutes'
  ) then
    raise exception 'FAIL: ensemble_settings.checkin_grace_minutes missing';
  end if;

  if to_regclass('public.correction_requests') is null then
    raise exception 'FAIL: correction_requests was not created';
  end if;

  if not exists (
    select 1 from pg_indexes
     where schemaname = 'public' and indexname = 'correction_requests_one_pending'
  ) then
    raise exception 'FAIL: correction_requests_one_pending unique index missing';
  end if;

  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'attendance_audit'
       and column_name = 'correction_request_id'
  ) then
    raise exception 'FAIL: attendance_audit.correction_request_id missing';
  end if;

  if exists (
    select 1 from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'EXECUTE')
  ) then
    raise exception 'FAIL: anon can execute a public function';
  end if;

  if has_table_privilege('authenticated', 'public.correction_requests', 'INSERT')
     or has_table_privilege('authenticated', 'public.correction_requests', 'UPDATE')
     or has_table_privilege('authenticated', 'public.correction_requests', 'DELETE') then
    raise exception 'FAIL: authenticated has a direct write privilege on correction_requests';
  end if;

  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.notifications'::regclass
       and conname = 'notifications_type_check'
       and pg_get_constraintdef(oid) like '%correction_decision%'
  ) then
    raise exception 'FAIL: notifications_type_check does not allow correction types';
  end if;

  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.attendance_audit'::regclass
       and pg_constraint.contype = 'c'
       and pg_get_constraintdef(oid) like '%correction_request%'
  ) then
    raise exception 'FAIL: attendance_audit source constraint does not allow correction_request';
  end if;

  if not exists (
    select 1
      from public.roles r
      join public.role_permissions rp on rp.role_id = r.id
     where r.is_system and r.key in ('director', 'secretary') and rp.permission = 'correction.review'
     group by r.key
    having count(*) = 1
  ) then
    raise exception 'FAIL: correction.review is not seeded for director/secretary';
  end if;

  -- Window arithmetic near midnight in the school time zone (PST, UTC-8).
  -- 23:50 on Dec 26 + 60 min = 00:50 on Dec 27; end 23:59 + 48h = 23:59 Dec 28.
  if public.event_checkin_closes_at(
       gen_random_uuid(),
       '2026-12-26 23:50:00-08'::timestamptz,
       null,
       false
     ) is distinct from '2026-12-27 00:50:00-08'::timestamptz then
    raise exception 'FAIL: check-in close across midnight is wrong';
  end if;
  if public.correction_window_closes_at(
       gen_random_uuid(),
       '2026-12-26 23:50:00-08'::timestamptz,
       '2026-12-26 23:59:00-08'::timestamptz,
       false
     ) is distinct from '2026-12-28 23:59:00-08'::timestamptz then
    raise exception 'FAIL: 48-hour correction deadline across midnight is wrong';
  end if;
  if public.correction_window_closes_at(
       gen_random_uuid(),
       '2026-12-26 23:50:00-08'::timestamptz,
       null,
       false
     ) is distinct from '2026-12-29 00:50:00-08'::timestamptz then
    raise exception 'FAIL: fallback correction deadline across midnight is wrong';
  end if;

  raise notice 'check-in grace + corrections structure OK';
end
$$;

do $$
declare
  c_default_grace constant integer := 60;
  v_ens     uuid := 'cf000000-0000-4000-8000-0000000000a1';
  v_ens2    uuid := 'cf000000-0000-4000-8000-0000000000a2';
  v_sec_a   uuid := 'cf000000-0000-4000-8000-0000000000c1';
  v_sec_b   uuid := 'cf000000-0000-4000-8000-0000000000c2';
  v_dir     uuid := 'cf000000-0000-4000-8000-000000000001';
  v_sec     uuid := 'cf000000-0000-4000-8000-000000000002';
  v_lead    uuid := 'cf000000-0000-4000-8000-000000000003';
  v_stu1    uuid := 'cf000000-0000-4000-8000-000000000004';
  v_stu2    uuid := 'cf000000-0000-4000-8000-000000000005';
  v_stu3    uuid := 'cf000000-0000-4000-8000-000000000006';
  v_stu4    uuid := 'cf000000-0000-4000-8000-000000000007';
  v_other   uuid := 'cf000000-0000-4000-8000-000000000008';
  v_ev_late uuid := 'cf000000-0000-4000-8000-000000000101';
  v_ev_open uuid := 'cf000000-0000-4000-8000-000000000102';
  v_ev_old  uuid := 'cf000000-0000-4000-8000-000000000103';
  v_ev_del  uuid := 'cf000000-0000-4000-8000-000000000104';
  v_ev_past uuid := 'cf000000-0000-4000-8000-000000000105';
  v_sess_open uuid := 'cf000000-0000-4000-8000-000000000201';
  v_sess_late uuid := 'cf000000-0000-4000-8000-000000000202';
  v_sess_over uuid := 'cf000000-0000-4000-8000-000000000203';
  v_sess_wide uuid := 'cf000000-0000-4000-8000-000000000204';
  v         jsonb;
  v_id1     uuid;
  v_id2     uuid;
  v_id3     uuid;
  v_id4     uuid;
  v_id_self uuid;
  v_deadline timestamptz;
  v_t0      timestamptz;
  v_rows    integer;
  v_pct     numeric;
  v_head_p  integer;
  v_head_m  integer;
  v_head_a  integer;
  v_head_c  integer;
  v_head_n  integer;
  v_done    boolean := false;
begin
  select count(*) into v_head_p from public.ensembles;
  select count(*) into v_head_m from public.memberships;
  select count(*) into v_head_a from public.attendance_audit;
  select count(*) into v_head_c from public.correction_requests;
  select count(*) into v_head_n from public.notifications;

  begin
    insert into public.ensembles (id, slug, name, active) values
      (v_ens,  'cf-check',        'CF Check Program', true),
      (v_ens2, 'cf-check-other',  'CF Other Program', true);

    insert into public.sections (id, ensemble_id, name, sort_order) values
      (v_sec_a, v_ens, 'CF Brass', 1),
      (v_sec_b, v_ens, 'CF Woodwinds', 2);

    insert into public.profiles (id, auth_user_id, full_name, display_name) values
      (v_dir,   'cf-dir',   'CF Director',    'CF Director'),
      (v_sec,   'cf-sec',   'CF Secretary',   'CF Secretary'),
      (v_lead,  'cf-lead',  'CF Leader',      'CF Leader'),
      (v_stu1,  'cf-stu1',  'CF Student One', 'CF Student One'),
      (v_stu2,  'cf-stu2',  'CF Student Two', 'CF Student Two'),
      (v_stu3,  'cf-stu3',  'CF Student Three', 'CF Student Three'),
      (v_stu4,  'cf-stu4',  'CF Student Four',  'CF Student Four'),
      (v_other, 'cf-other', 'CF Other Director', 'CF Other Director');

    insert into public.memberships (user_id, ensemble_id, section_id, roles, active) values
      (v_dir,   v_ens, null,    '{director}',               true),
      (v_sec,   v_ens, null,    '{secretary}',              true),
      (v_lead,  v_ens, v_sec_a, '{student,section_leader}', true),
      (v_stu1,  v_ens, v_sec_a, '{student}',                true),
      (v_stu2,  v_ens, v_sec_a, '{student}',                true),
      (v_stu3,  v_ens, v_sec_a, '{student}',                true),
      (v_stu4,  v_ens, v_sec_b, '{student}',                true),
      (v_other, v_ens2, null,   '{director}',               true);

    -- Timed events. v_ev_late started 30 min ago (inside grace, late but
    -- accepted); v_ev_open starts in 10 min; v_ev_old started 2 h ago and ended
    -- 1 h ago (grace closed, correction window open); v_ev_past ended 3 days
    -- ago (correction window closed).
    insert into public.events
      (id, ensemble_id, name, type, event_type, date, end_date, all_day,
       checkin_mode, attendance_requirement, late_minutes, archived)
    values
      -- Only v_ev_old is Required, so the percentage check below has a single
      -- denominator event. The other events are Optional: they still take
      -- attendance and claims, but stay out of the percentage.
      (v_ev_late, v_ens, 'CF Late Rehearsal', 'Rehearsal', 'rehearsal',
       now() - interval '30 minutes', now() + interval '2 hours', false,
       'qr', 'optional', 10, false),
      (v_ev_open, v_ens, 'CF Upcoming Rehearsal', 'Rehearsal', 'rehearsal',
       now() + interval '10 minutes', now() + interval '2 hours', false,
       'qr', 'optional', 10, false),
      (v_ev_old, v_ens, 'CF Absent Rehearsal', 'Rehearsal', 'rehearsal',
       now() - interval '2 hours', now() - interval '1 hour', false,
       'qr', 'required', 10, false),
      (v_ev_del, v_ens, 'CF Deleted Rehearsal', 'Rehearsal', 'rehearsal',
       now() - interval '2 hours', now() - interval '1 hour', false,
       'qr', 'optional', 10, false),
      (v_ev_past, v_ens, 'CF Old Rehearsal', 'Rehearsal', 'rehearsal',
       now() - interval '3 days', now() - interval '3 days' + interval '2 hours', false,
       'qr', 'optional', 10, false);

    insert into public.checkin_sessions (id, event_id, created_by, token, entry_code, expires_at) values
      (v_sess_open, v_ev_open, v_dir, encode(gen_random_bytes(24), 'hex'), 'CFOPEN22', now() + interval '5 minutes'),
      (v_sess_late, v_ev_late, v_dir, encode(gen_random_bytes(24), 'hex'), 'CFLATE22', now() + interval '5 minutes'),
      (v_sess_over, v_ev_old,  v_dir, encode(gen_random_bytes(24), 'hex'), 'CFOVER22', now() + interval '5 minutes'),
      (v_sess_wide, v_ev_late, v_dir, encode(gen_random_bytes(24), 'hex'), 'CFWIDE22', now() + interval '5 minutes');

    -- ------------------------------------------------------------------
    -- A. Grace window + status rules (student 1 checks in late inside grace)
    -- ------------------------------------------------------------------
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'cf-stu1', 'role', 'authenticated')::text, true);
    v_t0 := now();
    v := public.record_checkin_for_session(v_sess_late, v_stu1);
    if coalesce(v ->> 'ok', 'false') <> 'true'
       or v ->> 'message' <> 'Checked in (late)'
       or (v ->> 'is_late')::boolean is not true then
      raise exception 'FAIL A1: a check-in inside the grace window must be Late: %', v ->> 'message';
    end if;
    if (select ar.checked_in_at from public.attendance_records ar
         where ar.event_id = v_ev_late and ar.student_id = v_stu1) < v_t0 then
      raise exception 'FAIL A2: the real check-in time was not kept';
    end if;

    -- Early check-in stays Present (event 10 min in the future, code live).
    v := public.record_checkin_for_session(v_sess_open, v_stu1);
    if coalesce(v ->> 'ok', 'false') <> 'true' or v ->> 'message' <> 'Checked in' then
      raise exception 'FAIL A3: a check-in before the late threshold must be Present: %', v ->> 'message';
    end if;

    -- A short event that already ended 5 minutes ago is still inside its
    -- 60-minute grace window, so its code still works (Late, not refused).
    update public.events set end_date = now() - interval '5 minutes' where id = v_ev_late;
    v := public.record_checkin_for_session(v_sess_late, v_stu3);
    if coalesce(v ->> 'ok', 'false') <> 'true' or v ->> 'message' <> 'Checked in (late)' then
      raise exception 'FAIL A3b: a check-in inside the grace window after a short event ended was refused: %', v ->> 'message';
    end if;
    update public.events set end_date = now() + interval '2 hours' where id = v_ev_late;

    -- After the grace window closes (event ended 1 h ago, grace closed 1 h ago),
    -- the same live code is refused: the student stays absent.
    v := public.record_checkin_for_session(v_sess_over, v_stu2);
    if coalesce(v ->> 'ok', 'false') <> 'false' or position('closed' in lower(coalesce(v ->> 'message', ''))) = 0 then
      raise exception 'FAIL A4: a check-in after the grace window was not refused: %', v ->> 'message';
    end if;
    if exists (select 1 from public.attendance_records where event_id = v_ev_old and student_id = v_stu2) then
      raise exception 'FAIL A5: a refused check-in wrote a record';
    end if;

    -- Grace setting is per program and director-adjustable.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'cf-dir', 'role', 'authenticated')::text, true);
    v := public.get_checkin_settings(v_ens);
    if coalesce(v ->> 'grace_minutes', '') <> c_default_grace::text then
      raise exception 'FAIL A6: default grace window is not % minutes: %', c_default_grace, v ->> 'grace_minutes';
    end if;
    -- Any active member, not only a director, can read the setting.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'cf-stu1', 'role', 'authenticated')::text, true);
    v := public.get_checkin_settings(v_ens);
    if coalesce(v ->> 'ok', 'false') <> 'true'
       or coalesce(v ->> 'grace_minutes', '') <> c_default_grace::text then
      raise exception 'FAIL A6b: an active member cannot read the check-in settings: %', v;
    end if;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'cf-dir', 'role', 'authenticated')::text, true);
    v := public.set_checkin_grace_minutes(v_ens, 30);
    if coalesce(v ->> 'ok', 'false') <> 'true' then
      raise exception 'FAIL A7: a director could not set the grace window: %', v ->> 'message';
    end if;
    -- With 30 minutes, the event started 30 min ago is at its boundary (allowed),
    -- and a 45-minute-old start is now refused.
    update public.events set date = now() - interval '45 minutes', end_date = now() + interval '1 hour'
     where id = v_ev_late;
    v := public.record_checkin_for_session(v_sess_wide, v_stu3);
    if coalesce(v ->> 'ok', 'false') <> 'false' then
      raise exception 'FAIL A8: a 45-minute-old start was accepted under a 30-minute grace window';
    end if;
    v := public.set_checkin_grace_minutes(v_ens, 60);
    if coalesce(v ->> 'ok', 'false') <> 'true' then
      raise exception 'FAIL A9: could not restore the 60-minute grace window';
    end if;
    -- Restore the fixture start for the rest of the suite.
    update public.events set date = now() - interval '30 minutes', end_date = now() + interval '2 hours'
     where id = v_ev_late;

    -- ------------------------------------------------------------------
    -- B. Student claim flow: eligibility, duplicate guard, idempotence
    -- ------------------------------------------------------------------
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'cf-stu2', 'role', 'authenticated')::text, true);

    -- An event still taking check-ins cannot be claimed.
    v := public.create_correction_request(v_ev_open, 'I was there early.', 'on_time');
    if coalesce(v ->> 'ok', 'false') <> 'false' then
      raise exception 'FAIL B1: a claim on an open event was accepted';
    end if;

    -- A required event with a recorded present mark cannot be claimed.
    v := public.create_correction_request(v_ev_late, 'I was there.', 'on_time');
    if coalesce(v ->> 'ok', 'false') <> 'false' or position('already recorded' in coalesce(v ->> 'message', '')) = 0 then
      -- stu2 has no record at v_ev_late; use stu1 who is Present there.
      perform set_config('request.jwt.claims', jsonb_build_object('sub', 'cf-stu1', 'role', 'authenticated')::text, true);
      v := public.create_correction_request(v_ev_late, 'I was there.', 'on_time');
      perform set_config('request.jwt.claims', jsonb_build_object('sub', 'cf-stu2', 'role', 'authenticated')::text, true);
      if coalesce(v ->> 'ok', 'false') <> 'false' or position('already recorded' in coalesce(v ->> 'message', '')) = 0 then
        raise exception 'FAIL B2: a claim on an already recorded event was accepted: %', v ->> 'message';
      end if;
    end if;

    -- After 48 hours the window is closed.
    v := public.create_correction_request(v_ev_past, 'I forgot to scan.', 'on_time');
    if coalesce(v ->> 'ok', 'false') <> 'false' or position('closed' in lower(coalesce(v ->> 'message', ''))) = 0 then
      raise exception 'FAIL B3: a claim after 48 hours was accepted: %', v ->> 'message';
    end if;

    -- Empty and too-long reasons are refused.
    v := public.create_correction_request(v_ev_old, '   ', 'on_time');
    if coalesce(v ->> 'ok', 'false') <> 'false' then
      raise exception 'FAIL B4: an empty reason was accepted';
    end if;
    v := public.create_correction_request(v_ev_old, repeat('x', 281), 'on_time');
    if coalesce(v ->> 'ok', 'false') <> 'false' then
      raise exception 'FAIL B5: a 281-character reason was accepted';
    end if;

    -- Valid claim by student 2 (on time).
    v := public.create_correction_request(v_ev_old, 'I was at rehearsal and forgot to scan before the bell.', 'on_time');
    if coalesce(v ->> 'ok', 'false') <> 'true' or v ->> 'request_id' is null then
      raise exception 'FAIL B6: a valid claim was refused: %', v ->> 'message';
    end if;
    v_id1 := (v ->> 'request_id')::uuid;
    if (select status from public.correction_requests where id = v_id1) <> 'pending' then
      raise exception 'FAIL B7: a new claim is not pending';
    end if;

    -- Duplicate submit returns the same pending claim, never a second row.
    v := public.create_correction_request(v_ev_old, 'Trying again by double-tap.', 'late');
    if coalesce(v ->> 'ok', 'false') <> 'true'
       or (v ->> 'request_id')::uuid <> v_id1 then
      raise exception 'FAIL B8: a duplicate submit was not idempotent: %', v;
    end if;
    select count(*) into v_rows
      from public.correction_requests where event_id = v_ev_old and student_id = v_stu2;
    if v_rows <> 1 then
      raise exception 'FAIL B9: duplicate submits created % rows', v_rows;
    end if;

    -- The student got no decision notification yet; reviewers did (not the
    -- student, not the other program's director).
    if not exists (
      select 1 from public.notifications n
       where n.user_id = v_dir and n.type = 'correction_request'
         and n.dedupe_key = 'correction:request:' || v_id1::text
    ) then
      raise exception 'FAIL B10: the director was not notified of the claim';
    end if;
    if not exists (
      select 1 from public.notifications n
       where n.user_id = v_sec and n.type = 'correction_request'
         and n.dedupe_key = 'correction:request:' || v_id1::text
    ) then
      raise exception 'FAIL B11: the secretary was not notified of the claim';
    end if;
    if exists (
      select 1 from public.notifications n
       where n.user_id in (v_stu2, v_other, v_lead)
         and n.dedupe_key = 'correction:request:' || v_id1::text
    ) then
      raise exception 'FAIL B12: a claim notification reached the student, a section leader, or another program';
    end if;

    -- ------------------------------------------------------------------
    -- C. RLS: students see only their own; directors only their program
    -- ------------------------------------------------------------------
    set role authenticated;
    v_rows := (select count(*) from public.correction_requests);
    if v_rows <> 1 then
      raise exception 'FAIL C1: the student sees % claims, expected 1 (own)', v_rows;
    end if;
    reset role;

    -- Student 1 (same program) must not see student 2's claim.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'cf-stu1', 'role', 'authenticated')::text, true);
    set role authenticated;
    v_rows := (select count(*) from public.correction_requests);
    if v_rows <> 0 then
      raise exception 'FAIL C2: another student can see a claim they do not own (% rows)', v_rows;
    end if;
    begin
      insert into public.correction_requests (program_id, event_id, student_id, reason, claimed_arrival)
      values (v_ens, v_ev_old, v_stu1, 'forged', 'on_time');
      raise exception 'FAIL C3: a student inserted a claim directly';
    exception
      when insufficient_privilege then null;
    end;
    begin
      update public.correction_requests set status = 'approved' where id = v_id1;
      raise exception 'FAIL C4: a student updated a claim directly';
    exception
      when insufficient_privilege then null;
    end;
    reset role;

    -- The director of the program sees it; the other program's director does not.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'cf-dir', 'role', 'authenticated')::text, true);
    set role authenticated;
    v_rows := (select count(*) from public.correction_requests where id = v_id1);
    if v_rows <> 1 then
      raise exception 'FAIL C5: the program director cannot see the claim';
    end if;
    reset role;

    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'cf-other', 'role', 'authenticated')::text, true);
    set role authenticated;
    v_rows := (select count(*) from public.correction_requests);
    if v_rows <> 0 then
      raise exception 'FAIL C6: another program''s director can see the claim';
    end if;
    v := public.list_correction_requests(v_ens, 'pending', null, null, 50);
    if coalesce(v ->> 'ok', 'false') = 'true' or jsonb_typeof(v) <> 'object' then
      -- list RPCs return a refusal object; the client wrapper detects ok=false
      raise exception 'FAIL C7: another program''s director reached the review queue: %', v;
    end if;
    v := public.decide_correction_request(v_id1, 'approved', '');
    if coalesce(v ->> 'ok', 'false') <> 'false' then
      raise exception 'FAIL C8: another program''s director decided the claim';
    end if;
    reset role;

    -- A section leader without correction.review cannot read another student's
    -- claim, matching the absence_requests policy.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'cf-lead', 'role', 'authenticated')::text, true);
    set role authenticated;
    v_rows := (select count(*) from public.correction_requests where id = v_id1);
    if v_rows <> 0 then
      raise exception 'FAIL C9: a section leader without correction.review can read a claim';
    end if;
    reset role;

    -- ------------------------------------------------------------------
    -- D. Approve: flips absent -> present, percentage, audit, notification
    -- ------------------------------------------------------------------
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'cf-dir', 'role', 'authenticated')::text, true);
    if public.attendance_pct_for(v_ens, v_stu2) <> 0 then
      raise exception 'FAIL D1: expected 0%% before approval, got %', public.attendance_pct_for(v_ens, v_stu2);
    end if;
    set role authenticated;
    v := public.decide_correction_request(v_id1, 'approved', 'Welcome back — thanks for speaking up.');
    reset role;
    if coalesce(v ->> 'ok', 'false') <> 'true' then
      raise exception 'FAIL D2: director could not approve the claim: %', v ->> 'message';
    end if;
    if not (select ar.attended and ar.status = 'present' and not ar.is_late and ar.marked_by = v_dir
              from public.attendance_records ar
             where ar.event_id = v_ev_old and ar.student_id = v_stu2) then
      raise exception 'FAIL D3: approval did not write present / attended for the student';
    end if;
    if public.attendance_pct_for(v_ens, v_stu2) <> 100 then
      raise exception 'FAIL D4: percentage did not recalculate to 100 (got %)', public.attendance_pct_for(v_ens, v_stu2);
    end if;
    if not exists (
      select 1 from public.attendance_audit a
       where a.event_id = v_ev_old and a.student_id = v_stu2
         and a.source = 'correction_request'
         and a.actor_id = v_dir
         and a.old_status is null and a.new_status = 'present'
         and a.correction_request_id = v_id1
    ) then
      raise exception 'FAIL D5: approval did not write the audit row with claim id, actor and status change';
    end if;
    if not exists (
      select 1 from public.notifications n
       where n.user_id = v_stu2 and n.type = 'correction_decision'
         and n.title = 'Check-in request approved'
         and n.dedupe_key = 'correction:decision:' || v_id1::text
    ) then
      raise exception 'FAIL D6: the student was not notified of approval';
    end if;

    -- A decided claim is closed for good.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'cf-stu2', 'role', 'authenticated')::text, true);
    v := public.create_correction_request(v_ev_old, 'One more try.', 'late');
    if coalesce(v ->> 'ok', 'false') <> 'false' then
      raise exception 'FAIL D7: an approved event accepted another claim';
    end if;

    -- ------------------------------------------------------------------
    -- E. Denial leaves attendance alone, notifies, allows one resubmit
    -- ------------------------------------------------------------------
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'cf-stu2', 'role', 'authenticated')::text, true);
    v_id2 := null;
    -- student 2 was approved at v_ev_old; use student 4 at v_ev_old for denial.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'cf-stu4', 'role', 'authenticated')::text, true);
    v := public.create_correction_request(v_ev_old, 'I arrived late but forgot to scan.', 'late');
    if coalesce(v ->> 'ok', 'false') <> 'true' then
      raise exception 'FAIL E1: valid late claim refused: %', v ->> 'message';
    end if;
    v_id2 := (v ->> 'request_id')::uuid;

    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'cf-sec', 'role', 'authenticated')::text, true);
    set role authenticated;
    v := public.decide_correction_request(v_id2, 'denied', 'No record of you at this rehearsal.');
    reset role;
    if coalesce(v ->> 'ok', 'false') <> 'true' then
      raise exception 'FAIL E2: the secretary could not deny the claim: %', v ->> 'message';
    end if;
    if exists (select 1 from public.attendance_records where event_id = v_ev_old and student_id = v_stu4) then
      raise exception 'FAIL E3: a denied claim wrote attendance';
    end if;
    if not exists (
      select 1 from public.notifications n
       where n.user_id = v_stu4 and n.type = 'correction_decision'
         and n.title = 'Check-in request denied'
         and n.body like '%No record of you%'
         and n.dedupe_key = 'correction:decision:' || v_id2::text
    ) then
      raise exception 'FAIL E4: the student was not notified of denial with the note';
    end if;

    -- One resubmission is allowed after a denial, with a new reason.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'cf-stu4', 'role', 'authenticated')::text, true);
    v := public.create_correction_request(v_ev_old, 'I was in the back row; the screen was behind the trumpets.', 'late');
    if coalesce(v ->> 'ok', 'false') <> 'true' or (v ->> 'request_id')::uuid = v_id2 then
      raise exception 'FAIL E5: the single resubmission after denial was refused: %', v ->> 'message';
    end if;
    v_id3 := (v ->> 'request_id')::uuid;

    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'cf-dir', 'role', 'authenticated')::text, true);
    set role authenticated;
    v := public.decide_correction_request(v_id3, 'denied', 'Still no record — see me tomorrow.');
    reset role;
    if coalesce(v ->> 'ok', 'false') <> 'true' then
      raise exception 'FAIL E6: the second denial failed: %', v ->> 'message';
    end if;

    -- Second denial locks the event for that student.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'cf-stu4', 'role', 'authenticated')::text, true);
    v := public.create_correction_request(v_ev_old, 'Third time.', 'on_time');
    if coalesce(v ->> 'ok', 'false') <> 'false' or position('one extra' in lower(coalesce(v ->> 'message', ''))) = 0 then
      raise exception 'FAIL E7: a third claim was not locked: %', v ->> 'message';
    end if;

    -- ------------------------------------------------------------------
    -- F. Manual staff fix auto-resolves a pending claim (no double flip)
    -- ------------------------------------------------------------------
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'cf-stu3', 'role', 'authenticated')::text, true);
    v := public.create_correction_request(v_ev_old, 'I was there too.', 'on_time');
    if coalesce(v ->> 'ok', 'false') <> 'true' then
      raise exception 'FAIL F1: claim for auto-resolve failed: %', v ->> 'message';
    end if;
    v_id4 := (v ->> 'request_id')::uuid;

    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'cf-lead', 'role', 'authenticated')::text, true);
    set role authenticated;
    v := public.override_attendance_with_reason(v_ev_old, v_stu3, 'late', '', '', 'Fixed the roll by hand');
    reset role;
    if coalesce(v ->> 'ok', 'false') <> 'true' then
      raise exception 'FAIL F2: the section leader could not fix the roll: %', v ->> 'message';
    end if;
    if (select status from public.correction_requests where id = v_id4) <> 'superseded' then
      raise exception 'FAIL F3: a manual attendance fix did not supersede the pending claim';
    end if;
    if (select count(*) from public.attendance_audit
         where event_id = v_ev_old and student_id = v_stu3 and new_status = 'late') <> 1 then
      raise exception 'FAIL F4: the manual fix was not audited exactly once';
    end if;

    -- Approving the superseded claim is refused and does not flip again.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'cf-dir', 'role', 'authenticated')::text, true);
    set role authenticated;
    v := public.decide_correction_request(v_id4, 'approved', '');
    reset role;
    if coalesce(v ->> 'ok', 'false') <> 'false' then
      raise exception 'FAIL F5: a superseded claim could be approved';
    end if;
    if not (select ar.status = 'late' from public.attendance_records ar
             where ar.event_id = v_ev_old and ar.student_id = v_stu3) then
      raise exception 'FAIL F6: the manual late mark was changed by the closed claim';
    end if;
    if not exists (
      select 1 from public.notifications n
       where n.user_id = v_stu3 and n.type = 'correction_decision'
         and n.title = 'Check-in request resolved'
    ) then
      raise exception 'FAIL F7: the student was not told their claim was resolved';
    end if;

    -- ------------------------------------------------------------------
    -- G. Bulk actions: each selected student is marked and audited
    -- ------------------------------------------------------------------
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'cf-dir', 'role', 'authenticated')::text, true);
    set role authenticated;
    -- Student 1 (present at v_ev_open) and student 2 (absent at v_ev_old).
    v := public.mark_attendance_bulk(v_ev_old, array[v_stu1, v_stu2, v_stu4], 'late', 'QR display failed');
    reset role;
    if coalesce(v ->> 'ok', 'false') <> 'true' or (v ->> 'updated')::int <> 3 then
      raise exception 'FAIL G1: bulk late mark failed: %', v;
    end if;
    select count(*) into v_rows
      from public.attendance_audit a
     where a.event_id = v_ev_old
       and a.student_id in (v_stu1, v_stu2, v_stu4)
       and a.source = 'bulk'
       and a.new_status = 'late'
       and a.reason = 'QR display failed';
    if v_rows <> 3 then
      raise exception 'FAIL G2: bulk late mark wrote % audit rows with source bulk, expected 3', v_rows;
    end if;

    -- Bulk Excused and Present also pass through the audit trigger.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'cf-dir', 'role', 'authenticated')::text, true);
    set role authenticated;
    v := public.mark_attendance_bulk(v_ev_old, array[v_stu1], 'excused', 'Bulk excused test');
    if coalesce(v ->> 'ok', 'false') <> 'true' then
      reset role;
      raise exception 'FAIL G3: bulk excused failed: %', v ->> 'message';
    end if;
    v := public.mark_attendance_bulk(v_ev_old, array[v_stu1], 'present', 'Bulk present test');
    reset role;
    if coalesce(v ->> 'ok', 'false') <> 'true' then
      raise exception 'FAIL G4: bulk present failed: %', v ->> 'message';
    end if;
    if (select count(*) from public.attendance_audit
         where event_id = v_ev_old and student_id = v_stu1
           and source = 'bulk' and new_status in ('excused', 'present')) <> 2 then
      raise exception 'FAIL G5: bulk excused/present changes were not each audited';
    end if;

    -- ------------------------------------------------------------------
    -- H. Archived / deleted events resolve claims cleanly
    -- ------------------------------------------------------------------
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'cf-stu1', 'role', 'authenticated')::text, true);
    -- Student 1 has no record at v_ev_del (student 2/4 have records only at
    -- v_ev_old). Create a pending claim on v_ev_del, then archive it.
    v := public.create_correction_request(v_ev_del, 'Claim before archive.', 'on_time');
    if coalesce(v ->> 'ok', 'false') <> 'true' then
      raise exception 'FAIL H1: claim for archive test failed: %', v ->> 'message';
    end if;
    v_id2 := (v ->> 'request_id')::uuid;

    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'cf-dir', 'role', 'authenticated')::text, true);
    update public.events set archived = true where id = v_ev_del;
    if (select status from public.correction_requests where id = v_id2) <> 'superseded' then
      raise exception 'FAIL H2: archiving the event did not resolve its pending claim';
    end if;
    if not exists (
      select 1 from public.notifications n
       where n.user_id = v_stu1 and n.type = 'correction_decision'
         and n.body like '%cancelled%'
    ) then
      raise exception 'FAIL H3: the student was not told the archived event closed the claim';
    end if;

    -- A pending claim on an event that is deleted disappears with the event.
    update public.events set archived = false where id = v_ev_del;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'cf-stu2', 'role', 'authenticated')::text, true);
    v := public.create_correction_request(v_ev_del, 'Claim before delete.', 'on_time');
    if coalesce(v ->> 'ok', 'false') <> 'true' then
      raise exception 'FAIL H4: claim for delete test failed: %', v ->> 'message';
    end if;
    v_id3 := (v ->> 'request_id')::uuid;

    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'cf-dir', 'role', 'authenticated')::text, true);
    delete from public.events where id = v_ev_del;
    if exists (select 1 from public.correction_requests where id = v_id3) then
      raise exception 'FAIL H5: deleting the event left an orphan claim';
    end if;

    -- ------------------------------------------------------------------
    -- I. A reviewer cannot decide their own claim
    -- ------------------------------------------------------------------
    -- The secretary holds correction.review and may also file a claim. The
    -- claim is created, but their own approval or denial must be refused.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'cf-sec', 'role', 'authenticated')::text, true);
    v := public.create_correction_request(v_ev_old, 'My own claim for review.', 'on_time');
    if coalesce(v ->> 'ok', 'false') <> 'true' then
      raise exception 'FAIL I1: the secretary could not file their own claim: %', v ->> 'message';
    end if;
    v_id_self := (v ->> 'request_id')::uuid;

    set role authenticated;
    v := public.decide_correction_request(v_id_self, 'approved', 'Approved by me.');
    reset role;
    if coalesce(v ->> 'ok', 'false') <> 'false'
       or position('your own request' in coalesce(v ->> 'message', '')) = 0 then
      raise exception 'FAIL I2: a reviewer approved their own claim: %', v;
    end if;
    set role authenticated;
    v := public.decide_correction_request(v_id_self, 'denied', 'Denied by me.');
    reset role;
    if coalesce(v ->> 'ok', 'false') <> 'false'
       or position('your own request' in coalesce(v ->> 'message', '')) = 0 then
      raise exception 'FAIL I3: a reviewer denied their own claim: %', v;
    end if;
    if (select status from public.correction_requests where id = v_id_self) <> 'pending'
       or exists (select 1 from public.attendance_records where event_id = v_ev_old and student_id = v_sec) then
      raise exception 'FAIL I4: a blocked self-decision changed the claim or attendance';
    end if;

    v_done := true;
    raise exception 'ROLLBACK_CF_CHECK';
  exception
    when others then
      reset role;
      if sqlerrm <> 'ROLLBACK_CF_CHECK' then
        raise;
      end if;
  end;

  if not v_done then
    raise exception 'FAIL: the correction verification did not reach its end';
  end if;

  if (select count(*) from public.ensembles) <> v_head_p
     or (select count(*) from public.memberships) <> v_head_m
     or (select count(*) from public.attendance_audit) <> v_head_a
     or (select count(*) from public.correction_requests) <> v_head_c
     or (select count(*) from public.notifications) <> v_head_n then
    raise exception 'FAIL: the correction verification left fixtures behind';
  end if;

  raise notice 'check-in grace + corrections OK: status rules, claim lifecycle, RLS, audit, notifications, bulk actions, archive/delete, fixtures rolled back';
end
$$;
