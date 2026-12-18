-- Run once per deployment with psql as the migration owner.
-- This script does not create a login or change the app role.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path = pg_catalog;
DO $$
BEGIN
 IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='taskilo_reporting') THEN
   CREATE ROLE taskilo_reporting NOLOGIN NOSUPERUSER NOINHERIT NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
 ELSIF EXISTS (SELECT FROM pg_roles WHERE rolname='taskilo_reporting' AND (rolsuper OR rolcanlogin OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication))
 OR EXISTS (SELECT FROM pg_auth_members WHERE member='taskilo_reporting'::regrole) THEN
   RAISE EXCEPTION 'Use a dedicated, unprivileged taskilo_reporting role';
 END IF;
 IF EXISTS (SELECT FROM pg_class c WHERE c.relnamespace='public'::regnamespace
  AND c.relkind IN ('r','v','m','p','f') AND has_any_column_privilege('taskilo_reporting',c.oid,'SELECT,INSERT,UPDATE,REFERENCES')) THEN
   RAISE EXCEPTION 'Reporting role already has application privileges';
 END IF;
END $$;
CREATE SCHEMA IF NOT EXISTS taskilo_reports;
REVOKE ALL ON SCHEMA taskilo_reports FROM PUBLIC;
CREATE OR REPLACE VIEW taskilo_reports.daily_access WITH (security_barrier=true) AS
 SELECT "createdAt"::date AS day_utc,
 count(*) FILTER (WHERE type='auth.sign_in') AS sign_ins,
 count(DISTINCT "userId") FILTER (WHERE type='auth.sign_in') AS signed_in_accounts,
 count(*) FILTER (WHERE type='auth.sign_in.failed') AS failed_sign_ins,
 count(*) FILTER (WHERE type='auth.sign_up') AS registrations,
 count(*) FILTER (WHERE type='rate_limit.hit') AS rate_limits
 FROM public.security_events
 WHERE "createdAt">=date_trunc('day',now() AT TIME ZONE 'UTC') - interval '89 days'
 GROUP BY 1;
CREATE OR REPLACE VIEW taskilo_reports.daily_runs WITH (security_barrier=true) AS
 SELECT "createdAt"::date AS day_utc, count(*) AS runs,
 count(*) FILTER (WHERE status='failed') AS failed,
 count(*) FILTER (WHERE status='completed') AS completed,
 count(*) FILTER (WHERE trigger='routine') AS routine_runs
 FROM public.runs WHERE "createdAt">=date_trunc('day',now() AT TIME ZONE 'UTC') - interval '89 days' GROUP BY 1;
CREATE OR REPLACE VIEW taskilo_reports.operations WITH (security_barrier=true) AS
 SELECT pg_database_size(current_database()) AS database_bytes,
 (SELECT count(*) FROM public.runs WHERE status='queued') AS queued,
 (SELECT count(*) FROM public.runs WHERE status='running') AS running,
 (SELECT count(*) FROM public.runs WHERE status='failed' AND "completedAt">=(now() AT TIME ZONE 'UTC')-interval '1 hour') AS failed_last_hour,
 (SELECT count(*) FROM public.security_events WHERE type='auth.sign_in.failed' AND "createdAt">=(now() AT TIME ZONE 'UTC')-interval '15 minutes') AS failed_sign_ins_last_15m;
REVOKE ALL ON taskilo_reports.daily_access,taskilo_reports.daily_runs,taskilo_reports.operations FROM PUBLIC;
GRANT USAGE ON SCHEMA taskilo_reports TO taskilo_reporting;
GRANT SELECT ON taskilo_reports.daily_access,taskilo_reports.daily_runs,taskilo_reports.operations TO taskilo_reporting;
COMMIT;
