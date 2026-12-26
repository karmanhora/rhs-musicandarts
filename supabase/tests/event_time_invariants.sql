-- ============================================================================
-- event_time_invariants.sql — end-after-start and all-day check-in lateness
-- ============================================================================
-- Covers migration 20261204120000. One transaction, ROLLED BACK.
--
-- Asserts:
--   A  an event ending before its start is refused
--   B  an event ending exactly at its start is refused
--   C  an event ending after its start is accepted
--   D  an all-day QR check-in is present, not late, with 0 minutes late
--   E  a timed check-in past its late threshold is still late, so the all-day
--      exemption is specific and did not disable lateness generally
--
-- On success: EVENT TIME INVARIANTS PASSED
-- ============================================================================

begin;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.events'::regclass
       and conname = 'events_end_after_start'
  ) then
    raise exception 'FAIL: ETI-0 events_end_after_start missing — apply 20261204120000 first';
  end if;
end
$$;

create or replace function public.eti_assert(condition boolean, label text)
returns void language plpgsql as $$
begin
  if condition is distinct from true then
    raise exception 'FAIL: %', label;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------
insert into public.ensembles (id, slug, name, short_name, active) values
  ('43000000-0000-4000-8000-0000000000a1', 'eti-event-time', 'ETI Program', 'ETI', true);

insert into public.profiles (id, auth_user_id, full_name, display_name) values
  ('43000000-0000-4000-8000-000000000001', '43000000-0000-4000-8000-000000000001',
   'ETI Director', 'ETI Director'),
  ('43000000-0000-4000-8000-000000000002', '43000000-0000-4000-8000-000000000002',
   'ETI Student', 'ETI Student');

insert into public.memberships (user_id, ensemble_id, roles, active) values
  ('43000000-0000-4000-8000-000000000001', '43000000-0000-4000-8000-0000000000a1', '{director}', true),
  ('43000000-0000-4000-8000-000000000002', '43000000-0000-4000-8000-0000000000a1', '{student}', true);

-- A and B: the constraint refuses both an inverted and a zero-length event.
do $$
declare
  v_start timestamptz := '2026-12-04 19:00:00+00';
begin
  begin
    insert into public.events
      (id, ensemble_id, name, type, date, end_date, all_day, checkin_mode,
       attendance_requirement, created_by)
    values
      ('43000000-0000-4000-8000-000000000101', '43000000-0000-4000-8000-0000000000a1',
       'ETI Inverted', 'rehearsal', v_start, v_start - interval '1 hour', false,
       'qr', 'required', '43000000-0000-4000-8000-000000000001');
    raise exception 'FAIL: ETI-A an event ending before its start was accepted';
  exception
    when check_violation then null;
  end;

  begin
    insert into public.events
      (id, ensemble_id, name, type, date, end_date, all_day, checkin_mode,
       attendance_requirement, created_by)
    values
      ('43000000-0000-4000-8000-000000000102', '43000000-0000-4000-8000-0000000000a1',
       'ETI Zero length', 'rehearsal', v_start, v_start, false,
       'qr', 'required', '43000000-0000-4000-8000-000000000001');
    raise exception 'FAIL: ETI-B an event ending exactly at its start was accepted';
  exception
    when check_violation then null;
  end;
end
$$;

-- C: a valid range is accepted.
insert into public.events
  (id, ensemble_id, name, type, date, end_date, all_day, checkin_mode,
   attendance_requirement, late_minutes, created_by)
values
  ('43000000-0000-4000-8000-000000000103', '43000000-0000-4000-8000-0000000000a1',
   -- Started 30 minutes ago with a 15-minute late threshold: past the
   -- threshold, still inside the default 60-minute check-in grace window
   -- (migration 20261226120000), so the scan is Late rather than closed.
   'ETI Timed', 'rehearsal', now() - interval '30 minutes', now() + interval '1 hour',
   false, 'qr', 'required', 15, '43000000-0000-4000-8000-000000000001');

-- D fixture: an all-day event whose stored date is midnight, with the form's
-- zero late threshold — the exact shape that used to mark every scan late.
insert into public.events
  (id, ensemble_id, name, type, date, end_date, all_day, checkin_mode,
   attendance_requirement, late_minutes, created_by)
values
  ('43000000-0000-4000-8000-000000000104', '43000000-0000-4000-8000-0000000000a1',
   'ETI All day', 'rehearsal', date_trunc('day', now()), null,
   true, 'qr', 'required', 0, '43000000-0000-4000-8000-000000000001');

insert into public.checkin_sessions
  (id, event_id, token, entry_code, created_by, expires_at)
values
  ('43000000-0000-4000-8000-000000000201', '43000000-0000-4000-8000-000000000103',
   'eti-tok-timed', 'ETITIME1', '43000000-0000-4000-8000-000000000001', now() + interval '5 minutes'),
  ('43000000-0000-4000-8000-000000000202', '43000000-0000-4000-8000-000000000104',
   'eti-tok-allday', 'ETIALD01', '43000000-0000-4000-8000-000000000001', now() + interval '5 minutes');

-- D and E: the same student, two sessions.
do $$
declare
  v jsonb;
begin
  perform set_config('request.jwt.claims',
    '{"sub":"43000000-0000-4000-8000-000000000002","role":"authenticated"}', true);

  v := public.record_checkin_for_session(
    '43000000-0000-4000-8000-000000000201',
    '43000000-0000-4000-8000-000000000002');
  perform public.eti_assert(
    v->>'ok' = 'true' and v->>'message' = 'Checked in (late)'
      and (v->>'is_late')::boolean and (v->>'minutes_late')::int > 0,
    'ETI-E a timed check-in past its threshold must still be late: ' || coalesce(v->>'message', ''));
  perform public.eti_assert(
    (select ar.attended and ar.status = 'late' and ar.is_late
       from public.attendance_records ar
      where ar.event_id = '43000000-0000-4000-8000-000000000103'
        and ar.student_id = '43000000-0000-4000-8000-000000000002'),
    'ETI-E timed row must be attended=true / status=late');

  v := public.record_checkin_for_session(
    '43000000-0000-4000-8000-000000000202',
    '43000000-0000-4000-8000-000000000002');
  perform public.eti_assert(
    v->>'ok' = 'true' and v->>'message' = 'Checked in'
      and (v->>'is_late')::boolean = false and (v->>'minutes_late') = '0',
    'ETI-D an all-day check-in must be present with 0 minutes late: ' || coalesce(v->>'message', ''));
  perform public.eti_assert(
    (select ar.attended and ar.status = 'present' and not ar.is_late
       from public.attendance_records ar
      where ar.event_id = '43000000-0000-4000-8000-000000000104'
        and ar.student_id = '43000000-0000-4000-8000-000000000002'),
    'ETI-D all-day row must be attended=true / status=present / is_late=false');
end
$$;

rollback;

do $$ begin raise notice 'EVENT TIME INVARIANTS PASSED'; end $$;
