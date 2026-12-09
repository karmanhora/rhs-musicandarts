#!/usr/bin/env bash
# ============================================================================
# check_checkin_race.sh — two real connections, one excused row, one scan
# ----------------------------------------------------------------------------
# Why this is not a SQL suite: `supabase/tests/*.sql` each run inside ONE
# transaction, so they cannot produce the thing that matters here — a student's
# scan whose conflict update is *blocked* on a staff member's uncommitted
# excuse, and which then resumes against the committed `excused` row.
#
# The suite (checkin_reliability.sql, D) pins the ordinary path: a saved excuse
# refuses a later scan. This script proves the race: session A changes the row
# to `excused` without committing, session B scans (its pre-check still sees
# `present`, so it reaches the upsert and blocks), A commits, and B must be
# refused rather than overwrite the excuse or report "Checked in".
#
# It also pins the split of responsibility: `checkin_attempts` for that scan must
# stay `success = false`. That is what the function used to get wrong — it marked
# the attempt successful before testing `FOUND`, so the refusal never happened.
#
# READ-ONLY with respect to Supabase: it never reads .env and only connects to
# the local PostgreSQL in .tools/pgsql, against the database
# `scripts/dev/verify_migrations_locally.sh` leaves behind. Run that first.
#
#   bash scripts/dev/verify_migrations_locally.sh
#   bash scripts/dev/check_checkin_race.sh
#
# Exits non-zero unless the scan is refused, the excuse survives, and the
# attempt is recorded as failed.
# ============================================================================
set -uo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_ROOT"

PG_BIN="$REPO_ROOT/.tools/pgsql/bin"
PG_PORT="${PG_PORT:-55435}"
DB="${DB:-rhs_local_check}"

if [[ ! -x "$PG_BIN/psql" ]]; then
  echo "No PostgreSQL client at $PG_BIN/psql — see scripts/migrate/README.md." >&2
  exit 1
fi
export PATH="$PG_BIN:$PATH"
export PGCLIENTENCODING=UTF8
export PGHOST=127.0.0.1 PGPORT="$PG_PORT" PGUSER=postgres

if ! pg_isready -q 2>/dev/null; then
  echo "Local PostgreSQL is not running — run scripts/dev/verify_migrations_locally.sh first." >&2
  exit 1
fi

if ! psql -q -X -d "$DB" -c 'select 1 from public.checkin_sessions limit 1' >/dev/null 2>&1; then
  echo "SKIP: $DB has no public.checkin_sessions — run scripts/dev/verify_migrations_locally.sh first." >&2
  exit 1
fi

ENS='4b000000-0000-4000-8000-0000000000a1'
DIR='4b000000-0000-4000-8000-000000000001'
STU='4b000000-0000-4000-8000-000000000002'
EVENT='4b000000-0000-4000-8000-000000000101'
SESSION='4b000000-0000-4000-8000-000000000201'

WORK="$(mktemp -d)"

cleanup() {
  # `events.ensemble_id` is ON DELETE RESTRICT, so the event goes first; its
  # attendance, sessions and audit rows cascade from it.
  psql -q -X -d "$DB" -v ON_ERROR_STOP=1 >/dev/null 2>&1 <<SQL
delete from public.checkin_attempts where actor_id = '$STU';
delete from public.events where ensemble_id = '$ENS';
delete from public.ensembles where id = '$ENS';
delete from public.profiles where id in ('$DIR', '$STU');
SQL
}
trap 'rm -rf "$WORK"; cleanup' EXIT
cleanup

psql -q -X -d "$DB" -v ON_ERROR_STOP=1 >/dev/null <<SQL
insert into public.ensembles (id, slug, name, active)
values ('$ENS', 'ck-race-check', 'CK Race Check', true);

insert into public.profiles (id, auth_user_id, full_name, display_name) values
  ('$DIR', 'ck-race-dir', 'CK Race Director', 'CK Race Director'),
  ('$STU', 'ck-race-stu', 'CK Race Student',  'CK Race Student');

insert into public.memberships (user_id, ensemble_id, roles, active) values
  ('$DIR', '$ENS', '{director}', true),
  ('$STU', '$ENS', '{student}',  true);

insert into public.events
  (id, ensemble_id, name, type, event_type, date, end_date, all_day,
   checkin_mode, attendance_requirement, late_minutes, archived)
