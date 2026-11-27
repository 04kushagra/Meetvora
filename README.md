# Meetvora

Meetvora is an all-in-one platform for smart scheduling, digital business cards, and timezone-aware meeting booking (demo MVP).

## Structure

```
apps/api     NestJS REST API (modular monolith)
apps/web     React + Vite + TypeScript owner dashboard / public card
packages/shared   Shared types and constants
database/    PostgreSQL migrations + demo seed (see `npm run db:migrate`, `npm run db:seed`)
docs/        PRD, architecture, backlog, epics and user stories
tests/       Integration tests run against a live API + database
```

## Setup

Requires Node.js 20+ and npm.

```bash
npm install
cp .env.example .env   # local values only; never commit .env
```

## Commands

| Command | Purpose |
|---|---|
| `npm run dev:api` | Start API on http://localhost:4000/api/v1/health |
| `npm run dev:web` | Start web on http://localhost:5173 |
| `npm run lint` | ESLint across the workspace |
| `npm run typecheck` | TypeScript checks for all workspaces |
| `npm run db:migrate` | Apply pending SQL migrations (requires `DATABASE_URL`) |
| `npm run db:seed` | Idempotent Priya demo seed (requires `DEMO_EMAIL`/`DEMO_PASSWORD`) |
| `npm run test:auth` | Login/logout API integration tests (API + database must be running) |
| `npm run test:authz` | Owner authorization boundary tests (builds API; database running) |
| `npm run test:card` | Card edit + public card API tests (builds API; database running) |
| `npm run test:links` | Link add/edit/remove/reorder API tests (builds API; database running) |
| `npm run test:links:ui` | Link manager browser e2e via Playwright (API + web + database running) |
| `npm run test:ui` | Login/logout browser e2e via Playwright (API + web + database running) |
| `npm run smoke` | Hit the API health endpoint (API must be running) |

## Status

Foundation (MZ-001–003), demo auth (MZ-004–005) and digital card basics (MZ-006–007) done; card themes (MZ-008) next. See `docs/STORY_TRACKER.md` for story status.
