# API Sentinel

API Sentinel watches HTTP APIs. It calls each one on a schedule, checks the answer, opens an incident when it keeps failing, and tells you by email, Discord, Slack or webhook.

**[Open the live demo](https://api-sentinel547.vercel.app)** and choose "Look around the demo". It needs no account. It watches five sample APIs, one of which breaks on purpose.

![The dashboard of the demo account](docs/images/dashboard-dark.png)

## What it does

- **Checks** every 1, 5, 15 or 30 minutes. You decide what a good answer is: the status, a time limit, text in the body, or a value in the JSON.
- **Incidents** open after several failures in a row and close after several good checks, each with a timeline of what happened.
- **Alerts** by email, Discord, Slack or signed webhook. Each alert is created once per channel and retried if the service at the other end is down.
- **History** of uptime and response time for 24 hours, 7 days and 30 days.
- **Live updates**: the dashboard changes the moment a check finishes.
- **Public status page** that never shows addresses or error texts, plus a badge.
- **Also**: maintenance windows, certificate warnings, import from Postman and OpenAPI, and API keys with [documentation](https://api-sentinel547.vercel.app/api/docs).

| An incident | The landing page |
|---|---|
| ![An incident with its timeline](docs/images/incident-light.png) | ![The landing page](docs/images/landing-light.png) |

## How it works

```mermaid
flowchart LR
  browser([Browser])
  subgraph vercel [Vercel]
    web[Next.js site]
  end
  subgraph render [Render, one process or two]
    api[Express API]
    worker[Check worker]
  end
  redis[(Redis: job queue, live events)]
  mongo[(MongoDB: all data)]
  target([Your APIs])
  channels([Email, Discord, Slack, webhook])

  browser -- pages and /api --> web -- forwards /api --> api
  browser -. live event stream .-> api
  api --> mongo
  api -- schedules --> redis
  redis -- due checks --> worker
  worker -- calls --> target
  worker -- results, incidents --> mongo
  worker -- alerts --> channels
  worker -. events .-> redis -. events .-> api
```

1. Every active API has its own repeating job in a BullMQ queue.
2. The worker runs the check, stores the result and looks at the last few results to open or close an incident.
3. An incident creates one delivery per alert channel, and a second queue sends them.
4. Every minute the results are summed up per hour. The charts read only these sums, so the raw results can be deleted after 7 days.

## Decisions worth explaining

| Decision | Why |
|---|---|
| MongoDB is the only source of truth; Redis may lose everything | The free Redis forgets its data on every restart. The worker rebuilds all schedules and unsent alerts from MongoDB. |
| Unique indexes instead of locks | A check per time slot, an open incident per API and an alert per channel can each exist only once, even with two workers or a retry after a crash. |
| Incidents are worked out from stored results, never counted in memory | A restart or a repeated job reaches the same answer. |
| Hourly sums are recomputed, never added to | Running the job twice gives the same numbers. |
| The site forwards `/api` to the backend | The session cookie stays first-party although the two run on different domains. |
| The event stream uses a ticket that works once, for 30 seconds | It cannot go through the site's proxy, so the browser opens it on the API directly, where it has no cookie. |
| The demo calls sample APIs that this server provides | Its checks, incidents and alerts run through the real system. Only the history from before the demo existed is generated. |

**Security.** Passwords use Argon2id. Session tokens and API keys are stored only as hashes. Saved header values are encrypted with AES-256-GCM. Requests that change something need a CSRF token. Checks refuse private network addresses, and test the address again when the connection is made, so a changed DNS answer cannot get around it.

## Tests

696 backend tests run against a real MongoDB (in memory) and Redis. 16 browser tests run the whole system: sign up, add an API, break it, get the alert, see it recover. GitHub Actions runs all of them, the type checks and lint on every push.

## Built with

TypeScript, Next.js 16, React 19, Tailwind 4, shadcn/ui, Express 5, MongoDB, BullMQ and Redis, Vitest, Playwright.

## Run it yourself

You need [Bun](https://bun.sh), Node 24 and Docker.

```bash
docker compose up -d          # MongoDB and Redis (ports taken? MONGO_PORT=27018 REDIS_PORT=6380)

cd backend                    # http://localhost:3001
cp .env.example .env          # then set ENCRYPTION_KEY: openssl rand -base64 32
bun install && bun run dev

cd frontend                   # in a second terminal: http://localhost:3000
cp .env.example .env.local
bun install && bun run dev
```

For the demo account, set `DEMO_URL=http://localhost:3001` and `ALLOW_PRIVATE_TARGETS=true` in `backend/.env`.

```bash
cd backend  && bun run typecheck && bun run test      # queue tests need a Redis on port 6380, see below
cd frontend && node_modules/.bin/tsc --noEmit && bun run lint && bun run test:e2e
docker run -d -p 127.0.0.1:6380:6379 redis:7-alpine   # the Redis for the tests
```

## More

- [Deployment](docs/deployment.md)
- [Alerts and webhook signatures](docs/alerts.md)
- [The build plan](plan.md), phase by phase
