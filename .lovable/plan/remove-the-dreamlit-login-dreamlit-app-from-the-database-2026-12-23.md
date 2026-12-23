# Remove the Dreamlit login `dreamlit_app` from the database

## What will change

One new migration, with exactly the SQL supplied, unchanged:

```sql
-- Dreamlit must not be able to read anything (Igor, 23 Dec 2026).
-- The read-only check of 23 Dec 2026 found: dreamlit_app can log in, owns no
-- objects, has no open connection, holds read and write rights on app, auth and
-- storage tables, rights on future objects, and membership of authenticated.
-- 1. Switch off the login and clear its password.
ALTER ROLE dreamlit_app NOLOGIN PASSWORD NULL;
-- 2. End any open connection of that login.
SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'dreamlit_app';
-- 3. Remove every right, rule and future-object right the login holds.
DROP OWNED BY dreamlit_app;
-- 4. Delete the login (this also ends its membership of authenticated).
DROP ROLE dreamlit_app;
```

## What will not change

- No code files, edge functions, other roles, tables, grants, functions or settings.
- The `dreamlit` schema and its three tables stay.
- Nothing is deployed and the front end is not published.

## Steps

1. Apply the migration as one call, SQL byte for byte.
2. If it fails: do not change or retry it. Report the exact error text and stop.
3. If it applies, run the four read-only checks one at a time and report the raw rows:
   - `role_still_exists`
   - `dreamlit_policies_left`
   - `dreamlit_default_rights_left`
   - `dreamlit_table_rights_left`
   Expected: all four are 0.
4. If `src/integrations/supabase/types.ts` is regenerated, restore it from the last commit.
5. Commit only the new migration file (plus the plan archive, if added) and report the commit id.

## Known from today's read-only check (P1 to P9)

- `dreamlit_app` can log in, has 0 open connections and owns no objects.
- It holds rights on tables in `auth`, `public`, `storage`, `realtime`, `extensions`, `supabase_migrations` and `dreamlit`, on functions in `extensions`, `pgsodium`, `public`, `realtime` and `storage`, and default rights on objects made by `postgres`.
- `postgres` is a member of `dreamlit_app`; `dreamlit_app` is a member of `authenticated`.
- No trigger, event trigger or function belongs to Dreamlit.

## Risks

- `DROP OWNED BY` also removes the Dreamlit policies on `auth`, `storage` and `dreamlit` tables seen in D7. Some of those tables and the `pgsodium` functions belong to Supabase's own internal roles, so the migration login may be refused on them. If so, the whole migration rolls back, nothing changes, and I report the exact error.
- Once dropped, the login cannot be restored with its old password; Dreamlit would need to be set up again from scratch.
