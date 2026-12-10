-- ============================================================================
-- not_required.sql — the individual "Not Required" attendance status
-- ============================================================================
-- requires-function: public.override_attendance
--
-- Covers migration 20261210120000. One transaction, ROLLED BACK.
--
-- Asserts:
--   A  a director marks one student not required on one event; that student's
--      other events and the other students on the same event are untouched
--   B  only staff may set it — a student and somebody on no roster are refused
--   C  a section leader sets it in their own section and is refused elsewhere
--   D  the event leaves that student's percentage denominator, the event
--      summary counts the mark, and "not recorded" stays honest
--   E  the trend row carries the count for the event rate
--   F  the make-up email context and campaign never include that student, even
--      when their address is reachable, and the context reports the count
--   G  the report and the change history show it and accept it as a filter
--   H  a student's own QR check-in still wins over it
--   I  removing it (Absent) deletes the row; an unknown status is refused
--   J  another program's director cannot mark it here
--   K  anon cannot reach the write path
--
-- On success: NOT REQUIRED PASSED
-- ============================================================================

begin;

do $$
begin
  if to_regprocedure('public.override_attendance(uuid, uuid, text, text, text)') is null then
    raise exception 'FAIL: NR-0 override_attendance() missing';
  end if;
  if to_regprocedure('public.makeup_email_context(uuid)') is null then
    raise exception 'FAIL: NR-0 makeup_email_context() missing — apply 20261028120000 first';
  end if;
  if not exists (
    select 1 from pg_constraint
     where conname = 'attendance_records_status_values'
       and conrelid = 'public.attendance_records'::regclass
  ) then
    raise exception 'FAIL: NR-0 attendance_records_status_values missing — apply 20261210120000 first';
  end if;
end
$$;

create or replace function public.nr_assert(condition boolean, label text)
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
  ('55000000-0000-4000-8000-0000000000a1', 'nr-a', 'NR Program A', true),
  ('55000000-0000-4000-8000-0000000000b1', 'nr-b', 'NR Program B', true);

insert into public.sections (id, ensemble_id, name, sort_order) values
  ('55000000-0000-4000-8000-0000000000c1', '55000000-0000-4000-8000-0000000000a1', 'NR Saxophone', 1),
  ('55000000-0000-4000-8000-0000000000c2', '55000000-0000-4000-8000-0000000000a1', 'NR Trumpet', 2);

insert into auth.users (id, aud, role, email, email_confirmed_at, created_at, updated_at) values
  ('55000000-0000-4000-8000-000000000005', 'authenticated', 'authenticated', 'nr-stu1@example.test', now(), now(), now()),
  ('55000000-0000-4000-8000-000000000006', 'authenticated', 'authenticated', 'nr-stu2@example.test', now(), now(), now()),
  ('55000000-0000-4000-8000-000000000007', 'authenticated', 'authenticated', 'nr-stu3@example.test', now(), now(), now());

insert into public.profiles (id, auth_user_id, full_name, display_name) values
  ('55000000-0000-4000-8000-000000000001', 'nr-dir',   'NR Director',  'NR Director'),
  ('55000000-0000-4000-8000-000000000002', 'nr-lead',  'NR Leader',    'NR Leader'),
  ('55000000-0000-4000-8000-000000000003', 'nr-out',   'NR Outsider',  'NR Outsider'),
  ('55000000-0000-4000-8000-000000000004', 'nr-dir-b', 'NR Director B','NR Director B'),
  ('55000000-0000-4000-8000-000000000005', '55000000-0000-4000-8000-000000000005', 'NR Student One', ''),
  ('55000000-0000-4000-8000-000000000006', '55000000-0000-4000-8000-000000000006', 'NR Student Two', ''),
  ('55000000-0000-4000-8000-000000000007', '55000000-0000-4000-8000-000000000007', 'NR Student Three', '');

insert into public.memberships (user_id, ensemble_id, section_id, roles, active) values
  ('55000000-0000-4000-8000-000000000001', '55000000-0000-4000-8000-0000000000a1', null,   '{director}',               true),
  ('55000000-0000-4000-8000-000000000002', '55000000-0000-4000-8000-0000000000a1', '55000000-0000-4000-8000-0000000000c1', '{student,section_leader}', true),
  ('55000000-0000-4000-8000-000000000005', '55000000-0000-4000-8000-0000000000a1', '55000000-0000-4000-8000-0000000000c1', '{student}',                true),
  ('55000000-0000-4000-8000-000000000006', '55000000-0000-4000-8000-0000000000a1', '55000000-0000-4000-8000-0000000000c1', '{student}',                true),
  ('55000000-0000-4000-8000-000000000007', '55000000-0000-4000-8000-0000000000a1', '55000000-0000-4000-8000-0000000000c2', '{student}',                true),
  ('55000000-0000-4000-8000-000000000004', '55000000-0000-4000-8000-0000000000b1', null,   '{director}',               true);

