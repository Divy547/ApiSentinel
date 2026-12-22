# API Sentinel: project context

API monitoring website. Users register HTTP endpoints; the backend checks each one on its own interval (1, 5, 15 or 30 minutes, default 5), stores the result in MongoDB, and the frontend shows health, response times and logs. Multi-user since Phase 1: accounts, sessions in an httpOnly cookie, and every monitor and setting belongs to one account.

Context captured 2026-12-18 on top of commit `2774ff8`, after a bug-fix pass; updated the same day after Phase 0 of `plan.md` (repo merge, tests, CI). Update this file when the facts below change.

## Layout

Two independent apps, no root `package.json` or workspace tooling.

One git repo, at the root (`ApiSentinel`). The nested `backend/.git` and `frontend/.git` were removed on 2026-12-18; a backup is at `~/Projects/ApiSentinel-nested-git-backup-2026-12-18.tar.gz`. The old GitHub repos `ApiSentinel-Backend` and `ApiSentinel-Frontend` are superseded and being archived by the owner. The old suspended Render service was deleted. All phases of `plan.md` are built (Phase 10, the AI summary, was dropped on 2026-12-19). Launched on 2026-12-19 on Render and Vercel; a week of observation runs until 2026-12-26. Merge to `master` only when the owner says so.

- `backend/`: Express 5, Mongoose 9, node-cron, axios, TypeScript (ESM)
- `frontend/`: Next.js 16 App Router, React 19, Tailwind 4, shadcn/ui (Radix), motion, next-themes, sonner, Recharts, lucide-react, axios

`docker-compose.yml` (root) runs local MongoDB and Redis, and with `--profile app` the API and worker as two containers (`backend/Dockerfile`); host ports are `MONGO_PORT` / `REDIS_PORT` (defaults 27017 / 6379). CI is `.github/workflows/ci.yml`.

## Commands

Run inside the relevant app folder.

| App | Dev | Build | Start | Check |
|---|---|---|---|---|
| backend | `bun run dev` (needs Bun) | `bun run build` (tsc to `dist/`) | `bun run start` (node) | `bun run typecheck` (build config plus tests), `bun run test` |
| frontend | `bun run dev` | `bun run build` | `bun run start` | `node_modules/.bin/tsc --noEmit`, `bun run lint`, `bun run test:e2e` |

- Backend tests: Vitest + Supertest in `backend/tests/`, run against an in-memory MongoDB (`mongodb-memory-server`, started once in `tests/helpers/globalSetup.ts`, one database per test file). The first run downloads a `mongod` binary into `backend/node_modules/.cache`. The frontend has browser tests only (next point).
- Queue tests need a real Redis: `TEST_REDIS_URL`, default `redis://127.0.0.1:6380` (locally: `docker run -d --name apisentinel-test-redis -p 127.0.0.1:6380:6379 redis:7-alpine`; CI uses a service container). Each test file uses its own key prefix.
- The old manual script `backend/testMonitor.ts` was removed in Phase 2: it called unauthenticated endpoints and waited on the cron job.
- Browser tests: Playwright in `frontend/e2e/` (`bun run test:e2e`; first time `node_modules/.bin/playwright install chromium --only-shell`). `playwright.config.ts` starts its own stack on ports 3198 (web), 3199 (API) and 27599 (in-memory MongoDB) plus the test Redis below. `e2e/api.mjs` sets every backend variable itself and never reads `backend/.env`; emails go to `e2e/.tmp/api.log`, where the tests read verification links. Pausing and resuming a monitor starts a check at once, which is how the outage test avoids waiting a minute. With `CI=1` it builds and runs the production app, which is faster and steadier than `next dev` here. It builds into `.next-e2e` (`NEXT_DIST_DIR`), never `.next`. `E2E_PORT_OFFSET=100` moves all its ports, for when something already uses them.
- Baseline on 2026-12-19 after the launch round: backend typecheck passes and 696 tests pass (they need a Redis, see above); frontend type-check, build and lint pass with 0 errors and 0 warnings; 16 browser tests pass.
- Package manager is Bun for both apps (`bun.lock`); `backend/package-lock.json` was removed.

