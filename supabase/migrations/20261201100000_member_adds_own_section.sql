-- ============================================================================
-- RHS Music Platform — a member names their own instrument
-- ============================================================================
-- Purpose (owner request, 2026-12-01)
--   A student who joins a program can put themselves in the right section even
--   when the program has never heard of their instrument. Until now only a
--   director could create a section (`add_program_section`, 031), so a student
--   whose instrument was missing had to ask, and stayed under "No section"
--   until somebody added it for them.
--
-- What this changes
--   1. `add_my_program_section(p_ensemble, p_name)` — one new RPC:
--        * the caller must be signed in and an *active* member of that program;
--        * the name is normalised by `normalize_section_name` (trimmed,
--          whitespace collapsed, 40 characters), and a blank name is refused;
--        * a section with that name (case-insensitive) that already exists is
--          never duplicated — the caller is simply placed in it;
--        * otherwise the section is created and the caller placed in it;
--        * a section-scoped member (a section leader) is refused, exactly as
--          `set_member_section` refuses their self-move: their section is the
--          scope they may mark, so moving it stays a director's decision;
--        * the program's section count keeps `create_program()`'s cap of 60, so
--          one account cannot fill the list with junk.
--      It may add one section row (the whole program sees it). Otherwise it
--      writes only the caller's own `memberships.section_id`; no other member,
--      program, event or attendance row is touched, and no existing section is
--      edited or removed.
--
-- Unchanged: directors keep `add_program_section` / `rename_program_section` /
-- `remove_program_section` (031) and `set_member_section` (20261201040000);
-- RLS, grants and every existing RPC are as they were. This migration only adds
-- a function, so a client that knows nothing about it behaves exactly as before.
--
-- Rollback
--   drop function if exists public.add_my_program_section(uuid, text);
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

  -- Already there (in any case)? Place the caller in it instead of duplicating.
  select s.id, s.name into v_section, v_written
    from public.sections s
   where s.ensemble_id = p_ensemble
     and lower(s.name) = lower(v_name)
   limit 1;

  if v_section is null then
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
  'An active member names their own instrument/section — created if the program does not have it — and is placed in it. Section-scoped staff are refused; directors keep add_program_section().';

