-- ============================================================================
-- checkin_reliability.sql — one scan, one record; an excuse always wins
-- ============================================================================
-- Covers migration 20261209120000_checkin_reliability.sql and the rules around
-- it. One transaction, ROLLED BACK; no fixture persists.
--
-- Asserts:
--   A  a first scan records exactly one attended row
--   B  a duplicate scan is the same row and the same check-in time
--   C  an expired code is refused and records nothing
--   D  a staff excuse survives a later scan, and stays excused + not attended
--   E  present → absent (row deleted) → present again leaves one attended row
--   F  excused is stored as attended = false, so it is never counted present
--   G  two starts of a code leave exactly one live session for the event
--   H  `authenticated` cannot execute record_checkin_for_session directly —
--      it takes the actor as a parameter and is for record_attendance() only
--
-- On success: CHECKIN RELIABILITY PASSED
-- ============================================================================

begin;

do $$
begin
  if to_regprocedure('public.record_checkin_for_session(uuid, uuid)') is null then
    raise exception 'FAIL: CR-0 record_checkin_for_session is missing';
  end if;
end
$$;

create or replace function public.cr_assert(condition boolean, label text)
returns void language plpgsql as $$
begin
  if condition is distinct from true then
    raise exception 'FAIL: %', label;
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------
insert into public.ensembles (id, slug, name, active) values
  ('4a000000-0000-4000-8000-0000000000a1', 'cr-suite', 'CR Suite Program', true);

insert into public.profiles (id, auth_user_id, full_name, display_name) values
  ('4a000000-0000-4000-8000-000000000001', 'cr-suite-dir', 'CR Suite Director', 'CR Suite Director'),
  ('4a000000-0000-4000-8000-000000000002', 'cr-suite-stu', 'CR Suite Student',  'CR Suite Student');

insert into public.memberships (user_id, ensemble_id, roles, active) values
  ('4a000000-0000-4000-8000-000000000001', '4a000000-0000-4000-8000-0000000000a1', '{director}', true),
  ('4a000000-0000-4000-8000-000000000002', '4a000000-0000-4000-8000-0000000000a1', '{student}',  true);

insert into public.events
  (id, ensemble_id, name, type, event_type, date, end_date, all_day,
   checkin_mode, attendance_requirement, late_minutes, archived)
values
  ('4a000000-0000-4000-8000-000000000101', '4a000000-0000-4000-8000-0000000000a1',
   'CR Suite Rehearsal', 'Rehearsal', 'rehearsal',
   now() - interval '30 minutes', now() + interval '90 minutes', false,
   'qr', 'required', 10, false);

insert into public.checkin_sessions (id, event_id, created_by, token, entry_code, expires_at) values
  ('4a000000-0000-4000-8000-000000000201', '4a000000-0000-4000-8000-000000000101',
   '4a000000-0000-4000-8000-000000000001', repeat('a1', 24), 'CRSUITE2', now() + interval '5 minutes'),
  ('4a000000-0000-4000-8000-000000000202', '4a000000-0000-4000-8000-000000000101',
   '4a000000-0000-4000-8000-000000000001', repeat('b2', 24), 'CRSTALE2', now() - interval '1 minute');

-- The student, exactly as record_attendance() presents them to the RPC.
select set_config(
  'request.jwt.claims',
  jsonb_build_object('sub', 'cr-suite-stu', 'role', 'authenticated')::text,
  true
);

do $$
declare
  v_event  uuid := '4a000000-0000-4000-8000-000000000101';
  v_stu    uuid := '4a000000-0000-4000-8000-000000000002';
  v_live   uuid := '4a000000-0000-4000-8000-000000000201';
  v_stale  uuid := '4a000000-0000-4000-8000-000000000202';
  v        jsonb;
  v_first  timestamptz;
  v_rows   integer;
