-- ============================================================================
-- RHS Music Platform — Migration: check-in reliability
-- ============================================================================
-- Purpose (reliability sprint, 2026-12-09)
--   Two writes around a live check-in were not safe against a second connection
--   doing the same thing at the same moment. Neither changes what a check-in
--   *means*: the five-minute session, the ended-event gate, the rate limit,
--   first-check-in-wins and the status ⟺ attended invariant are untouched.
--
-- What this changes
--   1. `start_checkin_session()` locks the event row before it replaces the
--      program's live session. Without the lock, two staff members starting a
--      code at the same instant each deleted nothing (the other's row was not
--      committed yet) and each inserted, leaving TWO live sessions for one
--      event: the projector's `maybeSingle()` read then failed and the wall
--      stopped adopting its own code. With the lock the second start waits,
--      sees the first row and replaces it, so exactly one code is live — the
--      "last code wins" rule the screen already promises.
--   2. `record_checkin_for_session()` refuses, in the upsert itself, to update a
--      row that is `excused`. The pre-check above it covers the ordinary case,
--      but a staff excuse committed between that check and the insert used to be
--      overwritten: the conflict update replaced `excused` with present/late and
--      `attended = true`. Now the conflict update is skipped and the caller gets
--      the same message the pre-check gives. The refusal is also tested before
--      `checkin_attempts` is marked successful — that UPDATE sets `FOUND`, so
--      testing after it answered "Checked in" for a scan the database refused.
--
-- Unchanged
--   * The session is still five minutes (`now() + interval '5 minutes'`) and an
--     expired code is still refused. Do not lengthen it here.
--   * An ended event still refuses a new session and a scan.
--   * Lateness, all-day handling, minutes_late, the capability gate, the
--     QR/toggle/none mode gate and the per-actor rate limit are carried over
--     verbatim from 20261204120000_event_time_invariants.sql and
--     20261024194733_checkin_any_time.sql.
--
-- Rollback
--   Re-apply `start_checkin_session` from 20261024194733_checkin_any_time.sql
--   and `record_checkin_for_session` from
--   20261204120000_event_time_invariants.sql in a new timestamped migration —
--   do not edit the applied files. That restores both bodies exactly.
--
-- Idempotent — `create or replace` only; safe to re-run.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. One live session per event, even under a simultaneous start
-- ---------------------------------------------------------------------------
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
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'message', 'Sign in to generate a code.');
  end if;

  -- FOR UPDATE serialises two staff starting a code for the same event. The
  -- delete-then-insert below is only atomic against a *concurrent* starter when
  -- this row is locked first; otherwise both inserts survive.
  select * into v_event from public.events where id = p_event_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'message', 'That event no longer exists.');
  end if;

  -- Capability-backed: director, secretary and section leader, plus any custom
  -- role deliberately granted attendance.manage_checkin_sessions.
  if not public.has_permission(v_event.ensemble_id, 'attendance.manage_checkin_sessions') then
    return jsonb_build_object('ok', false, 'message', 'Only directors, secretaries and section leaders can generate codes.');
  end if;

  if v_event.checkin_mode = 'toggle' then
    return jsonb_build_object('ok', false, 'message', 'This event uses toggle check-in — mark attendance with the buttons on the Check-In screen.');
  end if;
  if v_event.checkin_mode = 'none' then
    return jsonb_build_object('ok', false, 'message', 'This event doesn''t collect attendance.');
  end if;
  if now() > coalesce(v_event.end_date, v_event.date + interval '24 hours') then
    return jsonb_build_object('ok', false, 'message', 'That event has already ended — check-in is closed.');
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
  'Mints the program''s one five-minute check-in code for an event. The event row is locked first, so two simultaneous starts leave exactly one live session (the later code wins).';

