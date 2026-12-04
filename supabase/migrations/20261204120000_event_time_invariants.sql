-- ============================================================================
-- RHS Music Platform — Migration: event time invariants
-- ============================================================================
-- Idempotent — the constraint is dropped and re-added, the function replaced.
--
-- WHAT CHANGES
--   1. `public.events` gains `events_end_after_start`: an event cannot end at
--      or before it starts. It is added NOT VALID so this migration never
--      rewrites legacy rows; it is validated below when the table is already
--      clean, and left NOT VALID (still enforced on every new insert/update)
--      when it is not.
--   2. `record_checkin_for_session()` stops treating an all-day event's
--      check-in as late. An all-day event has no call time — its stored `date`
--      is local midnight — so "start + late_minutes" was always in the past and
--      every QR or typed-code check-in was recorded late. All-day check-ins are
--      present; the late threshold applies only to timed events.
--
-- WHAT DOES NOT CHANGE
--   Timed-event lateness and minutes_late, first-check-in-wins, excuses, rate
--   limiting, session expiry, and the status ⟺ attended invariant.
--
-- ROLLBACK
--   Re-apply record_checkin_for_session() from
--   20261202120000_checkin_minutes_late.sql, then
--   alter table public.events drop constraint if exists events_end_after_start;
-- ============================================================================

alter table public.events
  drop constraint if exists events_end_after_start;

alter table public.events
  add constraint events_end_after_start
  check (end_date is null or end_date > "date") not valid;

do $$
declare
  v_bad bigint;
begin
  select count(*) into v_bad
    from public.events
   where end_date is not null
     and end_date <= "date";

  if v_bad = 0 then
    alter table public.events validate constraint events_end_after_start;
  else
    raise notice 'events_end_after_start left NOT VALID: % legacy event(s) end at or before their start', v_bad;
  end if;
end
$$;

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
  returning * into v_record;

  update public.checkin_attempts set success = true where id = v_attempt;

  -- Defend the invariant even against a lost race with a concurrent excuse:
  -- the row must never be excused + attended = true.
  if v_record.status = 'excused' then
    return jsonb_build_object('ok', false, 'message', 'You''ve been excused for this event — no check-in needed.');
  end if;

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

-- ---------------------------------------------------------------------------
-- Verification
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.events'::regclass
       and conname = 'events_end_after_start'
  ) then
    raise exception 'FAIL: events_end_after_start constraint missing';
  end if;

  if position('v_session.all_day' in pg_get_functiondef(
       'public.record_checkin_for_session(uuid, uuid)'::regprocedure
     )) = 0 then
    raise exception 'FAIL: record_checkin_for_session does not exempt all-day events from lateness';
  end if;
end
$$;
