# Meetvora

Meetvora is an all-in-one platform for smart scheduling, digital business cards, and timezone-aware meeting booking (demo MVP).

## Structure

```
apps/api     NestJS REST API (modular monolith)
apps/web     React + Vite + TypeScript owner dashboard / public card
packages/shared   Shared types and constants
docs/        PRD, architecture, backlog, epics and user stories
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
| `npm run smoke` | Hit the API health endpoint (API must be running) |

## Status

Repository scaffolded (MZ-001); database migration pipeline (MZ-002) next. See `docs/STORY_TRACKER.md` for story status.
