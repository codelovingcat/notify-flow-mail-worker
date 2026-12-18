# Mailer Compose Backend (Express)

Bu klasör, compose ekranının ihtiyaç duyduğu backend endpoint’lerini sağlar.

- GET  /api/recipients
- POST /api/compose/send
- GET  /api/compose/history

Not: Proje mevcut Vite/React ile çalışır; express server ayrı çalıştırılmalıdır.


## Mail API authorization (issue #1)

All /api routes require a valid Supabase Auth access token and an explicitly assigned
server-controlled app_metadata.mail_role of "admin" or "operator".
The ordinary authenticated role, user_metadata, and membership roles alone do not grant access.
Provision existing operator accounts through a trusted Supabase Auth admin process
using updateUserById and app_metadata; preserve existing metadata. Never place the
service-role key in browser configuration. No accounts or roles are provisioned by this PR.

Before deploying, assign roles to intended mail operators and verify SUPABASE_URL /
SUPABASE_SERVICE_ROLE_KEY are configured on the Express host, the browser uses the
same Supabase project, and /api is routed to the Express server. Rebuild the UI.
Use npm start (server/index.ts), not obsolete server.cjs.

Manual compose, enqueue, and single-queue send share a per-process rate limit (5
requests/minute per operator). Compose limits: 50 To, 20 CC, 100 effective deliveries,
200-character subject, 200,000-character HTML, 512 KB JSON. Distributed rate limiting
and daily quotas remain separate deployment/queue concerns.

npm run test:security runs isolated middleware and validation tests with a fake
token verifier. No live Supabase or Brevo calls.

Remaining: direct browser data access and browser queue worker must be removed
under issues #2/#3. The UI gate is not a substitute for Supabase RLS. Do not
re-enable anonymous access. Review existing sent_by foreign-key compatibility
with the Supabase Auth user UUID before production sending.


## General queue worker (#2)