insert into public.events
  (id, ensemble_id, name, type, event_type, date, end_date,
   checkin_mode, attendance_requirement, late_minutes, archived)
values
  ('55000000-0000-4000-8000-000000000101', '55000000-0000-4000-8000-0000000000a1',
   'NR Required First', 'Rehearsal', 'rehearsal',
   now() - interval '2 days', now() - interval '2 days' + interval '2 hours',
   'toggle', 'required', 10, false),
  ('55000000-0000-4000-8000-000000000102', '55000000-0000-4000-8000-0000000000a1',
   'NR Required Second', 'Rehearsal', 'rehearsal',
   now() - interval '1 day', now() - interval '1 day' + interval '2 hours',
   'toggle', 'required', 10, false),
  ('55000000-0000-4000-8000-000000000103', '55000000-0000-4000-8000-0000000000a1',
   'NR QR Now', 'Rehearsal', 'rehearsal',
   now() - interval '20 minutes', now() + interval '1 hour',
   'qr', 'optional', 60, false);

-- Both students attended the second event, so the only difference between them
-- is the not-required mark at the first one.
insert into public.attendance_records (event_id, student_id, attended, status, is_late, checked_in_at)
values
  ('55000000-0000-4000-8000-000000000102', '55000000-0000-4000-8000-000000000005',
   true, 'present', false, now() - interval '1 day'),
  ('55000000-0000-4000-8000-000000000102', '55000000-0000-4000-8000-000000000006',
   true, 'present', false, now() - interval '1 day');

-- ---------------------------------------------------------------------------
-- A–G: marking it, and everything it changes
-- ---------------------------------------------------------------------------
do $$
declare
  v        jsonb;
  v_row    jsonb;
  v_ctx    jsonb;
  v_deliv  integer;
  v_token  text;
