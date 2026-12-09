# Meetvora

Meetvora is a demo MVP for a shareable digital business card and timezone-aware meeting booking. One owner can publish a profile, share links/QR, configure weekly availability, booking buffers/limits and 30/45/60-minute meeting types, receive bookings without overlaps, capture leads, and review analytics, notifications and **simulated** email records. Visitors can cancel or reschedule with a secure booking token.

Everything in the demo is fictitious: Priya is a seeded example owner, there are **no payments**, and **no email is ever delivered** (no SMTP/network provider is configured).

## Stack

- **Web:** React 18 + Vite + TypeScript (`apps/web`)
- **API:** NestJS modular monolith + PostgreSQL (`apps/api`)
- **Shared types:** `packages/shared`
- **Database:** PostgreSQL 14+ with SQL migrations and a demo seed (`database/`)
- **Tests:** Node integration suites + Playwright browser suites against system Chrome (`tests/`)
- **Deployment:** multi-stage Dockerfile + Docker Compose (PostgreSQL, migrations, API, nginx)

## Structure

```
apps/api          NestJS REST API under /api/v1
apps/web          Owner dashboard, public card, booking flow
packages/shared   Shared types/constants
database/         schema, migrations, reset and seed scripts
deploy/           nginx config for the container stack
docs/             PRD, architecture, backlog, stories, UAT checklist, deployment runbook
tests/            Unit, integration and browser end-to-end tests
Dockerfile        Multi-stage api/web images
docker-compose.yml  PostgreSQL, migrations, API and nginx
```

## Prerequisites

- Node.js **20+** and npm
- PostgreSQL **14+** (local or Docker)
- Google Chrome (Playwright is configured with `channel: 'chrome'`)
- `pgcrypto`, `citext` and `btree_gist` extensions (the migration enables them)

Start a disposable local database with Docker if needed:

```bash
docker run --name meetvora-pg \
  -e POSTGRES_USER=meetzy \
  -e POSTGRES_PASSWORD=meetzy \
  -e POSTGRES_DB=meetzy_dev \
  -p 5432:5432 -d postgres:16
```

Use the same credentials in `DATABASE_URL`. If the container already exists, start it with `docker start meetvora-pg`.

## Setup from scratch

```bash
# 1. Install workspace dependencies
npm install

# 2. Create local configuration (never commit .env)
cp .env.example .env
# Edit .env: DATABASE_URL, SESSION_SECRET, DEMO_EMAIL and DEMO_PASSWORD

# 3. Create/replace the demo database if you are not reusing the Docker one
#    (the Docker command above already creates meetzy_dev)

# 4. Apply migrations, then seed Priya + card + links + availability + meeting types
npm run db:migrate
npm run db:seed

# 5. Start the two local servers in separate terminals
npm run dev:api     # http://localhost:4000/api/v1/health
npm run dev:web     # http://localhost:5173
```

Open <http://localhost:5173>, sign in with `DEMO_EMAIL` / `DEMO_PASSWORD`, and use the owner's **My Card** tab to copy the public link or open `/cards/priya`.

The seed is idempotent: re-running `npm run db:seed` resets Priya's profile, links, availability and meeting types without deleting bookings/leads. Use `npm run db:reset` to clear **all** demo data and re-seed from scratch.

## Container deployment

A multi-stage `Dockerfile` builds the API and web app, and `docker-compose.yml` runs PostgreSQL, one-shot migrations/seed, the API and nginx with health-gated startup. The API port is not published; nginx proxies `/api/` same-origin on `WEB_PORT` (8080).

```bash
cp .env.example .env
# Set POSTGRES_PASSWORD, SESSION_SECRET and DEMO_PASSWORD.
# For a production secret: openssl rand -base64 48

docker compose up --build -d
npm run deploy:smoke       # http://localhost:8080/api/v1/ready
```

Open <http://localhost:8080>. Keep `COOKIE_SECURE=false` for local HTTP; set it to `true` when serving behind HTTPS. The API exposes `/api/v1/health` (liveness) and `/api/v1/ready` (database readiness, 503 when unavailable). See [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) for environment, backup/restore, CI, production checklist and troubleshooting.

## Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | Yes (local) | PostgreSQL connection string used by the API and scripts; Compose constructs its own container URL |
| `SESSION_SECRET` | Yes | HMAC key for server-side session token hashes; production requires 32+ characters and rejects placeholders |
| `DEMO_EMAIL` | Seed/tests | Seeded owner email; also used by demo login tests |
| `DEMO_PASSWORD` | Seed/tests | Seeded owner password; never use a real password |
| `API_HOST` / `API_PORT` | No (`0.0.0.0` / 4000) | API bind address and port; the web dev proxy targets 4000 |
| `SESSION_TTL_HOURS` | No (168) | Session lifetime in hours |
| `COOKIE_SECURE` | No | Adds `Secure` to session cookies; defaults to `true` when `NODE_ENV=production` |
| `TRUST_PROXY_HOPS` | No (0) | Reverse proxies trusted for `X-Forwarded-For`; Compose nginx uses `1` |
| `NODE_ENV` | No | `production` enables secure-cookie defaults, requires a strong secret and blocks `db:reset` |
| `API_URL` | No | Integration test API override (default `http://localhost:4000/api/v1`) |
| `WEB_URL` | No | Browser test URL override (default `http://localhost:5173`) |
| `EMAIL_MODE` | No | Must be `simulated`; the API refuses to start with a real email mode |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | Compose | Database credentials for the container stack; use a URL-safe password |
| `WEB_PORT` | No (8080) | Host port for the nginx container |

`.env` is gitignored. `.env.example` documents the expected shape with placeholders.

## Commands

| Command | Purpose |
|---|---|
| `npm run dev:api` | API with watch mode on port 4000 |
| `npm run dev:web` | Vite web app on port 5173 (proxies `/api` to 4000) |
| `npm run build` | Build shared, API and web workspaces |
| `npm run lint` | ESLint across the repository |
| `npm run typecheck` | TypeScript checks for all workspaces |
| `npm run db:migrate` | Apply pending SQL migrations |
| `npm run db:seed` | Idempotent Priya demo seed |
| `npm run db:reset` | **Destructive:** clear all application data, then re-seed Priya |
| `npm run smoke` | Hit the API health endpoint |
| `npm run deploy:up` | Build and start the Docker Compose stack |
| `npm run deploy:smoke` | Check readiness through nginx on port 8080 |
| `npm run deploy:logs` | Follow API and migration container logs |
| `npm run deploy:down` | Stop the stack, keeping the database volume |

## Testing

Integration suites need a migrated/seeded database. Most build the API and spawn a private test server on port **4100**; `test:auth` uses the running dev API on port 4000. Browser suites need the API **and** web dev servers running. All browser suites drive headless system Chrome.

Quick confidence pass with both servers running:

```bash
npm run smoke
npm run test:unit            # pure domain + deployment config rules
npm run test:deploy          # liveness/readiness, cookies, graceful shutdown
npm run test:auth            # demo login/logout against the dev API
npm run test:critical:ui     # public link → booking → .ics → owner dashboard
```

### Unit and critical path

| Command | Coverage |
|---|---|
| `npm run test:unit` | Slot boundaries, DST/timezone rollover, email normalization/validation, booking input, buffer expansion, deployment config |
| `npm run test:deploy` | Liveness/readiness, database-down 503, security headers, secure production cookies, fail-fast config, graceful shutdown |
| `npm run test:critical:ui` | Continuous public-link → booking → `.ics` → owner-dashboard journey plus a 390px mobile booking |

### API integration suites

| Command | Coverage |
|---|---|
| `npm run test:auth` / `test:authz` | Demo login/logout and owner authorization boundaries |
| `npm run test:card` / `test:links` / `test:handle` | Card edits, public card, link ordering, handles |
| `npm run test:public` / `test:slots` | Public card payloads, timezone-correct slots and boundaries |
| `npm run test:availability` / `test:meeting-types` | Weekly windows and 30/45/60-minute types |
| `npm run test:bookings` / `test:bookings:concurrency` | Booking validation, 409 conflicts, concurrent races |
| `npm run test:calendar` / `test:cancellation` | `.ics` invite and token-protected cancellation |
| `npm run test:scheduling` | Booking rules, buffers/notice/horizon, buffer races and token-protected rescheduling |
| `npm run test:leads` / `test:leads:view` | Normalized-email lead upsert, no anonymous leads, owner list |
| `npm run test:events` | Public card/save/link events, rate limiting, server-owned booking events |
| `npm run test:analytics` / `test:overview` | Event totals/funnel and dashboard summary |
| `npm run test:bookings:list` | Owner booking views (upcoming/past/cancelled) |
| `npm run test:notifications` / `test:emails` | Owner feed/read state and simulated email records |
| `npm run test:security` | Input validation, token secrecy, login/booking/cancel rate limits |
| `npm run test:deploy` | Production config guards, liveness/readiness, security headers, secure cookies, graceful shutdown |

