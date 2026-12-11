# Add the focusos_task_drafts table (database only)

## What gets applied
One new migration with the supplied SQL, unchanged:
- Table `public.focusos_task_drafts` and index `focusos_task_drafts_user_updated_idx`
- RLS on, with 4 own-row policies (select, insert, update, delete) for `authenticated`
- Function and trigger `focusos_task_drafts_touch_updated_at` (BEFORE UPDATE)
- pg_cron job `focusos_task_drafts_cleanup`, daily at 03:17 UTC (1 run per day), which deletes drafts not updated for 30 days. Only the job with this name is unscheduled and rescheduled.

## Not touched
No other table, policy, function, edge function, secret or setting. No `src/` change apart from the automatic `types.ts` regeneration. No change to package.json or lock files. No publish.

## Checks after applying (read-only)
1. `pg_class.relrowsecurity` is true for the table, and `pg_policies` lists exactly the 4 policies.
2. `pg_trigger` has `focusos_task_drafts_touch_updated_at`.
3. `cron.job` has exactly one row named `focusos_task_drafts_cleanup` with schedule `17 3 * * *`.
4. A signed-out (anon key) REST select on `focusos_task_drafts` returns no rows. It may return a permission error instead, which also shows no rows are exposed.
5. `git status` shows no change to package.json, package-lock.json or bun.lockb.

## Risk to know about
The SQL has no GRANT, as you asked. On this project, new public tables don't always get table privileges automatically. If `authenticated` has no privileges, the app's draft saves will fail with "permission denied" even though RLS is correct. Check 6 reads `information_schema.role_table_grants` for the new table and reports what it finds. If privileges are missing, I report it and change nothing; any GRANT would be a separate request from you.
