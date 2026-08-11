-- Run in the production Supabase SQL Editor after the payment audit is done.
-- This removes only the temporary audit login, its sessions, and its views.

REVOKE CONNECT ON DATABASE postgres FROM current_payment_audit_ro;

SELECT pg_terminate_backend(pid)
FROM pg_stat_activity
WHERE usename = 'current_payment_audit_ro'
  AND pid <> pg_backend_pid();

DROP SCHEMA IF EXISTS current_payment_audit CASCADE;
DROP ROLE IF EXISTS current_payment_audit_ro;
