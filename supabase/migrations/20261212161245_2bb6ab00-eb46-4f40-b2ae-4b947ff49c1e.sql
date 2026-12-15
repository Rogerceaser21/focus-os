-- Meeting notes (Focus OS task 8e67e8e5, 2026-12-12): the user's own notes typed while a
-- meeting records. Read by the summary prompt when non-empty. Column only, no other DDL.
alter table public.focusos_meetings add column if not exists notes text;
