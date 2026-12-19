-- ============================================================================
-- RHS Music Platform — Migration: every check-in runner sees the live code
-- ============================================================================
-- Purpose (2026-12-19)
--   The live check-in screen only shows the code the database says is live.
--   The SELECT policy on public.checkin_sessions allowed only the issuer or a
--   program director (`is_event_director` → `program.manage_settings`). A
--   secretary or section leader is allowed to open a code
--   (`attendance.manage_checkin_sessions`), so at a game with several staff
--   phones on the same event, each of them could not see the code another
--   staff member had opened. Their screen said "Ready when you are" (or kept
--   showing a replaced code), and pressing Start deleted the live code and
--   minted a new one. Players who scanned the previous QR were refused with
--   "That code was not recognized."
--
--   Hosted evidence, 2026-12-18 evening (UTC):
--     * The live sessions for both games were created by a secretary and a
--       section leader — neither a director.
--     * `start_checkin_session` was called 25 times between 02:05 and 03:55
--       from four phones; every call deletes the previous row.
--     * 41 scans were refused in the unknown-token bucket, interleaved with
--       successful scans by the second.
--
-- What this changes
--   1. New helper `public.can_run_checkin(p_event uuid)`: true when the caller
--      holds `attendance.manage_checkin_sessions` in the event's program
--      (director, secretary, section leader, any custom role granted it, or a
--      program admin). SECURITY DEFINER so reading the event does not depend
--      on the caller also passing the events read policy.
--   2. The SELECT policy on public.checkin_sessions becomes
--      `checkin_sessions_read_checkin_staff`: the issuer can always read their
--      own code, and anyone who can run check-in for the event can read it.
--      Students and plain members still see no session at all.
--
-- What does not change
--   * checkin_sessions stays read-only to clients: there is no INSERT, UPDATE
--     or DELETE policy; sessions are still created and deleted only by
--     `start_checkin_session()` (SECURITY DEFINER) and the mode-change trigger.
--   * The five-minute session, the one-code-per-event "later code wins" rule,
--     and the server-side gates in `start_checkin_session()` are untouched.
--   * No other table or policy is changed.
--
-- Rollback (in a new timestamped migration; never edit this applied file):
--   drop policy if exists checkin_sessions_read_checkin_staff on public.checkin_sessions;
--   drop function if exists public.can_run_checkin(uuid);
--   create policy checkin_sessions_read_owner_or_director_v2
--     on public.checkin_sessions for select to authenticated
--     using (
--       created_by = public.current_profile_id()
--       or public.is_event_director(event_id)
--     );
--
-- Idempotent — `create or replace` + drop policy if exists; safe to re-run.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. The capability check, in one place
-- ---------------------------------------------------------------------------
create or replace function public.can_run_checkin(p_event uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.events e
     where e.id = p_event
       and public.has_permission(e.ensemble_id, 'attendance.manage_checkin_sessions')
  )
$$;

comment on function public.can_run_checkin(uuid) is
  'True when the caller may open a live check-in code for this event (attendance.manage_checkin_sessions in the event''s program).';

