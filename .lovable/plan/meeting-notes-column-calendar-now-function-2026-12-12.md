# Meeting notes column + calendar-now function

## Steps
1. Apply the attached migration SQL unchanged with the migration tool: `alter table public.focusos_meetings add column if not exists notes text;`. No other DDL, grants or extensions. The migration tool picks the file name itself, so the file will get a tool-generated name rather than `20261212150000_focusos_meetings_notes.sql`. The SQL inside stays byte for byte the same.
2. After the migration runs, `src/integrations/supabase/types.ts` regenerates automatically with `notes: string | null`. I won't hand-edit it.
3. Write the five files exactly as they are in the attachment, copied straight from it by line range, so no bytes are retyped:
   - supabase/functions/_shared/gemini.ts (replace)
   - supabase/functions/_shared/meetingNotes.ts (new)
   - supabase/functions/focusos-process-meeting/index.ts (replace)
   - supabase/functions/focusos-transcribe-meeting/index.ts (replace)
   - supabase/functions/focusos-calendar-now/index.ts (new)
4. verify_jwt: `supabase/config.toml` has no entry for focusos-calendar-freebusy or focusos-push-to-calendar, so they use the platform default (`verify_jwt = false`, with auth checked in code). focusos-calendar-now follows the same pattern, so config.toml stays unchanged.
5. Deploy only focusos-process-meeting, focusos-transcribe-meeting and focusos-calendar-now.

## Verification
- A read-only query confirms that `focusos_meetings.notes` exists as text and is nullable.
- Each deploy reports success.
- OPTIONS on each of the three functions returns 200.
- An unauthenticated POST to focusos-calendar-now returns 401.
- `git diff --stat` shows only the five function files, the migration and types.ts. package.json, the lock files and React files are unchanged.

## Notes
- focusos-poll-stuck-meetings also imports `_shared/gemini.ts`, but it is not in the deploy list. It keeps running its already-deployed copy until it is next deployed.
