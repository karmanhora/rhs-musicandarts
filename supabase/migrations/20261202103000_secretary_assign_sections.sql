-- ============================================================================
-- RHS Music Platform — secretaries may place people in sections
-- ============================================================================
-- Purpose (owner request, 2026-12-02)
--   A secretary does the day-to-day roster work, but `set_member_section()` was
--   gated on `can_manage_ensemble()`, which is `program.manage_settings` — the
--   director level. Giving a secretary that capability would also hand over the
--   join code, program settings and archiving, which is not what "put people
--   into sections" means.
--
--   This adds one narrow, delegable capability, `roster.assign_sections`, and
--   uses it in `set_member_section()`. It grants only moving a member between
--   this program's existing sections (or out to "No section"). Adding, renaming
--   and removing sections, removing members and the join code stay gated on
--   `can_manage_ensemble()`. Directors and secretaries get the new capability;
--   a section leader still cannot move anyone but themselves.
--
-- Rollback
--   create or replace the `set_member_section` definition from
--   20261201040000_section_scoped_attendance.sql (which removes the new gate),
--   then:
--   delete from public.role_permissions
--    where permission = 'roster.assign_sections';
--   delete from public.permissions
--    where code = 'roster.assign_sections';
--
-- Idempotent — safe to re-run.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. The capability
-- ---------------------------------------------------------------------------
insert into public.permissions
  (code, category, label, description, scope, delegable, sort_order)
values
  ('roster.assign_sections', 'roster', 'Assign sections',
   'Move members into and out of the program''s sections.',
   'program', true, 21)
on conflict (code) do update
  set category    = excluded.category,
      label       = excluded.label,
      description = excluded.description,
      scope       = excluded.scope,
      delegable   = excluded.delegable,
      sort_order  = excluded.sort_order;

-- Directors already run the roster; secretaries now share this one piece.
insert into public.role_permissions (role_id, permission)
select r.id, 'roster.assign_sections'
  from public.roles r
 where r.is_system
   and r.key in ('director', 'secretary')
on conflict (role_id, permission) do nothing;

-- ---------------------------------------------------------------------------
-- 2. set_member_section — assignment is its own capability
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
  if not (
    public.can_manage_ensemble(p_ensemble)
    or public.has_permission(p_ensemble, 'roster.assign_sections')
    or p_member_id = v_actor
  ) then
    return jsonb_build_object(
      'ok', false,
      'message', 'Only staff with permission to assign sections can change another member''s section.'
    );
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
  -- they may mark, so it is a director's decision instead. A director or
  -- secretary holds attendance.mark_present and is unaffected.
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
  'Moves a member to a section: directors (can_manage_ensemble), holders of roster.assign_sections, or the member moving themselves. A section leader still cannot move themselves to another section.';