revoke all on function public.can_run_checkin(uuid) from public, anon;
grant execute on function public.can_run_checkin(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Read policy: the issuer, or any staff member who can run check-in
-- ---------------------------------------------------------------------------
drop policy if exists checkin_sessions_read_owner_or_director on public.checkin_sessions;
drop policy if exists checkin_sessions_read_owner_or_director_v2 on public.checkin_sessions;
drop policy if exists checkin_sessions_read_checkin_staff on public.checkin_sessions;

create policy checkin_sessions_read_checkin_staff on public.checkin_sessions
  for select to authenticated
  using (
    created_by = public.current_profile_id()
    or public.can_run_checkin(event_id)
  );

comment on policy checkin_sessions_read_checkin_staff on public.checkin_sessions is
  'The issuer, or anyone holding attendance.manage_checkin_sessions for the event''s program, can read the live check-in code. Read-only: writes stay with the SECURITY DEFINER RPCs.';

-- ---------------------------------------------------------------------------
-- Verification — structure plus rolled-back behaviour checks
-- ---------------------------------------------------------------------------
do $$
declare
  v_ens    uuid := '5b000000-0000-4000-8000-0000000000a1';
  v_dir    uuid := '5b000000-0000-4000-8000-000000000001';
  v_sec    uuid := '5b000000-0000-4000-8000-000000000002';
  v_lead   uuid := '5b000000-0000-4000-8000-000000000003';
  v_stu    uuid := '5b000000-0000-4000-8000-000000000004';
  v_event  uuid := '5b000000-0000-4000-8000-000000000101';
  v_seen   integer;
  v_removed integer;
  v_head_s integer;
  v_head_p integer;
  v_done   boolean := false;
begin
  -- Structure: the old owner/director-only policy is gone, the new one exists,
  -- and anon cannot call the helper.
  if exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'checkin_sessions'
       and policyname in ('checkin_sessions_read_owner_or_director',
                          'checkin_sessions_read_owner_or_director_v2')
  ) then
    raise exception 'FAIL: an old owner/director checkin_sessions policy still exists';
  end if;
  if not exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'checkin_sessions'
       and policyname = 'checkin_sessions_read_checkin_staff' and cmd = 'SELECT'
  ) then
    raise exception 'FAIL: checkin_sessions_read_checkin_staff policy is missing';
  end if;
  if has_function_privilege('anon', 'public.can_run_checkin(uuid)', 'EXECUTE') then
    raise exception 'FAIL: anon can execute can_run_checkin';
  end if;
  if exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'checkin_sessions' and cmd <> 'SELECT'
  ) then
    raise exception 'FAIL: a write policy exists on checkin_sessions';
  end if;

  select count(*) into v_head_s from public.checkin_sessions;
  select count(*) into v_head_p from public.profiles;

  begin
    insert into public.ensembles (id, slug, name, active)
    values (v_ens, 'cv-session-visibility', 'CV Session Visibility', true);

    insert into public.profiles (id, auth_user_id, full_name, display_name) values
      (v_dir,  'cv-suite-dir',  'CV Director',  'CV Director'),
      (v_sec,  'cv-suite-sec',  'CV Secretary', 'CV Secretary'),
      (v_lead, 'cv-suite-lead', 'CV Leader',    'CV Leader'),
      (v_stu,  'cv-suite-stu',  'CV Student',   'CV Student');

    insert into public.memberships (user_id, ensemble_id, roles, active) values
      (v_dir,  v_ens, '{director}',       true),
      (v_sec,  v_ens, '{secretary}',      true),
      (v_lead, v_ens, '{section_leader}', true),
      (v_stu,  v_ens, '{student}',        true);

    insert into public.events
      (id, ensemble_id, name, type, event_type, date, end_date, all_day,
       checkin_mode, attendance_requirement, late_minutes, archived)
    values
      (v_event, v_ens, 'CV Suite Rehearsal', 'Rehearsal', 'rehearsal',
       now() - interval '30 minutes', now() + interval '90 minutes', false,
       'qr', 'required', 10, false);

    -- The director opens the code.
    insert into public.checkin_sessions (id, event_id, created_by, token, entry_code, expires_at) values
      ('5b000000-0000-4000-8000-000000000201', v_event, v_dir,
       repeat('c3', 24), 'CVSTART2', now() + interval '5 minutes');

    -- A secretary on another phone sees it.
    perform set_config('request.jwt.claims',
      jsonb_build_object('sub', 'cv-suite-sec', 'role', 'authenticated')::text, true);
    set role authenticated;
    select count(*) into v_seen from public.checkin_sessions where event_id = v_event;
    reset role;
    if v_seen <> 1 then
      raise exception 'FAIL: a secretary cannot read the live session (% rows)', v_seen;
    end if;

    -- A section leader on a third phone sees it.
    perform set_config('request.jwt.claims',
      jsonb_build_object('sub', 'cv-suite-lead', 'role', 'authenticated')::text, true);
    set role authenticated;
    select count(*) into v_seen from public.checkin_sessions where event_id = v_event;
    reset role;
    if v_seen <> 1 then
      raise exception 'FAIL: a section leader cannot read the live session (% rows)', v_seen;
    end if;

    -- The director who opened it still sees it.
    perform set_config('request.jwt.claims',
      jsonb_build_object('sub', 'cv-suite-dir', 'role', 'authenticated')::text, true);
    set role authenticated;
    select count(*) into v_seen from public.checkin_sessions where event_id = v_event;
    reset role;
    if v_seen <> 1 then
      raise exception 'FAIL: the director cannot read the live session (% rows)', v_seen;
    end if;

    -- A student still sees nothing.
    perform set_config('request.jwt.claims',
      jsonb_build_object('sub', 'cv-suite-stu', 'role', 'authenticated')::text, true);
    set role authenticated;
    select count(*) into v_seen from public.checkin_sessions where event_id = v_event;
    reset role;
    if v_seen <> 0 then
      raise exception 'FAIL: a student can read the live session (% rows)', v_seen;
    end if;

    -- Read-only: a secretary cannot delete the live code. The table grant may
    -- refuse the statement outright or RLS may skip the row; both mean zero
    -- rows removed.
    perform set_config('request.jwt.claims',
      jsonb_build_object('sub', 'cv-suite-sec', 'role', 'authenticated')::text, true);
    set role authenticated;
    begin
      delete from public.checkin_sessions where event_id = v_event;
      get diagnostics v_removed = row_count;
    exception
      when insufficient_privilege then
        v_removed := 0;
    end;
    reset role;
    if v_removed <> 0 then
      raise exception 'FAIL: a secretary deleted % live session row(s)', v_removed;
    end if;

    v_done := true;
    -- Undo every fixture row.
    raise exception 'ROLLBACK_CHECKIN_VISIBILITY';
  exception
    when others then
      reset role;
      if sqlerrm <> 'ROLLBACK_CHECKIN_VISIBILITY' then
        raise;
      end if;
  end;

  if not v_done then
    raise exception 'FAIL: the visibility check did not reach its end';
  end if;

  if (select count(*) from public.checkin_sessions) <> v_head_s
     or (select count(*) from public.profiles) <> v_head_p then
    raise exception 'FAIL: the visibility check left fixtures behind';
  end if;

  raise notice 'check-in session visibility OK: secretary and section leader read the live code, a student does not, clients still cannot delete it, fixtures rolled back';
end
$$;
