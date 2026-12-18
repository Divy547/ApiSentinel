# API Sentinel 🚨

API Sentinel is a developer-focused **API testing, monitoring, and observability platform** designed to help teams build reliable APIs with confidence.

Modern applications rely heavily on APIs, but issues like unexpected downtime, slow response times, broken endpoints, or silent failures can be difficult to detect early. API Sentinel addresses this problem by providing a centralized system to **test APIs, monitor their health, track performance metrics, and analyze failures** in real time.

The project is built with a clear separation between the frontend and backend, allowing independent development while maintaining a unified codebase in a single repository.

---

## 🚀 Getting started

You need [Bun](https://bun.sh) and Docker (for a local MongoDB and Redis).

```bash
# 1. Start MongoDB and Redis (if a port is taken: MONGO_PORT=27018 REDIS_PORT=6380 docker compose up -d)
docker compose up -d

# 2. Backend, on http://localhost:3001
cd backend
cp .env.example .env        # defaults match docker-compose.yml and the frontend example
                            # if you used another REDIS_PORT, set REDIS_URL to match
bun install
bun run dev

# 3. Frontend, on http://localhost:3000 (in a second terminal)
cd frontend
cp .env.example .env.local
bun install
bun run dev
```

Open http://localhost:3000 and sign up. Every monitor belongs to an account. The frontend forwards `/api/*` to the backend (`BACKEND_URL`), so the session cookie stays first-party. See `docs/deployment.md` for hosting.

The backend runs the API and the check worker in one process by default. To run them apart, start the API with `RUN_WORKER=false` and a second process with `RUN_API=false`, or try the two-container setup with `docker compose --profile app up --build`.

The backend refuses to start, and lists every problem, if an environment variable is missing or invalid. See `backend/.env.example` for what each one does.

`GET /health` on the backend returns `{ "status": "ok", "db": "up" }`.

### Checks

CI (`.github/workflows/ci.yml`) runs these on every push. Run them yourself before pushing:

```bash
cd backend  && bun run typecheck && bun run test && bun run build
cd frontend && node_modules/.bin/tsc --noEmit && bun run lint && bun run build
cd frontend && bun run test:e2e   # the whole app in a browser, on throwaway databases (needs Redis)
```

Backend tests run against a throwaway in-memory MongoDB. The first run downloads a `mongod` binary (about 170 MB). Queue tests also need a real Redis: set `TEST_REDIS_URL`, or start one on the default test address with `docker run -d -p 127.0.0.1:6380:6379 redis:7-alpine`.

---

## 🔍 Problem Statement

Developers often face challenges such as:
- APIs failing silently without alerts
- Difficulty in tracking historical API performance
- No single dashboard to monitor multiple APIs
- Manual testing that does not scale

API Sentinel aims to solve these challenges by offering:
- Structured API testing
- Continuous monitoring
- Performance insights
- A clean and intuitive dashboard

---

## 🎯 Project Goals

- Provide a centralized dashboard for API monitoring
- Enable easy API testing and validation
- Track response time, uptime, and error rates
- Help developers identify issues before they impact users
- Maintain a scalable and modular architecture

---

## 🧩 High-Level Architecture

The project follows a **monorepo structure** with two main components:

- **Frontend**: Handles the user interface, dashboards, and visual analytics
- **Backend**: Manages API logic, monitoring services, data processing, and persistence

This structure keeps concerns separated while allowing smooth collaboration within a single repository.

---

## 📁 Folder Structure

```
ApiSentinel/
├── backend/                 Express 5 + Mongoose, TypeScript (ESM)
│   ├── src/
│   │   ├── config/          Environment validation
│   │   ├── controllers/     Request handling
│   │   ├── db/              MongoDB connection
│   │   ├── middlewares/     Error handler, rate limiting
│   │   ├── models/          Mongoose schemas
│   │   ├── routes/          Route definitions
│   │   ├── services/        Request runner and the monitoring cron job
│   │   ├── types/
│   │   ├── utils/           URL guard (SSRF protection), validators
│   │   ├── app.ts           Express app
│   │   └── server.ts        Startup
│   └── tests/               Vitest + Supertest
├── frontend/                Next.js 16 (App Router), React 19, Tailwind 4
│   ├── app/                 Routes
│   ├── components/ui/       Screens and components
│   ├── context/             Settings provider
│   └── services/            API calls (axios)
├── .github/workflows/       CI
├── docker-compose.yml       Local MongoDB and Redis
└── plan.md                  Build plan
```

---

## 📌 Conclusion

API Sentinel is a scalable foundation for building a full-fledged API monitoring and testing platform. Its modular architecture, clean separation of concerns, and developer-centric approach make it suitable for hackathons, academic projects, and future production-ready enhancements.