begin
  perform set_config('request.jwt.claims', '{"sub":"nr-dir","role":"authenticated"}', true);
  set role authenticated;

  -- A: one student, one event.
  v := public.override_attendance('55000000-0000-4000-8000-000000000101',
                                  '55000000-0000-4000-8000-000000000005',
                                  'not_required');
  perform public.nr_assert(v->>'ok' = 'true', 'A the director can mark not required');
  perform public.nr_assert(
    exists (
      select 1 from public.attendance_records
       where event_id = '55000000-0000-4000-8000-000000000101'
         and student_id = '55000000-0000-4000-8000-000000000005'
         and status = 'not_required'
         and attended = false
         and checked_in_at is null
         and is_late = false
    ),
    'A the row is stored as not required, not attended, with no arrival time');
  perform public.nr_assert(
    not exists (
      select 1 from public.attendance_records
       where event_id = '55000000-0000-4000-8000-000000000102'
         and student_id = '55000000-0000-4000-8000-000000000005'
         and status = 'not_required'
    ),
    'A the mark did not follow the student to another event');
  perform public.nr_assert(
    not exists (
      select 1 from public.attendance_records
       where event_id = '55000000-0000-4000-8000-000000000101'
         and student_id = '55000000-0000-4000-8000-000000000006'
    ),
    'A another student at the same event was not marked');
  -- The audit table has no client grant, so this one read drops the role.
  reset role;
  perform public.nr_assert(
    exists (
      select 1 from public.attendance_audit
       where event_id = '55000000-0000-4000-8000-000000000101'
         and student_id = '55000000-0000-4000-8000-000000000005'
         and new_status = 'not_required'
         and action = 'marked'
    ),
    'A the mark is in the change history');
  set role authenticated;

  -- D: the percentage denominator.
  -- Read through the director-facing RPC: attendance_pct_for() is internal and
  -- is not executable by a signed-in role.
  v := public.get_student_attendance_pct('55000000-0000-4000-8000-000000000005',
                                         '55000000-0000-4000-8000-0000000000a1');
  perform public.nr_assert((v->>'ok') = 'true' and (v->>'percentage')::numeric = 100,
    'D the not-required event left the percentage denominator');

  v := public.get_student_attendance_pct('55000000-0000-4000-8000-000000000006',
                                         '55000000-0000-4000-8000-0000000000a1');
  perform public.nr_assert((v->>'ok') = 'true' and (v->>'percentage')::numeric = 50,
    'D a student with no record at the same event is still 50%');

  v := public.get_event_attendance_summary('55000000-0000-4000-8000-000000000101');
  perform public.nr_assert((v->>'ok') = 'true', 'D the director reads the event summary');
  perform public.nr_assert((v->>'not_required')::int = 1, 'D the summary counts the not-required mark');
  -- The measured roster is the section leader and the three students; the
  -- not-required row is a record, so "not recorded" is the leader and the two
  -- students with no mark.
  perform public.nr_assert((v->>'unrecorded')::int = 3,
    'D a not-required student is not counted as unrecorded');
  perform public.nr_assert((v->>'total')::int = 4,
    'D the roster total is unchanged (the summary carries the expected count)');

  -- E: the trend row.
  select row_value into v_row
    from jsonb_array_elements(
           public.get_attendance_trend('55000000-0000-4000-8000-0000000000a1', 10)
         ) as t(row_value)
   where row_value->>'id' = '55000000-0000-4000-8000-000000000101';
  perform public.nr_assert(v_row is not null, 'E the past required event is in the trend');
  perform public.nr_assert((v_row->>'not_required_count')::int = 1,
    'E the trend row carries the not-required count');

  -- F: the make-up email.
  v_ctx := public.makeup_email_context('55000000-0000-4000-8000-000000000101');
  perform public.nr_assert((v_ctx->>'ok') = 'true', 'F the director reads the make-up context');
  perform public.nr_assert((v_ctx->>'not_required_count')::int = 1,
    'F the context reports the not-required count');
  perform public.nr_assert(
    v_ctx->'recipients' @> jsonb_build_array(jsonb_build_object(
      'user_id', '55000000-0000-4000-8000-000000000006'))
    and v_ctx->'recipients' @> jsonb_build_array(jsonb_build_object(
      'user_id', '55000000-0000-4000-8000-000000000007')),
    'F the students who were expected and absent are recipients');
  perform public.nr_assert(
    not (v_ctx->'recipients' @> jsonb_build_array(jsonb_build_object(
      'user_id', '55000000-0000-4000-8000-000000000005'))),
    'F a not-required student with a working address is not a recipient');
  perform public.nr_assert(
    not (v_ctx->'unreachable' @> jsonb_build_array(jsonb_build_object(
      'user_id', '55000000-0000-4000-8000-000000000005'))),
    'F a not-required student is not listed as an unreachable absentee');
  -- Expected and absent: the section leader and the two students with no
  -- record. The not-required student is not one of them.
  perform public.nr_assert((v_ctx->>'absent_count')::int = 3,
    'F the not-required student is not counted as absent');

  -- G: the report.
  v := public.attendance_report_rows(
    '55000000-0000-4000-8000-0000000000a1',
    '55000000-0000-4000-8000-000000000101', null, null, null, null, 'not_required');
  perform public.nr_assert((v->>'ok') = 'true', 'G the report accepts the not_required filter');
  perform public.nr_assert((v->>'total')::int = 1, 'G exactly one not-required row is reported');
  perform public.nr_assert((v->'rows'->0->>'status') = 'not_required',
    'G the report names the status');

  -- G: the change history filter.
  v := public.list_attendance_history(
    '55000000-0000-4000-8000-0000000000a1',
    '55000000-0000-4000-8000-000000000101', null, null, null, null, 'not_required');
  perform public.nr_assert((v->>'ok') = 'true', 'G the history accepts the not_required filter');
  perform public.nr_assert(jsonb_array_length(v->'entries') >= 1,
    'G the history lists the not-required change');

  -- H: a student who was not required and turns up anyway still checks in.
  v := public.start_checkin_session('55000000-0000-4000-8000-000000000103');
  perform public.nr_assert((v->>'ok') = 'true', 'H the director can start a QR session');
  v_token := v->>'token';

  v := public.override_attendance('55000000-0000-4000-8000-000000000103',
                                  '55000000-0000-4000-8000-000000000005',
                                  'not_required');
  perform public.nr_assert(v->>'ok' = 'true', 'H the QR event can be marked not required');

  reset role;

  perform set_config('request.jwt.claims',
    '{"sub":"55000000-0000-4000-8000-000000000005","role":"authenticated"}', true);
  set role authenticated;

  v := public.record_attendance(v_token);
  perform public.nr_assert((v->>'ok') = 'true', 'H a scan still records: ' || coalesce(v->>'message', ''));
  reset role;

  perform public.nr_assert(
    exists (
      select 1 from public.attendance_records
       where event_id = '55000000-0000-4000-8000-000000000103'
         and student_id = '55000000-0000-4000-8000-000000000005'
         and status in ('present', 'late')
         and attended = true
    ),
    'H the scan replaced the not-required mark with present or late');

  -- B: students cannot set it.
  perform set_config('request.jwt.claims',
    '{"sub":"55000000-0000-4000-8000-000000000005","role":"authenticated"}', true);
  set role authenticated;
  v := public.override_attendance('55000000-0000-4000-8000-000000000101',
                                  '55000000-0000-4000-8000-000000000006',
                                  'not_required');
  perform public.nr_assert(v->>'ok' = 'false', 'B a student cannot mark a classmate');
  reset role;

  -- B: somebody on no roster cannot set it.
  perform set_config('request.jwt.claims', '{"sub":"nr-out","role":"authenticated"}', true);
  set role authenticated;
  v := public.override_attendance('55000000-0000-4000-8000-000000000101',
                                  '55000000-0000-4000-8000-000000000006',
                                  'not_required');
  perform public.nr_assert(v->>'ok' = 'false', 'B somebody on no roster cannot mark it');
  reset role;

  -- J: another program's director cannot reach this one.
  perform set_config('request.jwt.claims', '{"sub":"nr-dir-b","role":"authenticated"}', true);
  set role authenticated;
  v := public.override_attendance('55000000-0000-4000-8000-000000000101',
                                  '55000000-0000-4000-8000-000000000006',
                                  'not_required');
  perform public.nr_assert(v->>'ok' = 'false', 'J another program''s director is refused');
  reset role;

  perform set_config('request.jwt.claims', '{}', true);