begin
  -- A: one scan, one attended row.
  v := public.record_checkin_for_session(v_live, v_stu);
  perform public.cr_assert(coalesce(v ->> 'ok', 'false') = 'true', 'CR-A a first scan was refused: ' || coalesce(v ->> 'message', '?'));
  select count(*) into v_rows from public.attendance_records where event_id = v_event and student_id = v_stu;
  perform public.cr_assert(v_rows = 1, 'CR-A a first scan did not record exactly one row');
  perform public.cr_assert(
    (select attended from public.attendance_records where event_id = v_event and student_id = v_stu),
    'CR-A a scan recorded attended = false'
  );
  perform public.cr_assert(
    (select status from public.attendance_records where event_id = v_event and student_id = v_stu)
      in ('present', 'late'),
    'CR-A a scan recorded a status that is neither present nor late'
  );

  select checked_in_at into v_first
    from public.attendance_records where event_id = v_event and student_id = v_stu;

  -- B: a duplicate is the same row at the same instant.
  v := public.record_checkin_for_session(v_live, v_stu);
  perform public.cr_assert(coalesce(v ->> 'ok', 'false') = 'true', 'CR-B a duplicate scan was refused: ' || coalesce(v ->> 'message', '?'));
  select count(*) into v_rows from public.attendance_records where event_id = v_event and student_id = v_stu;
  perform public.cr_assert(v_rows = 1, 'CR-B a duplicate scan created ' || v_rows || ' rows');
  perform public.cr_assert(
    (select checked_in_at from public.attendance_records where event_id = v_event and student_id = v_stu) is not distinct from v_first,
    'CR-B a duplicate scan replaced the first check-in time'
  );

  -- C: an expired code is an answer, not a record.
  v := public.record_checkin_for_session(v_stale, v_stu);
  perform public.cr_assert(coalesce(v ->> 'ok', 'false') = 'false', 'CR-C an expired code was accepted');
  perform public.cr_assert(position('expired' in coalesce(v ->> 'message', '')) > 0, 'CR-C an expired code did not say so');
  select count(*) into v_rows from public.attendance_records where event_id = v_event and student_id = v_stu;
  perform public.cr_assert(v_rows = 1, 'CR-C an expired code changed the record');
end
$$;

-- D: a saved excuse is final, even for the same student's later scan.
update public.attendance_records
   set status = 'excused', attended = false, is_late = false, checked_in_at = null
 where event_id = '4a000000-0000-4000-8000-000000000101'
   and student_id = '4a000000-0000-4000-8000-000000000002';

select set_config(
  'request.jwt.claims',
  jsonb_build_object('sub', 'cr-suite-stu', 'role', 'authenticated')::text,
  true
);

do $$
declare
  v_event uuid := '4a000000-0000-4000-8000-000000000101';
  v_stu   uuid := '4a000000-0000-4000-8000-000000000002';
  v_live  uuid := '4a000000-0000-4000-8000-000000000201';
  v       jsonb;
begin
  -- Empty the attempt bucket first: `created_at` defaults to `now()`, which is
  -- constant inside this transaction, so "the newest attempt" is not an
  -- ordering that can be trusted. After this delete the bucket holds exactly
  -- the attempt this scan makes.
  delete from public.checkin_attempts where actor_id = v_stu and event_id = v_event;

  v := public.record_checkin_for_session(v_live, v_stu);
  perform public.cr_assert(coalesce(v ->> 'ok', 'false') = 'false', 'CR-D a scan was accepted after an excuse');
  perform public.cr_assert(position('excused' in coalesce(v ->> 'message', '')) > 0, 'CR-D the refusal did not mention the excuse');
  perform public.cr_assert(
    (select status from public.attendance_records where event_id = v_event and student_id = v_stu) = 'excused',
    'CR-D a scan overwrote an excused record'
  );
  perform public.cr_assert(
    not (select attended from public.attendance_records where event_id = v_event and student_id = v_stu),
    'CR-D an excused record ended up attended'
  );
  -- A refusal is a failed attempt. The function used to mark it successful
  -- before testing for the guarded upsert's missing row.
  perform public.cr_assert(
    (select count(*) from public.checkin_attempts
      where actor_id = v_stu and event_id = v_event) = 1
      and (select bool_and(not success) from public.checkin_attempts
            where actor_id = v_stu and event_id = v_event),
    'CR-D a refused scan was recorded as a successful attempt'
  );
end
$$;

