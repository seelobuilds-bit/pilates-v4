-- Breeze (the studio owner's assistant): read-only access to a studio's own data, walled off
-- inside the database. Additive only: two new schemas, one new database role, views and two
-- small tables. No existing table, row or privilege changes. Safe to run twice.
--
-- How the wall works (none of it relies on the AI behaving):
--   1. A separate database login, breeze_reader, that can do one thing: SELECT from the views in
--      the "breeze" schema. It has no rights on any real table, cannot switch to another role,
--      and is limited to 4 connections so it can never use up the website's own.
--   2. Every view shows only the rows of ONE studio: the studio named by a one-time ticket.
--      Only the website (its normal, trusted database login) can issue a ticket, after it has
--      checked who is signed in. breeze_reader cannot make, read or guess tickets.
--   3. Without a valid ticket every view is empty. So the login on its own opens nothing.
--   4. No view contains passwords, card or payment-provider details, emails, phone numbers,
--      addresses, health notes or staff pay.

CREATE SCHEMA IF NOT EXISTS breeze;
CREATE SCHEMA IF NOT EXISTS breeze_private;
REVOKE ALL ON SCHEMA breeze FROM PUBLIC;
REVOKE ALL ON SCHEMA breeze_private FROM PUBLIC;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'breeze_reader') THEN
    CREATE ROLE breeze_reader LOGIN NOINHERIT NOCREATEDB NOCREATEROLE NOREPLICATION CONNECTION LIMIT 4;
  END IF;
END $$;

ALTER ROLE breeze_reader SET statement_timeout = '10s';
ALTER ROLE breeze_reader SET lock_timeout = '2s';
ALTER ROLE breeze_reader SET idle_in_transaction_session_timeout = '20s';
ALTER ROLE breeze_reader SET search_path = breeze;

-- One-time tickets, issued by the website for the signed-in owner's studio.
CREATE TABLE IF NOT EXISTS breeze_private.ticket (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    studio_id text NOT NULL,
    expires_at timestamptz NOT NULL
);
-- Which studio the current transaction may see. Rows never outlive their transaction.
CREATE TABLE IF NOT EXISTS breeze_private.scope (
    txid bigint PRIMARY KEY,
    studio_id text NOT NULL
);
-- The reader login's own password, kept where only the website's trusted login can read it,
-- so no new secret has to be set up anywhere else. On its own it opens nothing (see 3 above).
CREATE TABLE IF NOT EXISTS breeze_private.reader_login (
    only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
    password text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE breeze_private.ticket ENABLE ROW LEVEL SECURITY;
ALTER TABLE breeze_private.scope ENABLE ROW LEVEL SECURITY;
ALTER TABLE breeze_private.reader_login ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA breeze_private FROM PUBLIC, breeze_reader;

DO $$
DECLARE
  new_password text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM breeze_private.reader_login) THEN
    new_password := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
    EXECUTE format('ALTER ROLE breeze_reader PASSWORD %L', new_password);
    INSERT INTO breeze_private.reader_login (password) VALUES (new_password);
  END IF;
END $$;