end
$$;

-- ---------------------------------------------------------------------------
-- C, I: the section rule, clearing, and an unknown status
-- ---------------------------------------------------------------------------
do $$
declare
  v jsonb;
begin
  -- C: the section leader marks their own section.
  perform set_config('request.jwt.claims', '{"sub":"nr-lead","role":"authenticated"}', true);
  set role authenticated;

  v := public.override_attendance('55000000-0000-4000-8000-000000000101',
                                  '55000000-0000-4000-8000-000000000006',
                                  'not_required');
  perform public.nr_assert(v->>'ok' = 'true',
    'C a section leader can mark their own section not required: ' || coalesce(v->>'message', ''));

  v := public.override_attendance('55000000-0000-4000-8000-000000000101',
                                  '55000000-0000-4000-8000-000000000007',
                                  'not_required');
  perform public.nr_assert(v->>'ok' = 'false', 'C a section leader cannot mark another section');
  perform public.nr_assert(
    not exists (
      select 1 from public.attendance_records
       where event_id = '55000000-0000-4000-8000-000000000101'
         and student_id = '55000000-0000-4000-8000-000000000007'
    ),
    'C a refused cross-section mark left no row');
  reset role;

  perform set_config('request.jwt.claims', '{"sub":"nr-dir","role":"authenticated"}', true);
  set role authenticated;

  -- I: a mark that is not a status is refused.
  v := public.override_attendance('55000000-0000-4000-8000-000000000101',
                                  '55000000-0000-4000-8000-000000000005',
                                  'obligated');
  perform public.nr_assert(v->>'ok' = 'false', 'I an unknown status is refused');

  -- I: removing it is the absent choice — the row goes, the student returns to
  -- "not recorded".
  v := public.override_attendance('55000000-0000-4000-8000-000000000101',
                                  '55000000-0000-4000-8000-000000000005',
                                  'absent');
  perform public.nr_assert(v->>'ok' = 'true', 'I the not-required mark can be removed');
  perform public.nr_assert(
    not exists (
      select 1 from public.attendance_records
       where event_id = '55000000-0000-4000-8000-000000000101'
         and student_id = '55000000-0000-4000-8000-000000000005'
    ),
    'I removing the mark left no row');

  v := public.override_attendance('55000000-0000-4000-8000-000000000101',
                                  '55000000-0000-4000-8000-000000000006',
                                  'absent');
  perform public.nr_assert(v->>'ok' = 'true', 'I the section leader''s mark can be removed');

  reset role;
  perform set_config('request.jwt.claims', '{}', true);
end
$$;

-- ---------------------------------------------------------------------------
-- K: the surface is unchanged for the browser
-- ---------------------------------------------------------------------------
do $$
begin
  perform public.nr_assert(
    not has_function_privilege('anon',
      'public.override_attendance(uuid, uuid, text, text, text)', 'EXECUTE'),
    'K anon cannot execute override_attendance()');
  perform public.nr_assert(
    has_function_privilege('authenticated',
      'public.override_attendance(uuid, uuid, text, text, text)', 'EXECUTE'),
    'K authenticated can execute override_attendance()');
  perform public.nr_assert(
    not has_function_privilege('anon', 'public.makeup_email_context(uuid)', 'EXECUTE'),
    'K anon cannot read the make-up context');
end
$$;

rollback;

select 'NOT REQUIRED PASSED' as verification_result;
