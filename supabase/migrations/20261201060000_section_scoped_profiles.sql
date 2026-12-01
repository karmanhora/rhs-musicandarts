-- ============================================================================
-- RHS Music Platform — section-scoped profile reads
-- ============================================================================
-- Purpose (owner request, 2026-12-01)
--   The roster is section-scoped (20261201050000), but `profiles` still answered
--   every co-member, so a section leader could read any member's profile through
--   the API — names, section, biography, avatar. Profile reads must follow the
--   same rule as the roster row they sit on.
--
-- What this changes
--   1. `can_see_membership(program, person, section)` — the membership-visibility
--      rule, now a named helper: program admins, yourself, program-wide staff and
--      capabilities, any non-section-scoped member of the program, and a section
--      leader for their own section only. 20261201050000's policy is re-expressed
--      on it, unchanged in behaviour.
--   2. `can_view_profile(person)` — a profile is readable when you are that
--      person, manage them, or can see one of their (active) membership rows.
--      Because the roster's rule is now the profile's rule, a section leader sees
--      the people in their own section and nobody else, including through a
--      direct `profiles` query.
--
-- Who is unaffected: students (co-members of the whole program), directors and
-- secretaries (program-wide), a system administrator, and a person who belongs to
-- several programs (each program is judged on its own).
--
-- Rollback
--   create or replace function public.can_view_profile(p_user uuid) ...   -- 029 body
--   (drop policy memberships_read_scoped and recreate it from 20261201050000)
--   drop function if exists public.can_see_membership(uuid, uuid, uuid);
--
-- Idempotent — safe to re-run.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. The membership rule, named
-- ---------------------------------------------------------------------------
create or replace function public.can_see_membership(
  p_ensemble uuid,
  p_user     uuid,
  p_section  uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_program_admin()
      -- Your own row: the program switcher and the session read it.
      or p_user = public.current_profile_id()
      -- Program-wide staff and every program-wide capability.
      or public.can_manage_ensemble(p_ensemble)
      or public.has_permission(p_ensemble, 'attendance.view_program')
      -- Everyone else on the roster (a plain student) keeps the program's roster.
      -- The membership test stays first: a non-member gets nothing.
      or (
        public.is_member_of(p_ensemble)
        and not public.is_section_scoped_staff(p_ensemble)
      )
      -- A section leader: only the section they lead.
      or public.is_section_leader_for(public.current_profile_id(), p_section)
$$;

comment on function public.can_see_membership(uuid, uuid, uuid) is
  'True when the caller may read this membership row: program-wide staff and members see the program; a section-scoped member (section leader) sees only their own row and their own section.';

revoke all on function public.can_see_membership(uuid, uuid, uuid) from public, anon;
grant execute on function public.can_see_membership(uuid, uuid, uuid) to authenticated, service_role;

-- The roster policy, re-expressed on the helper so it cannot drift from the
-- profile rule below. Same behaviour as 20261201050000.
drop policy if exists memberships_read_scoped on public.memberships;

create policy memberships_read_scoped on public.memberships
  for select to authenticated
  using (public.can_see_membership(ensemble_id, user_id, section_id));

comment on policy memberships_read_scoped on public.memberships is
  'Who may read a membership row: program-wide staff and members see the program; a section-scoped member (section leader) sees only their own row and their own section.';

-- ---------------------------------------------------------------------------
-- 2. A profile follows the membership row it belongs to
-- ---------------------------------------------------------------------------
create or replace function public.can_view_profile(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_user = public.current_profile_id()
      or public.can_manage_member(p_user)
      or exists (
        select 1
          from public.memberships m
         where m.user_id = p_user
           and m.active
           and public.can_see_membership(m.ensemble_id, m.user_id, m.section_id)
      )
$$;

comment on function public.can_view_profile(uuid) is
  'True when the caller may read this person''s profile: themselves, someone they manage, or a person whose membership row they may read. A section leader sees their own section only.';

-- ---------------------------------------------------------------------------
-- 3. Verification — fixtures roll back, nothing persists
-- ---------------------------------------------------------------------------
do $$
declare
  v_ens     uuid := '9e000000-0000-4000-8000-0000000000a1';
  v_other   uuid := '9e000000-0000-4000-8000-0000000000b1';
  v_sax     uuid := '9e000000-0000-4000-8000-0000000000c1';
  v_dm      uuid := '9e000000-0000-4000-8000-0000000000c2';
  v_dir     uuid := '9e000000-0000-4000-8000-000000000001';
  v_lead    uuid := '9e000000-0000-4000-8000-000000000002';
  v_saxstu  uuid := '9e000000-0000-4000-8000-000000000003';
  v_dmstu   uuid := '9e000000-0000-4000-8000-000000000004';
  v_outsider uuid := '9e000000-0000-4000-8000-000000000005';
  v_seen    integer;
  v_head_p  integer;
  v_done    boolean := false;
begin
  select count(*) into v_head_p from public.profiles;

  begin
    insert into public.ensembles (id, slug, name, active) values
      (v_ens,   'pf-scope-check',   'PF Scope Check',   true),
      (v_other, 'pf-scope-other',   'PF Other Program', true);

    insert into public.sections (id, ensemble_id, name, sort_order) values
      (v_sax, v_ens, 'Saxophones', 1),
      (v_dm,  v_ens, 'Drum Major', 2);

    insert into public.profiles (id, auth_user_id, full_name, display_name) values
      (v_dir,      'pf-scope-dir',      'PF Director',    'PF Director'),
      (v_lead,     'pf-scope-lead',     'PF Leader',      'PF Leader'),
      (v_saxstu,   'pf-scope-sax',      'PF Sax Student', 'PF Sax Student'),
      (v_dmstu,    'pf-scope-dm',       'PF DM Student',  'PF DM Student'),
      (v_outsider, 'pf-scope-outsider', 'PF Outsider',    'PF Outsider');

    insert into public.memberships (user_id, ensemble_id, section_id, roles, active) values
      (v_dir,      v_ens,   null,  '{director}',               true),
      (v_lead,     v_ens,   v_sax, '{student,section_leader}', true),
      (v_saxstu,   v_ens,   v_sax, '{student}',                true),
      (v_dmstu,    v_ens,   v_dm,  '{student}',                true),
      (v_outsider, v_other, null,  '{director}',               true);

    -- The section leader: own section only.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'pf-scope-lead', 'role', 'authenticated')::text, true);
    set role authenticated;

    if not public.can_view_profile(v_saxstu) then
      raise exception 'FAIL: a section leader cannot read their own section''s profile';
    end if;
    if public.can_view_profile(v_dmstu) then
      raise exception 'FAIL: a section leader can read another section''s profile';
    end if;
    if public.can_view_profile(v_dir) then
      raise exception 'FAIL: a section leader can read a profile outside their section';
    end if;
    if public.can_view_profile(v_outsider) then
      raise exception 'FAIL: a section leader can read another program''s profile';
    end if;
    if not public.can_view_profile(v_lead) then
      raise exception 'FAIL: a section leader cannot read their own profile';
    end if;

    select count(*) into v_seen from public.profiles where id in (v_saxstu, v_dmstu, v_dir);
    if v_seen <> 1 then
      raise exception 'FAIL: a section leader read % profiles outside their section, expected 0', v_seen - 1;
    end if;

    reset role;

    -- A plain student still sees co-members, and a director sees everyone.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'pf-scope-sax', 'role', 'authenticated')::text, true);
    set role authenticated;

    if not public.can_view_profile(v_dmstu) or not public.can_view_profile(v_dir) then
      raise exception 'FAIL: a student lost the program-wide profile view';
    end if;

    reset role;

    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'pf-scope-dir', 'role', 'authenticated')::text, true);
    set role authenticated;

    if not public.can_view_profile(v_dmstu) or not public.can_view_profile(v_saxstu) then
      raise exception 'FAIL: a director lost the program-wide profile view';
    end if;

    reset role;

    -- The roster rows and the profiles now agree for the leader.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'pf-scope-lead', 'role', 'authenticated')::text, true);
    set role authenticated;

    select count(*) into v_seen from public.memberships m
      join public.profiles p on p.id = m.user_id
     where m.ensemble_id = v_ens;
    if v_seen <> 2 then
      raise exception 'FAIL: the leader sees % profiles through the roster, expected 2', v_seen;
    end if;

    reset role;

    v_done := true;
    raise exception 'ROLLBACK_SECTION_PROFILE_CHECK';
  exception
    when others then
      reset role;
      if sqlerrm <> 'ROLLBACK_SECTION_PROFILE_CHECK' then
        raise;
      end if;
  end;

  if not v_done then
    raise exception 'FAIL: the section-profile check did not reach its end';
  end if;

  if (select count(*) from public.profiles) <> v_head_p then
    raise exception 'FAIL: verification left a profile behind';
  end if;
  if to_regprocedure('public.can_see_membership(uuid, uuid, uuid)') is null then
    raise exception 'FAIL: can_see_membership() is missing';
  end if;
  if has_function_privilege('anon', 'public.can_see_membership(uuid, uuid, uuid)', 'EXECUTE') then
    raise exception 'FAIL: anon can execute can_see_membership()';
  end if;

  raise notice 'section profiles OK: a section leader reads profiles from their own section only, students and directors unchanged, fixtures rolled back';
end
$$;
