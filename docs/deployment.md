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
| `CLIENT_ORIGIN` | the frontend's URL, for example `https://apisentinel.vercel.app` (no path) |
| `TRUST_PROXY` | `2` (Vercel's rewrite plus Render's proxy), so rate limits see the real client address |
| `MAX_MONITORS_PER_USER` | `10` |

Do **not** set `ALLOW_PRIVATE_TARGETS` in production.

Render's free plan sleeps after 15 idle minutes. Add a cron-job.org job that requests
`https://<service>.onrender.com/health` every 10 minutes.

## Frontend on Vercel

- Source: this repo, **root directory `frontend`**
- Environment variable: `BACKEND_URL` = the Render service URL (no trailing slash)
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
