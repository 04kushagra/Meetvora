# Deployment runbook

Meetvora ships as a self-hosted Docker Compose demo stack. It needs **no cloud
account, payment provider or email provider**. Everything runs locally or on a
single Docker host behind your own TLS terminator.

## Topology

```mermaid
flowchart LR
  B[Browser] -->|HTTP :8080| W[web: nginx + Vite build]
  W -->|/api/* same origin| A[api: NestJS :4000]
  A --> D[(db: PostgreSQL 16)]
  M[migrate: one-shot] --> D
  A -.->|/api/v1/health| W
  W -.->|/healthz| B
```

`web` serves the built SPA and proxies `/api/` to `api`, so browser requests
stay same-origin and no CORS or cross-site cookie configuration is required.
`migrate` applies pending SQL migrations and runs the idempotent Priya seed
before the API starts.

## Quick start

```bash
cp .env.example .env
# Edit .env:
#   POSTGRES_PASSWORD, SESSION_SECRET, DEMO_PASSWORD
#   Generate a secret with: openssl rand -base64 48

docker compose up --build -d
docker compose ps
curl http://localhost:8080/api/v1/ready
```

Open <http://localhost:8080> and sign in with `DEMO_EMAIL` / `DEMO_PASSWORD`.
For local HTTP, `COOKIE_SECURE=false` (the example default). Set it to `true`
when the stack is behind HTTPS.

Useful commands:

| Command | Purpose |
|---|---|
| `npm run deploy:up` | Build and start the stack in the background |
| `npm run deploy:smoke` | Assert readiness through nginx on port 8080 |
| `npm run deploy:logs` | Follow API and migration logs |
| `docker compose ps` | Show service and health state |
| `npm run deploy:down` | Stop containers (the database volume is kept) |
| `docker compose down -v` | Stop and **delete** the demo database volume |

The API container runs as the non-root `node` user. The API image also
contains `database/` so the migration service and manual scripts use the same
code as local development.

## Environment

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | Local runs | PostgreSQL URL for `npm run dev:api`; Compose constructs its own internal URL |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | Compose | Database credentials; use a URL-safe password because it is embedded in `DATABASE_URL` |
| `SESSION_SECRET` | Yes | Session HMAC key. Production rejects values under 32 characters and obvious placeholders |
| `SESSION_TTL_HOURS` | No (168) | Session lifetime |
| `API_HOST` / `API_PORT` | No (`0.0.0.0:4000`) | API bind address/port |
| `COOKIE_SECURE` | No | Forces `Secure` cookies; defaults to `true` when `NODE_ENV=production` |
| `TRUST_PROXY_HOPS` | No (0) | Reverse proxies to trust for `X-Forwarded-For`; nginx Compose sets `1` |
| `DEMO_EMAIL` / `DEMO_PASSWORD` | Seed/Compose | Seeded fictitious owner and demo login |
| `EMAIL_MODE` | No (`simulated`) | Only `simulated` is accepted; the API refuses to start otherwise |
| `WEB_PORT` | No (8080) | Host port for nginx |

Configuration is parsed once at startup. Invalid ports, non-PostgreSQL URLs,
bad booleans, weak/placeholder production secrets and non-simulated email modes
fail fast with a non-zero exit instead of starting a misconfigured service.

## Health and readiness

| Endpoint | Meaning | Expected |
|---|---|---|
| `/api/v1/health` | Liveness: the HTTP process is up; database independent | `200 {"status":"ok","service":"meetvora-api","uptimeSeconds":N}` |
| `/api/v1/ready` | Readiness: PostgreSQL answers `SELECT 1` within 2s | `200 {"status":"ok",...,"checks":{"database":"ok"}}` |
| `/api/v1/ready` when the database is unreachable | Traffic should not be routed here | `503 {"status":"error",...,"checks":{"database":"unavailable"}}` |
| `/healthz` | nginx liveness | `200 ok` |

Compose starts `db` first, then `migrate`, then `api` once `/api/v1/ready`
passes, then `web`. Use `/api/v1/ready` for load balancer or platform probes;
use `/api/v1/health` only to prove the process is alive.

