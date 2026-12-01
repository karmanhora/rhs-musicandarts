-- ============================================================================
-- RHS Music Platform — section-scoped attendance
-- ============================================================================
-- Purpose (owner request, 2026-12-01)
--   A section leader marks attendance for their own section and nothing else.
--   A Saxophones section leader in RHS Marching Band must not be able to mark
--   the Drum Majors, the Drumline or High Brass.
--
-- What this changes
--   1. `can_mark_attendance_for(event, student)` — one SECURITY DEFINER helper
--      that answers "may the caller mark this student at this event?":
--        * a program-wide marker (director, secretary, or a custom role carrying
--          attendance.mark_present) may mark anyone in the program;
--        * a section-scoped marker (section_leader, or a custom role carrying
--          attendance.mark_section) may mark only a student whose section is
--          non-null and is their *own* section — the same section row, in the
--          same program. No section, or another section, means no.
--      Writing the rule once means the RPC, the bulk path and the interface
--      cannot drift apart.
--   2. `override_attendance(...)` uses that helper instead of repeating the
--      rule inline, and refuses with a message that states it. Signature, the
--      absorb-absent behaviour and the staff-note handling are unchanged.
--   3. `set_member_section(...)` stops a section-scoped member from moving
--      *themselves* into another section. Without that, a section leader could
--      widen their own scope in one call and then mark the section they had just
--      joined. A director (anyone holding attendance.mark_present) still moves
--      anyone, and a director moving a section leader is unaffected.
--
-- Unchanged: directors and secretaries keep program-wide marking; `absent` still
-- deletes the row; reads were already section-scoped by `can_read_attendance()`.
--
-- Rollback
--   drop function if exists public.can_mark_attendance_for(uuid, uuid);
--   then re-apply the `override_attendance` and `set_member_section` definitions
--   from 029_roles_and_permissions.sql and 016_ensemble_rpcs.sql respectively
--   (both are `create or replace`, so nothing else has to change).
--
-- Idempotent — safe to re-run.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. The rule, in one place
-- ---------------------------------------------------------------------------
create or replace function public.can_mark_attendance_for(p_event uuid, p_student uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.events e
      join public.memberships target
        on target.user_id = p_student
       and target.ensemble_id = e.ensemble_id
     where e.id = p_event
       and (
         -- Program-wide markers: director, secretary, or a custom role that was
         -- deliberately granted attendance.mark_present.
         public.has_permission(e.ensemble_id, 'attendance.mark_present')
         -- Section-scoped markers: the student must be in a section, and it
         -- must be the caller's own section (`is_section_leader_for` also
         -- requires an active membership and the section_leader role).
         or (
           public.has_permission(e.ensemble_id, 'attendance.mark_section')
           and target.section_id is not null
           and public.is_section_leader_for(public.current_profile_id(), target.section_id)
         )
       )
  )
$$;

comment on function public.can_mark_attendance_for(uuid, uuid) is
  'True when the caller may record this student''s attendance at this event: program-wide markers mark anyone in the program, section-scoped markers only their own section.';

revoke all on function public.can_mark_attendance_for(uuid, uuid) from public, anon;
grant execute on function public.can_mark_attendance_for(uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. override_attendance — same body as 029, scoped through the helper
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

  if p_status not in ('present', 'absent', 'excused', 'late') then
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
      p_excuse_reason,
      p_status = 'late',
      v_uid
    )
    on conflict (event_id, student_id)
    do update set
      attended = excluded.attended,
      checked_in_at = case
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
  'Marks one student. Program-wide markers may mark anyone in the program; a section leader may mark only their own section (see can_mark_attendance_for()).';