## Environment variables

Env files are gitignored; each app has a `.env.example`. Never commit real values. `MONGO_URI` in the local `backend/.env` is a remote Atlas database, so run tests against a throwaway MongoDB.

- `backend/.env` (validated at startup by `src/config/env.ts`, which lists every problem and exits): `REDIS_URL` (required), `ENCRYPTION_KEY` (required; 32 bytes, base64 or hex; `openssl rand -base64 32`), `RUN_API` / `RUN_WORKER` (both default true; not both false), `WORKER_CONCURRENCY` (5), `QUEUE_PREFIX` (`apisentinel`), `PORT` (3001 locally, code default 3000), `MONGO_URI` (required, must be `mongodb://` or `mongodb+srv://`), `CLIENT_ORIGIN` (comma-separated CORS origins; defaults to `http://localhost:3000`; trailing slashes are stripped), `ALLOW_PRIVATE_TARGETS` (`true` permits localhost/private targets, development only)
- Phase 5/6: `EMAIL_PROVIDER` (`brevo`, `resend`, `log`, `none`; unset = `log` in development, `none` in production; `log` is refused in production), `EMAIL_API_KEY`, `EMAIL_FROM`, `EMAIL_FROM_NAME`, `MAX_ALERT_EMAILS_PER_USER_PER_DAY` (20), `APP_URL` (links in emails; defaults to the first `CLIENT_ORIGIN`), `LOG_RETENTION_DAYS` (7), `ENFORCE_LOG_RETENTION` (false)
- `PING_EMAIL`: optional. `POST /api/public/ping` (`routes/ping.route.ts`) emails this address when a page on another site calls it; no input is read, 3 an hour per address, 20 emails a day in total. Unset = the route does nothing
- Launch: `DEMO_URL` (see "Demo account"), `SENTRY_DSN`, `LOG_LEVEL` (info); frontend `NEXT_PUBLIC_SENTRY_DSN`
- `frontend/.env.local` also takes `NEXT_PUBLIC_STREAM_URL` (public address of the API, for the live event stream; unset = pages poll). `TRUST_PROXY` (reverse proxies in front of the API; 2 in production), `MAX_MONITORS_PER_USER` (default 10)
- `frontend/.env.local`: `BACKEND_URL` (server-side only: where Next forwards `/api/*`; locally `http://localhost:3001`)

## Backend (`backend/src`)

Startup: `server.ts` loads env (`import 'dotenv/config'` must stay the first import, because ES modules evaluate imports before the file body), validates it, and calls `startRuntime` (`runtime.ts`). That connects to Mongo (and waits for index builds) and Redis, then starts what the env asks for: the HTTP API (`RUN_API`) and/or the check worker (`RUN_WORKER`). SIGTERM/SIGINT stop the HTTP server, let running checks finish, then close connections (30 s cap). `app.ts` exports `createApp()` (CORS, cookies, JSON limit 100kb, routes) and a default instance.

Checks (Phase 2): BullMQ queue `monitor-checks`, one repeating job scheduler per active monitor, id `monitor:<configId>` (`services/scheduler.service.ts`, `MonitorScheduler`). Controllers call `syncMonitorSchedule` / `removeMonitorSchedule` after create, edit, pause, resume and delete; a Redis failure only logs a warning. MongoDB is the source of truth: the worker process runs `scheduler.reconcile()` at startup and every 5 minutes, which re-adds missing schedules, fixes changed intervals and removes stale ones, so a Redis wipe loses nothing. `queue/worker.ts` runs `checkMonitor(configId, slot)`; the slot comes from the repeat job id, and a unique partial index on `ApiMonitorLog (apiConfigId, slot)` drops duplicate checks. HTTP failures are logged as down checks and not retried; only unexpected errors (for example a Mongo failure) retry, 3 attempts with backoff. Redis may lose data: nothing important may live only there. BullMQ custom job ids cannot contain `:`.