`SIGTERM`/`SIGINT` stop accepting requests, close the HTTP server, drain and
close the PostgreSQL pool, then exit `0`.

## Migrations and seed

Migrations are forward-only SQL files in `database/migrations/`, tracked in
`schema_migrations`. The `migrate` service runs them once per `docker compose
up`. Re-running is a no-op. The seed is idempotent and refreshes Priya's demo
profile, links, availability and meeting types without deleting bookings.

Manual equivalents inside the stack:

```bash
# apply only migrations
docker compose run --rm migrate node database/migrate.mjs

# apply migrations and refresh the demo owner
docker compose run --rm migrate sh -c 'node database/migrate.mjs && node database/seed.mjs'
```

For a non-demo deployment, replace the `migrate` command with a migrations-only
command and provision the owner through your own process.

### Backup and restore

```bash
# logical backup
docker compose exec -T db pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB" > meetvora-backup.sql

# restore into an empty database
cat meetvora-backup.sql | docker compose exec -T db psql -U "$POSTGRES_USER" "$POSTGRES_DB"
```

Take a backup before every deploy that includes a migration. There are no down
migrations; rollback means restoring the backup and running the previous image
tag.

## Production checklist

- [ ] Terminate TLS in front of `web`; forward `Host` and `X-Forwarded-Proto`.
- [ ] Set `COOKIE_SECURE=true` and keep `TRUST_PROXY_HOPS=1` for the bundled nginx.
- [ ] Replace every `replace-*` value, especially `SESSION_SECRET` and demo passwords.
- [ ] Rotate the demo password or remove the seeded account after a public demo.
- [ ] Use a managed PostgreSQL instance and a separate backup schedule for real data.
- [ ] Keep exactly one API process: rate-limit counters are in-process memory.
- [ ] Keep `EMAIL_MODE=simulated`; there is deliberately no SMTP integration.
- [ ] Do not expose PostgreSQL port `5432` publicly; the Compose file does not publish it.
- [ ] Review the nginx CSP if you add third-party scripts or fonts.

## CI

`.github/workflows/ci.yml` runs on pushes to `main` and pull requests:

1. **Quality** — install, lint, typecheck, build, migrate/seed against a
   PostgreSQL 16 service, unit tests, then every `tests/*.integration.mjs`
   suite serially including `test:deploy`.
2. **Browser** — starts the API and Vite dev server, then runs the login,
   critical-path, scheduling, cancellation and UI-state suites in headless
   system Chrome.
3. **Docker** — validates Compose, builds both targets, starts the full stack,
   waits for `/api/v1/ready` through nginx, smoke-tests the SPA shell, and tears
   the stack down.

Run the same checks locally with:

```bash
npm run lint
npm run typecheck
npm run build
npm run db:migrate && npm run db:seed
npm run test:unit
npm run test:deploy
# full API catalog: for f in tests/*.integration.mjs; do node "$f"; done
# browser suites need API :4000 and web :5173 running
```

## Troubleshooting

| Symptom | Check |
|---|---|
| `api` restarts immediately | `docker compose logs api`; usually a missing/short `SESSION_SECRET` or invalid `DATABASE_URL` |
| `/api/v1/ready` returns 503 | `docker compose ps db`; confirm the database is healthy and credentials match |
| Login succeeds but the session does not stick | Set `COOKIE_SECURE=false` for plain HTTP, or serve the stack over HTTPS |
| `migrate` exits non-zero | Read its logs; fix the SQL or restore the last backup. Migrations are not retried automatically |
| Port 8080 is busy | Change `WEB_PORT` in `.env` and restart |
| Browser shows a blank page with CSP errors | The CSP allows only same-origin assets plus Google Fonts; add any new origin deliberately |

## Out of scope

This runbook does not provision cloud infrastructure, TLS certificates, DNS,
managed PostgreSQL, object storage, real SMTP or payments. The demo remains a
single-owner application with simulated email and in-process rate limiting.
