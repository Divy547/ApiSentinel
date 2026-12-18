# API Sentinel: project context

API monitoring website. Users register HTTP endpoints; the backend checks each one on its own interval (1, 5, 15 or 30 minutes, default 5), stores the result in MongoDB, and the frontend shows health, response times and logs. Multi-user since Phase 1: accounts, sessions in an httpOnly cookie, and every monitor and setting belongs to one account.

Context captured 2026-12-18 on top of commit `2774ff8`, after a bug-fix pass; updated the same day after Phase 0 of `plan.md` (repo merge, tests, CI). Update this file when the facts below change.

## Layout

Two independent apps, no root `package.json` or workspace tooling.

One git repo, at the root (`ApiSentinel`). The nested `backend/.git` and `frontend/.git` were removed on 2026-12-18; a backup is at `~/Projects/ApiSentinel-nested-git-backup-2026-12-18.tar.gz`. The old GitHub repos `ApiSentinel-Backend` and `ApiSentinel-Frontend` are superseded and being archived by the owner. The old suspended Render service was deleted. Phase 0 of `plan.md` is complete; Phase 1 is next.

- `backend/`: Express 5, Mongoose 9, node-cron, axios, TypeScript (ESM)
- `frontend/`: Next.js 16 App Router, React 19, Tailwind 4, Recharts, lucide-react, axios

`docker-compose.yml` (root) runs local MongoDB and Redis, and with `--profile app` the API and worker as two containers (`backend/Dockerfile`); host ports are `MONGO_PORT` / `REDIS_PORT` (defaults 27017 / 6379). CI is `.github/workflows/ci.yml`.

## Commands

Run inside the relevant app folder.

| App | Dev | Build | Start | Check |
|---|---|---|---|---|
| backend | `bun run dev` (needs Bun) | `bun run build` (tsc to `dist/`) | `bun run start` (node) | `bun run typecheck` (build config plus tests), `bun run test` |
| frontend | `bun run dev` | `bun run build` | `bun run start` | `node_modules/.bin/tsc --noEmit`, `bun run lint` |

- Backend tests: Vitest + Supertest in `backend/tests/`, run against an in-memory MongoDB (`mongodb-memory-server`, started once in `tests/helpers/globalSetup.ts`, one database per test file). The first run downloads a `mongod` binary into `backend/node_modules/.cache`. No frontend tests yet.
- Queue tests need a real Redis: `TEST_REDIS_URL`, default `redis://127.0.0.1:6380` (locally: `docker run -d --name apisentinel-test-redis -p 127.0.0.1:6380:6379 redis:7-alpine`; CI uses a service container). Each test file uses its own key prefix.
- The old manual script `backend/testMonitor.ts` was removed in Phase 2: it called unauthenticated endpoints and waited on the cron job.
- Baseline on 2026-12-18 after Phase 4: backend typecheck passes and 363 tests pass (they need a Redis, see below); frontend type-check and build pass; frontend lint has 0 errors and 28 warnings. `@typescript-eslint/no-explicit-any` is set to `warn` in `frontend/eslint.config.mjs` only so CI can pass; Phase 11 turns it back into an error.
- Package manager is Bun for both apps (`bun.lock`); `backend/package-lock.json` was removed.

## Environment variables

Env files are gitignored; each app has a `.env.example`. Never commit real values. `MONGO_URI` in the local `backend/.env` is a remote Atlas database, so run tests against a throwaway MongoDB.

- `backend/.env` (validated at startup by `src/config/env.ts`, which lists every problem and exits): `REDIS_URL` (required), `ENCRYPTION_KEY` (required; 32 bytes, base64 or hex; `openssl rand -base64 32`), `RUN_API` / `RUN_WORKER` (both default true; not both false), `WORKER_CONCURRENCY` (5), `QUEUE_PREFIX` (`apisentinel`), `PORT` (3001 locally, code default 3000), `MONGO_URI` (required, must be `mongodb://` or `mongodb+srv://`), `CLIENT_ORIGIN` (comma-separated CORS origins; defaults to `http://localhost:3000`; trailing slashes are stripped), `ALLOW_PRIVATE_TARGETS` (`true` permits localhost/private targets, development only)
- `TRUST_PROXY` (reverse proxies in front of the API; 2 in production), `MAX_MONITORS_PER_USER` (default 10)
- `frontend/.env.local`: `BACKEND_URL` (server-side only: where Next forwards `/api/*`; locally `http://localhost:3001`)

## Backend (`backend/src`)

Startup: `server.ts` loads env (`import 'dotenv/config'` must stay the first import, because ES modules evaluate imports before the file body), validates it, and calls `startRuntime` (`runtime.ts`). That connects to Mongo (and waits for index builds) and Redis, then starts what the env asks for: the HTTP API (`RUN_API`) and/or the check worker (`RUN_WORKER`). SIGTERM/SIGINT stop the HTTP server, let running checks finish, then close connections (30 s cap). `app.ts` exports `createApp()` (CORS, cookies, JSON limit 100kb, routes) and a default instance.