| Endpoint | Purpose |
|---|---|
| `POST /api/auth/signup`, `/login`, `/logout`; `GET, PATCH /api/auth/me` | Accounts. Login and sign-up return `{ user, csrfToken }` and set the `sid` cookie. Sign-up needs `name` and takes `timeZone`; `PATCH /me` changes either (session + CSRF) |
| `GET, POST /api/configs` | List / create configs |
| `GET /api/configs/with-status` | Configs, each with its `latest` log |
| `GET, PUT, DELETE /api/configs/:id` | Read / update / delete one |
| `POST /api/configs/:id/pause`, `/resume` | Stop / restart checks; edits cannot change `paused` |
| `GET /api/monitor/logs?apiConfigId=&limit=50&before=&status=&from=&to=&minResponseMs=&maxResponseMs=&q=` | `{ logs, nextCursor, total }`, newest first; `apiConfigId` required; `before` is the previous `nextCursor`; max 200 per page |
| `GET, PUT /api/settings` | The account's settings document, created on first read |
| `POST /api/test` | "Test now": runs a request once and returns the result plus `isUp` and `failures` for the `rules` sent; login required, 30 requests/min per account. `configId` + `********` header values use a saved monitor's secrets |
| `GET /api/incidents?status=&apiConfigId=&limit=` | The account's incidents, newest first (default 50, max 200), without timelines; each has `monitorName`, `durationMs`, `cause` |
| `GET /api/incidents/:id` | One incident: `events` (timeline, oldest first), the checks made during it (latest 200) and `failedChecks` / `totalChecks`. Another account's id, a missing one and a malformed one all answer 404 |
| `POST /api/auth/verify-email`, `/resend-verification`, `/forgot-password`, `/reset-password` | Email verification and password reset (one-time tokens, SHA-256 stored; forgot-password answers the same for unknown emails; a reset ends all sessions) |
| `GET, POST /api/alerts/channels`, `PUT, DELETE /:id`, `POST /:id/test`, `/:id/rotate-secret`; `GET /api/alerts/deliveries` | Alert channels (email = the account address, Discord, Slack, signed webhook) and delivery history |
| `POST /api/configs/:id/test-alert` | "Send test alert" through the channels a monitor uses |
| `GET /api/stats/overview?range=`, `GET /api/stats/monitors/:id?range=` | Uptime, average/p95 response time per hour (24h, 7d) or day (30d), from the hourly summaries |
| `GET, POST /api/keys`, `DELETE /api/keys/:id` | API keys (Phase 9): list (never the value), create (`{ name, scope: read\|write }`, the full key is in the 201 response only), revoke. Session + CSRF only, a key cannot manage keys; max 10 per account |
| `GET /api/openapi.json`, `GET /api/docs` | Public. The hand-written OpenAPI 3.1 description of everything a key may call (`src/openapi/spec.ts`) and a Swagger UI page for it (`routes/docs.route.ts`) |
| `GET, POST /api/maintenance`, `PUT, DELETE /api/maintenance/:id` | Maintenance windows (Phase 9), key-accessible: `{ name, startsAt?, endsAt, apiConfigIds? }`, `state` is upcoming / active / ended. Ended windows are kept 30 days |
| `POST /api/configs/import` | Creates monitors from a Postman v2 collection or OpenAPI 3 / Swagger 2 file (`source` = text or object, `dryRun`, `includeUnsafeMethods`, `intervalMin`, `baseUrl`). Key-accessible; own 1 MB body limit |
| `GET /health` | Liveness probe: `{ status, db, uptimeSec }`, always 200 while the process is up |

The frontend uses `/api/test` for the Test now button. Errors are handled by `middlewares/errorHandler.ts` and returned as `{ message }`; `/api/test` returns `{ success: false, error }`.