### Browser end-to-end suites

| Command | Coverage |
|---|---|
| `npm run test:ui` / `test:theme:ui` | Login/logout and all eight card themes, desktop + 390px |
| `npm run test:public:ui` / `test:handle:ui` / `test:share:ui` | Public card, not-found handles, copy link, QR, Web Share |
| `npm run test:links:ui` / `test:availability:ui` / `test:meeting-types:ui` | Owner editors |
| `npm run test:slots:ui` / `test:bookings:ui` / `test:cancellation:ui` | Slot picker, booking/conflict form, cancellation |
| `npm run test:scheduling:ui` | Booking-rules editor persistence and visitor reschedule flow |
| `npm run test:leads:ui` / `test:events:ui` / `test:analytics:ui` | Leads, event capture, analytics panel |
| `npm run test:overview:ui` / `test:bookings:list:ui` | Dashboard navigation/overview, booking views, mobile/keyboard |
| `npm run test:notifications:ui` / `test:emails:ui` | Notification bell/feed and simulated email log |
| `npm run test:ui-states` | Loading, empty, retryable error and 404-vs-outage states |

The complete 17-point UAT mapping (14 MVP checks + 2 scheduling extensions + deployment readiness) and latest evidence are in [`docs/UAT-CHECKLIST.md`](docs/UAT-CHECKLIST.md). Story-level results are in [`docs/STORY_TRACKER.md`](docs/STORY_TRACKER.md). GitHub Actions (`.github/workflows/ci.yml`) runs lint, typecheck, build, unit/API suites, focused browser suites and a Compose smoke test.

## Reset the demo

`npm run db:reset` truncates every application table (users, cards, links, schedules, meeting types, bookings, leads, events, notifications, emails, sessions), keeps the schema/migrations, then re-runs the seed. It refuses to run when `NODE_ENV=production`.

Manual equivalents:

```bash
npm run db:migrate        # ensure schema is current
npm run db:reset          # clear data + seed Priya
npm run db:seed           # only re-seed Priya, keeping other data
```

## Demo safety and known limitations

- **Fictitious data only:** Priya, `priya@example.test`, `example.test`/`example` URLs and every test fixture are synthetic.
- **No payments:** payments, subscriptions and billing are explicitly out of scope; no payment SDK or checkout exists.
- **No real email:** booking, cancellation, reschedule and new-lead records are written to `email_logs` with simulated status and shown as `Simulated — not delivered`. There is no SMTP/network send path.
- **Single-owner demo:** there is no team/enterprise RBAC, SSO, MFA or account lifecycle.
- **Calendar scope:** `.ics` export works, but external Google/Outlook commitments are not read, so this is not full cross-calendar conflict prevention.
- **Booking rules:** buffers/limits are owner-wide (not per meeting type) and existing bookings are not moved when policy changes; rescheduling keeps the same duration/meeting type and token.
- **Rate limiting:** fixed-window counters are in-process memory, appropriate for one demo API process; they reset on restart and are not shared across instances.
- **Deployment:** Compose is a single-host demo stack. TLS, DNS, managed PostgreSQL, registry publishing, backups and cloud provisioning are the operator's responsibility.
- **Analytics:** only card views, saves, link clicks, bookings and cancellations are counted; there are no revenue, pipeline or ROI claims.
- **Recovery:** failed dashboard/public panels require a manual Retry; there is no global offline banner or automatic backoff.
- **Tests:** browser suites use system Chrome and local dev servers, not a cross-browser/device matrix; CI runs a focused browser subset while the full suite is documented for local runs.

## Documentation

- [PRD](docs/01-PRD.md) · [Architecture](docs/02-SYSTEM-ARCHITECTURE.md) · [Database design](docs/03-DATABASE-DESIGN.md)
- [Product backlog](docs/04-PRODUCT-BACKLOG.md) · [Story tracker](docs/STORY_TRACKER.md)
- [Deployment runbook](docs/DEPLOYMENT.md) · [UAT checklist](docs/UAT-CHECKLIST.md) · [Epic 10](docs/epics/EPIC-10-Testing-Release.md)
