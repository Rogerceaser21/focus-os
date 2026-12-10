# Directory search + multi-recipient meeting email

## What changes
1. Create `supabase/functions/_shared/recipients.ts` — verbatim as supplied.
2. Replace `supabase/functions/focusos-send-meeting-email/index.ts` — verbatim as supplied. Its existing `deno.json` (maps `resend`) stays untouched.
3. Create `supabase/functions/focusos-directory-search/logic.ts` — verbatim.
4. Create `supabase/functions/focusos-directory-search/index.ts` — verbatim.
5. Deploy only `focusos-directory-search` and `focusos-send-meeting-email`.

Files are written with a shell heredoc so the bytes match exactly; no formatter runs.

## Confirmed before planning
- `focusos-directory-search/` and `_shared/recipients.ts` do not exist yet.
- `_shared/approval.ts` exports `requireApprovedUser`, returning `{ user, token }` or a 401 Response — matches what both new files use.
- `config.toml` has no entry for either function; none will be added.

## Not touched
package.json, lock files, any dependency, config.toml, migrations, `src/`, other edge functions, secrets (`GOOGLE_DIRECTORY_SA_JSON` is not read, created or requested).

## Verification after deploy
- `git diff --stat` shows only the 4 files; package.json / lock files unchanged.
- OPTIONS to `focusos-directory-search` → 200.
- POST to `focusos-directory-search` with no signed-in user (explicit anon-only Authorization) → 401 `{"error":"Not signed in"}`.
- Commit the 4 files.
