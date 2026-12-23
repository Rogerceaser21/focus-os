# Switch off the Dreamlit login `dreamlit_app`, then clean up (two migrations)

This replaces the earlier single migration. That one was already tried at 18:27 UTC, failed at `DROP ROLE` with error 2BP01 and rolled back completely, so the database is still as the P1 to P9 check found it.

## Migration 1 (meets the goal on its own)

Applied as its own migration call, SQL unchanged:

```sql
-- Dreamlit must not be able to read anything (Igor, 23 Dec 2026). Part 1 of 2.
-- 1. Switch off the login and clear its password: it can no longer connect.
ALTER ROLE dreamlit_app NOLOGIN PASSWORD NULL;
-- 2. End its membership of the signed-in users' role.
REVOKE authenticated FROM dreamlit_app;
-- 3. End any open connection of that login.
SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'dreamlit_app';
-- 4. Stop new objects made by postgres from granting it rights.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE ALL ON TABLES FROM dreamlit_app;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE ALL ON SEQUENCES FROM dreamlit_app;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE ALL ON FUNCTIONS FROM dreamlit_app;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE ALL ON SCHEMAS FROM dreamlit_app;
```

If it fails: no change, no retry. Report the exact error text and stop.

## Migration 2 (best-effort clean-up)

Applied as a second, separate migration call, only after migration 1 has applied:

```sql
-- Dreamlit must not be able to read anything (Igor, 23 Dec 2026). Part 2 of 2.
-- Remove the rights and rules the login still holds, then delete the login.
DROP OWNED BY dreamlit_app;
DROP ROLE dreamlit_app;
```

If it fails: no change, no retry. Migration 1 stays. Report the exact error text and any warnings, then go on to the checks.

## Checks afterwards

Run the five read-only checks one at a time and report the raw rows:

- `rolname, rolcanlogin`
- `member_of_other_roles`
- `dreamlit_default_rights_left`
- `dreamlit_policies_left`
- `dreamlit_table_rights_left`

## Files and commit

- Commit only the new migration file or files, plus the plan archive if added.
- If `src/integrations/supabase/types.ts` is regenerated, restore it from the last commit.
- Report the commit id.

## What will not change

- No code files, edge functions, other roles, tables, policies, grants, functions or settings.
- The `dreamlit` schema and its tables stay.
- Nothing is deployed and the front end is not published.

## Risks

- Migration 2 is expected to fail the same way as the 18:27 attempt (rights on `auth`, `storage` and `realtime` objects that the migration login cannot remove). In that case the login stays in the database, switched off and without a password, and the Dreamlit policies and table rights remain listed but unusable for signing in.
- If migration 2 fails, a failed migration may leave no file in the repository; the commit would then hold only migration 1.
- The four default-rights lines in migration 1 match what P4 showed (rights on objects made by `postgres`, not tied to one schema). I have not confirmed that the migration login may revoke the `authenticated` membership; if it may not, migration 1 fails as a whole and I stop.
