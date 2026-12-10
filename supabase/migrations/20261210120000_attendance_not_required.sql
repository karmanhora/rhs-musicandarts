-- ============================================================================
-- RHS Music Platform — an individual "Not Required" attendance status
-- ============================================================================
-- Purpose (owner request, 2026-12-10)
--   At a given event not every student is expected. Section leaders and
--   directors need to say so for one student, on one event — and that student
--   must not be chased as absent: no make-up email, no place in that event's
--   attendance percentage, and a clear label wherever a mark is shown.
--
-- What this adds
--   `attendance_records.status` gains a fifth value, `not_required`. It is a
--   stored mark like `present` or `excused` — one row per (event, student), the
--   schema's existing uniqueness — so it is scoped to that student at that
--   event by construction. `attended` stays false, which the
--   `attendance_records_status_attended_check` constraint already requires.
--
--   * Writing it goes through the ONE write path, `override_attendance()` /
--     `override_attendance_with_reason()`, so `can_mark_attendance_for()` still
--     decides who may: a director or secretary anywhere in the program, a
--     section leader in their own section only.
--   * Removing it is the schema's existing clear: choosing Absent deletes the
--     row, so the student returns to "Not recorded". No new path.
--   * `attendance_pct_for()` leaves the event out of that student's
--     denominator, exactly as an excused mark does. The numerator is unchanged.
--   * The make-up email's recipients ("expected − present/late/excused") must
--     not include them, so both `makeup_email_context()` and
--     `begin_makeup_email_campaign()` subtract students with a `not_required`
--     record. Nothing else sends an absence notice, and no job writes an
--     absence automatically — "absent" has always been the deletion of a row.
--   * A student's own QR scan still works: the scan upsert keeps a
--     present/late row and overwrites anything else, so someone not required
--     who turns up anyway is marked present.
--   * `get_event_attendance_summary()`, `get_attendance_trend()` and
--     `get_event_requirement_stats()` report the count, so an "x of y" rate can
--     use the expected number; `attendance_report_rows()` accepts
--     `not_required` as a status filter; `list_attendance_history()` accepts it
--     too, and the audit table's status allow-list gains the value.
--
-- Unchanged, deliberately: an absent mark still deletes the row, "absent" and
-- "not recorded" stay different words, checks in still write present/late, and
-- no notification is sent because of this status.
--
-- Rollback
--   (1) delete from public.attendance_records where status = 'not_required';
--   (2) re-apply the function definitions from 20261201040000 (override_attendance),
--       016 (attendance_pct_for), 20261020111000 (summary, trend, requirement
--       stats), 20261020114000 (report rows), 20261020112000 (history) and
--       20261028120000 (make-up email) in a new timestamped migration;
--   (3) restore the two status check constraints without the new value.
--
-- Idempotent — safe to re-run.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. The stored value is allowed
-- ---------------------------------------------------------------------------
-- The original constraint was written inline when 001 added the column, so its
-- name is whatever Postgres generated. Find it by the value it lists, and leave
-- `attendance_records_status_attended_check` (attended ⟺ present/late) alone.
do $$
declare
  c record;
begin
  for c in
    select conname
      from pg_constraint
     where conrelid = 'public.attendance_records'::regclass
       and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%''excused''%'
  loop
    execute format('alter table public.attendance_records drop constraint %I', c.conname);
  end loop;
end
$$;

alter table public.attendance_records
  add constraint attendance_records_status_values
  check (status in ('present', 'absent', 'excused', 'late', 'not_required'));

comment on column public.attendance_records.status is
  'present | late | excused | not_required, or a legacy ''absent'' row. An absent mark deletes the row, so "no row" and "absent" are the same stored state; not_required means the student was not expected at this event and is left out of its percentage.';

-- The change history stores the same vocabulary in old_status / new_status.
alter table public.attendance_audit drop constraint if exists attendance_audit_status_values;
alter table public.attendance_audit add constraint attendance_audit_status_values check (
  (old_status is null or old_status in ('present', 'absent', 'excused', 'late', 'not_required'))
  and (new_status is null or new_status in ('present', 'absent', 'excused', 'late', 'not_required'))
);

-- ---------------------------------------------------------------------------
-- 2. override_attendance — the one write path accepts the status
-- ---------------------------------------------------------------------------
create or replace function public.override_attendance(
  p_event_id uuid,
  p_student_id uuid,
  p_status text DEFAULT 'present',
  p_excuse_reason text DEFAULT '',
  p_staff_note text DEFAULT ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid       uuid := public.current_profile_id();
  v_ensemble  uuid;
  v_record_id uuid;
  v_wide      boolean;
  v_scoped    boolean;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'message', 'Not signed in.');
  end if;

  select ensemble_id into v_ensemble from public.events where id = p_event_id;
  if v_ensemble is null then
    return jsonb_build_object('ok', false, 'message', 'Unknown event.');
  end if;

  v_wide   := public.has_permission(v_ensemble, 'attendance.mark_present');
  v_scoped := public.has_permission(v_ensemble, 'attendance.mark_section');

  if not (v_wide or v_scoped) then
    return jsonb_build_object('ok', false, 'message', 'Only staff may override attendance.');
  end if;

  if not exists (
    select 1 from public.memberships
     where user_id = p_student_id and ensemble_id = v_ensemble
  ) then
    return jsonb_build_object('ok', false, 'message', 'That member is not on the roster.');
  end if;

  -- Directors don't have attendance records.
  if exists (
    select 1 from public.memberships
     where user_id = p_student_id
       and ensemble_id = v_ensemble
       and roles @> '{director}'::public.app_role[]
  ) then
    return jsonb_build_object('ok', false, 'message', 'Directors don''t have attendance records.');
  end if;

  -- Section scoping applies only to markers without the program-wide capability.
  -- Refused before anything is written. No section, another section, or a
  -- student with no section all land here, with the message 016/029 used.
  if not v_wide and not public.can_mark_attendance_for(p_event_id, p_student_id) then
    return jsonb_build_object('ok', false, 'message', 'You can only mark students in your own section.');
  end if;

  if p_status not in ('present', 'absent', 'excused', 'late', 'not_required') then
    return jsonb_build_object('ok', false, 'message', 'Invalid attendance status.');
  end if;

  if p_status = 'absent' then
    delete from public.attendance_records
     where event_id = p_event_id and student_id = p_student_id;
  else
    insert into public.attendance_records (
      event_id, student_id, attended, checked_in_at, status,
      excuse_reason, is_late, marked_by
    )
    values (
      p_event_id, p_student_id,
      p_status in ('present', 'late'),
      case when p_status in ('present', 'late') then now() else null end,
      p_status,
      case when p_status = 'excused' then p_excuse_reason else '' end,
      p_status = 'late',
      v_uid
    )
    on conflict (event_id, student_id)
    do update set
      attended = excluded.attended,
      checked_in_at = case
        -- "Not required" is not a check-in: it carries no arrival time.
        when excluded.status = 'not_required' then null
        when excluded.status in ('present', 'late') and attendance_records.checked_in_at is null
        then now()
        else attendance_records.checked_in_at
      end,
      status = excluded.status,
      excuse_reason = excluded.excuse_reason,
      is_late = excluded.is_late,
      marked_by = v_uid
    returning id into v_record_id;

    if coalesce(btrim(p_staff_note), '') <> '' then
      insert into public.attendance_staff_notes (attendance_record_id, staff_note, created_by, updated_at)
      values (v_record_id, left(btrim(p_staff_note), 500), v_uid, now())
      on conflict (attendance_record_id)
      do update set
        staff_note = left(btrim(p_staff_note), 500),
        created_by = v_uid,
        updated_at = now();
    end if;
  end if;

  return jsonb_build_object('ok', true, 'message', 'Attendance updated.');