revoke all on function public.add_my_program_section(uuid, text) from public, anon;
grant execute on function public.add_my_program_section(uuid, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Verification — fixtures roll back, nothing persists
-- ---------------------------------------------------------------------------
do $$
declare
  v_ens    uuid := 'a1000000-0000-4000-8000-0000000000a1';
  v_other  uuid := 'a1000000-0000-4000-8000-0000000000a2';
  v_flute  uuid := 'a1000000-0000-4000-8000-0000000000c1';
  v_sax    uuid := 'a1000000-0000-4000-8000-0000000000c2';
  v_dir    uuid := 'a1000000-0000-4000-8000-000000000001';
  v_stu    uuid := 'a1000000-0000-4000-8000-000000000002';
  v_lead   uuid := 'a1000000-0000-4000-8000-000000000003';
  v_out    uuid := 'a1000000-0000-4000-8000-000000000004';
  v_paused uuid := 'a1000000-0000-4000-8000-000000000005';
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
      (v_ens,   'ms-member-check', 'MS Member Check', true),
      (v_other, 'ms-other-check',  'MS Other Check',  true);

    insert into public.sections (id, ensemble_id, name, sort_order) values
      (v_flute, v_ens, 'Flute',      0),
      (v_sax,   v_ens, 'Saxophones', 1);

    insert into public.profiles (id, auth_user_id, full_name, display_name) values
      (v_dir,    'ms-dir',    'MS Director',    'MS Director'),
      (v_stu,    'ms-stu',    'MS Student',     'MS Student'),
      (v_lead,   'ms-lead',   'MS Leader',      'MS Leader'),
      (v_out,    'ms-out',    'MS Outsider',    'MS Outsider'),
      (v_paused, 'ms-paused', 'MS Paused',      'MS Paused');

    insert into public.memberships (user_id, ensemble_id, section_id, roles, active) values
      (v_dir,    v_ens,   null,    '{director}',                 true),
      (v_stu,    v_ens,   null,    '{student}',                  true),
      (v_lead,   v_ens,   v_flute, '{student,section_leader}',   true),
      (v_out,    v_other, null,    '{director}',                 true),
      (v_paused, v_ens,   null,    '{student}',                  false);

    -- A plain student: their own instrument is created and they are put in it.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'ms-stu', 'role', 'authenticated')::text, true);
    set role authenticated;

    v_r := public.add_my_program_section(v_ens, '  Trumpet  ');
    if coalesce(v_r ->> 'ok', 'false') <> 'true' then
      raise exception 'FAIL: a student could not add their own instrument: %', v_r ->> 'message';
    end if;
    if (v_r ->> 'name') <> 'Trumpet' then
      raise exception 'FAIL: the instrument name was not normalised: %', v_r ->> 'name';
    end if;
    v_new := (v_r ->> 'section_id')::uuid;
    if not exists (
      select 1 from public.memberships
       where user_id = v_stu and ensemble_id = v_ens and section_id = v_new
    ) then
      raise exception 'FAIL: the student was not placed in the section they named';
    end if;

    -- The same instrument in another case is not duplicated; it is joined.
    v_r := public.add_my_program_section(v_ens, 'flute');
    if coalesce(v_r ->> 'ok', 'false') <> 'true' then
      raise exception 'FAIL: an existing instrument was refused: %', v_r ->> 'message';
    end if;
    if (v_r ->> 'section_id')::uuid <> v_flute then
      raise exception 'FAIL: an existing instrument was not reused';
    end if;
    select count(*) into v_n from public.sections
     where ensemble_id = v_ens and lower(name) = 'flute';
    if v_n <> 1 then
      raise exception 'FAIL: the existing instrument was duplicated (% rows)', v_n;
    end if;

    -- A blank name is refused and creates nothing.
    if coalesce((public.add_my_program_section(v_ens, '   ')) ->> 'ok', 'true') <> 'false' then
      raise exception 'FAIL: a blank instrument name was accepted';
    end if;

    reset role;

    -- A section leader cannot name a new section and move into it.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'ms-lead', 'role', 'authenticated')::text, true);
    set role authenticated;

    v_r := public.add_my_program_section(v_ens, 'Piccolo');
    if coalesce(v_r ->> 'ok', 'false') <> 'false' then
      raise exception 'FAIL: a section leader created a section for themselves';
    end if;
    if exists (select 1 from public.sections where ensemble_id = v_ens and name = 'Piccolo') then
      raise exception 'FAIL: a refused call left a section behind';
    end if;
    if (select section_id from public.memberships where user_id = v_lead and ensemble_id = v_ens) <> v_flute then
      raise exception 'FAIL: a refused call moved the section leader';
    end if;

    reset role;

    -- Somebody in another program cannot add a section here.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'ms-out', 'role', 'authenticated')::text, true);
    set role authenticated;

    if coalesce((public.add_my_program_section(v_ens, 'Horn')) ->> 'ok', 'true') <> 'false' then
      raise exception 'FAIL: an outsider added a section to this program';
    end if;
    if exists (select 1 from public.sections where ensemble_id = v_ens and name = 'Horn') then
      raise exception 'FAIL: an outsider''s refusal left a section behind';
    end if;

    reset role;

    -- A paused membership is not an active one.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'ms-paused', 'role', 'authenticated')::text, true);
    set role authenticated;

    if coalesce((public.add_my_program_section(v_ens, 'Tuba')) ->> 'ok', 'true') <> 'false' then
      raise exception 'FAIL: a paused member added a section';
    end if;

    reset role;

    -- The director path from 031 is unchanged.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', 'ms-dir', 'role', 'authenticated')::text, true);
    set role authenticated;

    if coalesce((public.add_program_section(v_ens, 'Oboe')) ->> 'ok', 'false') <> 'true' then
      raise exception 'FAIL: a director lost add_program_section()';
    end if;

    reset role;

    v_done := true;
    raise exception 'ROLLBACK_MEMBER_SECTION_CHECK';
  exception
    when others then
      reset role;
      if sqlerrm <> 'ROLLBACK_MEMBER_SECTION_CHECK' then
        raise;
      end if;
  end;

  if not v_done then
    raise exception 'FAIL: the member-section check did not reach its end';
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
  if not exists (
    select 1 from pg_proc p
     where p.oid = 'public.add_my_program_section(uuid, text)'::regprocedure
       and p.prosecdef
  ) then
    raise exception 'FAIL: add_my_program_section() must be SECURITY DEFINER';
  end if;
  if has_function_privilege('anon', 'public.add_my_program_section(uuid, text)', 'EXECUTE') then
    raise exception 'FAIL: anon can execute add_my_program_section()';
  end if;

  raise notice 'member sections OK: a student names and joins their own instrument, duplicates reuse the existing section, section leaders and outsiders are refused, fixtures rolled back';
end
$$;