-- ---------------------------------------------------------------------------
-- 2. A scan never overwrites an excuse, even when it races one
-- ---------------------------------------------------------------------------
create or replace function public.record_checkin_for_session(p_session_id uuid, p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session   record;
  v_record    public.attendance_records%rowtype;
  v_event_id  uuid;
  v_attempt   uuid;
  v_is_late   boolean := false;
  v_status    text;
  v_late_mins int;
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

  -- Directors run the band; they don't check in — evaluated in the event's
  -- program, so a director of one program can still check into another. Both
  -- of these come before the rate limiter, so a staff mis-tap never burns an
  -- attempt against a student's bucket.
  if v_session.id is not null then
    if public.has_role_in(v_session.ensemble_id, 'director') then
      return jsonb_build_object('ok', false, 'message', 'Directors don''t check in.');
    end if;
    if not public.is_member_of(v_session.ensemble_id) then
      return jsonb_build_object('ok', false, 'message', 'You are not on this roster.');
    end if;
  end if;

  -- Rate limit: more than 5 failed attempts for this event (or the unknown-code
  -- bucket) in the last 2 minutes → refuse.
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

  -- A QR token only works while the event still collects attendance via QR.
  -- This kills tokens whose event was switched to toggle/none even if the
  -- session row somehow survived the invalidation trigger.
  if v_session.checkin_mode not in ('qr', 'both') then
    return jsonb_build_object('ok', false, 'message', 'This event doesn''t use QR check-in.');
  end if;

  -- Attendance is only accepted while the event is happening. Once it's over,
  -- the code is dead even if it's still unexpired — no retroactive check-ins.
  if now() > coalesce(v_session.event_end, v_session.event_date + interval '24 hours') then
    return jsonb_build_object('ok', false, 'message', 'That event has already ended — attendance is closed.');
  end if;

  -- A staff-set excuse is final: don't let a scan overwrite it.
  if exists (
    select 1 from public.attendance_records ar
     where ar.event_id = v_session.event_id
       and ar.student_id = p_actor
       and ar.status = 'excused'
  ) then
    return jsonb_build_object('ok', false, 'message', 'You''ve been excused for this event — no check-in needed.');
  end if;

  -- All-day events have no call time: `date` is midnight, so measuring
  -- lateness from it would mark every scan late. They are present.
  v_late_mins := coalesce(v_session.late_minutes, 10);
  if not v_session.all_day
     and v_session.event_date + (v_late_mins || ' minutes')::interval < now() then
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
    -- First check-in wins: keep an existing present/late status, lateness flag
    -- and timestamp. Anything else (legacy 'absent' rows) is upgraded to this
    -- check-in's status so status and attended can never disagree.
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
  -- A concurrent excuse committed after the check above must survive. Without
  -- this predicate the update replaced `excused` with present/late, and the
  -- post-insert test below could never see the excuse it was written to keep.
  where attendance_records.status <> 'excused'
  returning * into v_record;

  -- The guarded upsert matched an excused row and changed nothing. This must be
  -- tested BEFORE the attempts update: that update sets FOUND, so testing
  -- afterwards made this branch unreachable and answered "Checked in" with a
  -- null check-in time — a success the database had refused.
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
    -- Whole minutes from the call time, not from the late cutoff: 6:45 → 7:10
    -- is 25 minutes late. Present (and all-day) check-ins are 0.
    'minutes_late', case
      when v_record.status = 'late' and v_record.checked_in_at is not null
        then greatest(0, floor(extract(epoch from (v_record.checked_in_at - v_session.event_date)) / 60)::int)
      else 0
    end
  );
end
$$;

comment on function public.record_checkin_for_session(uuid, uuid) is
  'Records one QR or typed-code check-in. First check-in wins, an existing excuse is never overwritten (the upsert is guarded), and an expired or ended code is refused.';

