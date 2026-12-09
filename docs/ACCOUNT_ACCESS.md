# An account that looks banned

How to find out why somebody cannot get in, and the smallest safe way to fix it.
Written 2026-12-09 for the reliability sprint. It records what the code does; it
does not change any policy.

**Nobody is unbanned automatically.** Every step below is a read until the last
one, and the last one is a decision the owner or a director makes.

---

## 1. What "banned" can actually be here

The product has no ban feature. An account that appears banned is one of these,
in the order they are most likely:

| # | State | What the person sees | Where it comes from |
| --- | --- | --- | --- |
| 1 | `profiles.deactivated = true` **and** their membership is `active = false` | Sign-in works, then the join screen refuses with **"This account has been paused — talk to your director."** | `deactivate_member()` ([016](../supabase/migrations/016_ensemble_rpcs.sql)). It sets `profiles.deactivated` only when the person has no other active membership. |
| 2 | The membership is gone | Sign-in works, then the join screen asks for a code. The code works and they rejoin. | `remove_member()` ([031](../supabase/migrations/031_program_sections_and_removal.sql)) — a complete removal from one program, deliberately not a ban. |
| 3 | Supabase Auth itself is refusing | Sign-in fails with **"User is banned"** (or "Invalid login credentials"). | The Supabase dashboard, Authentication → Users → the account's **Banned** flag, or `auth.users.banned_until`. **The app never writes this.** |
| 4 | A rate limit | **"Too many attempts — try again in a minute."** on a check-in, or a join code that "isn't right" after several tries | 5 failed check-ins per actor per event in 2 minutes; 5 failed join codes per IP in 2 minutes; Supabase's own auth limits. Nothing is blocked permanently. |
| 5 | Two people rows for one person | Sign-in works, the app looks empty or shows no attendance history, and staff see the same name twice on the roster | A pre-existing `profiles` row with `auth_user_id = null` plus the row created when the account joined. [AUTH_MIGRATION.md §4](AUTH_MIGRATION.md) is the procedure; do not delete either row. |
| 6 | The session was not restored | They are signed out again after a refresh, or land on the join screen on a second device | Device storage was cleared, a private window, or a different browser profile. Signing in again is the fix; there is nothing to repair on the server. |

The interface never says "banned". If the person reports a sentence, the table
above maps it to the state.

---

## 2. Read-only checks

Run these in the Supabase SQL editor **or** any read-only connection. None of
them changes anything.

```sql
-- 1. The account and the person row behind it.
select p.id            as profile_id,
       p.full_name,
       p.deactivated,
       p.auth_user_id,
       u.email,
       u.banned_until,
       u.email_confirmed_at
  from public.profiles p
  left join auth.users u on u.id = p.auth_user_id
 where lower(coalesce(u.email, '')) = lower('person@example.edu');
```

- `auth_user_id` null → the account is not linked to a person (case 5).
- `banned_until` in the future → Supabase Auth is refusing (case 3).
- `deactivated = true` → case 1, confirmed by the next query.

```sql
-- 2. Their memberships, paused rows included.
select m.ensemble_id, e.name as program, m.active, m.roles, m.section_id
  from public.memberships m
  join public.ensembles e on e.id = m.ensemble_id
 where m.user_id = '<profile_id>';
```

No row at all → case 2 (removed) or they never joined. A row with
`active = false` → case 1.

```sql
-- 3. A second person row with the same name.
select id, full_name, auth_user_id, created_at
  from public.profiles
 where lower(full_name) like '%last name%'
 order by created_at;
```

Two rows, one with `auth_user_id` and one without → case 5.

```sql
-- 4. Were they refused recently? (Check-ins only; join codes are not logged per person.)
select event_id, success, created_at
  from public.checkin_attempts
 where actor_id = '<profile_id>'
 order by created_at desc
 limit 20;
```

Several `success = false` rows inside two minutes → case 4.

---

## 3. Safe recovery, one cause at a time

**Case 1 — paused.** The director reactivates from their own signed-in session
(the RPC derives the caller; the SQL editor has no signed-in user, so it would
answer "Not signed in."). There is no button for this by decision
([FEATURE_DECISIONS](FEATURE_DECISIONS.md) §1: no member-deactivation button).

```sql
-- Run as the program's director, e.g. from a psql session with their JWT,
-- or use the two statements below in a reviewed transaction instead.
select public.reactivate_member('<ensemble_id>', '<profile_id>');
```

If the RPC cannot be called by the director, the operator runs this reviewed
pair and nothing more:

```sql
begin;
update public.memberships set active = true
 where user_id = '<profile_id>' and ensemble_id = '<ensemble_id>';
update public.profiles set deactivated = false
 where id = '<profile_id>'
   and exists (select 1 from public.memberships m
                where m.user_id = public.profiles.id and m.active);
commit;
```

The second statement is deliberately conditional: it must not un-pause an
account that has no active membership anywhere. Never run
`update public.profiles set deactivated = false` without a `where`.

**Case 2 — removed.** Nothing to repair. Give the person the program's join
code; `join_program()` puts them back. Their old attendance in that program was
deleted by `remove_member()`, by design.

**Case 3 — Supabase Auth ban.** Confirm the row with query 1 and check the
dashboard. Unbanning is an owner decision and, per `AGENTS.md`, a production
security setting: get approval, then clear **Banned** in Authentication → Users.
Do not delete the auth user to "reset" it — that orphans the profile and every
attendance row that points at it.

**Case 4 — rate limit.** Wait two minutes and retry. If it repeats, look for the
actual cause (a wrong code on the wall, a shared school IP), not a limit to
raise.

**Case 5 — two person rows.** Follow [AUTH_MIGRATION.md §4](AUTH_MIGRATION.md).
The rule: link the account to the row that has the history, keep the other row
until its attendance is moved, and never delete a profile that has attendance.

**Case 6 — session.** Ask them to sign in again on the device. If a second
device shows the join screen, it is case 2, not a session problem.

---

## 4. What not to do

- Do not delete an `auth.users` row to "start clean". Account deletion has a
  supported path (`delete-account`, migration 025) that keeps attendance
  de-identified.
- Do not bulk-clear `profiles.deactivated`.
- Do not change Supabase Auth settings, rotate keys or disable a provider to
  fix one account.
- Do not add a ban feature to the interface to make this quicker. It does not
  exist by decision.
