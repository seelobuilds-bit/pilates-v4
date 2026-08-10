-- TEMPORARY PRODUCTION PAYMENT AUDIT ACCESS
--
-- Run this manually in the production Supabase SQL Editor only after replacing
-- the password placeholder below with a new password-manager-generated value.
-- Do not reuse the Supabase project password and do not commit the completed
-- password anywhere.
--
-- This login receives SELECT access only to the deliberately limited views in
-- current_payment_audit. It receives no access to auth, storage, Vault,
-- provider credentials, application base tables, or database writes.

BEGIN;

DO $audit_role$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'current_payment_audit_ro') THEN
    ALTER ROLE current_payment_audit_ro
      WITH LOGIN
      PASSWORD 'REPLACE_WITH_A_NEW_RANDOM_PASSWORD'
      NOSUPERUSER
      NOCREATEDB
      NOCREATEROLE
      NOINHERIT
      NOREPLICATION
      NOBYPASSRLS
      CONNECTION LIMIT 2;
  ELSE
    CREATE ROLE current_payment_audit_ro
      WITH LOGIN
      PASSWORD 'REPLACE_WITH_A_NEW_RANDOM_PASSWORD'
      NOSUPERUSER
      NOCREATEDB
      NOCREATEROLE
      NOINHERIT
      NOREPLICATION
      NOBYPASSRLS
      CONNECTION LIMIT 2;
  END IF;
END
$audit_role$;

ALTER ROLE current_payment_audit_ro SET default_transaction_read_only = on;
ALTER ROLE current_payment_audit_ro SET statement_timeout = '60s';
ALTER ROLE current_payment_audit_ro SET lock_timeout = '2s';
ALTER ROLE current_payment_audit_ro SET idle_in_transaction_session_timeout = '60s';

GRANT CONNECT ON DATABASE postgres TO current_payment_audit_ro;

CREATE SCHEMA IF NOT EXISTS current_payment_audit AUTHORIZATION postgres;
ALTER SCHEMA current_payment_audit OWNER TO postgres;
REVOKE ALL ON SCHEMA current_payment_audit FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA current_payment_audit FROM PUBLIC;
GRANT USAGE ON SCHEMA current_payment_audit TO current_payment_audit_ro;

CREATE OR REPLACE VIEW current_payment_audit.studios
WITH (security_barrier = true)
AS
SELECT
  id,
  name,
  subdomain,
  "stripeAccountId",
  "stripeOnboardingComplete",
  "stripeChargesEnabled",
  "stripePayoutsEnabled",
  "stripeCurrency",
  "backupStripeEnabled",
  "multiStripeAccountsAllowed",
  "multiStripeAccountsEnabled",
  "locationScopedCreditsEnabled",
  "createdAt",
  "updatedAt"
FROM public."Studio";

CREATE OR REPLACE VIEW current_payment_audit.clients
WITH (security_barrier = true)
AS
SELECT
  id,
  "studioId",
  email,
  "firstName",
  "lastName",
  phone,
  "isActive",
  credits,
  "isGuest",
  "stripeCustomerId",
  "createdAt",
  "updatedAt"
FROM public."Client";

CREATE OR REPLACE VIEW current_payment_audit.locations
WITH (security_barrier = true)
AS
SELECT id, "studioId", name, timezone, "isActive", "createdAt", "updatedAt"
FROM public."Location";

CREATE OR REPLACE VIEW current_payment_audit.stripe_accounts
WITH (security_barrier = true)
AS
SELECT * FROM public."StudioStripeAccount";

CREATE OR REPLACE VIEW current_payment_audit.stripe_customers
WITH (security_barrier = true)
AS
SELECT * FROM public."ClientStripeCustomer";

CREATE OR REPLACE VIEW current_payment_audit.memberships_and_packs
WITH (security_barrier = true)
AS
SELECT * FROM public."ClientBookingPlan";

CREATE OR REPLACE VIEW current_payment_audit.billing_attempts
WITH (security_barrier = true)
AS
SELECT * FROM public."MembershipBillingAttempt";

CREATE OR REPLACE VIEW current_payment_audit.credit_grants
WITH (security_barrier = true)
AS
SELECT * FROM public."ClientCreditGrant";

CREATE OR REPLACE VIEW current_payment_audit.credit_ledger
WITH (security_barrier = true)
AS
SELECT * FROM public."ClientCreditLedger";

CREATE OR REPLACE VIEW current_payment_audit.location_credit_balances
WITH (security_barrier = true)
AS
SELECT * FROM public."ClientLocationCreditBalance";

CREATE OR REPLACE VIEW current_payment_audit.payments
WITH (security_barrier = true)
AS
SELECT * FROM public."Payment";

CREATE OR REPLACE VIEW current_payment_audit.refunds
WITH (security_barrier = true)
AS
SELECT * FROM public."PaymentRefund";

CREATE OR REPLACE VIEW current_payment_audit.bookings
WITH (security_barrier = true)
AS
SELECT * FROM public."Booking";

CREATE OR REPLACE VIEW current_payment_audit.class_sessions
WITH (security_barrier = true)
AS
SELECT
  id,
  "studioId",
  "locationId",
  "classTypeId",
  "teacherId",
  "startTime",
  "endTime",
  timezone,
  capacity,
  "createdAt",
  "updatedAt"
FROM public."ClassSession";

ALTER VIEW current_payment_audit.studios OWNER TO postgres;
ALTER VIEW current_payment_audit.clients OWNER TO postgres;
ALTER VIEW current_payment_audit.locations OWNER TO postgres;
ALTER VIEW current_payment_audit.stripe_accounts OWNER TO postgres;
ALTER VIEW current_payment_audit.stripe_customers OWNER TO postgres;
ALTER VIEW current_payment_audit.memberships_and_packs OWNER TO postgres;
ALTER VIEW current_payment_audit.billing_attempts OWNER TO postgres;
ALTER VIEW current_payment_audit.credit_grants OWNER TO postgres;
ALTER VIEW current_payment_audit.credit_ledger OWNER TO postgres;
ALTER VIEW current_payment_audit.location_credit_balances OWNER TO postgres;
ALTER VIEW current_payment_audit.payments OWNER TO postgres;
ALTER VIEW current_payment_audit.refunds OWNER TO postgres;
ALTER VIEW current_payment_audit.bookings OWNER TO postgres;
ALTER VIEW current_payment_audit.class_sessions OWNER TO postgres;

REVOKE ALL ON ALL TABLES IN SCHEMA current_payment_audit FROM PUBLIC;
GRANT SELECT ON ALL TABLES IN SCHEMA current_payment_audit TO current_payment_audit_ro;

COMMIT;

-- Safe verification: rolcanlogin must be true; every privilege flag must be false.
SELECT
  rolcanlogin,
  rolsuper,
  rolcreatedb,
  rolcreaterole,
  rolreplication,
  rolbypassrls
FROM pg_roles
WHERE rolname = 'current_payment_audit_ro';