-- `create or replace` keeps grants; state them so a later revocation sweep
-- cannot silently widen the surface. `record_checkin_for_session` takes the
-- actor as a parameter, so it stays service-role-only exactly as 016 granted
-- it: the student-facing paths are record_attendance()/record_attendance_by_code(),
-- which derive the actor from the session and are SECURITY DEFINER.
revoke all on function public.start_checkin_session(uuid)             from public, anon;
revoke all on function public.record_checkin_for_session(uuid, uuid)  from public, anon, authenticated;
grant execute on function public.start_checkin_session(uuid)            to authenticated, service_role;
grant execute on function public.record_checkin_for_session(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 3. Verification — structural, then behavioural, then rolled back
-- ---------------------------------------------------------------------------
do $$
declare
  v_start  text := pg_get_functiondef('public.start_checkin_session(uuid)'::regprocedure);
  v_record text := pg_get_functiondef('public.record_checkin_for_session(uuid, uuid)'::regprocedure);
begin
  if position('for update' in lower(v_start)) = 0 then
    raise exception 'FAIL: start_checkin_session does not lock the event row';
  end if;

  if position('interval ''5 minutes''' in v_start) = 0 then
    raise exception 'FAIL: the five-minute session length went missing';
  end if;

  if position('already ended' in v_start) = 0 then
    raise exception 'FAIL: the ended-event gate went missing from start_checkin_session';
  end if;

  if position('attendance_records.status <> ''excused''' in lower(v_record)) = 0 then
    raise exception 'FAIL: the check-in upsert does not guard an excused row';
  end if;

  -- The refusal must be decided before the attempt is marked successful; the
  -- attempts update sets FOUND and would make the test unreachable.
  if position('v_record.id is null' in v_record) = 0
     or position('v_record.id is null' in v_record)
        > position('update public.checkin_attempts set success = true' in v_record) then
    raise exception 'FAIL: the excused guard is tested after the attempt is marked successful';
  end if;

  if position('already ended' in v_record) = 0
     or position('That code has expired' in v_record) = 0 then
    raise exception 'FAIL: the ended-event or expiry gate went missing from record_checkin_for_session';
  end if;

  if position('v_session.all_day' in v_record) = 0 then
    raise exception 'FAIL: the all-day exemption went missing from record_checkin_for_session';
  end if;

  -- Replacing a body must not change who may call it. The actor is a parameter
  -- here, so a signed-in client must never reach it directly.
  if has_function_privilege('authenticated', 'public.record_checkin_for_session(uuid, uuid)', 'EXECUTE') then
    raise exception 'FAIL: authenticated can execute record_checkin_for_session directly';
  end if;
  if has_function_privilege('anon', 'public.start_checkin_session(uuid)', 'EXECUTE') then
    raise exception 'FAIL: anon can execute start_checkin_session';
  end if;
end
$$;

do $$
declare
  v_ens    uuid := '9e000000-0000-4000-8000-0000000000a1';
  v_dir    uuid := '9e000000-0000-4000-8000-000000000001';
  v_stu    uuid := '9e000000-0000-4000-8000-000000000002';
  v_event  uuid := '9e000000-0000-4000-8000-000000000101';
  v_sess   uuid := '9e000000-0000-4000-8000-000000000201';
  v_stale  uuid := '9e000000-0000-4000-8000-000000000202';
  v        jsonb;
  v_first  timestamptz;
  v_rows   integer;
  v_head_e integer;
  v_head_m integer;
  v_head_a integer;
  v_head_s integer;
  v_done   boolean := false;
begin
  select count(*) into v_head_e from public.ensembles;
  select count(*) into v_head_m from public.memberships;
  select count(*) into v_head_a from public.attendance_records;
  select count(*) into v_head_s from public.checkin_sessions;

  begin
    insert into public.ensembles (id, slug, name, active)
    values (v_ens, 'cr-reliability-check', 'CR Reliability Check', true);

    insert into public.profiles (id, auth_user_id, full_name, display_name) values
      (v_dir, 'cr-reliability-dir', 'CR Director', 'CR Director'),
      (v_stu, 'cr-reliability-stu', 'CR Student',  'CR Student');

    insert into public.memberships (user_id, ensemble_id, section_id, roles, active) values
      (v_dir, v_ens, null, '{director}', true),
      (v_stu, v_ens, null, '{student}',  true);

    insert into public.events
      (id, ensemble_id, name, type, event_type, date, end_date, all_day,
       checkin_mode, attendance_requirement, late_minutes, archived)
    values
      (v_event, v_ens, 'CR Reliability Rehearsal', 'Rehearsal', 'rehearsal',
       now() - interval '30 minutes', now() + interval '90 minutes', false,
       'qr', 'required', 10, false);

    insert into public.checkin_sessions (id, event_id, created_by, token, entry_code, expires_at)
    values
      (v_sess,  v_event, v_dir, encode(gen_random_bytes(24), 'hex'), 'CRLIVE23', now() + interval '5 minutes'),
      (v_stale, v_event, v_dir, encode(gen_random_bytes(24), 'hex'), 'CRGONE23', now() - interval '1 minute');

    -- A: a first scan records exactly one row, present or late, attended.
    -- The RPC is service-role-only (it takes the actor as a parameter), so the
    -- student reaches it through record_attendance(); the claims are set exactly
    -- as that call would set them, which is what decides the actor.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'cr-reliability-stu', 'role', 'authenticated')::text, true);

    v := public.record_checkin_for_session(v_sess, v_stu);
    if coalesce(v ->> 'ok', 'false') <> 'true' then
      raise exception 'FAIL: a first scan was refused: %', v ->> 'message';
    end if;
    if (select count(*) from public.attendance_records where event_id = v_event and student_id = v_stu) <> 1 then
      raise exception 'FAIL: a first scan did not record exactly one row';
    end if;
    if not (select attended from public.attendance_records where event_id = v_event and student_id = v_stu) then
      raise exception 'FAIL: a scan recorded attended = false';
    end if;
    select checked_in_at into v_first
      from public.attendance_records where event_id = v_event and student_id = v_stu;

    -- B: a duplicate scan is the same row, not a second one and not a new time.
    v := public.record_checkin_for_session(v_sess, v_stu);
    if coalesce(v ->> 'ok', 'false') <> 'true' then
      raise exception 'FAIL: a duplicate scan was refused: %', v ->> 'message';
    end if;
    select count(*) into v_rows
      from public.attendance_records where event_id = v_event and student_id = v_stu;
    if v_rows <> 1 then
      raise exception 'FAIL: a duplicate scan created % rows', v_rows;
    end if;
    if (select checked_in_at from public.attendance_records
         where event_id = v_event and student_id = v_stu) is distinct from v_first then
      raise exception 'FAIL: a duplicate scan replaced the first check-in time';
    end if;

    -- C: an expired code is refused and records nothing.
    v := public.record_checkin_for_session(v_stale, v_stu);
    if coalesce(v ->> 'ok', 'false') <> 'false'
       or position('expired' in coalesce(v ->> 'message', '')) = 0 then
      raise exception 'FAIL: an expired code was not refused: %', v ->> 'message';
    end if;

    -- D: a staff excuse survives a later scan.
    update public.attendance_records
       set status = 'excused', attended = false, is_late = false, checked_in_at = null
     where event_id = v_event and student_id = v_stu;

    v := public.record_checkin_for_session(v_sess, v_stu);
    if coalesce(v ->> 'ok', 'false') <> 'false'
       or position('excused' in coalesce(v ->> 'message', '')) = 0 then
      raise exception 'FAIL: a scan was not refused after an excuse: %', v ->> 'message';
    end if;
    if (select status from public.attendance_records
         where event_id = v_event and student_id = v_stu) <> 'excused' then
      raise exception 'FAIL: a scan overwrote an excused record';
    end if;
    if (select attended from public.attendance_records
         where event_id = v_event and student_id = v_stu) then
      raise exception 'FAIL: an excused record ended up attended';
    end if;

    -- E: starting twice leaves one live session, and the later code wins.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'cr-reliability-dir', 'role', 'authenticated')::text, true);
    set role authenticated;

    v := public.start_checkin_session(v_event);
    if coalesce(v ->> 'ok', 'false') <> 'true' then
      raise exception 'FAIL: a director could not start a code: %', v ->> 'message';
    end if;
    declare
      v_token1 text := v ->> 'token';
      v_token2 text;
    begin
      v := public.start_checkin_session(v_event);
      if coalesce(v ->> 'ok', 'false') <> 'true' then
        raise exception 'FAIL: a second start was refused: %', v ->> 'message';
      end if;
      v_token2 := v ->> 'token';

      select count(*) into v_rows
        from public.checkin_sessions where event_id = v_event;
      if v_rows <> 1 then
        raise exception 'FAIL: two starts left % live sessions', v_rows;
      end if;
      if v_token1 is not distinct from v_token2 then
        raise exception 'FAIL: a second start did not mint a new token';
      end if;
    end;

    reset role;

    v_done := true;
    raise exception 'ROLLBACK_CHECKIN_RELIABILITY';
  exception
    when others then
      reset role;
      if sqlerrm <> 'ROLLBACK_CHECKIN_RELIABILITY' then
        raise;
      end if;
  end;

  if not v_done then
    raise exception 'FAIL: the reliability check did not reach its end';
  end if;

  if (select count(*) from public.ensembles) <> v_head_e
     or (select count(*) from public.memberships) <> v_head_m
     or (select count(*) from public.attendance_records) <> v_head_a
     or (select count(*) from public.checkin_sessions) <> v_head_s then
    raise exception 'FAIL: the reliability check left fixtures behind';
  end if;

  raise notice 'check-in reliability OK: one live session per event, a duplicate scan is one row, an excuse survives a scan, fixtures rolled back';
end
$$;