Checks (Phase 2): BullMQ queue `monitor-checks`, one repeating job scheduler per active monitor, id `monitor:<configId>` (`services/scheduler.service.ts`, `MonitorScheduler`). Controllers call `syncMonitorSchedule` / `removeMonitorSchedule` after create, edit, pause, resume and delete; a Redis failure only logs a warning. MongoDB is the source of truth: the worker process runs `scheduler.reconcile()` at startup and every 5 minutes, which re-adds missing schedules, fixes changed intervals and removes stale ones, so a Redis wipe loses nothing. `queue/worker.ts` runs `checkMonitor(configId, slot)`; the slot comes from the repeat job id, and a unique partial index on `ApiMonitorLog (apiConfigId, slot)` drops duplicate checks. HTTP failures are logged as down checks and not retried; only unexpected errors (for example a Mongo failure) retry, 3 attempts with backoff. Redis may lose data: nothing important may live only there. BullMQ custom job ids cannot contain `:`.

| Endpoint | Purpose |
|---|---|
| `POST /api/auth/signup`, `/login`, `/logout`; `GET /api/auth/me` | Accounts. Login and sign-up return `{ user, csrfToken }` and set the `sid` cookie |
| `GET, POST /api/configs` | List / create configs |
| `GET /api/configs/with-status` | Configs, each with its `latest` log |
| `GET, PUT, DELETE /api/configs/:id` | Read / update / delete one |
| `POST /api/configs/:id/pause`, `/resume` | Stop / restart checks; edits cannot change `paused` |
| `GET /api/monitor/logs?apiConfigId=&limit=50` | Logs, newest first; `apiConfigId` required |
| `GET, PUT /api/settings` | The account's settings document, created on first read |
| `POST /api/test` | "Test now": runs a request once and returns the result plus `isUp` and `failures` for the `rules` sent; login required, 30 requests/min per account. `configId` + `********` header values use a saved monitor's secrets |
| `GET /api/incidents?status=&apiConfigId=&limit=` | The account's incidents, newest first (default 50, max 200), without timelines; each has `monitorName`, `durationMs`, `cause` |
| `GET /api/incidents/:id` | One incident: `events` (timeline, oldest first), the checks made during it (latest 200) and `failedChecks` / `totalChecks`. Another account's id, a missing one and a malformed one all answer 404 |
| `GET /health` | Liveness probe: `{ status, db, uptimeSec }`, always 200 while the process is up |

The frontend uses `/api/test` for the Test now button. Errors are handled by `middlewares/errorHandler.ts` and returned as `{ message }`; `/api/test` returns `{ success: false, error }`.

Auth (Phase 1): every route except `/health` and signup/login needs the `sid` cookie (`middlewares/auth.ts`, `requireAuth`) and, on POST/PUT/DELETE, an `X-CSRF-Token` header equal to the session's token. `originCheck` also rejects browser requests from origins not in `CLIENT_ORIGIN`. Controllers read the account from `req.auth.userId` and put it in every query; another account's document answers 404. Clients can only set whitelisted fields, never `userId`. Passwords are Argon2id (`@node-rs/argon2`); the session cookie holds a random token and the database holds only its SHA-256. Sessions last 30 days and renew when half is left. Limits: 10 sign-ups/hour/IP, 30 logins per 15 min per IP, 10 per 15 min per email. `backend/scripts/assignOwner.ts` (`bun run migrate:assign-owner`) gives pre-account data to one account; see `docs/deployment.md`.

Response checks (Phase 3, `services/checkRules.ts`, validated by `validation/rules.ts`): a monitor's `rules` = `expectedStatus` (replaces the default 200-499 rule), `maxResponseTimeMs`, `bodyContains`, up to 5 `json` rules (`exists` / `equals`, simple paths like `a.b[0]`, strict JSON equality). Every failed rule is recorded in the log's `failures` as `{ rule, expected, actual, message }` (values cut to 200 chars) and the first message goes into `error`; bodies are never stored. A check with no answer at all is down with the network error and no rule evaluation. Rules needing the body fail, not skip, when the body is not JSON or was cut off. `rules: {}` clears them on update.

Incidents (Phase 4, `services/incident.service.ts`, `models/incident.model.ts`): `checkMonitor` calls `evaluateIncident(config)` after every stored check, and also when the check turns out to be a duplicate slot (a retry after a worker died between saving the log and evaluating). Nothing is counted in memory: with no open incident, the last `failuresToOpen` (default 3) logs all down opens one; with an open incident, the last `successesToClose` (default 2) logs all up resolves it. Both are per-monitor, 1 to 10, editable like `intervalMin`. A partial unique index `(apiConfigId)` where `status: 'open'` makes "at most one open incident per monitor" a database guarantee; a concurrent second open gets error 11000 and does nothing. Resolve is an atomic `findOneAndUpdate` on `status: 'open'`. `startedAt` is the first failed check after the last good one, `openedAt` is when the threshold was reached, `resolvedAt` is the first good check of the recovery. `cause` is that first failure's message. The `events` timeline holds `first_failure`, `opened`, `alert_sent` (Phase 5 adds these with `addIncidentEvent`, capped at 50) and `recovered` (always written). Pausing a monitor does not close its incident; deleting the monitor deletes its incidents. Equal `checkedAt` values are ordered by `_id`.