-- Turns a ticket into "this transaction may see this studio". A ticket that is unknown or out
-- of date is refused, and a transaction can only ever be given one studio.
CREATE OR REPLACE FUNCTION breeze_private.open_scope(p_ticket uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_studio text;
BEGIN
  SELECT t.studio_id INTO v_studio FROM breeze_private.ticket t WHERE t.id = p_ticket AND t.expires_at > now();
  IF v_studio IS NULL THEN
    RAISE EXCEPTION 'breeze: ticket refused';
  END IF;
  IF EXISTS (SELECT 1 FROM breeze_private.scope s WHERE s.txid = txid_current()) THEN
    RAISE EXCEPTION 'breeze: scope already set';
  END IF;
  INSERT INTO breeze_private.scope (txid, studio_id) VALUES (txid_current(), v_studio);
END $$;

CREATE OR REPLACE FUNCTION breeze_private.current_studio() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT s.studio_id FROM breeze_private.scope s WHERE s.txid = txid_current()
$$;

REVOKE ALL ON FUNCTION breeze_private.open_scope(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION breeze_private.current_studio() FROM PUBLIC;
GRANT USAGE ON SCHEMA breeze_private TO breeze_reader;
GRANT EXECUTE ON FUNCTION breeze_private.open_scope(uuid) TO breeze_reader;
GRANT EXECUTE ON FUNCTION breeze_private.current_studio() TO breeze_reader;

-- The views. security_barrier stops any clever condition from being run before the studio filter.
-- The studio is looked up once per query (a sub-select), not once per row.
CREATE OR REPLACE VIEW breeze.clients WITH (security_barrier = true) AS
SELECT c."id" AS id, c."firstName" AS first_name, c."lastName" AS last_name, c."createdAt" AS joined_at,
       c."isActive" AS is_active, c."credits" AS credits, c."isGuest" AS is_guest,
       c."marketingEmailOptIn" AS email_marketing_ok, c."marketingSmsOptIn" AS sms_marketing_ok
FROM public."Client" c WHERE c."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.class_types WITH (security_barrier = true) AS
SELECT t."id" AS id, t."name" AS name, t."duration" AS duration_minutes, t."capacity" AS capacity,
       t."price" AS price, t."isActive" AS is_active
FROM public."ClassType" t WHERE t."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.locations WITH (security_barrier = true) AS
SELECT l."id" AS id, l."name" AS name, l."city" AS city, l."timezone" AS timezone, l."isActive" AS is_active
FROM public."Location" l WHERE l."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.instructors WITH (security_barrier = true) AS
SELECT t."id" AS id, u."firstName" AS first_name, u."lastName" AS last_name, t."isActive" AS is_active,
       t."createdAt" AS joined_at
FROM public."Teacher" t JOIN public."User" u ON u."id" = t."userId"
WHERE t."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.classes WITH (security_barrier = true) AS
SELECT s."id" AS id, s."classTypeId" AS class_type_id, s."teacherId" AS instructor_id, s."locationId" AS location_id,
       s."startTime" AS starts_at, s."endTime" AS ends_at, s."capacity" AS capacity
FROM public."ClassSession" s WHERE s."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.bookings WITH (security_barrier = true) AS
SELECT b."id" AS id, b."clientId" AS client_id, b."classSessionId" AS class_id, b."status"::text AS status,
       b."paidAmount" AS paid_amount, b."createdAt" AS booked_at, b."cancelledAt" AS cancelled_at,
       b."cancellationReason" AS cancellation_reason
FROM public."Booking" b WHERE b."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.payments WITH (security_barrier = true) AS
SELECT p."id" AS id, p."clientId" AS client_id, p."amount" AS amount, p."currency" AS currency,
       p."status"::text AS status, p."origin"::text AS paid_for, p."collectionMethod"::text AS how_paid,
       p."description" AS description, p."refundedAmount" AS refunded_amount, p."refundedAt" AS refunded_at,
       p."locationId" AS location_id, p."createdAt" AS paid_at
FROM public."Payment" p WHERE p."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.memberships WITH (security_barrier = true) AS
SELECT m."id" AS id, m."clientId" AS client_id, m."kind" AS kind, m."status" AS status, m."title" AS title,
       m."autoRenew" AS auto_renew, m."creditsPerInterval" AS credits_per_interval,
       m."pricePerCycle" AS price_per_cycle, m."currency" AS currency, m."billingInterval" AS billing_interval,
       m."startDate" AS start_date, m."endDate" AS end_date, m."nextChargeAt" AS next_charge_at,
       m."cancelledAt" AS cancelled_at, m."locationId" AS location_id, m."createdAt" AS created_at
FROM public."ClientBookingPlan" m WHERE m."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.email_campaigns WITH (security_barrier = true) AS
SELECT c."id" AS id, c."name" AS name, c."channel"::text AS channel, c."status"::text AS status,
       c."subject" AS subject, c."sentAt" AS sent_at, c."totalRecipients" AS recipients,
       c."sentCount" AS sent, c."deliveredCount" AS delivered, c."openedCount" AS opened,
       c."clickedCount" AS clicked, c."createdAt" AS created_at
FROM public."Campaign" c WHERE c."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.waitlist WITH (security_barrier = true) AS
SELECT w."id" AS id, w."clientId" AS client_id, w."classSessionId" AS class_id, w."status"::text AS status,
       w."position" AS position, w."createdAt" AS joined_at
FROM public."Waitlist" w WHERE w."studioId" = (SELECT breeze_private.current_studio());

GRANT USAGE ON SCHEMA breeze TO breeze_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA breeze TO breeze_reader;