-- E/F: the staff lifecycle present → absent → present, and excused ≠ present.
select set_config(
  'request.jwt.claims',
  jsonb_build_object('sub', 'cr-suite-dir', 'role', 'authenticated')::text,
  true
);
set role authenticated;

do $$
declare
  v_event uuid := '4a000000-0000-4000-8000-000000000101';
  v_stu   uuid := '4a000000-0000-4000-8000-000000000002';
  v       jsonb;
  v_rows  integer;
begin
  -- Present (replaces the excused mark).
  v := public.override_attendance(v_event, v_stu, 'present');
  perform public.cr_assert(coalesce(v ->> 'ok', 'false') = 'true', 'CR-E present was refused: ' || coalesce(v ->> 'message', '?'));
  perform public.cr_assert(
    (select attended from public.attendance_records where event_id = v_event and student_id = v_stu),
    'CR-E present did not set attended'
  );

  -- Absent deletes the record: it is a miss, not a stored status.
  v := public.override_attendance(v_event, v_stu, 'absent');
  perform public.cr_assert(coalesce(v ->> 'ok', 'false') = 'true', 'CR-E absent was refused: ' || coalesce(v ->> 'message', '?'));
  select count(*) into v_rows from public.attendance_records where event_id = v_event and student_id = v_stu;
  perform public.cr_assert(v_rows = 0, 'CR-E absent left a record behind');

  -- Present restores the person, attended, with one row.
  v := public.override_attendance(v_event, v_stu, 'present');
  perform public.cr_assert(coalesce(v ->> 'ok', 'false') = 'true', 'CR-E present after absent was refused');
  select count(*) into v_rows from public.attendance_records where event_id = v_event and student_id = v_stu;
  perform public.cr_assert(v_rows = 1, 'CR-E present after absent did not restore exactly one row');
  perform public.cr_assert(
    (select attended from public.attendance_records where event_id = v_event and student_id = v_stu),
    'CR-E present after absent is not attended'
  );

  -- Excused is stored attended = false, so no count can read it as present.
  v := public.override_attendance(v_event, v_stu, 'excused', 'Family trip');
  perform public.cr_assert(coalesce(v ->> 'ok', 'false') = 'true', 'CR-F excused was refused');
  perform public.cr_assert(
    (select status from public.attendance_records where event_id = v_event and student_id = v_stu) = 'excused'
      and not (select attended from public.attendance_records where event_id = v_event and student_id = v_stu),
    'CR-F excused is not stored as status = excused with attended = false'
  );

  -- G: starting twice leaves one live session, and the later code wins.
  declare
    v_token1 text;
    v_token2 text;
  begin
    v := public.start_checkin_session(v_event);
    perform public.cr_assert(coalesce(v ->> 'ok', 'false') = 'true', 'CR-G a start was refused: ' || coalesce(v ->> 'message', '?'));
    v_token1 := v ->> 'token';

    v := public.start_checkin_session(v_event);
    perform public.cr_assert(coalesce(v ->> 'ok', 'false') = 'true', 'CR-G a second start was refused: ' || coalesce(v ->> 'message', '?'));
    v_token2 := v ->> 'token';

    select count(*) into v_rows from public.checkin_sessions where event_id = v_event;
    perform public.cr_assert(v_rows = 1, 'CR-G two starts left ' || v_rows || ' live sessions');
    perform public.cr_assert(v_token1 is distinct from v_token2, 'CR-G a second start did not mint a new token');
  end;
end
$$;

reset role;

-- H: the actor-parameter RPC is not callable by a signed-in client.
do $$
begin
  perform public.cr_assert(
    not has_function_privilege('authenticated', 'public.record_checkin_for_session(uuid, uuid)', 'EXECUTE'),
    'CR-H authenticated can execute record_checkin_for_session directly'
  );
  perform public.cr_assert(
    not has_function_privilege('anon', 'public.record_checkin_for_session(uuid, uuid)', 'EXECUTE'),
    'CR-H anon can execute record_checkin_for_session directly'
  );
end
$$;

drop function if exists public.cr_assert(boolean, text);

\echo CHECKIN RELIABILITY PASSED
rollback;
