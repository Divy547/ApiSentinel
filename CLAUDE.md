# API Sentinel: project context

API monitoring website. Users register HTTP endpoints; the backend pings each one every minute, stores the result in MongoDB, and the frontend shows health, response times and logs. Multi-user since Phase 1: accounts, sessions in an httpOnly cookie, and every monitor and setting belongs to one account.

Context captured 2026-12-18 on top of commit `2774ff8`, after a bug-fix pass; updated the same day after Phase 0 of `plan.md` (repo merge, tests, CI). Update this file when the facts below change.

## Layout

Two independent apps, no root `package.json` or workspace tooling.

One git repo, at the root (`ApiSentinel`). The nested `backend/.git` and `frontend/.git` were removed on 2026-12-18; a backup is at `~/Projects/ApiSentinel-nested-git-backup-2026-12-18.tar.gz`. The old GitHub repos `ApiSentinel-Backend` and `ApiSentinel-Frontend` are superseded and being archived by the owner. The old suspended Render service was deleted. Phase 0 of `plan.md` is complete; Phase 1 is next.

- `backend/`: Express 5, Mongoose 9, node-cron, axios, TypeScript (ESM)
- `frontend/`: Next.js 16 App Router, React 19, Tailwind 4, Recharts, lucide-react, axios

`docker-compose.yml` (root) runs local MongoDB and Redis; host ports are `MONGO_PORT` / `REDIS_PORT` (defaults 27017 / 6379). CI is `.github/workflows/ci.yml`.

## Commands

Run inside the relevant app folder.

| App | Dev | Build | Start | Check |
|---|---|---|---|---|
| backend | `bun run dev` (needs Bun) | `bun run build` (tsc to `dist/`) | `bun run start` (node) | `bun run typecheck` (build config plus tests), `bun run test` |
| frontend | `bun run dev` | `bun run build` | `bun run start` | `node_modules/.bin/tsc --noEmit`, `bun run lint` |

- Backend tests: Vitest + Supertest in `backend/tests/`, run against an in-memory MongoDB (`mongodb-memory-server`, started once in `tests/helpers/globalSetup.ts`, one database per test file). The first run downloads a `mongod` binary into `backend/node_modules/.cache`. No frontend tests yet.
- `backend/testMonitor.ts` is a manual script: it needs the backend on port 3001 and at least one config, and waits 70 seconds for a cron run.
- Baseline on 2026-12-18 after Phase 0: backend typecheck passes and 96 tests pass; frontend type-check and build pass; frontend lint has 0 errors and 27 warnings. `@typescript-eslint/no-explicit-any` is set to `warn` in `frontend/eslint.config.mjs` only so CI can pass; Phase 11 turns it back into an error.
- Package manager is Bun for both apps (`bun.lock`); `backend/package-lock.json` was removed.

## Environment variables

Env files are gitignored; each app has a `.env.example`. Never commit real values. `MONGO_URI` in the local `backend/.env` is a remote Atlas database, so run tests against a throwaway MongoDB.

- `backend/.env` (validated at startup by `src/config/env.ts`, which lists every problem and exits): `PORT` (3001 locally, code default 3000), `MONGO_URI` (required, must be `mongodb://` or `mongodb+srv://`), `CLIENT_ORIGIN` (comma-separated CORS origins; defaults to `http://localhost:3000`; trailing slashes are stripped), `ALLOW_PRIVATE_TARGETS` (`true` permits localhost/private targets, development only)
- `TRUST_PROXY` (reverse proxies in front of the API; 2 in production), `MAX_MONITORS_PER_USER` (default 10)
- `frontend/.env.local`: `BACKEND_URL` (server-side only: where Next forwards `/api/*`; locally `http://localhost:3001`)

## Backend (`backend/src`)

Startup: `server.ts` loads env (`import 'dotenv/config'` must stay the first import, because ES modules evaluate imports before the file body), validates it, connects to Mongo, starts the cron monitor, then listens. `app.ts` sets up CORS, JSON parsing (100kb limit) and routes. The monitor runs inside the web process, so it needs a long-running host, and two instances would duplicate checks.

| Endpoint | Purpose |
|---|---|
| `POST /api/auth/signup`, `/login`, `/logout`; `GET /api/auth/me` | Accounts. Login and sign-up return `{ user, csrfToken }` and set the `sid` cookie |
| `GET, POST /api/configs` | List / create configs |
| `GET /api/configs/with-status` | Configs, each with its `latest` log |
| `GET, PUT, DELETE /api/configs/:id` | Read / update / delete one |
| `GET /api/monitor/logs?apiConfigId=&limit=50` | Logs, newest first; `apiConfigId` required |
| `GET, PUT /api/settings` | The account's settings document, created on first read |
| `POST /api/test` | Ad hoc request; login required, validated, 30 requests/min per account |
| `GET /health` | Liveness probe: `{ status, db, uptimeSec }`, always 200 while the process is up |