The shared database migration is owned by Community Task Manager:
[20261104204533_email_delivery_claims.sql](https://github.com/codelovingcat/community-task-management/blob/main/supabase/migrations/20261104204533_email_delivery_claims.sql).
Apply that reviewed migration before deploying this worker. At inspection time
the live general queue did not yet have delivery_claim_token/delivery_claimed_at.
The existing next_attempt_at, idempotency_key, cc_emails and status enum are reused.
No schema changes are applied by starting the app.

Only the Express server runs delivery. POST /api/process-queue uses the operator
bearer token. GET /api/process-queue uses a separate, random CRON_SECRET (at least 43 URL-safe characters; generate 32 random bytes, e.g. openssl rand -hex 32) and must be called against the actual Express host, not a static Vite
deployment. Configure an external scheduler every fifteen minutes, OR set
QUEUE_CRON_ENABLED=true on one always-on Express instance. The internal timer is
off by default and does not run immediately on startup. Do not enable both.
The old nonfunctional Vercel cron config is removed; no live scheduler is enabled
by this change. Configure secrets on the hosting platform, never in Git.

Manual single-row sending and batch processing share the same conditional
database claim. Only pending, due, unclaimed jobs below retry_limit are eligible.
Failed or claimed jobs cannot be blindly resent. A confirmed send is persisted
before logging. Network/5xx/unknown outcome leaves a durable claim for operator
review; 429 and pre-delivery transient failures use bounded exponential backoff.
Do not automatically clear claims after timeout; reconciliation/visibility is #7.
The in-process scheduler has an overlap guard; the DB conditional claim is the
cross-process row-level protection. The daily queue quota check is conservative,
not an atomic global quota across multiple hosts or direct compose sends.

The worker only consumes email_queue; speaker_email_queue remains separate.
Birthday delivery bookkeeping calls the existing record_birthday_email_delivery
RPC after a confirmed send; failures must be reconciled separately without resending.
CC is preserved on queued manual emails. Browser operational reads and settings
still require issue #3; never re-enable anonymous access to make them work.

Tests: npm run test:queue and npm run test:security. These use fake store/provider
and never send real emails. The concurrency test checks the worker contract with a
mock atomic claim; verify the conditional update in an isolated Postgres/Supabase
environment before production activation.

## Secured dashboard (#3)
All dashboard data is fetched from Express with the operator bearer token. Only authentication uses the browser Supabase client. Settings reads expose an explicit allowlist and Brevo configured boolean, never the stored key. Only allowlisted non-secret settings writes require admin; operator access remains read-only for settings. Provider credentials cannot be changed through the dashboard/API: rotate them through the authorized server-side database administration workflow. Other existing mail/template permissions remain unchanged. Queue/history/log data uses bounded requests and explicit projections; legacy provider errors are redacted. Recipient search retains manual external addresses and matches members/speakers using structured filters. Counts use UTC, consistent with the current queue worker. No RLS grants or schema changes are required for these endpoints. Existing #2 migration and #1 role provisioning remain prerequisites for live delivery and login.

Template editor and compose preview also use these APIs. System template updates/deletes retain the existing server-side restrictions; the edit form disables saving system templates rather than bypassing those rules. Legacy provider failure detail is intentionally not returned until safe structured error reporting in #7.

The dashboard test suite also recursively checks frontend source for direct Supabase table calls. Do not run independent legacy Task Manager and mail worker consumers concurrently.

## Delivery idempotency and review (#7)
Apply the existing Task Manager claim migration first, then review and apply server/sql/issue-7-manual-mail-requests.sql through the shared database owner's migration workflow. This repository does not apply SQL at startup. Manual send/enqueue requires a UUIDv4 Idempotency-Key scoped to the authenticated operator and normalized payload; reuse across retries, even across send/enqueue (different operation conflicts). The durable request table has RLS and service-role-only access. Never delete reservations on an ambiguous outcome. Existing queue unique keys are used for manual rows; existing trigger-produced keys are unchanged. A completed request returns its stored response. Pending/review requests cannot be replayed, even after timeout; review provider history first. The frontend keeps a digest and key in sessionStorage, not content. This protects retries in the same browser tab, not intentionally new keys or independently authored requests. Successful drafts retire their key. Manual direct sends checkpoint each recipient and persist provider IDs, and never automatically retry partial or ambiguous sends. Queue 429/pre-delivery errors retry at 60/120/240... seconds, capped at one hour; exhausted unclaimed rows become failed. A claim older than five minutes is reviewable but remains locked: no automatic lease takeover because provider acceptance may have occurred. Confirmed send and log persistence remain separate. GET /api/delivery-review lists redacted manual request progress, and queue status=review shows uncertain/stale claims; no claim token or message body is exposed. Queue provider IDs and safe error categories are available to authorized operators. Daily limit is still a conservative queue-only check, not a distributed global provider quota. Do not enable live processing until the shared migration, roles and isolated tests are verified.

For review, the logs panel displays a non-secret request reference and per-recipient state / manual history ID / provider message ID. Missing or ambiguous receipts are not automatically resumed. Existing trigger rows without keys get a stable queue-row key at claim time; existing keys are preserved. No automatic provider retry is performed for direct manual sends; use queued mode for safe retries. Database review records are retained even if history entries are deleted.

## Health and CI (#6)
See [deployment runbook](../docs/deployment.md). GET /health is liveness; GET /ready checks required schema and server settings read-only, without invoking Brevo. GET /api/scheduler/status is operator-only and reports a process-local scheduled heartbeat, not delivery confirmation. Enable exactly one mode explicitly; external GET requires QUEUE_EXTERNAL_CRON_ENABLED=true and the existing secret. Run npm ci, npm run typecheck, npm run lint, npm test, npm run audit:deps and npm run build before release. Existing live deployment is not changed by this PR.

### Panel-controlled automatic delivery (#36)

Use Mail Kuyruğu → Otomatik gönderimi aç/kapat. Automatic delivery defaults to off and uses an independent persisted switch; manual sending remains subject to the general mail setting. The internal timer stands by every fifteen minutes when external mode is not explicitly configured; no provider delivery occurs while the switch is off. A Free/sleeping host is not an always-on scheduler. See docs/deployment.md for safe rollout and rollback instructions.
