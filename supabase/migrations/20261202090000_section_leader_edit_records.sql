-- ============================================================================
-- RHS Music Platform — section leaders may correct their own section
-- ============================================================================
-- Purpose (owner request, 2026-12-02)
--   A section leader can mark and unmark anyone in the section they lead.
--   Marking already worked through `attendance.mark_section`, and "unmark" is
--   the Absent choice, which deletes the row through `override_attendance()`.
--   The `section_leader` role did not carry `attendance.edit_records` — the
--   capability that names correcting an existing record — so the role's own
--   capability list said it could not do what the write path already allowed.
--   This grants that capability.
--
--   It does not widen writes by itself. Every attendance write goes through
--   `override_attendance()`, whose `can_mark_attendance_for()` rule still limits
--   a section-scoped marker to the section on their active membership; a
--   section leader gains no program-wide reach. Directors and secretaries
--   already hold this capability.
--
-- Rollback
--   delete from public.role_permissions rp
--    using public.roles r
--    where rp.role_id = r.id
--      and r.key = 'section_leader'
--      and rp.permission = 'attendance.edit_records';
--
-- Idempotent — safe to re-run.
-- ============================================================================

insert into public.role_permissions (role_id, permission)
select r.id, 'attendance.edit_records'
  from public.roles r
 where r.key = 'section_leader'
   and r.is_system
on conflict (role_id, permission) do nothing;

-- ---------------------------------------------------------------------------
-- Verification — no fixtures, so there is nothing to roll back
-- ---------------------------------------------------------------------------
do $$
declare
  v_role  uuid;
  v_count integer;
begin
  select id into v_role
    from public.roles
   where key = 'section_leader'
     and is_system;

  if v_role is null then
    raise exception 'FAIL: the section_leader system role is missing';
  end if;

  select count(*) into v_count
    from public.role_permissions
   where role_id = v_role
     and permission = 'attendance.edit_records';

  if v_count <> 1 then
    raise exception 'FAIL: section_leader does not hold attendance.edit_records';
  end if;

  -- The grant must not be mistaken for program-wide marking. A section leader
  -- still marks through mark_section and is refused outside their section.
  if exists (
    select 1
      from public.role_permissions
     where role_id = v_role
       and permission = 'attendance.mark_present'
  ) then
    raise exception 'FAIL: section_leader gained program-wide marking';
  end if;

  raise notice 'section leader edit grant OK: attendance.edit_records present, no program-wide marking';
end
$$;