end
$$;

comment on function public.override_attendance(uuid, uuid, text, text, text) is
  'Marks one student present, late, excused or not required; Absent clears the mark. Program-wide markers may mark anyone in the program; a section leader may mark only their own section (see can_mark_attendance_for()).';

revoke all on function public.override_attendance(uuid, uuid, text, text, text) from public, anon;
grant execute on function public.override_attendance(uuid, uuid, text, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. The percentage: not required means "not in this denominator"
-- ---------------------------------------------------------------------------
create or replace function public.attendance_pct_for(p_ensemble uuid, p_student_id uuid)
returns numeric
language sql
stable
security definer
set search_path = public
as $$
  with required_events as (
    select e.id
      from public.events e
     where e.ensemble_id = p_ensemble
       and e.archived = false
       and e.attendance_requirement = 'required'
       and e.date < now()
       and not exists (
         select 1 from public.attendance_records ar2
          where ar2.event_id = e.id
            and ar2.student_id = p_student_id
            and ar2.status in ('excused', 'not_required')
       )
  )
  select coalesce(
    round(
      (select count(*)::numeric
         from public.attendance_records ar
         join required_events re on re.id = ar.event_id
        where ar.student_id = p_student_id
          and ar.attended = true)
      / nullif((select count(*)::numeric from required_events), 0) * 100,
      0
    ),
    0
  )
$$;

comment on function public.attendance_pct_for(uuid, uuid) is
  'The one attendance percentage. Required, past, non-archived events minus this student''s excused and not-required events form the denominator; present and late are the numerator.';

-- ---------------------------------------------------------------------------
-- 4. Reads that count marks name the new one
-- ---------------------------------------------------------------------------
create or replace function public.get_event_attendance_summary(p_event_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (
      select case
        when not public.can_view_analytics(e.ensemble_id) then
          jsonb_build_object('ok', false, 'message', 'Only directors can view analytics.')
        else jsonb_build_object(
          'ok', true,
          'present', (select count(*) from public.attendance_records ar
                       where ar.event_id = e.id and ar.status = 'present'),
          'late',    (select count(*) from public.attendance_records ar
                       where ar.event_id = e.id and ar.status = 'late'),
          'excused', (select count(*) from public.attendance_records ar
                       where ar.event_id = e.id and ar.status = 'excused'),
          -- Students not expected at this event. They are not absent, and they
          -- are not part of the "x of y attended" denominator.
          'not_required', (select count(*) from public.attendance_records ar
                       where ar.event_id = e.id and ar.status = 'not_required'),
          'absent',  (select count(*) from public.attendance_records ar
                       where ar.event_id = e.id and (ar.status = 'absent' or ar.status is null)),
          'total',   (select count(*) from public.memberships m
                       where m.ensemble_id = e.ensemble_id
                         and m.active
                         and not ('director' = any(m.roles))),
          -- The number that used to be inferable only by subtraction, and the
          -- one the report must not relabel as "absent".
          'unrecorded', (
            select count(*)
              from public.memberships m
             where m.ensemble_id = e.ensemble_id
               and m.active
               and not ('director' = any(m.roles))
               and not exists (
                 select 1 from public.attendance_records ar
                  where ar.event_id = e.id and ar.student_id = m.user_id
               )
          ),
          'attendance_requirement', e.attendance_requirement,
          'checkin_mode', e.checkin_mode
        )
      end
        from public.events e
       where e.id = p_event_id
    ),
    jsonb_build_object('ok', false, 'message', 'Unknown event.')
  )
$$;

comment on function public.get_event_attendance_summary(uuid) is
  'One event''s status counts (including students marked not required), its requirement, check-in mode and how many roster members have no record at all. Directors only.';

revoke all on function public.get_event_attendance_summary(uuid) from public, anon;
grant execute on function public.get_event_attendance_summary(uuid) to authenticated, service_role;

create or replace function public.get_attendance_trend(p_ensemble uuid, p_limit integer DEFAULT 10)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select case
    when not public.can_view_analytics(p_ensemble) then
      jsonb_build_object('ok', false, 'message', 'Only directors can view analytics.')
    else (
      with recent_events as (
        select e.id, e.name, e.type, e.date, e.event_type, e.attendance_requirement
          from public.events e
         where e.ensemble_id = p_ensemble
           and e.archived = false
           and e.attendance_requirement = 'required'
           and e.date < now()
         order by e.date desc
         limit greatest(coalesce(p_limit, 0), 0)
      ),
      event_stats as (
        select
          re.id, re.name, re.type, re.date, re.event_type, re.attendance_requirement,
          (select count(*) from public.memberships m
            where m.ensemble_id = p_ensemble
              and m.active
              and not ('director' = any(m.roles))) as roster_size,
          (select count(*) from public.attendance_records ar
            where ar.event_id = re.id and ar.attended = true) as present_count,
          (select count(*) from public.attendance_records ar
            where ar.event_id = re.id and ar.status = 'excused') as excused_count,
          (select count(*) from public.attendance_records ar
            where ar.event_id = re.id and ar.status = 'late') as late_count,
          (select count(*) from public.attendance_records ar
            where ar.event_id = re.id and ar.status = 'not_required') as not_required_count
        from recent_events re
      )
      select coalesce(jsonb_agg(row_to_json(es)), '[]'::jsonb) from event_stats es
    )
  end
$$;

comment on function public.get_attendance_trend(uuid, integer) is
  'Recent required events with turnout counts, including how many students were marked not required for each (subtract them from roster_size for the event rate). Directors only.';

revoke all on function public.get_attendance_trend(uuid, integer) from public, anon;
grant execute on function public.get_attendance_trend(uuid, integer) to authenticated, service_role;

-- The optional-turnout figure counts possible attendances; a student who was
-- not required at an optional event is not one of them.
create or replace function public.get_event_requirement_stats(p_ensemble uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_required_events  integer;
  v_optional_events  integer;
  v_excluded_events  integer;
  v_students         integer;
  v_measured         integer;
  v_required_avg     integer;
  v_optional_marks   integer;
  v_optional_attended integer;
  v_optional_turnout integer;
  v_not_required     integer;
begin
  if not public.can_view_analytics(p_ensemble) then
    return jsonb_build_object('ok', false, 'message', 'Only directors can view analytics.');
  end if;

  select count(*) filter (where e.attendance_requirement = 'required'),
         count(*) filter (where e.attendance_requirement = 'optional'),
         count(*) filter (where e.attendance_requirement = 'none')
    into v_required_events, v_optional_events, v_excluded_events
    from public.events e
   where e.ensemble_id = p_ensemble
     and e.archived = false
     and e.date < now();

  -- The measured roster: active, not a director. (Directors don't have records.)
  select count(*) into v_students
    from public.memberships m
   where m.ensemble_id = p_ensemble
     and m.active
     and not ('director' = any(m.roles));

  -- Not-required marks in this program, so the screens can say how many
  -- attendances were excused from the percentages by a staff decision.
  select count(*) into v_not_required
    from public.attendance_records ar
    join public.events e on e.id = ar.event_id
   where e.ensemble_id = p_ensemble
     and ar.status = 'not_required';

  -- The programme average only exists once there is at least one required event
  -- behind the roster. Until then it is null, not a misleading 0%.
  select count(*),
         round(avg(public.attendance_pct_for(p_ensemble, m.user_id)))
    into v_measured, v_required_avg
    from public.memberships m
   where m.ensemble_id = p_ensemble
     and m.active
     and not ('director' = any(m.roles))
     and exists (
       select 1
         from public.events e
        where e.ensemble_id = p_ensemble
          and e.archived = false
          and e.attendance_requirement = 'required'
          and e.date < now()
     );

  select count(*),
         count(*) filter (where ar.status in ('present', 'late'))
    into v_optional_marks, v_optional_attended
    from public.events e
    cross join lateral (
      select m.user_id
        from public.memberships m
       where m.ensemble_id = p_ensemble
         and m.active
         and not ('director' = any(m.roles))
         and not exists (
           select 1 from public.attendance_records arx
            where arx.event_id = e.id
              and arx.student_id = m.user_id
              and arx.status = 'not_required'
         )
    ) roster
    left join public.attendance_records ar
           on ar.event_id = e.id and ar.student_id = roster.user_id
   where e.ensemble_id = p_ensemble
     and e.archived = false
     and e.attendance_requirement = 'optional'
     and e.date < now();

  v_optional_turnout := case
    when coalesce(v_optional_marks, 0) = 0 then null
    else round(v_optional_attended::numeric / v_optional_marks * 100)
  end;

  return jsonb_build_object(
    'ok', true,
    'students', coalesce(v_students, 0),
    'measured_students', coalesce(v_measured, 0),
    'required_events', coalesce(v_required_events, 0),
    'required_average_pct', v_required_avg,
    'optional_events', coalesce(v_optional_events, 0),
    'optional_marks', coalesce(v_optional_marks, 0),
    'optional_attended', coalesce(v_optional_attended, 0),
    'optional_turnout_pct', v_optional_turnout,
    'excluded_events', coalesce(v_excluded_events, 0),
    'not_required_marks', coalesce(v_not_required, 0),
    'basis', 'Required: past, non-archived events marked Required. Present and late count as attended; an excused absence is left out of the total, as is a student marked not required for that event; a missing mark counts as a miss. Optional events are reported separately as turnout and never change the required rate. No-attendance events are excluded from both.'
  );
end
$$;

comment on function public.get_event_requirement_stats(uuid) is
  'Required-event attendance average plus optional-event turnout, the count of excluded events and of not-required marks, with the calculation basis in words. Directors only.';

revoke all on function public.get_event_requirement_stats(uuid) from public, anon;
grant execute on function public.get_event_requirement_stats(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. The report and the history accept the status
-- ---------------------------------------------------------------------------
-- Only the validation line changes; the row builder already returns whatever
-- status the record holds. Re-declared here so the accepted vocabulary is in
-- one place per function.
create or replace function public.attendance_report_rows(
  p_ensemble uuid,
  p_event uuid DEFAULT null,
  p_from timestamptz DEFAULT null,
  p_to timestamptz DEFAULT null,
  p_student uuid DEFAULT null,
  p_section uuid DEFAULT null,
  p_status text DEFAULT null,
  p_requirement text DEFAULT null,
  p_limit integer DEFAULT 5000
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
  v_rows  jsonb;
  v_total integer;
begin
  if v_me is null then
    return jsonb_build_object('ok', false, 'message', 'Sign in to export attendance.');
  end if;

  if not public.has_permission(p_ensemble, 'attendance.export_reports') then
    return jsonb_build_object('ok', false, 'message', 'You are not authorized to export attendance for this program.');
  end if;

  if p_status is not null
     and p_status not in ('present', 'late', 'excused', 'absent', 'not_required', 'not_recorded') then
    return jsonb_build_object('ok', false, 'message', 'Unknown attendance status.');
  end if;

  if p_requirement is not null
     and p_requirement not in ('required', 'optional', 'none') then
    return jsonb_build_object('ok', false, 'message', 'Unknown event requirement.');
  end if;

  v_limit := greatest(1, least(coalesce(p_limit, 5000), 10000));

  with roster as (
    select m.user_id,
           coalesce(nullif(p.display_name, ''), p.full_name) as student_name,
           m.section_id,
           coalesce(s.name, '') as section,
           s.sort_order
      from public.memberships m
      join public.profiles p on p.id = m.user_id
      left join public.sections s on s.id = m.section_id
     where m.ensemble_id = p_ensemble
       and m.active
       and not ('director' = any (m.roles))
  ),
  report as (
    select e.id                     as event_id,
           e.name                   as event_name,
           e.date                   as event_date,
           e.end_date               as event_end_date,
           e.all_day,
           e.event_type,
           e.attendance_requirement,
           r.user_id                as student_id,
           r.student_name,
           upper(substr(replace(r.user_id::text, '-', ''), 1, 8)) as student_ref,
           r.section_id,
           r.section,
           coalesce(ar.status, 'not_recorded') as status,
           ar.checked_in_at,
           coalesce(ar.is_late, false) as late,
           r.sort_order
      from public.events e
      join roster r on true
      left join public.attendance_records ar
             on ar.event_id = e.id and ar.student_id = r.user_id
     where e.ensemble_id = p_ensemble
       and e.archived = false
       and (p_event is not null or e.date <= now())
       and (p_event is null or e.id = p_event)
       and (p_from is null or e.date >= p_from)
       and (p_to is null or e.date < p_to)
       and (p_student is null or r.user_id = p_student)
       and (p_section is null or r.section_id = p_section)
       and (p_requirement is null or e.attendance_requirement = p_requirement)
       and (p_status is null or coalesce(ar.status, 'not_recorded') = p_status)
  ),
  page as (
    select rep.*,
           count(*) over () as total_rows
      from report rep
     order by rep.event_date desc, rep.sort_order, rep.student_name
     limit v_limit
  )
  select coalesce(jsonb_agg(to_jsonb(page) - 'total_rows' order by page.event_date desc, page.sort_order, page.student_name), '[]'::jsonb),
         coalesce(max(page.total_rows), 0)
    into v_rows, v_total
    from page;

  return jsonb_build_object(
    'ok', true,
    'rows', v_rows,
    'total', v_total,
    'returned', jsonb_array_length(v_rows),
    'truncated', v_total > jsonb_array_length(v_rows),
    'limit', v_limit
  );
end
$$;

comment on function public.attendance_report_rows(uuid, uuid, timestamptz, timestamptz, uuid, uuid, text, text, integer) is
  'Permission-checked attendance report rows for one program, one row per event and student, with "not_recorded" kept distinct from "absent" and a not-required mark reported as its own status. Filters are applied server-side.';

revoke all on function public.attendance_report_rows(uuid, uuid, timestamptz, timestamptz, uuid, uuid, text, text, integer) from public, anon;
grant execute on function public.attendance_report_rows(uuid, uuid, timestamptz, timestamptz, uuid, uuid, text, text, integer) to authenticated, service_role;

create or replace function public.list_attendance_history(
  p_ensemble uuid,
  p_event uuid DEFAULT null,
  p_student uuid DEFAULT null,
  p_from timestamptz DEFAULT null,
  p_to timestamptz DEFAULT null,
  p_old_status text DEFAULT null,
  p_new_status text DEFAULT null,
  p_actor uuid DEFAULT null,
  p_limit integer DEFAULT 100
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_me      uuid := public.current_profile_id();
  v_wide    boolean;
  v_scoped  boolean;
  v_limit   integer;
  v_entries jsonb;
begin
  if v_me is null then
    return jsonb_build_object('ok', false, 'message', 'Sign in to read attendance history.');
  end if;

  v_wide   := public.has_permission(p_ensemble, 'attendance.view_program');
  v_scoped := public.has_permission(p_ensemble, 'attendance.view_section');

  if not (v_wide or v_scoped) then
    return jsonb_build_object('ok', false, 'message', 'You do not have access to this program''s attendance history.');
  end if;

  if p_old_status is not null and p_old_status not in ('present', 'late', 'excused', 'absent', 'not_required', 'none') then
    return jsonb_build_object('ok', false, 'message', 'Unknown previous status.');
  end if;
  if p_new_status is not null and p_new_status not in ('present', 'late', 'excused', 'absent', 'not_required', 'none') then
    return jsonb_build_object('ok', false, 'message', 'Unknown new status.');
  end if;

  v_limit := greatest(1, least(coalesce(p_limit, 100), 500));

  select coalesce(jsonb_agg(row_to_json(x) order by x.created_at desc, x.id desc), '[]'::jsonb)
    into v_entries
    from (
      select a.id,
             a.created_at,
             a.action,
             a.old_status,
             a.new_status,
             a.old_late,
             a.new_late,
             a.source,
             a.reason,
             a.attendance_record_id,
             a.event_id,
             e.name  as event_name,
             e.date  as event_date,
             a.student_id,
             coalesce(nullif(sp.display_name, ''), sp.full_name) as student_name,
             coalesce(sec.name, '') as section,
             a.actor_id,
             coalesce(nullif(ap.display_name, ''), ap.full_name) as actor_name
        from public.attendance_audit a
        join public.events e   on e.id = a.event_id and e.ensemble_id = p_ensemble
        join public.profiles sp on sp.id = a.student_id
        left join public.memberships m
               on m.user_id = a.student_id and m.ensemble_id = a.ensemble_id
        left join public.sections sec on sec.id = m.section_id
        left join public.profiles ap  on ap.id = a.actor_id
       where a.ensemble_id = p_ensemble
         and (p_event is null or a.event_id = p_event)
         and (p_student is null or a.student_id = p_student)
         and (p_from is null or a.created_at >= p_from)
         and (p_to is null or a.created_at < p_to)
         and (p_actor is null or a.actor_id = p_actor)
         and (
           p_old_status is null
           or (p_old_status = 'none' and a.old_status is null)
           or (p_old_status <> 'none' and a.old_status = p_old_status)
         )
         and (
           p_new_status is null
           or (p_new_status = 'none' and a.new_status is null)
           or (p_new_status <> 'none' and a.new_status = p_new_status)
         )
         and (
           v_wide
           or public.is_section_leader_for(v_me, m.section_id)
         )
       order by a.created_at desc, a.id desc
       limit v_limit
    ) x;

  return jsonb_build_object('ok', true, 'entries', v_entries, 'limit', v_limit);
end
$$;

comment on function public.list_attendance_history(uuid, uuid, uuid, timestamptz, timestamptz, text, text, uuid, integer) is
  'Recent attendance changes in one program, including not-required marks. Program-wide readers see all; section-scoped readers see only their own section. Students have no path to another student''s history.';

revoke all on function public.list_attendance_history(uuid, uuid, uuid, timestamptz, timestamptz, text, text, uuid, integer) from public, anon;
grant execute on function public.list_attendance_history(uuid, uuid, uuid, timestamptz, timestamptz, text, text, uuid, integer) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. The make-up email must not chase a student who was not required
-- ---------------------------------------------------------------------------
create or replace function public.makeup_email_context(p_event uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_profile    uuid := public.current_profile_id();
  v_event      record;
  v_reason     text;
  v_can_send   boolean := false;
  v_roster     integer := 0;
  v_absent     integer := 0;
  v_not_req    integer := 0;
  v_recipients jsonb;
  v_unreachable jsonb;
begin
  select ev.id, ev.name, ev.date, ev.end_date, ev.all_day, ev.location, ev.archived,
         ev.ensemble_id, e.name as program_name, e.active as program_active
    into v_event
    from public.events ev
    join public.ensembles e on e.id = ev.ensemble_id
   where ev.id = p_event;

  if not found then
    return jsonb_build_object('ok', false, 'message', 'That event does not exist.');
  end if;

  if v_profile is null or not public.is_ensemble_staff(v_event.ensemble_id) then
    return jsonb_build_object(
      'ok', false,
      'message', 'Only this program''s staff can email students about an event.'
    );
  end if;

  -- The same checks the sender repeats, in the order the screen explains them.
  if v_event.archived then
    v_reason := 'This event is archived, so make-up emails are off.';
  elsif not v_event.program_active then
    v_reason := 'This program is archived, so make-up emails are off.';
  elsif v_event.end_date is null then
    v_reason := 'This event has no end time. Add one before make-up emails can be sent.';
  elsif v_event.end_date <= v_event.date then
    v_reason := 'This event''s end time is not after its start, so make-up emails stay off.';
  elsif now() < v_event.end_date then
    v_reason := 'Available after this event ends.';
  else
    v_can_send := true;
  end if;

  select count(*) into v_not_req
    from public.attendance_records ar
   where ar.event_id = p_event
     and ar.status = 'not_required';

  -- One derived set, read once: everyone expected at this event, whether they
  -- have a mark, and whether an address can actually reach them. A student with
  -- a not-required record is not expected, so they are not in this set at all.
  select count(*),
         count(*) filter (where y.absent),
         coalesce(
           jsonb_agg(
             jsonb_build_object(
               'user_id', y.user_id,
               'name',    y.name,
               'section', y.section,
               'email',   y.email,
               'status',  'absent'
             )
             order by y.name
           ) filter (where y.absent and y.reachable),
           '[]'::jsonb
         ),
         coalesce(
           jsonb_agg(
             jsonb_build_object(
               'user_id', y.user_id,
               'name',    y.name,
               'section', y.section,
               'reason',  y.reason
             )
             order by y.name
           ) filter (where y.absent and not y.reachable),
           '[]'::jsonb
         )
    into v_roster, v_absent, v_recipients, v_unreachable
    from (
      select m.user_id,
             coalesce(nullif(p.display_name, ''), nullif(p.full_name, ''), 'Student') as name,
             coalesce(s.name, '') as section,
             (case when u.id is null then '' else coalesce(u.email, '') end)::text as email,
             -- Absent = expected, and no record that resolves the event.
             not exists (
               select 1
                 from public.attendance_records ar
                where ar.event_id = p_event
                  and ar.student_id = m.user_id
                  and ar.status in ('present', 'late', 'excused')
             ) as absent,
             (u.id is not null
              and coalesce(u.email, '') <> ''
              and u.email_confirmed_at is not null) as reachable,
             case
               when u.id is null then 'no_sign_in'
               when coalesce(u.email, '') = '' then 'no_address'
               when u.email_confirmed_at is null then 'unconfirmed'
               else null
             end as reason
        from public.memberships m
        join public.profiles p on p.id = m.user_id
        left join public.sections s on s.id = m.section_id
        left join auth.users u on u.id::text = p.auth_user_id
       where m.ensemble_id = v_event.ensemble_id
         and m.active
         and not p.deactivated
         and not ('director' = any (m.roles))
         and not ('secretary' = any (m.roles))
         -- Not expected at this event: never a make-up recipient.
         and not exists (
           select 1
             from public.attendance_records ar2
            where ar2.event_id = p_event
              and ar2.student_id = m.user_id
              and ar2.status = 'not_required'
         )
    ) y;

  return jsonb_build_object(
    'ok',          true,
    'can_send',    v_can_send,
    'reason',      v_reason,
    'event', jsonb_build_object(
      'id',       v_event.id,
      'name',     v_event.name,
      'date',     v_event.date,
      'end_date', v_event.end_date,
      'all_day',  v_event.all_day,
      'location', v_event.location,
      'archived', v_event.archived
    ),
    'program_name',   v_event.program_name,
    'teacher_name',   coalesce(
                        (select coalesce(nullif(display_name, ''), nullif(full_name, ''), '')
                           from public.profiles where id = v_profile),
                        ''),
    'roster_size',    v_roster,
    'absent_count',   v_absent,
    'not_required_count', v_not_req,
    'recipients',     v_recipients,
    'unreachable',    v_unreachable
  );
end
$$;

comment on function public.makeup_email_context(uuid) is
  'For one event, staff only: whether make-up email is allowed right now and why not, the event/program/teacher names, the roster size, how many students were marked not required, and the absentees — those reachable by email in `recipients` (with the address) and those absent but unreachable in `unreachable`, each with the reason. "Absent" means expected at the event with no present/late/excused record; a not-required student is not expected.';

revoke all on function public.makeup_email_context(uuid) from public, anon;
grant execute on function public.makeup_email_context(uuid) to authenticated, service_role;

create or replace function public.begin_makeup_email_campaign(
  p_event        uuid,
  p_actor        uuid,
  p_operation    uuid,
  p_subject      text,
  p_instructions text,
  p_body_template text,
  p_recipients   uuid[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event       record;
  v_campaign    public.event_makeup_campaigns%rowtype;
  v_subject     text := btrim(coalesce(p_subject, ''));
  v_instructions text := coalesce(p_instructions, '');
  v_body        text := coalesce(p_body_template, '');
  v_recent      integer;
  v_eligible    integer;
  v_rows        jsonb;
begin
  if p_event is null or p_actor is null or p_operation is null then
    return jsonb_build_object('ok', false, 'message', 'The event, teacher and operation are required.');
  end if;
  if v_subject = '' then
    return jsonb_build_object('ok', false, 'message', 'Add a subject before sending.');
  end if;
  if length(v_subject) > 200 then
    return jsonb_build_object('ok', false, 'message', 'The subject must be 200 characters or fewer.');
  end if;
  if length(v_instructions) > 4000 then
    return jsonb_build_object('ok', false, 'message', 'The make-up instructions must be 4,000 characters or fewer.');
  end if;
  if length(v_body) > 8000 then
    return jsonb_build_object('ok', false, 'message', 'The message must be 8,000 characters or fewer.');
  end if;
  if v_body = '' then
    return jsonb_build_object('ok', false, 'message', 'Add a message before sending.');
  end if;

  select ev.id, ev.name, ev.date, ev.end_date, ev.archived,
         ev.ensemble_id, e.name as program_name, e.active as program_active
    into v_event
    from public.events ev
    join public.ensembles e on e.id = ev.ensemble_id
   where ev.id = p_event;

  if not found then
    return jsonb_build_object('ok', false, 'message', 'That event does not exist.');
  end if;

  if not public.has_permission_for(p_actor, v_event.ensemble_id, 'attendance.mark_present') then
    return jsonb_build_object(
      'ok', false,
      'message', 'You do not have permission to email students in this program.'
    );
  end if;

  if v_event.archived then
    return jsonb_build_object('ok', false, 'message', 'This event is archived, so make-up emails are off.');
  end if;
  if not v_event.program_active then
    return jsonb_build_object('ok', false, 'message', 'This program is archived, so make-up emails are off.');
  end if;
  if v_event.end_date is null or v_event.end_date <= v_event.date then
    return jsonb_build_object('ok', false, 'message', 'This event has no valid end time.');
  end if;
  if now() < v_event.end_date then
    return jsonb_build_object('ok', false, 'message', 'Available after this event ends.');
  end if;

  -- One operation id, one campaign. A repeated request resumes it instead of
  -- creating a second send, and accepted recipients are never selected again.
  select * into v_campaign
    from public.event_makeup_campaigns c
   where c.created_by = p_actor
     and c.client_operation_id = p_operation;

  if v_campaign.id is not null and v_campaign.event_id <> p_event then
    return jsonb_build_object(
      'ok', false,
      'message', 'That send operation belongs to a different event. Reload and try again.'
    );
  end if;

  if v_campaign.id is null then
    select count(*) into v_recent
      from public.event_makeup_campaigns c
     where c.created_by = p_actor
       and c.created_at > now() - interval '10 minutes';
    if v_recent >= 10 then
      return jsonb_build_object(
        'ok', false,
        'message', 'Too many email runs in a short time. Wait a few minutes and try again.'
      );
    end if;

    insert into public.event_makeup_campaigns
      (event_id, created_by, client_operation_id, subject, instructions, body_template, event_start, event_end)
    values
      (p_event, p_actor, p_operation, v_subject, v_instructions, v_body, v_event.date, v_event.end_date)
    returning * into v_campaign;
  end if;

  -- The eligible set: expected at the event, absent, and reachable by email.
  -- Expected − present/late/excused = absent, as the context derives it, and a
  -- not-required student is not expected. The browser can narrow this with
  -- p_recipients, never widen it.
  select count(*) into v_eligible
    from public.memberships m
    join public.profiles p on p.id = m.user_id
    join auth.users u      on u.id::text = p.auth_user_id
   where m.ensemble_id = v_event.ensemble_id
     and m.active
     and not p.deactivated
     and coalesce(u.email, '') <> ''
     and u.email_confirmed_at is not null
     and not ('director' = any (m.roles))
     and not ('secretary' = any (m.roles))
     and not exists (
       select 1
         from public.attendance_records ar
        where ar.event_id = p_event
          and ar.student_id = m.user_id
          and ar.status in ('present', 'late', 'excused', 'not_required')
     )
     and (p_recipients is null or m.user_id = any (p_recipients));

  if v_eligible > 500 then
    return jsonb_build_object(
      'ok', false,
      'message', 'This event has more than 500 eligible recipients. Send in smaller groups.'
    );
  end if;

  insert into public.event_makeup_deliveries (campaign_id, user_id)
  select v_campaign.id, m.user_id
    from public.memberships m
    join public.profiles p on p.id = m.user_id
    join auth.users u      on u.id::text = p.auth_user_id
   where m.ensemble_id = v_event.ensemble_id
     and m.active
     and not p.deactivated
     and coalesce(u.email, '') <> ''
     and u.email_confirmed_at is not null
     and not ('director' = any (m.roles))
     and not ('secretary' = any (m.roles))
     and not exists (
       select 1
         from public.attendance_records ar
        where ar.event_id = p_event
          and ar.student_id = m.user_id
          and ar.status in ('present', 'late', 'excused', 'not_required')
     )
     and (p_recipients is null or m.user_id = any (p_recipients))
  on conflict (campaign_id, user_id) do nothing;

  -- Return only work still to do: an accepted recipient is never re-sent by a
  -- retry of this operation. Attendance is read again here, so a correction
  -- made between opening the composer and sending excludes that student.
  select coalesce(
           jsonb_agg(
             jsonb_build_object(
               'delivery_id', d.id,
               'user_id',     d.user_id,
               'name',        coalesce(nullif(p.display_name, ''), nullif(p.full_name, ''), 'Student'),
               'email',       u.email,
               'section',     coalesce(s.name, ''),
               'status',      d.status,
               'attempts',    d.attempts
             )
             order by coalesce(nullif(p.display_name, ''), p.full_name)
           ),
           '[]'::jsonb
         )
    into v_rows
    from public.event_makeup_deliveries d
    join public.profiles p on p.id = d.user_id
    join auth.users u      on u.id::text = p.auth_user_id
    left join public.memberships m on m.user_id = d.user_id
                                  and m.ensemble_id = v_event.ensemble_id
    left join public.sections s on s.id = m.section_id
   where d.campaign_id = v_campaign.id
     and d.status <> 'accepted'
     and (p_recipients is null or d.user_id = any (p_recipients));

  return jsonb_build_object(
    'ok',          true,
    'campaign_id', v_campaign.id,
    'event_id',    v_event.id,
    'event_name',  v_event.name,
    'event_start', v_event.date,
    'event_end',   v_event.end_date,
    'event_archived', v_event.archived,
    'program_name', v_event.program_name,
    'teacher_name', coalesce(
                      (select coalesce(nullif(display_name, ''), nullif(full_name, ''), '')
                         from public.profiles where id = p_actor),
                      ''),
    'recipients',  v_rows
  );
end
$$;

comment on function public.begin_makeup_email_campaign(uuid, uuid, uuid, text, text, text, uuid[]) is
  'Starts or resumes one make-up email operation for a teacher. Re-checks staff authority, the event end time, archived state and the frozen recipient set — an expected student with no present/late/excused/not-required record, reachable by email — and returns only recipients not yet accepted. Service-role only, called after the Edge Function verifies the JWT.';

revoke all on function public.begin_makeup_email_campaign(uuid, uuid, uuid, text, text, text, uuid[]) from public, anon, authenticated;
grant execute on function public.begin_makeup_email_campaign(uuid, uuid, uuid, text, text, text, uuid[]) to service_role;

-- ---------------------------------------------------------------------------
-- 7. Verification — fixtures roll back, nothing persists
-- ---------------------------------------------------------------------------
do $$
declare
  v_ens    uuid := '9e000000-0000-4000-8000-0000000000a1';
  v_sec_a  uuid := '9e000000-0000-4000-8000-0000000000c1';
  v_sec_b  uuid := '9e000000-0000-4000-8000-0000000000c2';
  v_dir    uuid := '9e000000-0000-4000-8000-000000000001';
  v_lead   uuid := '9e000000-0000-4000-8000-000000000002';
  v_stu_a  uuid := '9e000000-0000-4000-8000-000000000003';
  v_stu_b  uuid := '9e000000-0000-4000-8000-000000000004';
  v_ev1    uuid := '9e000000-0000-4000-8000-000000000101';
  v_ev2    uuid := '9e000000-0000-4000-8000-000000000102';
  v        jsonb;
  v_pct    jsonb;
  v_ctx    jsonb;
  v_head_e integer;
  v_head_m integer;
  v_head_a integer;
  v_head_x integer;
  v_done   boolean := false;
begin
  select count(*) into v_head_e from public.ensembles;
  select count(*) into v_head_m from public.memberships;
  select count(*) into v_head_a from public.attendance_records;
  select count(*) into v_head_x from public.attendance_audit;

  begin
    insert into public.ensembles (id, slug, name, active)
    values (v_ens, 'nr-check', 'NR Check', true);

    insert into public.sections (id, ensemble_id, name, sort_order) values
      (v_sec_a, v_ens, 'NR Section A', 1),
      (v_sec_b, v_ens, 'NR Section B', 2);

    insert into public.profiles (id, auth_user_id, full_name, display_name) values
      (v_dir,   'nr-dir',   'NR Director', 'NR Director'),
      (v_lead,  'nr-lead',  'NR Leader',   'NR Leader'),
      (v_stu_a, 'nr-stu-a', 'NR Student A','NR Student A'),
      (v_stu_b, 'nr-stu-b', 'NR Student B','NR Student B');

    insert into public.memberships (user_id, ensemble_id, section_id, roles, active) values
      (v_dir,   v_ens, null,    '{director}',               true),
      (v_lead,  v_ens, v_sec_a, '{student,section_leader}', true),
      (v_stu_a, v_ens, v_sec_a, '{student}',                true),
      (v_stu_b, v_ens, v_sec_b, '{student}',                true);

    insert into public.events
      (id, ensemble_id, name, type, event_type, date, end_date,
       checkin_mode, attendance_requirement, late_minutes, archived)
    values
      (v_ev1, v_ens, 'NR Required Past', 'Rehearsal', 'rehearsal',
       now() - interval '2 days', now() - interval '2 days' + interval '2 hours',
       'toggle', 'required', 10, false),
      (v_ev2, v_ens, 'NR Required Second', 'Rehearsal', 'rehearsal',
       now() - interval '1 day', now() - interval '1 day' + interval '2 hours',
       'toggle', 'required', 10, false);

    -- The section leader marks one student in their own section not required.
    perform set_config('request.jwt.claims',
      jsonb_build_object('sub', 'nr-lead', 'role', 'authenticated')::text, true);
    set role authenticated;

    v := public.override_attendance(v_ev1, v_stu_a, 'not_required');
    if coalesce(v ->> 'ok', 'false') <> 'true' then
      raise exception 'FAIL: a section leader could not mark their own section not required: %', v ->> 'message';
    end if;

    -- Another section is still refused.
    v := public.override_attendance(v_ev1, v_stu_b, 'not_required');
    if coalesce(v ->> 'ok', 'false') <> 'false' then
      raise exception 'FAIL: a section leader marked another section not required';
    end if;

    reset role;

    -- The stored row: not attended, no arrival time, no excuse text.
    if not exists (
      select 1 from public.attendance_records
       where event_id = v_ev1 and student_id = v_stu_a
         and status = 'not_required' and attended = false
         and checked_in_at is null and is_late = false
    ) then
      raise exception 'FAIL: the not-required row is not stored as expected';
    end if;

    -- The change is in the history, with the status spelled out.
    if not exists (
      select 1 from public.attendance_audit
       where event_id = v_ev1 and student_id = v_stu_a
         and new_status = 'not_required' and source = 'manual'
    ) then
      raise exception 'FAIL: the not-required mark is missing from attendance_audit';
    end if;

    -- The director marks the same student present at the second event, so the
    -- percentage has one attendance and one event the student was not required
    -- at: 100%, not 50%.
    perform set_config('request.jwt.claims',
      jsonb_build_object('sub', 'nr-dir', 'role', 'authenticated')::text, true);
    set role authenticated;

    v := public.override_attendance(v_ev2, v_stu_a, 'present');
    if coalesce(v ->> 'ok', 'false') <> 'true' then
      raise exception 'FAIL: a director could not mark present: %', v ->> 'message';
    end if;

    -- Read through the director-facing RPC: attendance_pct_for() itself is
    -- internal and is not executable by a signed-in role.
    v_pct := public.get_student_attendance_pct(v_stu_a, v_ens);
    if coalesce((v_pct ->> 'ok')::boolean, false) is not true
       or (v_pct ->> 'percentage')::numeric <> 100 then
      raise exception 'FAIL: a not-required event stayed in the percentage denominator (%)', v_pct;
    end if;

    v_pct := public.get_student_attendance_pct(v_stu_b, v_ens);
    if coalesce((v_pct ->> 'ok')::boolean, false) is not true
       or (v_pct ->> 'percentage')::numeric <> 0 then
      raise exception 'FAIL: a student with no record at either event is not 0%% (%)', v_pct;
    end if;

    -- The event summary names the mark and the "not recorded" count is not
    -- inflated by it.
    v := public.get_event_attendance_summary(v_ev1);
    if (v ->> 'not_required')::int <> 1 then
      raise exception 'FAIL: the event summary does not count the not-required mark';
    end if;
    -- The roster here is the section leader and the two students, so "not
    -- recorded" is the leader and the student with no mark — the not-required
    -- row itself has a record and must not be counted.
    if (v ->> 'unrecorded')::int <> 2 then
      raise exception 'FAIL: a not-required student was counted as not recorded (%)', v;
    end if;

    -- Not chased by the make-up email.
    v_ctx := public.makeup_email_context(v_ev1);
    if coalesce(v_ctx ->> 'ok', 'false') <> 'true' then
      raise exception 'FAIL: makeup_email_context() refused the director: %', v_ctx ->> 'message';
    end if;
    if v_ctx -> 'recipients' @> jsonb_build_array(jsonb_build_object('user_id', v_stu_a)) then
      raise exception 'FAIL: a not-required student is a make-up email recipient';
    end if;
    if v_ctx -> 'unreachable' @> jsonb_build_array(jsonb_build_object('user_id', v_stu_a)) then
      raise exception 'FAIL: a not-required student is listed as an unreachable absentee';
    end if;
    if (v_ctx ->> 'not_required_count')::int <> 1 then
      raise exception 'FAIL: makeup_email_context() does not report the not-required count';
    end if;

    -- The report and the history accept it as a filter value.
    v := public.attendance_report_rows(v_ens, v_ev1, null, null, null, null, 'not_required');
    if coalesce(v ->> 'ok', 'false') <> 'true' or (v ->> 'total')::int < 1 then
      raise exception 'FAIL: the report cannot filter on not_required';
    end if;

    v := public.list_attendance_history(v_ens, v_ev1, null, null, null, null, 'not_required');
    if coalesce(v ->> 'ok', 'false') <> 'true' or jsonb_array_length(v -> 'entries') < 1 then
      raise exception 'FAIL: the history cannot filter on not_required';
    end if;

    -- Removing it is the schema's clear: the row goes, the student returns to
    -- "Not recorded".
    v := public.override_attendance(v_ev1, v_stu_a, 'absent');
    if coalesce(v ->> 'ok', 'false') <> 'true' then
      raise exception 'FAIL: the not-required mark could not be removed: %', v ->> 'message';
    end if;
    if exists (
      select 1 from public.attendance_records
       where event_id = v_ev1 and student_id = v_stu_a
    ) then
      raise exception 'FAIL: removing the not-required mark left a record';
    end if;

    reset role;

    v_done := true;
    raise exception 'ROLLBACK_NOT_REQUIRED_CHECK';
  exception
    when others then
      reset role;
      if sqlerrm <> 'ROLLBACK_NOT_REQUIRED_CHECK' then
        raise;
      end if;
  end;

  if not v_done then
    raise exception 'FAIL: the not-required check did not reach its end';
  end if;

  if (select count(*) from public.ensembles) <> v_head_e
     or (select count(*) from public.memberships) <> v_head_m
     or (select count(*) from public.attendance_records) <> v_head_a
     or (select count(*) from public.attendance_audit) <> v_head_x then
    raise exception 'FAIL: verification left fixture rows behind';
  end if;

  if not exists (
    select 1 from pg_constraint
     where conname = 'attendance_records_status_values'
       and conrelid = 'public.attendance_records'::regclass
  ) then
    raise exception 'FAIL: attendance_records_status_values is missing';
  end if;
  if exists (
    select 1 from pg_constraint
     where conrelid = 'public.attendance_records'::regclass
       and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%''excused''%'
       and pg_get_constraintdef(oid) not ilike '%not_required%'
  ) then
    raise exception 'FAIL: a status constraint still forbids not_required';
  end if;
  if has_function_privilege('anon', 'public.override_attendance(uuid, uuid, text, text, text)', 'EXECUTE') then
    raise exception 'FAIL: anon can execute override_attendance()';
  end if;

  raise notice 'not-required status OK: stored per student and event, out of the percentage and the make-up email, removable, fixtures rolled back';
end
$$;
