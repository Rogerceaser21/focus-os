# Focus OS MCP annotations and local-day filtering

## Scope
Change only `supabase/functions/focusos-mcp/index.ts`, using the ten supplied edits verbatim, then deploy only `focusos-mcp`.

The current file still compares `due_today` with the UTC date string and has none of the requested tool annotations, `time_zone`, or `include_description` inputs.

## Implementation
1. Insert the supplied annotation constants and local-time helpers immediately before `function ok(text: unknown) {`, preserving the requested blank line.
2. Add `annotations: READ_ONLY` to `list_projects`.
3. Replace the specified `list_tasks` description, schema, and handler opening exactly as supplied. Keep the existing ordering, limit, query execution, error handling, and return lines unchanged.
4. Add `annotations: READ_ONLY` to `get_task`, `list_meetings`, `get_meeting`, `search`, and `get_task_images`.
5. Add `annotations: SAFE_WRITE` to `complete_task`.
6. Review the diff to confirm there are no additional edits, reformatting, or file changes.

## Technical details
- `due_today` will filter with `due_date >= localDayRangeUtc(...).start` and `due_date < localDayRangeUtc(...).end`.
- The default zone is `Asia/Dubai`; an invalid supplied zone falls back to that default.
- `include_description: false` selects the lighter column list; omitting it retains descriptions.
- No migration, frontend change, dependency change, lockfile change, configuration change, or other function deployment.

## Verification and deployment
1. Run `deno check supabase/functions/focusos-mcp/index.ts`.
2. Confirm the final diff contains only `supabase/functions/focusos-mcp/index.ts` and reports 77 additions and 3 deletions.
3. Deploy only `focusos-mcp` and report any deployment error.
4. Using an existing authorized MCP connection without exposing its credential, inspect `tools/list` and confirm:
   - `readOnlyHint: true` on `list_tasks`, `list_projects`, `get_task`, `list_meetings`, `get_meeting`, `search`, and `get_task_images`.
   - `idempotentHint: true` on `complete_task`.
   - `list_tasks` accepts `time_zone` and `include_description`.
5. Call `list_tasks` with `due_today: true` and verify returned `due_date` values fall inside the computed Dubai local-day interval. If the account has no tasks due today, report that the empty result does not positively exercise the filter rather than creating test data.
6. Commit the single-file change with a message describing the MCP annotations and local-day fix.