values
  ('$EVENT', '$ENS', 'CK Race Rehearsal', 'Rehearsal', 'rehearsal',
   now() - interval '30 minutes', now() + interval '90 minutes', false,
   'qr', 'required', 10, false);

insert into public.checkin_sessions (id, event_id, created_by, token, entry_code, expires_at)
values ('$SESSION', '$EVENT', '$DIR', repeat('c3', 24), 'CKRACE23', now() + interval '5 minutes');

-- The row as it stands when the race starts: present.
insert into public.attendance_records
  (event_id, student_id, attended, checked_in_at, status, is_late, marked_by)
values ('$EVENT', '$STU', true, now(), 'present', false, '$DIR');
SQL

echo "=== staff excuse (uncommitted) vs student scan ==="

# A: turn the mark into an excuse and hold the row lock for 2.5 seconds.
psql -q -X -d "$DB" -v ON_ERROR_STOP=1 >"$WORK/a.out" 2>&1 <<SQL &
begin;
update public.attendance_records
   set status = 'excused', attended = false, is_late = false, checked_in_at = null
 where event_id = '$EVENT' and student_id = '$STU';
select pg_sleep(2.5);
commit;
SQL
PID_A=$!

sleep 0.5

# B: the student's scan. Its pre-check reads the old committed `present` row, so
# it reaches the conflict update and waits for A to finish. One transaction: the
# JWT claims setting is transaction-local, exactly as PostgREST makes it.
START_MS=$(date +%s%N)
psql -q -X -d "$DB" -t -A -v ON_ERROR_STOP=1 >"$WORK/b.out" 2>&1 <<SQL
begin;
select set_config('request.jwt.claims', '{"sub":"ck-race-stu","role":"authenticated"}', true);
select 'RESULT=' || coalesce(r ->> 'ok', 'null') || '|' || coalesce(r ->> 'message', '')
  from (select public.record_checkin_for_session('$SESSION', '$STU') as r) s;
commit;
SQL
RC_B=$?
ELAPSED_MS=$(( ($(date +%s%N) - START_MS) / 1000000 ))
RESULT="$(grep -o 'RESULT=.*' "$WORK/b.out" | tail -1 || true)"
wait "$PID_A"; RC_A=$?

echo "session A (excuse): rc=$RC_A"
echo "session B (scan):   rc=$RC_B  ${RESULT:-<no result>}  (${ELAPSED_MS}ms)"
[[ "$RC_A" -eq 0 ]] || { echo "FAIL: the excusing session errored"; sed 's/^/       /' "$WORK/a.out"; exit 1; }
[[ "$RC_B" -eq 0 ]] || { echo "FAIL: the scanning session errored"; sed 's/^/       /' "$WORK/b.out"; exit 1; }

FAILED=0
# Proof the scan actually blocked on the uncommitted excuse. A fast answer means
# it took the ordinary pre-check path and this run proved nothing about the race.
[[ "$ELAPSED_MS" -ge 1000 ]] || {
  echo "FAIL: the scan returned in ${ELAPSED_MS}ms — it never blocked, so the race was not exercised"
  FAILED=1
}
[[ "$RESULT" == 'RESULT=false|'*'excused'* ]] || {
  echo "FAIL: the scan was not refused with the excuse message (got ${RESULT:-nothing})"
  FAILED=1
}

STILL_EXCUSED="$(psql -q -X -d "$DB" -t -A -c "
  select status || '|' || attended from public.attendance_records
   where event_id = '$EVENT' and student_id = '$STU';")"
[[ "$STILL_EXCUSED" == 'excused|false' ]] || {
  echo "FAIL: the excuse did not survive the scan (row is ${STILL_EXCUSED:-missing})"
  FAILED=1
}

ATTEMPT_FAILED="$(psql -q -X -d "$DB" -t -A -c "
  select success from public.checkin_attempts
   where actor_id = '$STU' and event_id = '$EVENT'
   order by created_at desc limit 1;")"
[[ "$ATTEMPT_FAILED" == 'f' ]] || {
  echo "FAIL: the refused scan was recorded as a successful attempt (success=${ATTEMPT_FAILED:-none})"
  FAILED=1
}

[[ $FAILED -eq 0 ]] || exit 1

echo "the scan blocked on the excuse, was refused, the excuse survived, the attempt stayed failed"
echo
echo "CHECK-IN RACE PASSED"
