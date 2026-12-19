# API Sentinel: build plan

Goal: turn API Sentinel into a portfolio-grade full-stack project, at $0 a month.

**The story it should tell:** a worker checks APIs on schedule, detects an incident, alerts the user, and updates the dashboard live.

Status: Phase 0 complete (2026-12-18). Phases 1-9 and 11 are built and deployed (Phase 10 was dropped on 2026-12-19). What is left is the week of observation after the launch on 2026-12-19. Prices and limits were checked on 2026-12-18.

## Ground rules

- Work through the phases in order. A phase is finished when its "Done when" line is true.
- Screens added before Phase 11 stay plain and reuse the current components. All visual work waits for the redesign.
- Every phase adds tests for what it builds. Tests use a throwaway MongoDB, never Atlas.
- Anything that deletes or migrates data in Atlas needs a backup and your approval first.

## Overview

| Phase | What it delivers | Depends on |
|---|---|---|
| 0 | Clean starting point: one repo, tests, CI | - |
| 1 | Accounts, login, per-user data | 0 |
| 2 | Job queue and separate worker | 1 |
| 3 | Response checks, "Test now", encrypted secrets | 2 |
| 4 | Incidents | 3 |
| 5 | Email, Discord, Slack and webhook alerts | 4 |
| 6 | Uptime history and data retention | 2 |
| 7 | Live updates | 2, 4 |
| 8 | Public status page | 4, 6 |
| 9 | API keys, docs and small extras | 3 |
| 10 | ~~AI incident summary~~ (dropped 2026-12-19) | - |
| 11 | Frontend redesign and launch | all |

**If time runs short:** phases 0-7 and 11 are the core. Phases 8-10 can be cut without breaking anything.

## Phase 0: Foundation

- [x] Check which GitHub repos the current deployments use (2026-12-18, see "Decisions" below)
- [x] Check in the Render dashboard why `apisentinel-backend-n0dh` was suspended (answered 2026-12-18: the owner suspended it, so Render did not flag it; Render stays the plan for now)
- [x] Keep that old service suspended, then delete it: it runs old code with the open `/dev/execute` endpoint (deleted by the owner 2026-12-18)
- [x] Commit the 2026-12-18 bug fixes (commit `cc61c42`)
- [x] Move to one repo, `ApiSentinel`: back up, then remove, the nested `.git` folders in `backend/` and `frontend/`. Their commits are already on GitHub, and their committed files match the main repo except for a README in `backend/` Done 2026-12-18; backup at `~/Projects/ApiSentinel-nested-git-backup-2026-12-18.tar.gz`
- [x] Archive `ApiSentinel-Backend` and `ApiSentinel-Frontend` on GitHub once nothing deploys from them (owner archiving them, confirmed 2026-12-18)
- [x] Validate environment variables at startup, with a clear error when one is missing (`backend/src/config/env.ts`)
- [x] Set up Vitest, Supertest and an in-memory MongoDB; port the checks used for the bug fixes (96 tests; the checks are in `backend/tests/`)
- [x] Add a `docker-compose.yml` for local MongoDB and Redis
- [x] Add GitHub Actions: type-check, lint, test and build on every push (first run green on GitHub, 2026-12-18; the frontend `no-explicit-any` rule is a warning until Phase 11)
- [x] Add `GET /health`

**Done when:** a fresh clone runs locally with one documented set of commands, and CI passes. **Complete 2026-12-18.**

## Phase 1: Accounts and login

- [x] `User` and `Session` models; passwords hashed with Argon2id
- [x] Sign up, log in, log out, and current-user endpoints
- [x] Sessions in an httpOnly cookie. Proxy API calls through Next.js rewrites so the cookie is first-party; the frontend and backend will be on different domains
- [x] CSRF protection, and rate limits on login and sign-up
- [x] Add an owner to monitors and settings; scope every query to the logged-in user
- [x] Require login on `/api/test` too
- [x] Limit monitors per user (suggested: 10)
- [x] Migrate existing Atlas data to your account: not needed. The old Atlas cluster no longer exists (its hostname does not resolve), and the deployed app uses a new empty cluster `api-sentinel` in Project 0 of the owner's Atlas (Oregon, free). The script is still in the repo. The script is written and tested (`bun run migrate:assign-owner`, dry run by default, see `docs/deployment.md`); it has not been run against Atlas
- [x] Plain login and sign-up pages; protect `/dashboard`
- [ ] Optional: GitHub login (skipped for now)
- [x] Tests proving user A cannot read, change or delete user B's data

Deploy only after the tasks above, so the backend is never public without login:

- [x] Create a new Render free web service from `ApiSentinel`, with root directory `backend` (done by the owner 2026-12-19: https://apisentinel-sdk0.onrender.com, Docker runtime)
- [x] Add a cron-job.org job that calls `/health` every 10 minutes to keep it awake (done by the owner 2026-12-19)
- [x] Create one new Vercel project from `ApiSentinel`, root directory `frontend` (https://api-sentinel547.vercel.app, 2026-12-19). [ ] Deleting the old Vercel projects is still open, and permanent

**Done when:** two accounts see completely separate data, logged-out requests get a 401, and the new Vercel site works with the new Render backend.

Email verification and password reset need email, so they are in Phase 5.

## Phase 2: Job queue and worker

- [x] Add Redis and BullMQ
- [x] Separate the API and worker code so they can run as two processes or as one, controlled by a `RUN_WORKER` setting. Render runs both in one process; Northflank runs them separately
- [ ] On Render, use its free Key Value instance for Redis. It loses all data on restart, so nothing important may live only in Redis (the code rebuilds schedules from MongoDB; creating the instance is an owner step, see `docs/deployment.md`)
- [x] Replace the single cron with one scheduled job per monitor
- [x] Per-monitor interval: 1, 5, 15 or 30 minutes (default 5)
- [x] Pause and resume a monitor
- [x] Keep schedules in sync on create, edit, pause and delete, and rebuild them from MongoDB at startup
- [x] Concurrency limit, retry rules, and no duplicate checks for the same time slot
- [x] Clean shutdown: finish running checks before exit
- [x] Dockerfile for both processes

**Verified 2026-12-18:** with the API and worker as separate containers, restarting the API did not interrupt checks, and a Redis wipe followed by a worker restart rebuilt the schedules. Two workers never record the same slot (tests).

**Done when:** with separate processes, restarting the API does not interrupt checks; two workers never check a monitor twice; and wiping Redis loses no monitors or schedules.

## Phase 3: Response checks and secrets

- [x] Rules per monitor: expected status, maximum response time, body contains text, JSON path exists or equals a value
- [x] Save which rule failed, with expected and actual values
- [x] Cap the response size that is read; never store full response bodies
- [x] "Test now" button that runs the request and shows the result before saving
- [x] Encrypt saved header values with AES-256-GCM, using a key from the environment
- [x] Never return secret values from the API; show them masked, and allow replacing them
- [x] Encrypt the header values already stored: not needed on the new empty database. (Script kept.) The script is written and tested (`bun run migrate:encrypt-headers`, dry run by default, see `docs/deployment.md`); it has not been run against Atlas
- [x] Close the DNS rebinding gap by connecting to the exact address that was checked

**Done when:** a 200 response with the wrong body counts as a failure, and no API response contains a saved secret.

## Phase 4: Incidents

- [x] `Incident` model: monitor, start, end, cause, status
- [x] Open after N failed checks in a row (default 3); close after M good ones (default 2)
- [x] Guarantee at most one open incident per monitor, enforced by the database
- [x] Incident timeline: first failure, opened, alerts sent, recovered (the alert event type and `addIncidentEvent` exist and are tested; Phase 5 will write them)
- [x] Plain incident list and detail page
- [x] Tests for flapping, recovery and worker restarts during an incident

**Done when:** one short blip opens nothing, and a real outage opens exactly one incident that closes itself.

## Phase 5: Alerts

- [x] Notification queue, separate from checks, with retries and delivery status (`Delivery` documents in MongoDB, BullMQ queue `notifications`, a sweeper that rebuilds lost jobs)
- [x] Email through a provider's HTTP API (Render's free plan blocks SMTP ports, so this keeps hosting flexible). Brevo and Resend are built; creating the account and sender is an owner step, see `docs/alerts.md`
- [x] Alerts on incident opened and recovered, sent once each
- [x] Email verification and password reset
- [x] Discord and Slack webhooks
- [x] Custom webhooks signed with HMAC, sent through the same URL guard as monitors
- [x] Alert settings per monitor, with a "Send test alert" button
- [x] Daily email cap per user, so one account cannot use up the free quota

**Done when:** stopping a test API sends one "down" alert and one "recovered" alert, even if a delivery has to be retried. **Built and tested 2026-12-18** (`tests/notificationQueue.test.ts` runs exactly that through the real queue, with the first email failing). Not yet run with a real email provider.

## Phase 6: Uptime history and retention

- [x] Hourly summary per monitor: checks, failures, average and p95 response time (plus a response-time histogram, so 7- and 30-day percentiles are computed from all checks, not averaged)
- [x] 24-hour, 7-day and 30-day uptime and response time endpoints
- [x] Monitor detail page with history charts
- [x] Replace the misleading "Uptime" and "Average Response Time" dashboard figures
- [x] Keep raw logs for 7 days and hourly summaries for 90 days, using TTL indexes (summaries expire by themselves; raw log expiry is built but **not turned on in Atlas**, see below)
- [x] Build summaries from existing logs before turning on expiry (the worker backfills on first start; `bun run migrate:enable-retention` checks the summaries cover every old log, writes a backup, then creates the expiry index. Not yet run against Atlas: needs your approval)
- [x] Server-side log filtering and pagination

**Done when:** 30-day charts load from summaries, and database size stays flat over time. **Charts built and checked in a browser 2026-12-18.** Database size stays flat only once the owner runs the retention script against Atlas.

## Phase 7: Live updates

- [x] Worker publishes check results and incident changes through Redis
- [x] Server-Sent Events endpoint that sends each user only their own events
- [x] Connect the browser straight to the API for this stream with a short-lived ticket, since a hosting proxy may cut long connections
- [x] Heartbeats, automatic reconnect, and a data refetch after reconnecting
- [x] Fall back to polling if the stream is unavailable

**Done when:** a failing API changes on an open dashboard within 2 seconds of the check, without a refresh. **Checked in a browser 2026-12-19: the dashboard showed the failed check 0.3 s after it was stored, and the indicator went back to "Live" 4 s after an API restart.** Needs `NEXT_PUBLIC_STREAM_URL` set on Vercel (owner step, `docs/deployment.md`); without it the pages keep polling.

## Phase 8: Public status page

- [x] Choose monitors and a page address such as `/status/my-app`
- [x] Show current status, 90-day uptime bars and recent incidents
- [x] Expose only display names and status, never URLs, headers or error details
- [x] Cache responses and rate-limit the public endpoint
- [x] Optional: embeddable status badge

**Done when:** a logged-out visitor can open the page, and it leaks no private monitor details. **Checked 2026-12-19:** opened `/status/demo` logged out in a browser; a test seeds URLs, header values, query/body secrets, error text, emails and ids and asserts none appear in the response or its headers, and that the field set is exactly the documented one.

## Phase 9: API keys, docs and extras

- [x] Create and revoke API keys; store only a hash, show the key once
- [x] Read-only and read-write keys, rate-limited per key
- [x] OpenAPI spec with a hosted docs page
- [x] SSL certificate expiry warnings
- [x] Maintenance windows that pause alerts
- [x] Import monitors from a Postman collection or OpenAPI file

**Done when:** a script can create a monitor using only the docs and a key. **Checked 2026-12-19:** with a throwaway database, `curl` signed up, made a key, and created a monitor from the example in `/api/openapi.json` using only the key; a read-only key got 403. `tests/openapi.test.ts` repeats this and validates every answer against the document.

## Phase 10: AI incident summary (dropped 2026-12-19)

Not built: it adds a third-party dependency and a prompt-injection surface without helping the core story. The list below is kept only as a record of what was planned.

- [ ] One small provider interface, so the model can be swapped with an environment variable
- [ ] Send only incident facts: timings, status codes, error types and failed rules. Never send headers, secrets, full URLs or response bodies
- [ ] Treat error text from monitored sites as untrusted data in the prompt
- [ ] Require structured output: what happened, when, likely cause, what to check next
- [ ] Generate once when an incident closes, plus on request; save it so it is never paid for twice
- [ ] Daily limit per user, and a plain template summary when AI is off, over quota or failing
- [ ] Label it as AI-generated, with the real data beside it

**Done when:** summaries appear on closed incidents, and turning AI off breaks nothing.

## Phase 11: Frontend redesign and launch (last)

Direction: petrol and apricot, light and dark, glass panels, problems first. Merged and deployed 2026-12-19.

**Round 1: redesign and account improvements (built)**
- [x] Colours, type and status styles as design tokens (`frontend/app/globals.css`), a light and a dark theme with a switch
- [x] Mock-ups of the main pages and emails, agreed with the owner before building
- [x] Base components on shadcn, with animated icons; the app's own dialogs and toasts instead of the browser's
- [x] App shell with a sidebar that becomes a drawer on phones
- [x] Dashboard with what needs attention beside the chart, then the API list (no uptime bars anywhere, on the owner's decision)
- [x] Monitor detail, incidents, logs, alert settings, maintenance, API keys, status page and settings
- [x] Login, sign-up, password, verification and public status pages
- [x] Landing page that promises only what the product does, with a moving liquid background
- [x] Full name and time zone on accounts, initials as the avatar, show/hide on passwords, a notice until the email is confirmed, one letter layout for every email
- [x] `any` replaced with shared types; lint has no errors or warnings and `no-explicit-any` is an error again
- [x] Loading, empty and error states on every screen
- [x] Accessibility checked with axe on every page in both themes, plus keyboard and reduced-motion support
- [x] Playwright tests for the main flow: sign up, add monitor, outage, alert, recovery (`frontend/e2e`, also in CI)

**Launch (2026-12-19)**
- [x] Read-only demo account: sample APIs served by the backend itself, checked by the real worker, with 30 days of generated history
- [x] Structured logs with request ids, and error tracking through Sentry. [ ] Owner: create the Sentry projects and set `SENTRY_DSN` (Render) and `NEXT_PUBLIC_SENTRY_DSN` (Vercel); until then errors are only logged
- [x] Hosting: **stay on Render**. It costs nothing, needs no card, the keep-awake ping works, and the design already survives its weak points (restarts, Redis losing its data). Move to Northflank if the week of observation shows missed checks or more than one unexplained restart
- [x] Production deployment. [ ] One week of observation, until 2026-12-26
- [x] README rewritten: live demo, screenshots, architecture diagram, key decisions

**Done when:** a recruiter can open the live link, use the demo and understand the architecture from the README.

## Hosting and budget

Target: **$0 a month**.

| Part | Choice | Free limit | Fallback |
|---|---|---|---|
| Frontend | Vercel Hobby | Personal, non-commercial use | Cloudflare |
| API and worker, while building | Render Free, 1 web service | 750 hours a month for the whole workspace; sleeps after 15 idle minutes | Northflank Sandbox |
| API and worker, public launch | Northflank Sandbox, 2 services | $20 of resources a month, always on; needs a payment method on file | Azure for Students credit, then Fly.io ($5 monthly allowance, card needed) |
| Redis, while building | Render Key Value Free | 1 instance, data lost on restart | Upstash: 500K commands a month |
| Redis, public launch | Northflank Sandbox, 1 addon | Counts toward the same $20 | Run Redis beside the worker |
| Keep-awake ping | cron-job.org | Free, up to once a minute | - |
| Database | MongoDB Atlas Free | 0.5 GB, 100 operations/second | Shorter retention |
| Email | Brevo | 300 a day | Resend: 100 a day, 3,000 a month |
| CI | GitHub Actions | Free for public repos | - |

**Limits of running on Render:**
- One always-on service uses up to 744 of the 750 free hours, so no second free web service can run all month in that workspace
- Render may suspend free services with unusually high outbound traffic. Keep to 5-minute checks and few monitors
- Render can restart free services at any time, so some checks will be missed. It advises against free services for production
- The keep-awake ping is not an official feature and may stop being allowed

Estimated Northflank use is $16.47 of the $20: two services at 0.2 vCPU and 512 MB ($5.47 each) plus Redis ($5.52).

Azure for Students is the fallback, not the first choice. A small always-on VM in Central India (B2ats v2, 1 GB RAM) costs about $10.80 a month: VM $4.49, disk $2.64, public IP $3.65. That is about $129 a year against a $100 yearly credit that another project already shares.

Design limits that keep it free:
- 5-minute default interval, 10 monitors per user, about 50 monitors in total
- 7 days of raw logs and 90 days of hourly summaries. At about 300 bytes per log (an estimate), 50 monitors checked every minute need under 200 MB

Recheck all limits before Phase 2 and before launch. Free plans change often.

## Decisions

Made on 2026-12-18:

1. **Hosting:** Render Free while building, kept awake by a ping, with the API and worker in one process. Northflank Sandbox for the public launch, unless Render proves steady enough (decided 2026-12-19: stay on Render, see Phase 11). Azure for Students is the fallback.
2. **Repos:** merge the three into `ApiSentinel`.
3. **Retention:** delete raw logs after 7 days; keep hourly summaries for 90 days. Build the summaries and take a backup before turning on deletion.

Deployment state found on 2026-12-18:

- Vercel has production deployments from both `ApiSentinel` and `ApiSentinel-Frontend`. Both will be replaced by one new project
- The live site calls a backend on Render (`apisentinel-backend-n0dh.onrender.com`), which is suspended and returns 503. It will not be brought back
- Local commit `2774ff8` and the bug fixes are not on GitHub yet

Still open:

- Custom domain: optional, and the only likely yearly cost. Not needed before Phase 11.