revoke all on function public.set_member_section(uuid, uuid, uuid) from public, anon;
grant execute on function public.set_member_section(uuid, uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. The memberships guard must recognise the same narrow move
-- ---------------------------------------------------------------------------
-- `set_member_section` updates `memberships`; the guard trigger (015, replaced
-- in 20261027120000) still only admitted directors. Allow a section-only change
-- for a holder of roster.assign_sections. Roles and access stay director-only,
-- and the existing protection for another director is kept.
create or replace function public.guard_membership_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := public.current_profile_id();
begin
  if new.roles      is not distinct from old.roles
     and new.section_id is not distinct from old.section_id
     and new.active   is not distinct from old.active then
    return new;
  end if;

  -- No `sub` claim: service role / migration context (edge functions, imports,
  -- backfills). Those paths are already trusted and RLS-checked.
  if v_actor is null then
    return new;
  end if;

  -- A redeemed staff invitation is the *administrator's* decision recorded on a
  -- single-use row, not a self-promotion: `redeem_teacher_invitation()` sets
  -- this transaction-local flag around the one UPDATE that adds the invited
  -- role, and nothing else ever sets it. It permits an addition only — never a
  -- removal, never an access flip.
  if current_setting('rhs.invitation_grant', true) = 'on'
     and new.active is not distinct from old.active
     and old.roles <@ new.roles then
    return new;
  end if;

  -- A person may change their own section (that is self-service), never their
  -- own roles or access. This branch must come FIRST: a student is not a
  -- director of their program, so checking `can_manage_ensemble` before it
  -- would refuse the one self-service change we do allow
  -- (`set_member_section` with p_member_id = the caller).
  if old.user_id = v_actor then
    if new.roles is distinct from old.roles or new.active is distinct from old.active then
      raise exception 'You cannot change your own roles or access.';
    end if;
    return new;
  end if;

  -- A secretary (or any other holder of roster.assign_sections) may move this
  -- person between sections. Only the section may change: a role grant or an
  -- access flip is still the director's decision, and another director remains
  -- protected below.
  if new.roles is not distinct from old.roles
     and new.active is not distinct from old.active
     and public.has_permission(old.ensemble_id, 'roster.assign_sections') then
    if public.is_director_anywhere(old.user_id) and not public.is_program_admin() then
      raise exception 'Directors cannot change another director''s membership.';
    end if;
    return new;
  end if;

  if not public.can_manage_ensemble(old.ensemble_id) then
    raise exception 'Only directors of this program can change roles, sections or membership status.';
  end if;

  if public.is_director_anywhere(old.user_id) and not public.is_program_admin() then
    raise exception 'Directors cannot change another director''s membership.';
  end if;

  return new;
end
$$;

-- ---------------------------------------------------------------------------
-- 4. Verification — fixtures roll back, nothing persists
-- ---------------------------------------------------------------------------
do $$
declare
  v_ens     uuid := '9f000000-0000-4000-8000-0000000000a1';
  v_sax     uuid := '9f000000-0000-4000-8000-0000000000c1';
  v_trumpet uuid := '9f000000-0000-4000-8000-0000000000c2';
  v_sec     uuid := '9f000000-0000-4000-8000-000000000001';
  v_stu     uuid := '9f000000-0000-4000-8000-000000000002';
  v_other   uuid := '9f000000-0000-4000-8000-000000000003';
  v         jsonb;
  v_done    boolean := false;
begin
  if not exists (
    select 1 from public.permissions where code = 'roster.assign_sections'
  ) then
    raise exception 'FAIL: roster.assign_sections is missing';
  end if;

  if (
    select count(*)
      from public.role_permissions rp
      join public.roles r on r.id = rp.role_id
     where rp.permission = 'roster.assign_sections'
       and r.key in ('director', 'secretary')
  ) <> 2 then
    raise exception 'FAIL: roster.assign_sections is not held by director and secretary';
  end if;

  begin
    insert into public.ensembles (id, slug, name, active)
    values (v_ens, 'sec-assign-check', 'Sec Assign Check', true);

    insert into public.sections (id, ensemble_id, name, sort_order) values
      (v_sax,     v_ens, 'Saxophones', 1),
      (v_trumpet, v_ens, 'Trumpets',   2);

    insert into public.profiles (id, auth_user_id, full_name, display_name) values
      (v_sec,   'sec-assign-sec',   'Sec Assign Secretary', 'Sec Assign Secretary'),
      (v_stu,   'sec-assign-stu',   'Sec Assign Student',   'Sec Assign Student'),
      (v_other, 'sec-assign-other', 'Sec Assign Other',     'Sec Assign Other');

    insert into public.memberships (user_id, ensemble_id, section_id, roles, active) values
      (v_sec,   v_ens, null,     '{secretary}', true),
      (v_stu,   v_ens, v_sax,    '{student}',  true),
      (v_other, v_ens, v_trumpet,'{student}',  true);

    perform set_config(
      'request.jwt.claims',
      jsonb_build_object('sub', 'sec-assign-sec', 'role', 'authenticated')::text,
      true
    );
    set role authenticated;

    -- The secretary moves a member into another existing section.
    v := public.set_member_section(v_ens, v_stu, v_trumpet);
    if coalesce(v ->> 'ok', 'false') <> 'true' then
      raise exception 'FAIL: a secretary could not assign a section: %', v ->> 'message';
    end if;
    if not exists (
      select 1 from public.memberships
       where user_id = v_stu and ensemble_id = v_ens and section_id = v_trumpet
    ) then
      raise exception 'FAIL: the secretary''s assignment was not saved';
    end if;

    -- And out again.
    v := public.set_member_section(v_ens, v_stu, v_sax);
    if coalesce(v ->> 'ok', 'false') <> 'true' then
      raise exception 'FAIL: a secretary could not move a member back';
    end if;

    -- Assignment is not roster administration: adding a section stays director-only.
    v := public.add_program_section(v_ens, 'Flutes');
    if coalesce(v ->> 'ok', 'false') <> 'false' then
      raise exception 'FAIL: assigning sections let a secretary add a section';
    end if;

    reset role;
    v_done := true;
    raise exception 'ROLLBACK_SECRETARY_ASSIGN_SECTIONS';
  exception
    when others then
      reset role;
      if sqlerrm <> 'ROLLBACK_SECRETARY_ASSIGN_SECTIONS' then
        raise;
      end if;
  end;

  if not v_done then
    raise exception 'FAIL: the secretary section-assignment check did not reach its end';
  end if;

  raise notice 'secretary section assignment OK: moves members, cannot add sections, fixtures rolled back';
end
$$;