Secrets (Phase 3, `services/secrets.service.ts`, `services/configSecrets.ts`): header values are stored as `enc:v1:<iv>.<tag>.<ciphertext>` (AES-256-GCM, key from `ENCRYPTION_KEY`, authenticated with the monitor id so a copied value does not decrypt elsewhere). Header names stay plain. Every endpoint returns configs through `serializeConfig`, which replaces each value with `********`; sending `********` back for a name keeps the saved value, a new value replaces it, an absent name deletes it. Checks and Test now decrypt on use (`decryptHeaders`). Legacy plaintext values still work and are encrypted on the next edit or by `bun run migrate:encrypt-headers`. Query params and body are not encrypted.

Executor (`services/apiExecuter.ts`): streams the body and reads at most 256 KB (`MAX_BODY_BYTES`), returning `data` (parsed JSON or text), `rawBody` and `bodyTruncated`. Connections use agents with a guarded DNS lookup (`createGuardedLookup` in `utils/urlGuards.ts`) that rejects private addresses at connect time, so the connection goes to the address that was checked (DNS rebinding closed). `assertSafeUrl` still runs first for literal IPs and clear errors.

Models:

- `User`: email (unique, lowercase), passwordHash
- `Session`: tokenHash, userId, csrfToken, expiresAt (TTL index)

- `Incident`: userId, apiConfigId, status (`open` / `resolved`), startedAt, openedAt, resolvedAt, cause, `events` (type, at, message)
- `ApiConfig`: userId (owner), name, method (GET/POST/PUT/DELETE), url, headers (Map; values encrypted) and queryParams (Map of strings), `rules`, body (Mixed), `timeOutMs` (10000), `intervalMin` (1/5/15/30, default 5), `failuresToOpen` (3), `successesToClose` (2), `paused`, timestamps
- `ApiMonitorLog`: apiConfigId, isUp, statusCode, responseTime (required), error, `failures` (failed rules), checkedAt, slot (scheduled time; unique with apiConfigId)
- `Settings`: userId (unique), `slowThresholdMs` (2000), `uiRefreshSec` (30)

Services:

- `services/apiExecuter.ts`: the shared request runner. Never throws on HTTP status; returns `{ success, statusCode, responseTime, data, headers, error }`. Timeout is 10s by default, capped at 30s, and covers DNS and redirects. Redirects are followed manually so `assertSafeUrl` (`utils/urlGuards.ts`) checks every hop.
- `services/apiMonitor.service.ts`: `checkMonitor(configId, slot)` runs one check and stores one log; `isUpStatus()` holds the up/down rule.

## Frontend (`frontend`)

| Route | Implementation |
|---|---|
| `/` | `app/page.tsx`, landing page |
| `/login`, `/signup` | `components/ui/AuthForm.tsx` |
| `/dashboard` | `app/dashboard/page.tsx`: summary, alerts, up to 6 API cards, charts; auto-refreshes every `uiRefreshSec` |
| `/dashboard/api-management` | `components/ui/APIManagement.tsx` with `AddEditAPIModal.tsx` (interval, headers, `ResponseRulesEditor`, Test now via `TestResultPanel`; `utils/rulesForm.ts` converts form text to the rules payload) |
| `/dashboard/incidents`, `/dashboard/incidents/[id]` | `components/ui/IncidentList.tsx` (All / Open / Resolved, refreshes every `uiRefreshSec`) and `IncidentDetail.tsx` (summary, timeline, checks). The threshold selects live in `AddEditAPIModal.tsx` |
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

- Header values are encrypted, but query params and request bodies (which can also hold tokens) are stored and returned in plaintext. Losing `ENCRYPTION_KEY` makes saved headers unreadable (checks then fail as down with a clear error).
- Header values saved before Phase 3 in Atlas are plaintext until `bun run migrate:encrypt-headers` is run (not yet run).
- No email verification or password reset until Phase 5. Sign-up reveals whether an email is registered (409).
- Incidents never expire, and nothing is sent when one opens or closes (Phase 5 adds alerts; the `alert_sent` event type is ready for it).
- `ApiMonitorLog` has no expiry and grows by 1,440 documents per API per day. A TTL index would delete old data, so it needs the owner's approval.
- Logs of configs deleted before the 2026-12-18 fixes are still in the database.
- The landing page promises "instant alerts", but alerts appear only on the dashboard; nothing is sent.
- Dashboard "Uptime" is the share of APIs up right now, not uptime over time. "Average Response Time" plots the latest value of each API, not a time series.
- No frontend tests. CI runs on every push and passed on 2026-12-18.