-- ---------------------------------------------------------------------------
-- 3. set_member_section — a section leader cannot widen their own scope
-- ---------------------------------------------------------------------------
create or replace function public.set_member_section(p_ensemble uuid, p_member_id uuid, p_section_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor   uuid := public.current_profile_id();
  v_current uuid;
begin
  if v_actor is null then
    return jsonb_build_object('ok', false, 'message', 'Not signed in.');
  end if;
  if not (public.can_manage_ensemble(p_ensemble) or p_member_id = v_actor) then
    return jsonb_build_object('ok', false, 'message', 'Only directors can change another member''s section.');
  end if;
  if not exists (
    select 1 from public.memberships
     where user_id = p_member_id and ensemble_id = p_ensemble
  ) then
    return jsonb_build_object('ok', false, 'message', 'That member is not on the roster.');
  end if;
  if p_section_id is not null and not exists (
    select 1 from public.sections
     where id = p_section_id and ensemble_id = p_ensemble
  ) then
    return jsonb_build_object('ok', false, 'message', 'That section belongs to a different program.');
  end if;
  if p_member_id <> v_actor
     and public.is_director_anywhere(p_member_id)
     and not public.is_program_admin() then
    return jsonb_build_object('ok', false, 'message', 'Directors cannot change another director''s section.');
  end if;

  -- Moving yourself is how a student corrects their own section. For someone
  -- whose marking authority *is* their section, that would also widen the scope
  -- they may mark, so it is a director's decision instead. A director editing
  -- their own section still works: they hold attendance.mark_present.
  if p_member_id = v_actor
     and not public.has_permission(p_ensemble, 'attendance.mark_present')
     and public.has_permission(p_ensemble, 'attendance.mark_section') then
    select m.section_id into v_current
      from public.memberships m
     where m.user_id = p_member_id
       and m.ensemble_id = p_ensemble;

    if p_section_id is distinct from v_current then
      return jsonb_build_object(
        'ok', false,
        'message', 'A section leader cannot move themselves to another section — ask a director.'
      );
    end if;
  end if;

  update public.memberships
     set section_id = p_section_id
   where user_id = p_member_id
     and ensemble_id = p_ensemble;

  return jsonb_build_object('ok', true, 'message', 'Section updated.');
end
$$;

comment on function public.set_member_section(uuid, uuid, uuid) is
  'Moves a member to a section. Directors (or anyone with attendance.mark_present) move anyone; a member may move themselves unless their marking authority is section-scoped.';

-- Grants are unchanged by `create or replace`; state them so a re-run of the
-- revocation sweep in 016/029 cannot silently widen the surface.
revoke all on function public.override_attendance(uuid, uuid, text, text, text) from public, anon;
revoke all on function public.set_member_section(uuid, uuid, uuid)                from public, anon;
grant execute on function public.override_attendance(uuid, uuid, text, text, text) to authenticated, service_role;
grant execute on function public.set_member_section(uuid, uuid, uuid)              to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Verification — fixtures roll back, nothing persists
-- ---------------------------------------------------------------------------
do $$
declare
  v_ens    uuid := '9c000000-0000-4000-8000-0000000000a1';
  v_sax    uuid := '9c000000-0000-4000-8000-0000000000c1';
  v_dm     uuid := '9c000000-0000-4000-8000-0000000000c2';
  v_dir    uuid := '9c000000-0000-4000-8000-000000000001';
  v_lead   uuid := '9c000000-0000-4000-8000-000000000002';
  v_saxstu uuid := '9c000000-0000-4000-8000-000000000003';
  v_dmstu  uuid := '9c000000-0000-4000-8000-000000000004';
  v_none   uuid := '9c000000-0000-4000-8000-000000000005';
  v_event  uuid := '9c000000-0000-4000-8000-000000000101';
  v        jsonb;
  v_head_e integer;
  v_head_m integer;
  v_head_a integer;
  v_done   boolean := false;
begin
  select count(*) into v_head_e from public.ensembles;
  select count(*) into v_head_m from public.memberships;
  select count(*) into v_head_a from public.attendance_records;

  begin
    insert into public.ensembles (id, slug, name, active)
    values (v_ens, 'sl-scope-check', 'SL Scope Check', true);

    insert into public.sections (id, ensemble_id, name, sort_order) values
      (v_sax, v_ens, 'Saxophones', 1),
      (v_dm,  v_ens, 'Drum Major', 2);

    insert into public.profiles (id, auth_user_id, full_name, display_name) values
      (v_dir,    'sl-scope-dir',   'SL Director',     'SL Director'),
      (v_lead,   'sl-scope-lead',  'SL Leader',       'SL Leader'),
      (v_saxstu, 'sl-scope-sax',   'SL Sax Student',  'SL Sax Student'),
      (v_dmstu,  'sl-scope-dm',    'SL DM Student',   'SL DM Student'),
      (v_none,   'sl-scope-none',  'SL No Section',   'SL No Section');

    insert into public.memberships (user_id, ensemble_id, section_id, roles, active) values
      (v_dir,    v_ens, null,   '{director}',                 true),
      (v_lead,   v_ens, v_sax,  '{student,section_leader}',   true),
      (v_saxstu, v_ens, v_sax,  '{student}',                  true),
      (v_dmstu,  v_ens, v_dm,   '{student}',                  true),
      (v_none,   v_ens, null,   '{student}',                  true);

    insert into public.events
      (id, ensemble_id, name, type, event_type, date, end_date,
       checkin_mode, attendance_requirement, late_minutes, archived)
    values
      (v_event, v_ens, 'SL Scope Rehearsal', 'Rehearsal', 'rehearsal',
       now() - interval '1 hour', null, 'toggle', 'required', 10, false);

    -- The section leader, signed in.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'sl-scope-lead', 'role', 'authenticated')::text, true);
    set role authenticated;

    -- A: own section is markable.
    v := public.override_attendance(v_event, v_saxstu, 'present');
    if coalesce(v ->> 'ok', 'false') <> 'true' then
      raise exception 'FAIL: a section leader could not mark their own section: %', v ->> 'message';
    end if;

    -- B: another section is refused, and nothing is written for that student.
    v := public.override_attendance(v_event, v_dmstu, 'present');
    if coalesce(v ->> 'ok', 'false') <> 'false' then
      raise exception 'FAIL: a section leader marked another section';
    end if;
    if exists (select 1 from public.attendance_records where event_id = v_event and student_id = v_dmstu) then
      raise exception 'FAIL: a refused cross-section mark left a record';
    end if;

    -- C: a student with no section is refused too (no section = no scope).
    v := public.override_attendance(v_event, v_none, 'present');
    if coalesce(v ->> 'ok', 'false') <> 'false' then
      raise exception 'FAIL: a section leader marked a student with no section';
    end if;

    -- D: the helper agrees with the RPC.
    if public.can_mark_attendance_for(v_event, v_dmstu) then
      raise exception 'FAIL: can_mark_attendance_for() allowed another section';
    end if;
    if not public.can_mark_attendance_for(v_event, v_saxstu) then
      raise exception 'FAIL: can_mark_attendance_for() refused the own section';
    end if;

    -- E: the leader cannot move themselves out of their section.
    v := public.set_member_section(v_ens, v_lead, v_dm);
    if coalesce(v ->> 'ok', 'false') <> 'false' then
      raise exception 'FAIL: a section leader moved themselves to another section';
    end if;

    reset role;

    -- The director, signed in: same target, now allowed.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'sl-scope-dir', 'role', 'authenticated')::text, true);
    set role authenticated;

    v := public.override_attendance(v_event, v_dmstu, 'present');
    if coalesce(v ->> 'ok', 'false') <> 'true' then
      raise exception 'FAIL: a director could not mark another section: %', v ->> 'message';
    end if;

    v := public.set_member_section(v_ens, v_lead, v_dm);
    if coalesce(v ->> 'ok', 'false') <> 'true' then
      raise exception 'FAIL: a director could not move the section leader: %', v ->> 'message';
    end if;

    reset role;

    -- F: once the director moves the leader, the leader's scope follows the
    -- membership — the rule is the section, never the person's old one.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'sl-scope-lead', 'role', 'authenticated')::text, true);
    set role authenticated;

    v := public.override_attendance(v_event, v_dmstu, 'present');
    if coalesce(v ->> 'ok', 'false') <> 'true' then
      raise exception 'FAIL: a moved section leader could not mark their new section: %', v ->> 'message';
    end if;
    v := public.override_attendance(v_event, v_saxstu, 'present');
    if coalesce(v ->> 'ok', 'false') <> 'false' then
      raise exception 'FAIL: a moved section leader could still mark the old section';
    end if;

    reset role;

    v_done := true;
    raise exception 'ROLLBACK_SECTION_SCOPE_CHECK';
  exception
    when others then
      reset role;
      if sqlerrm <> 'ROLLBACK_SECTION_SCOPE_CHECK' then
        raise;
      end if;
  end;

  if not v_done then
    raise exception 'FAIL: the section-scope check did not reach its end';
  end if;

  if (select count(*) from public.ensembles) <> v_head_e then
    raise exception 'FAIL: verification left a program behind';
  end if;
  if (select count(*) from public.memberships) <> v_head_m then
    raise exception 'FAIL: verification left a membership behind';
  end if;
  if (select count(*) from public.attendance_records) <> v_head_a then
    raise exception 'FAIL: verification left an attendance row behind';
  end if;
  if to_regprocedure('public.can_mark_attendance_for(uuid, uuid)') is null then
    raise exception 'FAIL: can_mark_attendance_for() is missing';
  end if;
  if has_function_privilege('anon', 'public.can_mark_attendance_for(uuid, uuid)', 'EXECUTE') then
    raise exception 'FAIL: anon can execute can_mark_attendance_for()';
  end if;

  raise notice 'section scope OK: a section leader marks only their own section, directors mark everyone, fixtures rolled back';
end
$$;
