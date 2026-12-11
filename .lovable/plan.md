# Add the focusos_task_drafts table (database only)

## What gets applied
One new migration with the supplied SQL (the version with grants), unchanged:
- Table `public.focusos_task_drafts` and index `focusos_task_drafts_user_updated_idx`
- RLS on. Privileges: revoke all from anon and authenticated; authenticated gets SELECT/INSERT/UPDATE/DELETE; service_role gets ALL
- 4 own-row policies (select, insert, update, delete) for `authenticated`
- Function and trigger `focusos_task_drafts_touch_updated_at` (BEFORE UPDATE)
- pg_cron job `focusos_task_drafts_cleanup`, daily at 03:17 UTC (1 run per day), which deletes drafts not updated for 30 days. Only the job with this name is unscheduled and rescheduled.

## Not touched
No other table, policy, function, grant, edge function, secret or setting. No pg_cron extension or grant changes. No `src/` change apart from the automatic `types.ts` regeneration. No change to package.json or lock files. No publish.

## Checks after applying (read-only)
1. `pg_class.relrowsecurity` is true, and `pg_policies` lists exactly the 4 policies.
2. `pg_trigger` has `focusos_task_drafts_touch_updated_at`.
3. `cron.job` has exactly one row named `focusos_task_drafts_cleanup` with schedule `17 3 * * *`.
4. `information_schema.role_table_grants` shows SELECT/INSERT/UPDATE/DELETE for authenticated and nothing for anon.
5. A signed-out (anon key) REST select returns no rows, or a permission error.
6. `git status` shows no change to package.json, package-lock.json or bun.lockb.
