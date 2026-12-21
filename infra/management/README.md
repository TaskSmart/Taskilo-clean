# Private management rollout

Taskilo Admin can run independently of all the reporting and monitoring tools below. Keep customer traffic on the customer origin. Use separate secrets for staging and production.

## Release sequence

Before changing the running stack, keep the previous image references and environment settings available for rollback. Supply the protected configuration to Compose with its project environment or `--env-file`. The API and worker now receive only explicitly listed settings. Compare any site-specific settings with the service lists. Verify that `POSTGRES_APP_PASSWORD` matches the restricted `rakazo_app` login in the target database. Provision the role through the migration service before starting the new runtime. Keep owner credentials confined to PostgreSQL and migration work. Never paste resolved configuration into logs.

1. Back up the database and verify a restore in isolation. Apply all pending migrations, including `20261214100000_dashboard_presence` and `20270116121100_dashboard_readers`, before the API rolls out. They add restricted grants and nullable timestamps for foreground activity and requests. Previous clients can continue using their existing grants.
2. Build one image from a clean checkout with the full commit ID as the `GIT_SHA` build argument. Set `RAKAZO_IMAGE_TAG` to its unique release tag. If you use a custom registry, set `RAKAZO_IMAGE` to the repository without the tag. Remove the obsolete `TASKILO_ADMIN_IMAGE` override. The admin bundle builds with `pnpm --filter @rakazo/web build:admin`. Follow the [admin deployment steps](../../docs/taskilo-admin-dashboard-prd.md#deployment) for the proxy token, origin, additional auth origins, verified owner email and private HTTPS route. Require MFA at the private access gateway for the admin application. Confirm a fresh session requires a second factor and the normal product sign-in policy is unchanged. Keep the proxy token out of browser builds.
3. Use the images and admin Compose files. After the services become healthy, run `bash ../management/verify-release.sh "$GIT_SHA" -f docker-compose.images.yml -f docker-compose.admin.yml` from `infra/compose` with the same project and overlays used to deploy. Supply the expected release commit. The script checks health, image ID and revision across API, admin, web and active worker replicas. It skips retired workers finishing their last jobs. It never prints environment variables. Keep the private route closed if the check fails. Confirm `/admin` requires the private gateway and the app session. Verify that ordinary accounts and requests from the customer origin cannot read admin data. Keep the dashboard behind the gateway during the rollout. Wait for old API instances to drain before changing grants.
4. Sign in with the verified deployment owner whose email matches `ADMIN_DASHBOARD_EMAIL`. Check **People → Sign-in history** for that account. Check **Sign-ins & security** for failed attempts, unexpired sessions, security events and audit records. Test each reader role with a separate verified staging account. Revoke access and verify its next API request is refused.
5. Check **Infrastructure** against PostgreSQL. An unavailable queue metric does not mean the queue is empty. Compare **AI & billing** to the payment ledger before relying on financial totals. Monthly USD plan payments are pre-tax and only full reversals are deducted. The difference after priced hosted AI usage excludes other costs and partial refunds.
6. If rollback is needed, disable the private route, restore the previous API and admin images together, and leave the additive migration in place. Restricted grants are separate from full administrator grants. Recheck access before reopening the gateway.

## Hostinger staging

Use a dedicated staging checkout and deployment account. Before enabling automatic updates, take a restorable backup and install a reviewed revision containing both staging scripts. Install [the launcher](../compose/deploy-launcher.sh) as the restricted SSH key’s forced command with forwarding and PTY access disabled. Set `RAKAZO_DEPLOY_DIR` to the absolute checkout path and `RAKAZO_DEPLOY_FROM_STDIN=true` in the host’s protected `/etc/rakazo/deploy.env` on staging only. The first bundle must descend from the installed revision.

Run `bash infra/compose/prepare-hostinger-env.sh staging.example.com` with the staging hostname. Merge the output into the existing deployment environment, preserving the database, mail and private admin settings. Configure a staging-only `RAKAZO_IMAGE_TAG` shared by API and admin, `TASKILO_ADMIN_HOST`, and the admin origin and proxy token described above. Validate the three Compose files in the printed order. Route the protected admin hostname to the loopback admin listener separately. The marketing router serves only the customer hostname.

For isolated staging devices, set `PASSKEY_ANDROID_PACKAGE=ai.taskilo.app.stagingcheck` with its own signing certificate fingerprint in `PASSKEY_ANDROID_CERT_SHA256`. Set `PASSKEY_APPLE_APP_IDS` to the signed staging app's application identifier. Keep these values separate from production. Verify the two [native association files](../../docs/self-host-accounts.md#passkeys) over public HTTPS before testing registration and sign-in on each device.

Create a protected GitHub environment named `staging` restricted to the main branch. Configure `STAGING_SSH_HOST`, `STAGING_SSH_USER`, `STAGING_SSH_PRIVATE_KEY` and `STAGING_SSH_KNOWN_HOSTS` there. Verify the host key independently. Set the repository variable `STAGING_DEPLOY_ENABLED=true` only after the host is ready. A push to main can then deploy the exact tested commit after tests and image publication succeed. Keep production deployment disabled until the staged release passes the checks above. To pause staging deployments, disable the repository variable.

## Optional database reporting

On the application database, run `psql -X -v ON_ERROR_STOP=1 -f infra/management/reporting.sql` as the trusted migration owner with permission to create roles. Use protected connection settings. The script creates a non-login group and three [owner-authorized views](https://www.postgresql.org/docs/current/sql-createview.html). The owner must have access to the deployment totals. Check counts against Taskilo Admin with known staging events. Keep the schema owned by the migration operator.

Create a fresh login per tool in psql. Replace the example role name for each connection. Set the password at the prompt.

```sql
CREATE ROLE report_viewer LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE
  NOREPLICATION NOBYPASSRLS IN ROLE taskilo_reporting;
ALTER ROLE report_viewer SET default_transaction_read_only = on;
\password report_viewer
```

Use a private tunnel or private network for DBeaver or pgAdmin. Leave the database port unpublished. For [Metabase](https://www.metabase.com/docs/latest/databases/users-roles-privileges), connect to the application database at `postgres:5432` with its own reporting login and sync only `taskilo_reports`. Do not use the application, migration or analytics metadata credentials.

Run the following as each reporting login. The views must return aggregates and both privilege checks must be false.

```sql
SELECT * FROM taskilo_reports.operations;
SELECT * FROM taskilo_reports.daily_access ORDER BY day_utc DESC LIMIT 7;
SELECT * FROM taskilo_reports.daily_runs ORDER BY day_utc DESC LIMIT 7;
SELECT has_table_privilege(current_user, 'public."user"', 'SELECT') AS can_read_accounts,
       has_table_privilege(current_user, 'public.session', 'SELECT') AS can_read_sessions;
```

Daily views cover up to 90 UTC days, limited by source retention. Back up the group and logins securely alongside the database. Restore the roles before restoring the grants and repeat the privilege checks. Revoke a tool's group membership and disable its login when retiring it.

## Optional monitoring stack

Use [the management overlay](../compose/docker-compose.management.yml) on a private, single-host installation. Select reviewed, digest-pinned images for each variable. Store credentials in the deployment secret store. Never save resolved Compose output in the repository.

| Variable                                                | Service                                                                                      |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `PROBE_IMAGE`, `METRICS_IMAGE`                          | Blackbox exporter with the HTTP 2xx module and Prometheus                                    |
| `HOST_METRICS_IMAGE`                                    | Linux node exporter for CPU and memory only                                                  |
| `LOGS_IMAGE`, `DASHBOARDS_IMAGE`                        | Loki 3 and Grafana with PostgreSQL support                                                   |
| `ANALYTICS_IMAGE`, `UPTIME_IMAGE`                       | Metabase and Uptime Kuma                                                                     |
| `DASHBOARDS_PASSWORD`, `REPORT_USER`, `REPORT_PASSWORD` | Grafana initial password and its dedicated reporting login                                   |
| `ANALYTICS_DB_PASSWORD`, `ANALYTICS_KEY`                | Independent Metabase metadata password and a random encryption key of at least 32 characters |

With the base deployment environment loaded, use the same project name and Compose files for subsequent operations. Validate before starting. Add any existing site-specific overlays as appropriate.

```sh
cd infra/compose
management_compose() {
  docker compose -f docker-compose.images.yml -f docker-compose.admin.yml \
    -f docker-compose.management.yml "$@"
}
management_compose config --quiet
management_compose run --rm --no-deps --entrypoint /bin/promtool metrics check config /etc/prometheus/prometheus.yml
management_compose run --rm --no-deps logs -config.file=/etc/loki/taskilo.yaml -verify-config=true
management_compose up -d api admin probe host-metrics metrics logs dashboards analytics uptime
```

- Restrict host access and complete initial setup over an SSH tunnel before giving anyone else access. The admin web app uses loopback port 5174 by default. Grafana, Metabase and Uptime Kuma use loopback ports 5300, 5301 and 5302. They each need independent access control.
- In [Grafana](https://grafana.com/docs/grafana/latest/administration/provisioning/), check the provisioned dashboard, database totals and both probes. Prometheus keeps up to 14 days or 1 GB. On a Linux VPS, compare CPU and available memory with the host before relying on the charts. The collector reads its own procfs without mounting host directories. Virtualized environments may report the VM’s totals. Missing telemetry and probe failures trigger warnings after two minutes. CPU above 90% or available memory below 10% for ten minutes triggers a warning. Connect an alert receiver separately for notifications. Configure Uptime Kuma to monitor the deployment and test its notification channel. Use a separate host to detect a full host outage.
- [Loki retention](https://grafana.com/docs/loki/latest/operations/storage/retention/) is seven days plus deletion delay. Its single-tenant endpoint trusts the internal monitoring network. Keep it private. No log collection starts by default. Forward only sanitized operational events from a trusted shipper. Exclude cookies, authorization headers, request bodies, customer identifiers, health records and conversations. Error reporting remains opt-in through the existing deployment configuration.
- To stop optional services, use `management_compose stop dashboards analytics uptime metrics probe host-metrics logs analytics-db`. Preserve volumes. Check disk usage and retention before enabling ingestion.