The frontend does not use `/api/test` yet. Errors are handled by `middlewares/errorHandler.ts` and returned as `{ message }`; `/api/test` returns `{ success: false, error }`.

Auth (Phase 1): every route except `/health` and signup/login needs the `sid` cookie (`middlewares/auth.ts`, `requireAuth`) and, on POST/PUT/DELETE, an `X-CSRF-Token` header equal to the session's token. `originCheck` also rejects browser requests from origins not in `CLIENT_ORIGIN`. Controllers read the account from `req.auth.userId` and put it in every query; another account's document answers 404. Clients can only set whitelisted fields, never `userId`. Passwords are Argon2id (`@node-rs/argon2`); the session cookie holds a random token and the database holds only its SHA-256. Sessions last 30 days and renew when half is left. Limits: 10 sign-ups/hour/IP, 30 logins per 15 min per IP, 10 per 15 min per email. `backend/scripts/assignOwner.ts` (`bun run migrate:assign-owner`) gives pre-account data to one account; see `docs/deployment.md`.

Models:

- `User`: email (unique, lowercase), passwordHash
- `Session`: tokenHash, userId, csrfToken, expiresAt (TTL index)

- `ApiConfig`: userId (owner), name, method (GET/POST/PUT/DELETE), url, headers and queryParams (Map of strings), body (Mixed), `timeOutMs` (10000), timestamps
- `ApiMonitorLog`: apiConfigId, isUp, statusCode, responseTime (required), error, checkedAt
- `Settings`: userId (unique), `slowThresholdMs` (2000), `uiRefreshSec` (30)

Services:

- `services/apiExecuter.ts`: the shared request runner. Never throws on HTTP status; returns `{ success, statusCode, responseTime, data, headers, error }`. Timeout is 10s by default, capped at 30s, and covers DNS and redirects. Redirects are followed manually so `assertSafeUrl` (`utils/urlGuards.ts`) checks every hop.
- `services/apiMonitor.service.ts`: cron `* * * * *` calls `runMonitoringCycle()`, which checks all configs in parallel and skips if the previous cycle is still running. `isUpStatus()` holds the up/down rule.

## Frontend (`frontend`)

| Route | Implementation |
|---|---|
| `/` | `app/page.tsx`, landing page |
| `/login`, `/signup` | `components/ui/AuthForm.tsx` |
| `/dashboard` | `app/dashboard/page.tsx`: summary, alerts, up to 6 API cards, charts; auto-refreshes every `uiRefreshSec` |
| `/dashboard/api-management` | `components/ui/APIManagement.tsx` with `AddEditAPIModal.tsx` |
| `/dashboard/logs` | `components/ui/APILogs.tsx`: one API at a time, last 200 logs, client-side filters and pagination |
| `/dashboard/settings` | `components/ui/Settings.tsx` |

- HTTP calls live in `services/`, on the shared axios instance in `services/apiClient.ts`. It uses same-origin `/api/*`; `next.config.ts` rewrites that to `BACKEND_URL`. The instance adds the CSRF header and treats a 401 as logout.
- `context/AuthProvider.tsx` holds the signed-in user (`useAuth()`). `proxy.ts` (Next 16's middleware) redirects `/dashboard/*` to `/login` when there is no `sid` cookie; `components/layout/RequireAuth.tsx` checks the session itself.
- `context/SettingsProvider.tsx` wraps the whole app; read settings with `useSettings()`.
- Toasts: `useToast()` plus a rendered `<Toast>`.
- Data is fetched client-side with `useEffect`; there is no data-fetching library.

## Domain rules

- **Up:** status 200-499, so 401 and 404 count as up. **Down:** 5xx or no response.
- **Slow:** up, but slower than `slowThresholdMs`. Computed only in the frontend (dashboard, logs, API management), never stored.
- A config with no logs yet is "unknown" and is left out of the uptime figure.

## Conventions

- Backend relative imports need a `.js` extension (NodeNext build). Frontend imports use the `@/` alias.
- Backend flow is route, controller, service/model. File names look like `apiConfig.controller.ts`.
- Spellings to match: `timeOutMs`, `apiExecuter`.

## Known issues

- Stored request headers (possibly tokens) are returned by the config endpoints and stored unencrypted until Phase 3.
- No email verification or password reset until Phase 5. Sign-up reveals whether an email is registered (409).
- The URL guard resolves DNS separately from the request, so DNS rebinding can still bypass it.
- `ApiMonitorLog` has no expiry and grows by 1,440 documents per API per day. A TTL index would delete old data, so it needs the owner's approval.
- Logs of configs deleted before the 2026-12-18 fixes are still in the database.
- The landing page promises "instant alerts", but alerts appear only on the dashboard; nothing is sent.
- Dashboard "Uptime" is the share of APIs up right now, not uptime over time. "Average Response Time" plots the latest value of each API, not a time series.
- There is no UI for testing an API on demand, though the backend supports it.
- No frontend tests. CI runs on every push and passed on 2026-12-18.