Auth (Phase 1): every route except `/health` and signup/login needs the `sid` cookie (`middlewares/auth.ts`, `requireAuth`) and, on POST/PUT/DELETE, an `X-CSRF-Token` header equal to the session's token. `originCheck` also rejects browser requests from origins not in `CLIENT_ORIGIN`. Controllers read the account from `req.auth.userId` and put it in every query; another account's document answers 404. Clients can only set whitelisted fields, never `userId`. Passwords are Argon2id (`@node-rs/argon2`); the session cookie holds a random token and the database holds only its SHA-256. Sessions last 30 days and renew when half is left. Limits: 10 sign-ups/hour/IP, 30 logins per 15 min per IP, 10 per 15 min per email. `backend/scripts/assignOwner.ts` (`bun run migrate:assign-owner`) gives pre-account data to one account; see `docs/deployment.md`.

API keys (Phase 9, `models/apiKey.model.ts`, `services/apiKey.service.ts`, `middlewares/auth.ts`): `asn_` + 43 base64url characters; only the SHA-256 is stored, plus the first 12 characters (`prefix`) and a throttled `lastUsedAt`. Keys work only on `/api/configs` (including `/import`), `/api/monitor`, `/api/incidents`, `/api/stats` and `/api/maintenance` (`requireSessionOrKey`, `Authorization: Bearer`); every other route uses `requireAuth` and ignores the header, so a key cannot reach the account, alerts, settings, status page, events or keys. A request with a Bearer header is judged by the key alone (no cookie fallback); a `read` key gets 403 on anything but GET; keys need no CSRF token. Limits (`createApiKeyLimiters`, `createApp({ apiKeyLimits })`): 60 requests/min per key, and 30 rejected keys per IP per 15 min (only rejected keys count; the block also covers that IP's valid keys). Frontend: `/dashboard/api-keys` (`ApiKeys.tsx`). Docs: `openapi/spec.ts` is the document and `tests/openapi.test.ts` runs real requests and validates every answer against its schemas (extra fields fail too), so change the spec whenever a key-reachable route changes. The docs page loads Swagger UI from jsDelivr, pinned to one version with SRI hashes (recompute them to upgrade; see `docs.route.ts`), under a CSP that allows no inline script. `originCheck` skips requests that carry a Bearer header on the key routes (`KEY_ROUTE_PREFIXES` in `app.ts`), so "Try it out" works from the API's own address; cookie requests and other routes still get the origin check.

Maintenance windows (Phase 9, `models/maintenanceWindow.model.ts`, `services/maintenance.service.ts`, `dispatchIncidentAlerts`): a window (empty `apiConfigIds` = all monitors, max 7 days, 20 not yet ended per account) holds back only the **down** alert. Checks and incidents are unchanged; the incident gets an `alert_held` event and `openAlertsHeldUntil`. The sweeper (which now also looks at held incidents whatever their age) sends the alert once no window covers the monitor and the incident is still open (window ended, cancelled or shortened); an outage that ended inside the window is marked handled and never alerted. Recovery, test and certificate alerts are not held. Details in `docs/alerts.md`.

Certificate warnings (Phase 9, `services/certificate.service.ts`): `executeApiTest` returns `certExpiresAt` (read from the socket of the first HTTPS hop; **only works on Node, null under Bun**, so not in `bun run dev`). After each check `handleCertificate` stores `ApiConfig.sslExpiresAt` and sends a `ssl_expiring` delivery at 14, 7, 3 and 1 days left, once per level and certificate (`sslWarnedLevel`, claimed with a conditional update, hidden from API output; a new expiry date resets it). `sslWarnings` (default true) and `alertsEnabled` switch it off. Webhook event `certificate.expiring`.

Import (Phase 9, `services/monitorImport.ts`, `controllers/import.controller.ts`, `ImportModal.tsx`): the parsers are pure and say what they skipped and why. Only GET is imported unless `includeUnsafeMethods` (a monitor repeats its request on every check). Postman: collection variables, bearer/basic/apikey auth carried over, unresolved `{{variables}}` and `:path` params skip the request. OpenAPI: example/default values fill path, required query and header parameters; it carries no credentials (a warning says so). Existing method+URL+query, and anything past the monitor limit, is skipped. YAML via the `yaml` package (alias count capped).

Response checks (Phase 3, `services/checkRules.ts`, validated by `validation/rules.ts`): a monitor's `rules` = `expectedStatus` (replaces the default 200-499 rule), `maxResponseTimeMs`, `bodyContains`, up to 5 `json` rules (`exists` / `equals`, simple paths like `a.b[0]`, strict JSON equality). Every failed rule is recorded in the log's `failures` as `{ rule, expected, actual, message }` (values cut to 200 chars) and the first message goes into `error`; bodies are never stored. A check with no answer at all is down with the network error and no rule evaluation. Rules needing the body fail, not skip, when the body is not JSON or was cut off. `rules: {}` clears them on update.

Incidents (Phase 4, `services/incident.service.ts`, `models/incident.model.ts`): `checkMonitor` calls `evaluateIncident(config)` after every stored check, and also when the check turns out to be a duplicate slot (a retry after a worker died between saving the log and evaluating). Nothing is counted in memory: with no open incident, the last `failuresToOpen` (default 3) logs all down opens one; with an open incident, the last `successesToClose` (default 2) logs all up resolves it. Both are per-monitor, 1 to 10, editable like `intervalMin`. A partial unique index `(apiConfigId)` where `status: 'open'` makes "at most one open incident per monitor" a database guarantee; a concurrent second open gets error 11000 and does nothing. Resolve is an atomic `findOneAndUpdate` on `status: 'open'`. `startedAt` is the first failed check after the last good one, `openedAt` is when the threshold was reached, `resolvedAt` is the first good check of the recovery. `cause` is that first failure's message. The `events` timeline holds `first_failure`, `opened`, `alert_sent` (Phase 5 adds these with `addIncidentEvent`, capped at 50) and `recovered` (always written). Pausing a monitor does not close its incident; deleting the monitor deletes its incidents. Equal `checkedAt` values are ordered by `_id`.

Alerts (Phase 5, `services/notification.service.ts`, `docs/alerts.md`): when `checkMonitor` opens or resolves an incident it calls `dispatchIncidentAlerts`, which saves one `Delivery` per channel (unique `(incidentId, kind, channelId)`, so an alert is created once) and queues it on the BullMQ queue `notifications` (job id = delivery id). `processDelivery` sends: retryable errors (network, 429, 5xx) are retried 6 times with backoff, others fail at once; outcomes `sent`/`failed`/`skipped` go on the incident timeline (`alert_sent`, `alert_failed`). `sweepNotifications` (worker, every minute) creates alerts for incidents whose `openAlertsQueuedAt`/`resolveAlertsQueuedAt` is missing, re-queues pending deliveries and gives up after 2 hours; Redis may lose everything. "Recovered" goes only to channels that got "down". Email alerts need a verified address and respect the daily cap; webhook/Discord/Slack addresses are encrypted (context `alert-channel:<id>`), webhooks are HMAC-signed and sent through `executeApiTest` (private-address guard). Verification and reset emails are also `Delivery` documents, with the token encrypted in `payload` until sent. A monitor has `alertsEnabled` and optional `alertChannelIds` (absent = all enabled channels).

History (Phase 6, `services/rollup.service.ts`, `history.service.ts`, `retention.service.ts`): the worker runs `runRollup` every minute, which recomputes the current and previous hour (and catches up after downtime) from raw logs into `HourlySummary` (checks, failures, answered, sum/max/p95 response ms, histogram buckets; unique `(apiConfigId, hour)`, TTL 90 days). Never increments, so repeats are safe. First run backfills all logs and sets `RollupState.backfilledAt`. Raw log expiry (TTL index `checkedAt_ttl`) is NOT created by default: `bun run migrate:enable-retention` (dry run; `--apply --backup file`) or `ENFORCE_LOG_RETENTION=true` (only when no old logs exist) — both refuse unless the summaries cover every log that would expire.

Live updates (Phase 7, `services/liveEvents.service.ts`, `services/sseHub.ts`, `controllers/events.controller.ts`): `checkMonitor` calls `publishLiveEvent` (fire and forget, never throws, never waits for Redis) with a `check` event right after the log is saved and an `incident` event (opened/resolved) when `evaluateIncident` changes something. Events go over Redis pub/sub channel `<QUEUE_PREFIX>:live-events`; every API process (`RUN_API`) subscribes and `SseHub` writes each event only to the open streams of `event.userId` (the id is stripped before sending; events carry no URL, header or error text beyond the check's own `error`). `POST /api/events/ticket` (login + CSRF, 30/min) returns a one-time ticket (random, only its SHA-256 stored in Redis, 30 s, `GETDEL` on use). `GET /api/events/stream?ticket=` has no cookie: the browser calls the API directly (not through the Next proxy). Limits: 5 streams per account (429), 1 hour maximum age (then the browser reconnects with a new ticket, which needs a valid session), heartbeat comment every 15 s; `closeAll()` at shutdown. After a Redis subscriber reconnect the hub sends `resync` to every client. Redis down = checks unaffected, tickets answer 503, pages poll. Tests: `tests/liveEvents.test.ts` (real HTTP server and Redis).

Public status page (Phase 8, `models/statusPage.model.ts`, `services/statusPage.service.ts`, `controllers/statusPage.controller.ts`): one page per account (`slug` unique, 3-40 chars `[a-z0-9-]`, `title`, `enabled`, up to 10 monitors each with an optional `displayName`). Settings: `GET, PUT, DELETE /api/status-page` (login; PUT creates or replaces; another account's monitor = 400; taken slug = 409; deleting a monitor `$pull`s it from the page). Public: `GET /api/public/status/:slug` and `/:slug/badge.svg`, no login, 120 requests/min per IP (`createApp({ publicStatusLimit })`), `Cache-Control: public, max-age=30`, answers cached 30 s in process per slug (missing pages too; saving or deleting the page clears that slug). **The `PublicStatus` interface in the service is the whole privacy contract**: title, overall state, per monitor display name, state (`operational` = fresh check and no open incident, `outage` = open incident, `unknown` = paused, stale or never checked), 90 daily uptime values from the hourly summaries, and incidents (monitor name, status, start, resolve time). Never URLs, headers, error text, ids, counts or emails; `tests/statusPage.test.ts` seeds secrets and asserts none leak and that the key sets are exact. Only monitors still owned by the page owner are shown.

Demo account (`config/demo.ts`, `services/demoApis.ts`, `services/demo.service.ts`, `routes/demo.route.ts`): one shared account with a fixed id (`DEMO_USER_ID`), opened by `POST /api/auth/demo` with no password (12 h sessions, not renewed, 20 per IP per 15 min). It is read-only: `requireAuth` refuses every POST/PUT/PATCH/DELETE for it except logout and the stream ticket, so new routes are covered by themselves. Its monitors call `GET /api/demo/apis/:key` on this server, whose answers depend only on the time (`DEMO_APIS`); alerts go to `POST /api/demo/hook`; its email channel is off and password reset ignores it. The worker runs `maintainDemo()` at startup and daily: creates it with 30 days of generated history (the account document last, so a half-made demo is not open), updates its address, deletes incidents older than 30 days. Address: `DEMO_URL`, else Render's `RENDER_EXTERNAL_URL`; neither = not created; `off` = removed. Its status page is `/status/sample-shop`.

Logs and errors (`utils/logger.ts`, `utils/errorTracking.ts`, `utils/redact.ts`, `middlewares/requestLog.ts`): use `log.info/warn/error(message, fields)`, never `console` (exceptions: the `log` email provider, which the browser tests read, and the list of bad settings at startup). JSON lines in production. Every request gets an `X-Request-Id` and one log line without its query string; `/health` and `/api/demo` are left out. For an unexpected error call `reportError(message, err, fields)`: it logs, and sends to Sentry when `SENTRY_DSN` is set (the same error at most every 10 minutes; no request, user or breadcrumb; addresses and emails removed). A monitored API being down is not an error. Frontend: `lib/errorTracking.ts` (only with `NEXT_PUBLIC_SENTRY_DSN`) and `app/error.tsx`.

Secrets (Phase 3, `services/secrets.service.ts`, `services/configSecrets.ts`): header values are stored as `enc:v1:<iv>.<tag>.<ciphertext>` (AES-256-GCM, key from `ENCRYPTION_KEY`, authenticated with the monitor id so a copied value does not decrypt elsewhere). Header names stay plain. Every endpoint returns configs through `serializeConfig`, which replaces each value with `********`; sending `********` back for a name keeps the saved value, a new value replaces it, an absent name deletes it. Checks and Test now decrypt on use (`decryptHeaders`). Legacy plaintext values still work and are encrypted on the next edit or by `bun run migrate:encrypt-headers`. Query params and body are not encrypted.

Executor (`services/apiExecuter.ts`): streams the body and reads at most 256 KB (`MAX_BODY_BYTES`), returning `data` (parsed JSON or text), `rawBody` and `bodyTruncated`. Connections use agents with a guarded DNS lookup (`createGuardedLookup` in `utils/urlGuards.ts`) that rejects private addresses at connect time, so the connection goes to the address that was checked (DNS rebinding closed). `assertSafeUrl` still runs first for literal IPs and clear errors.

Models:

- `User`: email (unique, lowercase), passwordHash, emailVerifiedAt, `name` and `timeZone` (IANA; both missing on accounts made before Phase 11)
- `AlertChannel`, `Delivery`, `AuthToken`, `HourlySummary`, `RollupState`: see the Phase 5 and 6 paragraphs above
- `Session`: tokenHash, userId, csrfToken, expiresAt (TTL index)

- `Incident`: userId, apiConfigId, status (`open` / `resolved`), startedAt, openedAt, resolvedAt, cause, `events` (type, at, message)
- `ApiConfig`: userId (owner), name, method (GET/POST/PUT/DELETE), url, headers (Map; values encrypted) and queryParams (Map of strings), `rules`, body (Mixed), `timeOutMs` (10000), `intervalMin` (1/5/15/30, default 5), `failuresToOpen` (3), `successesToClose` (2), `paused`, timestamps
- `ApiMonitorLog`: apiConfigId, isUp, statusCode, responseTime (required), error, `failures` (failed rules), checkedAt, slot (scheduled time; unique with apiConfigId)
- `Settings`: userId (unique), `slowThresholdMs` (2000), `uiRefreshSec` (30)

Services:

- `services/apiExecuter.ts`: the shared request runner. Never throws on HTTP status; returns `{ success, statusCode, responseTime, data, headers, error }`. Timeout is 10s by default, capped at 30s, and covers DNS and redirects. Redirects are followed manually so `assertSafeUrl` (`utils/urlGuards.ts`) checks every hop.
- `services/apiMonitor.service.ts`: `checkMonitor(configId, slot)` runs one check and stores one log; `isUpStatus()` holds the up/down rule.

## Frontend (`frontend`)

Route files in `app/` only set the title and render one component:

| Route | Implementation |
|---|---|
| `/` | `app/page.tsx` + `components/landing/`: `Hero`, `LiquidGradient` (own WebGL shader; rests off screen, still for reduced motion, CSS gradient without WebGL), `NightCard` and `useOutage` (the example outage, labelled as an example) |
| `/login`, `/signup`, `/forgot-password`, `/reset-password`, `/verify-email` | `components/account/*`, all on `AuthShell` |
| `/dashboard` | `components/monitors/Dashboard.tsx`: chart, `Attention`, `MonitorTable` |
| `/dashboard/api-management`, `/dashboard/monitors/[id]`, `/dashboard/logs` | `components/monitors/`: `MonitorsPage`, `MonitorDetail`, `Logs` (25 per page, cursor paging, `?api=<id>` picks the API) |
| `/dashboard/incidents`, `/[id]` | `components/incidents/` |
| `/dashboard/alerts`, `/maintenance` | `components/alerts/` |
| `/dashboard/status-page`, `/api-keys`, `/settings` | `components/settings/` |
| `/status/[slug]` | `app/status/[slug]/page.tsx`: public, server-rendered from `BACKEND_URL` (revalidate 30 s), no login |

Look:

- Colours are tokens in `app/globals.css` (`background`, `card`, `primary`, `ok`, `slow`, `down`, `link`, ... plus the utilities `glass` and `still`). Components use tokens only: no `gray-*`, no hex (the phone in `NightCard` is the one exception). Status always has a word and an icon beside its colour.
- Theme: next-themes writes `data-mode` on `<html>` (key `api-sentinel-theme`, default: the device). Never use another attribute; a second source caused invisible text in dark mode once.
- The owner does not want uptime bars or strips anywhere. Emails have no bold text.
- `components/ui/` holds shadcn parts only, adapted to the tokens; `components/icons/` animated icons (from lucide-animated, MIT); `components/common/` the app's own shared parts.

How things are done:

- Confirm: `const confirm = useConfirm()`, then `await confirm({ title, description, confirmLabel, destructive })`. Toasts: `toast` from sonner. Never the browser's `alert`, `confirm` or `prompt`. Dialogs are opened from code, so `useReturnFocus` (inside the two dialog parts) gives focus back.
- Adding, editing, importing, pausing and deleting monitors goes through `useMonitorActions(onChange?)` (`context/MonitorActionsProvider.tsx`), which owns the form and import dialogs and tells pages to reload.
- Data: `useLiveData(load, { pollSec, monitorId?, kinds? })` loads now and again when a live event arrives (`null` = load once). `useMonitors` is the list with its 24 h overview. No data-fetching library.
- Times: `useDates()` formats and reads times in the account's time zone (`utils/dates.ts`); days in the statistics are UTC days. Only `/status/[slug]` uses the visitor's zone (`LocalTime`).
- HTTP calls live in `services/`, on the shared axios instance in `services/apiClient.ts`. It uses same-origin `/api/*`; `next.config.ts` rewrites that to `BACKEND_URL`. The instance adds the CSRF header and treats a 401 as logout.
- `context/AuthProvider.tsx` holds the signed-in user (`useAuth()`). `proxy.ts` (Next 16's middleware) redirects `/dashboard/*` to `/login` when there is no `sid` cookie; `components/layout/RequireAuth.tsx` checks the session itself.
- `components/layout/AppShell.tsx`: sidebar, account menu, top bar with `LiveState`, and above every page `VerifyNotice` (until the email is confirmed; can be hidden for the tab, but the Alerts page always says it) and `NameCard` (asks accounts without a name once). Detail pages set their breadcrumb with `<PageCrumb label>`.
- `context/LiveProvider.tsx` (inside `app/dashboard/layout.tsx`): one `EventSource` per tab (`services/events.ts`), a new ticket on every (re)connect, exponential backoff, `resync` after each connect. `refreshOn` throttles to 1 refetch per second, polls at the normal rate while the stream is down and 10 times slower while it is up.
- `context/SettingsProvider.tsx` wraps the whole app; read settings with `useSettings()`.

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
- The old Atlas cluster is gone; the deployed backend (Render, https://apisentinel-sdk0.onrender.com) and `backend/.env` use a new empty Atlas cluster `api-sentinel` (db `apisentinel`). The frontend is https://api-sentinel547.vercel.app. Email goes through Brevo (sender = the owner's verified Gmail; Brevo rewrites free-mail senders). `NEXT_PUBLIC_STREAM_URL` is set on Vercel (live updates). Vercel deploys `master` by itself; **Render does not**: use Manual Deploy there after every merge that touches `backend/`, or the two do not match. Verified live on 2026-12-19: sign-up email, test alert, a down alert and a recovery alert.
- A cron-job.org ping keeps Render awake. Other free web services in that workspace would share the 750 monthly hours.
- No Sentry project exists yet (owner step), so errors are only in Render's logs.
- Sign-up reveals whether an email is registered (409).
- Incidents never expire (only the demo's are trimmed).
- Raw log expiry (7 days) is on in Atlas since 2026-12-19.
- Logs of configs deleted before the 2026-12-18 fixes are still in the database.
- The redesign was checked in Chromium only. The liquid background has not been tried on a real phone.
- CI runs on every push: `backend`, `frontend` and `browser` (Playwright).
