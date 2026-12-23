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