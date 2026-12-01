-- ============================================================================
-- RHS Music Platform — section-scoped roster
-- ============================================================================
-- Purpose (owner request, 2026-12-01)
--   A section leader sees their own section and nobody else's. The roster was
--   still readable program-wide; marking was already section-scoped
--   (20261201040000), but listing everyone is a read leak with the same cause.
--
-- What this changes
--   1. `is_section_scoped_staff(program)` — true for someone whose authority in
--      that program is one section: they hold `attendance.mark_section` and not
--      `attendance.view_program`. A director or secretary is program-wide; a
--      plain student is neither (and keeps today's view of their program).
--   2. `memberships_read_scoped` — the roster's read policy. A section-scoped
--      member sees:
--        * their own membership row (the program switcher needs it),
--        * rows in their own section,
--        * nothing else — not another section, and not the paused/removed rows
--          of other sections. Being a member of the program is still required,
--          so a member of a different program sees none of these rows.
--      Directors, secretaries, custom roles with `attendance.view_program`, and
--      everyone who is not section-scoped keep the program-wide roster.
--
--   Every screen that lists people reads `memberships` (`fetchRoster`): the
--   roster, the roll, the live check-in list, the records person filter. Scoping
--   the policy fixes all of them at once, including a direct API read; the
--   interface then only has to say what the server already does.
--
-- Not changed: `profiles` visibility rules, attendance reads (already
-- section-scoped by `can_read_attendance`), section names (all members can read
-- the program's `sections` rows; they carry no people), events, and students'
-- existing view.
--
-- Rollback
--   drop policy if exists memberships_read_scoped on public.memberships;
--   create policy memberships_read_scoped on public.memberships
--     for select to authenticated
--     using (public.is_member_of(ensemble_id) or public.can_manage_ensemble(ensemble_id));
--   drop function if exists public.is_section_scoped_staff(uuid);
--   (that restores the 015 policy verbatim)
--
-- Idempotent — safe to re-run.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Who is scoped to one section?
-- ---------------------------------------------------------------------------
create or replace function public.is_section_scoped_staff(p_ensemble uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.has_permission(p_ensemble, 'attendance.mark_section')
     and not public.has_permission(p_ensemble, 'attendance.view_program')
$$;

comment on function public.is_section_scoped_staff(uuid) is
  'True when the caller''s authority in this program is one section: they may mark a section but not the whole program (a section leader, or a custom role granted attendance.mark_section only).';

revoke all on function public.is_section_scoped_staff(uuid) from public, anon;
grant execute on function public.is_section_scoped_staff(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. The roster's read policy
-- ---------------------------------------------------------------------------
drop policy if exists memberships_read_scoped on public.memberships;

create policy memberships_read_scoped on public.memberships
  for select to authenticated
  using (
    public.is_program_admin()
    -- Your own row: the program switcher and the session read it.
    or user_id = public.current_profile_id()
    -- Program-wide staff and every program-wide capability.
    or public.can_manage_ensemble(ensemble_id)
    or public.has_permission(ensemble_id, 'attendance.view_program')
    -- Everyone else on the roster (a plain student) keeps the program's roster.
    -- The membership test stays first: a non-member gets nothing, exactly as in 015.
    or (
      public.is_member_of(ensemble_id)
      and not public.is_section_scoped_staff(ensemble_id)
    )
    -- A section leader: only the section they lead.
    or public.is_section_leader_for(public.current_profile_id(), section_id)
  );

comment on policy memberships_read_scoped on public.memberships is
  'Who may read a membership row: program-wide staff and members see the program; a section-scoped member (section leader) sees only their own row and their own section.';

-- ---------------------------------------------------------------------------
-- 3. Verification — fixtures roll back, nothing persists
-- ---------------------------------------------------------------------------
do $$
declare
  v_ens      uuid := '9d000000-0000-4000-8000-0000000000a1';
  v_sax      uuid := '9d000000-0000-4000-8000-0000000000c1';
  v_dm       uuid := '9d000000-0000-4000-8000-0000000000c2';
  v_dir      uuid := '9d000000-0000-4000-8000-000000000001';
  v_lead     uuid := '9d000000-0000-4000-8000-000000000002';
  v_saxstu   uuid := '9d000000-0000-4000-8000-000000000003';
  v_dmstu    uuid := '9d000000-0000-4000-8000-000000000004';
  v_seen     integer;
  v_head_m   integer;
  v_head_e   integer;
  v_done     boolean := false;
begin
  select count(*) into v_head_m from public.memberships;
  select count(*) into v_head_e from public.ensembles;

  begin
    insert into public.ensembles (id, slug, name, active)
    values (v_ens, 'rs-scope-check', 'RS Scope Check', true);

    insert into public.sections (id, ensemble_id, name, sort_order) values
      (v_sax, v_ens, 'Saxophones', 1),
      (v_dm,  v_ens, 'Drum Major', 2);

    insert into public.profiles (id, auth_user_id, full_name, display_name) values
      (v_dir,    'rs-scope-dir',  'RS Director',   'RS Director'),
      (v_lead,   'rs-scope-lead', 'RS Leader',     'RS Leader'),
      (v_saxstu, 'rs-scope-sax',  'RS Sax Student','RS Sax Student'),
      (v_dmstu,  'rs-scope-dm',   'RS DM Student', 'RS DM Student');

    insert into public.memberships (user_id, ensemble_id, section_id, roles, active) values
      (v_dir,    v_ens, null,  '{director}',               true),
      (v_lead,   v_ens, v_sax, '{student,section_leader}', true),
      (v_saxstu, v_ens, v_sax, '{student}',                true),
      (v_dmstu,  v_ens, v_dm,  '{student}',                true);

    -- The section leader: their own row and their own section, nothing else.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'rs-scope-lead', 'role', 'authenticated')::text, true);
    set role authenticated;

    select count(*) into v_seen from public.memberships where ensemble_id = v_ens;
    if v_seen <> 2 then
      raise exception 'FAIL: a section leader saw % rosters rows, expected 2 (self + own section)', v_seen;
    end if;

    if exists (select 1 from public.memberships where ensemble_id = v_ens and section_id = v_dm) then
      raise exception 'FAIL: a section leader could read another section''s roster';
    end if;

    if not exists (
      select 1 from public.memberships
       where ensemble_id = v_ens and user_id = v_lead
    ) then
      raise exception 'FAIL: a section leader cannot read their own membership';
    end if;

    reset role;

    -- A plain student keeps the program's roster (unchanged behaviour).
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'rs-scope-sax', 'role', 'authenticated')::text, true);
    set role authenticated;

    select count(*) into v_seen from public.memberships where ensemble_id = v_ens;
    if v_seen <> 4 then
      raise exception 'FAIL: a student saw % roster rows, expected the whole program (4)', v_seen;
    end if;

    reset role;

    -- A director sees everyone.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'rs-scope-dir', 'role', 'authenticated')::text, true);
    set role authenticated;

    select count(*) into v_seen from public.memberships where ensemble_id = v_ens;
    if v_seen <> 4 then
      raise exception 'FAIL: a director saw % roster rows, expected 4', v_seen;
    end if;

    reset role;

    v_done := true;
    raise exception 'ROLLBACK_SECTION_ROSTER_CHECK';
  exception
    when others then
      reset role;
      if sqlerrm <> 'ROLLBACK_SECTION_ROSTER_CHECK' then
        raise;
      end if;
  end;

  if not v_done then
    raise exception 'FAIL: the section-roster check did not reach its end';
  end if;

  if (select count(*) from public.memberships) <> v_head_m then
    raise exception 'FAIL: verification left a membership behind';
  end if;
  if (select count(*) from public.ensembles) <> v_head_e then
    raise exception 'FAIL: verification left a program behind';
  end if;
  if to_regprocedure('public.is_section_scoped_staff(uuid)') is null then
    raise exception 'FAIL: is_section_scoped_staff() is missing';
  end if;
  if has_function_privilege('anon', 'public.is_section_scoped_staff(uuid)', 'EXECUTE') then
    raise exception 'FAIL: anon can execute is_section_scoped_staff()';
  end if;

  raise notice 'section roster OK: a section leader reads only their own section, students and directors unchanged, fixtures rolled back';
end
$$;
