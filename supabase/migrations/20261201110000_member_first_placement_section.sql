-- ============================================================================
-- RHS Music Platform — one first placement, not an open section list
-- ============================================================================
-- Purpose (owner request, 2026-12-01)
--   `add_my_program_section()` (20261201100000) let any active member add a
--   section, and a section is a row the whole program sees. That power is right
--   once — placing a new member who has no section yet — and too much
--   afterwards: a placed member could keep adding instruments nobody asked for.
--
-- What this changes
--   1. `add_my_program_section()` keeps every earlier rule (signed in, active
--      membership, section-scoped staff refused, normalised name, an existing
--      name reused in any case, blank refused, 60-section cap) and adds one:
--      a **new** section is only created while the caller has no section. Once
--      they are placed, they can still move between the sections that exist —
--      the same move `set_member_section` already allows — but a new instrument
--      is a director's call.
--
-- Unchanged: the caller's own `memberships.section_id`, every other RPC, RLS
-- and grants. A section is inserted only on a first placement; no existing
-- section is edited or removed, and no other member is touched.
--
-- Rollback
--   re-apply the `add_my_program_section` definition from
--   20261201100000_member_adds_own_section.sql (create or replace; nothing else
--   changes).
--
-- Idempotent — safe to re-run.
-- ============================================================================

