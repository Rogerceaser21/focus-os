# Remove the Dreamlit SQL runner

Make only the two approved changes. The current `focusos-admin-reset-password` function contains the four-line RPC caller at lines 57–60, followed by the blank line to remove.

## 1. Drop the SQL-runner function

Create one new migration containing exactly:

```sql
-- Delete the SQL-runner function that Dreamlit left in the shared database.
-- Lovable security email of 23 Dec 2026; Igor approved the delete on 23 Dec 2026.
-- It ran any SQL text it was sent. No app needs it: the only caller was
-- focusos-admin-reset-password, and that call is removed in the same change.
-- IF EXISTS keeps this safe on any database that never had the function.
DROP FUNCTION IF EXISTS public.dreamlit_auth_admin_executor(text);
```

Apply that migration unchanged. Make no other database change: do not touch the `dreamlit_app` role, the `dreamlit` schema, any policy, grant, table, trigger, setting, or other function.

## 2. Remove its only caller

In `supabase/functions/focusos-admin-reset-password/index.ts`, delete exactly these four code lines and the blank line immediately after them:

```ts
    const { error: patchError } = await supabase.rpc('dreamlit_auth_admin_executor', {
      command: "UPDATE auth.users SET email_change = '' WHERE email_change IS NULL"
    });
    if (patchError) console.warn('Self-healing patch warning (non-fatal):', patchError.message);
```

Change no other line or file. Deploy only `focusos-admin-reset-password`; do not deploy another function or publish the front end.

## Verification and commit

Run the requested read-only checks separately and report their raw rows:

```sql
SELECT to_regprocedure('public.dreamlit_auth_admin_executor(text)') AS still_exists;
SELECT count(*) AS functions_named_like_it FROM pg_proc WHERE proname = 'dreamlit_auth_admin_executor';
```

Expected results: `still_exists` is `NULL`; `functions_named_like_it` is `0`.

Confirm the diff contains only the new migration and the one edited function file, plus plan archive files added by the planning process. Commit only those files and report the commit id.
