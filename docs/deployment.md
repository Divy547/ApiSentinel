# Deployment (Phase 1 setup)

The browser only ever talks to the frontend. Next.js forwards `/api/*` to the backend, so the
session cookie belongs to the frontend's domain. Deploy the backend first, then the frontend.

These steps use dashboards, so they are done by hand. The values below are what the code expects.

## Backend on Render (Free web service)

- Source: this repo (`ApiSentinel`), **root directory `backend`**
- Build command: `bun install --frozen-lockfile && bun run build`
- Start command: `bun run start`
- Health check path: `/health`
- Environment variables:

| Name | Value |
|---|---|
| `NODE_ENV` | `production` (makes the session cookie `Secure`) |
| `MONGO_URI` | the Atlas connection string |
| `ENCRYPTION_KEY` | 32 random bytes: `openssl rand -base64 32`. Encrypts saved header values. **Keep a copy outside Render**: if it is lost, saved headers cannot be read and must be entered again |
| `REDIS_URL` | the Render Key Value (Redis) internal URL, or an Upstash `rediss://` URL |
| `CLIENT_ORIGIN` | the frontend's URL, for example `https://apisentinel.vercel.app` (no path) |
| `TRUST_PROXY` | `2` (Vercel's rewrite plus Render's proxy), so rate limits see the real client address |
| `MAX_MONITORS_PER_USER` | `10` |
| `EMAIL_PROVIDER`, `EMAIL_API_KEY`, `EMAIL_FROM` | email for verification, password reset and alerts: see [alerts.md](alerts.md). Without them the site works but sends no email |
| `SENTRY_DSN` | optional: the DSN of a Sentry project, where errors of the server are reported |

Do **not** set `ALLOW_PRIVATE_TARGETS` in production.

The demo account needs no setting on Render: it uses the address Render gives the service (`RENDER_EXTERNAL_URL`).
Elsewhere set `DEMO_URL` to the public address of the API. `DEMO_URL=off` removes the demo and its data.

Logs are one JSON object per line. To follow one request, search for the `requestId` from its `X-Request-Id` response header.

Render's free plan sleeps after 15 idle minutes. Add a cron-job.org job that requests
`https://<service>.onrender.com/health` every 10 minutes.

### Redis

The queue only holds schedules and pending checks, and the worker rebuilds the schedules from
MongoDB at startup and every 5 minutes, so Redis may lose its data (Render's free Key Value does
on restart). Create a Render Key Value instance in the same region and copy its **internal** URL.

### One process or two

By default one process serves the API and runs the worker, which is what a single Render service
needs. To split them (for example on Northflank), run the same image twice: the API with
`RUN_WORKER=false` and a worker with `RUN_API=false`. `backend/Dockerfile` builds the image.
Never run two copies with `RUN_WORKER=true` expecting duplicates: they are safe (each check
slot is recorded once), but they only share the work, they do not repeat it.

## Frontend on Vercel

- Source: this repo, **root directory `frontend`**
- Environment variable: `BACKEND_URL` = the Render service URL (no trailing slash)
- Environment variable: `NEXT_PUBLIC_STREAM_URL` = the same Render service URL. The live event stream (Phase 7) cannot go through Vercel's proxy, so the browser opens it on the API directly; `CLIENT_ORIGIN` on the API must contain the Vercel URL (it already must). It is baked in at build time: **redeploy after setting it**. Leave it unset to keep polling.
- Environment variable, optional: `NEXT_PUBLIC_SENTRY_DSN` = the DSN of a Sentry project for errors in the browser. Also baked in at build time.
- Delete the two old Vercel projects once this one works.

## Check it

1. Open the Vercel URL, sign up, and add a monitor.
2. In the browser's dev tools, the `sid` cookie should be on the Vercel domain, `HttpOnly` and `Secure`.
3. A request to `https://<service>.onrender.com/api/configs` without a cookie must return 401.

## Moving the existing monitors to your account

Only needed once, for data created before accounts existed. Sign up first, then, from `backend/`:

```bash
bun run migrate:assign-owner -- --email you@example.com                                # dry run
bun run migrate:assign-owner -- --email you@example.com --apply --backup ./backup.json # does it
```

The script reads `MONGO_URI` from `backend/.env`, writes every document it changes to the backup
file first, and refuses to overwrite an existing backup. It does not delete orphaned logs.

## Encrypting the headers that were saved before Phase 3

Header values saved earlier are plaintext in MongoDB. They keep working, and become encrypted the
next time the monitor is edited, but run this once to encrypt them all. It needs the same
`ENCRYPTION_KEY` the deployed backend uses.

```bash
bun run migrate:encrypt-headers                                              # dry run
bun run migrate:encrypt-headers -- --apply --backup ./headers-backup.json    # does it
```

The backup file contains the secrets in plaintext (readable only by you). Delete it after you have
checked that the monitors still work. Running the script again is safe.

## History and log expiry (Phase 6)

The worker summarises every monitor's checks per hour (uptime, average and 95th percentile response
time) into `hourlysummaries`, and the charts read only those. The first start after upgrading builds
the summaries from all existing logs, in the background; it prints `Hourly summaries built` when done.
Summaries expire after 90 days.

Raw check logs have **no expiry until you turn it on**, because turning it on deletes data. When the
summaries are built:

```bash
bun run migrate:enable-retention                                           # dry run: counts what would be deleted
bun run migrate:enable-retention -- --apply --backup ./old-logs.ndjson     # backs up, then turns expiry on
```

The script refuses unless the summaries account for every log that would be deleted, refuses to
overwrite the backup file, and refuses to delete without one. After that MongoDB deletes logs older
than `LOG_RETENTION_DAYS` (7) by itself.

For a brand-new database set `ENFORCE_LOG_RETENTION=true` instead: the server then creates the expiry
index at startup, but only when no old logs exist, so it can never delete history on its own.
