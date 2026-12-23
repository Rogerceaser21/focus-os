-- Delete the SQL-runner function that Dreamlit left in the shared database.
-- Lovable security email of 23 Dec 2026; Igor approved the delete on 23 Dec 2026.
-- It ran any SQL text it was sent. No app needs it: the only caller was
-- focusos-admin-reset-password, and that call is removed in the same change.
-- IF EXISTS keeps this safe on any database that never had the function.
DROP FUNCTION IF EXISTS public.dreamlit_auth_admin_executor(text);