create or replace function public.add_my_program_section(p_ensemble uuid, p_name text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor   uuid := public.current_profile_id();
  v_name    text := public.normalize_section_name(p_name);
  v_section uuid;
  v_written text;
  v_current uuid;
  v_order   int;
  v_count   int;
  v_created boolean := false;
begin
  if v_actor is null then
    return jsonb_build_object('ok', false, 'message', 'Sign in first.');
  end if;

  if not exists (
    select 1 from public.memberships
     where user_id = v_actor
       and ensemble_id = p_ensemble
       and active
  ) then
    return jsonb_build_object('ok', false, 'message', 'Join this program before naming your instrument.');
  end if;

  -- A section leader's section is the scope they may mark, so naming a new one
  -- and moving into it would widen their own authority. Same rule as the
  -- self-move refusal in `set_member_section`.
  if public.is_section_scoped_staff(p_ensemble) then
    return jsonb_build_object(
      'ok', false,
      'message', 'Your section is what you can mark — ask a director to change it.'
    );
  end if;

  if v_name = '' then
    return jsonb_build_object('ok', false, 'message', 'Give your instrument or section a name.');
  end if;

  select m.section_id into v_current
    from public.memberships m
   where m.user_id = v_actor
     and m.ensemble_id = p_ensemble;

  -- Already there (in any case)? Place the caller in it instead of duplicating.
  select s.id, s.name into v_section, v_written
    from public.sections s
   where s.ensemble_id = p_ensemble
     and lower(s.name) = lower(v_name)
   limit 1;

  if v_section is null then
    -- Creating a section is a first placement. Once somebody has one, any
    -- further instrument is a director's call — otherwise every member could
    -- keep adding rows the whole program sees.
    if v_current is not null then
      return jsonb_build_object(
        'ok', false,
        'message', 'You already have a section — pick one from the list, or ask a director to add your instrument.'
      );
    end if;

    select count(*) into v_count
      from public.sections
     where ensemble_id = p_ensemble;

    if v_count >= 60 then
      return jsonb_build_object(
        'ok', false,
        'message', 'This program already has as many sections as it can hold — ask a director.'
      );
    end if;

    select coalesce(max(sort_order), -1) + 1 into v_order
      from public.sections
     where ensemble_id = p_ensemble;

    insert into public.sections (ensemble_id, name, sort_order)
    values (p_ensemble, v_name, v_order)
    on conflict (ensemble_id, name) do nothing
    returning id into v_section;

    if v_section is null then
      -- Another caller wrote the same name between the read and the insert.
      select s.id, s.name into v_section, v_written
        from public.sections s
       where s.ensemble_id = p_ensemble
         and lower(s.name) = lower(v_name)
       limit 1;
    else
      v_written := v_name;
      v_created := true;
    end if;
  end if;

  if v_section is null then
    return jsonb_build_object('ok', false, 'message', 'That section could not be added — try again.');
  end if;

  update public.memberships
     set section_id = v_section
   where user_id = v_actor
     and ensemble_id = p_ensemble;

  return jsonb_build_object(
    'ok', true,
    'section_id', v_section,
    'name', v_written,
    'message', case
      when v_created then format('Added %s — you''re in it.', v_written)
      else format('You''re in %s.', v_written)
    end
  );
end
$$;

comment on function public.add_my_program_section(uuid, text) is
  'An active member with no section names their own instrument/section (created if the program does not have it) and is placed in it; afterwards they may only join existing sections. Section-scoped staff are refused; directors keep add_program_section().';

revoke all on function public.add_my_program_section(uuid, text) from public, anon;
grant execute on function public.add_my_program_section(uuid, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Verification — fixtures roll back, nothing persists
-- ---------------------------------------------------------------------------
do $$
declare
  v_ens    uuid := 'a2000000-0000-4000-8000-0000000000a1';
  v_other  uuid := 'a2000000-0000-4000-8000-0000000000a2';
  v_flute  uuid := 'a2000000-0000-4000-8000-0000000000c1';
  v_sax    uuid := 'a2000000-0000-4000-8000-0000000000c2';
  v_dir    uuid := 'a2000000-0000-4000-8000-000000000001';
  v_stu    uuid := 'a2000000-0000-4000-8000-000000000002';
  v_second uuid := 'a2000000-0000-4000-8000-000000000003';
  v_lead   uuid := 'a2000000-0000-4000-8000-000000000004';
  v_out    uuid := 'a2000000-0000-4000-8000-000000000005';
  v_r      jsonb;
  v_new    uuid;
  v_n      int;
  v_head_e integer;
  v_head_p integer;
  v_head_s integer;
  v_done   boolean := false;
begin
  select count(*) into v_head_e from public.ensembles;
  select count(*) into v_head_p from public.profiles;
  select count(*) into v_head_s from public.sections;

  begin
    insert into public.ensembles (id, slug, name, active) values
      (v_ens,   'fl-member-check', 'FL Member Check', true),
      (v_other, 'fl-other-check',  'FL Other Check',  true);

    insert into public.sections (id, ensemble_id, name, sort_order) values
      (v_flute, v_ens, 'Flute',      0),
      (v_sax,   v_ens, 'Saxophones', 1);

    insert into public.profiles (id, auth_user_id, full_name, display_name) values
      (v_dir,    'fl-dir',    'FL Director', 'FL Director'),
      (v_stu,    'fl-stu',    'FL Student',  'FL Student'),
      (v_second, 'fl-second', 'FL Second',   'FL Second'),
      (v_lead,   'fl-lead',   'FL Leader',   'FL Leader'),
      (v_out,    'fl-out',    'FL Outsider', 'FL Outsider');

    insert into public.memberships (user_id, ensemble_id, section_id, roles, active) values
      (v_dir,    v_ens,   null,    '{director}',               true),
      (v_stu,    v_ens,   null,    '{student}',                true),
      (v_second, v_ens,   null,    '{student}',                true),
      (v_lead,   v_ens,   v_flute, '{student,section_leader}', true),
      (v_out,    v_other, null,    '{director}',               true);

    -- A first placement may create the instrument.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'fl-stu', 'role', 'authenticated')::text, true);
    set role authenticated;

    v_r := public.add_my_program_section(v_ens, '  Trumpet  ');
    if coalesce(v_r ->> 'ok', 'false') <> 'true' then
      raise exception 'FAIL: a first placement could not add an instrument: %', v_r ->> 'message';
    end if;
    v_new := (v_r ->> 'section_id')::uuid;
    if not exists (
      select 1 from public.memberships
       where user_id = v_stu and ensemble_id = v_ens and section_id = v_new
    ) then
      raise exception 'FAIL: the student was not placed in the section they named';
    end if;

    -- Placed already: a second new section is refused, and nothing is written.
    v_r := public.add_my_program_section(v_ens, 'Piccolo');
    if coalesce(v_r ->> 'ok', 'true') <> 'false' then
      raise exception 'FAIL: a placed member created a second section';
    end if;
    if exists (select 1 from public.sections where ensemble_id = v_ens and name = 'Piccolo') then
      raise exception 'FAIL: a refused second section was left behind';
    end if;
    if (select section_id from public.memberships where user_id = v_stu and ensemble_id = v_ens) <> v_new then
      raise exception 'FAIL: a refused second section moved the member';
    end if;

    -- Moving between existing sections is still allowed.
    v_r := public.add_my_program_section(v_ens, 'flute');
    if coalesce(v_r ->> 'ok', 'false') <> 'true' then
      raise exception 'FAIL: a placed member could not move to an existing section: %', v_r ->> 'message';
    end if;
    if (v_r ->> 'section_id')::uuid <> v_flute then
      raise exception 'FAIL: moving to an existing section did not reuse it';
    end if;
    select count(*) into v_n from public.sections
     where ensemble_id = v_ens and lower(name) = 'flute';
    if v_n <> 1 then
      raise exception 'FAIL: an existing section was duplicated (% rows)', v_n;
    end if;

    -- A blank name is refused.
    if coalesce((public.add_my_program_section(v_ens, '   ')) ->> 'ok', 'true') <> 'false' then
      raise exception 'FAIL: a blank instrument name was accepted';
    end if;

    reset role;

    -- A second unplaced student reuses the existing instrument, no duplicate.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'fl-second', 'role', 'authenticated')::text, true);
    set role authenticated;

    v_r := public.add_my_program_section(v_ens, 'SAXOPHONES');
    if coalesce(v_r ->> 'ok', 'false') <> 'true' then
      raise exception 'FAIL: an unplaced member could not join an existing section';
    end if;
    if (v_r ->> 'section_id')::uuid <> v_sax then
      raise exception 'FAIL: the existing section was not reused';
    end if;

    reset role;

    -- A section leader still cannot name a new section.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'fl-lead', 'role', 'authenticated')::text, true);
    set role authenticated;

    if coalesce((public.add_my_program_section(v_ens, 'Oboe')) ->> 'ok', 'true') <> 'false' then
      raise exception 'FAIL: a section leader created a section';
    end if;

    reset role;

    -- Somebody in another program cannot add one here.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'fl-out', 'role', 'authenticated')::text, true);
    set role authenticated;

    if coalesce((public.add_my_program_section(v_ens, 'Horn')) ->> 'ok', 'true') <> 'false' then
      raise exception 'FAIL: an outsider added a section to this program';
    end if;

    reset role;

    -- The director path from 031 is unchanged.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'fl-dir', 'role', 'authenticated')::text, true);
    set role authenticated;

    if coalesce((public.add_program_section(v_ens, 'Bassoon')) ->> 'ok', 'false') <> 'true' then
      raise exception 'FAIL: a director lost add_program_section()';
    end if;

    reset role;

    v_done := true;
    raise exception 'ROLLBACK_FIRST_PLACEMENT_CHECK';
  exception
    when others then
      reset role;
      if sqlerrm <> 'ROLLBACK_FIRST_PLACEMENT_CHECK' then
        raise;
      end if;
  end;

  if not v_done then
    raise exception 'FAIL: the first-placement check did not reach its end';
  end if;

  if (select count(*) from public.ensembles) <> v_head_e then
    raise exception 'FAIL: verification left a program behind';
  end if;
  if (select count(*) from public.profiles) <> v_head_p then
    raise exception 'FAIL: verification left a profile behind';
  end if;
  if (select count(*) from public.sections) <> v_head_s then
    raise exception 'FAIL: verification left a section behind';
  end if;
  if to_regprocedure('public.add_my_program_section(uuid, text)') is null then
    raise exception 'FAIL: add_my_program_section() is missing';
  end if;
  if has_function_privilege('anon', 'public.add_my_program_section(uuid, text)', 'EXECUTE') then
    raise exception 'FAIL: anon can execute add_my_program_section()';
  end if;

  raise notice 'first placement OK: an unplaced member may add one instrument, a placed member may only join existing sections, leaders and outsiders are refused, fixtures rolled back';
end
$$;
