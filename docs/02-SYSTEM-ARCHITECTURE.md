# Meetzy MVP — System Architecture

## 1. Recommended approach

Use a **modular monolith**, not microservices, for the demo. One typed frontend, one API, one relational database, and one set of isolated domain modules are enough.

| Layer | Recommendation | Rationale |
|---|---|---|
| Web UI | React + TypeScript + Vite + Tailwind CSS | Fast iteration; owner dashboard and responsive public card |
| API | Node.js + TypeScript (NestJS **or** Express, based on existing repo) | Familiar full-stack patterns; clear module boundaries |
| DB | PostgreSQL | Reliable transactions, time-range overlap constraints |
| ORM / validation | Prisma or SQL queries + Zod validation | Typed inputs and consistent schemas |
| Session | Secure httpOnly session cookie, server-side hashed token | Safer than localStorage tokens for a browser demo |
| Email | Simulated email-log adapter | Transparent demonstration without outbound delivery |
| QR and .ics | Server/client libraries with validated content | Standard interoperable exports |
| Hosting | Docker Compose (nginx + API + PostgreSQL) or managed Postgres | Reproducible self-hosted demo with health-gated startup |

Redis and message queues are **optional later**. They are not required to ship the demo.

## 2. Context diagram

```mermaid
flowchart LR
  O[Owner: Priya] --> W[React web app]
  V[Visitor] --> W
  W -->|REST/JSON| API[Node.js API]
  API --> AUTH[Auth module]
  API --> CARD[Card module]
  API --> SCHED[Scheduling & bookings]
  API --> LEAD[Leads & analytics]
  API --> MSG[Notifications & simulated emails]
  AUTH --> DB[(PostgreSQL)]
  CARD --> DB
  SCHED --> DB
  LEAD --> DB
  MSG --> DB
  W -->|Download| ICS[.ics / .vcf exports]
```

## 3. Modules and boundaries

- **Auth:** sign-in/out, session lifecycle, owner identity, access checks.
- **Cards:** profile fields, themes, custom link ordering, public card read, QR/link generation, vCard export.
- **Availability:** weekly rule validation; timezone-local date windows; meeting type duration; UTC slot generation.
- **Bookings:** creation, cancellation, duplicate/overlap prevention, confirmation payload, `.ics` export.
- **Leads:** per-owner normalized-email upsert, booking association, lead lists.
- **Analytics:** append-only card/view/save/click/booking events; dashboard aggregates. Public ingestion accepts only `card_view`, `card_save`, and `link_click`; booking-created/cancelled events are emitted **server-side** only.
- **Notifications:** owner feed and read/unread state.
- **Email simulation:** durable email-log records; **no SMTP/network send**.

## 4. Critical data flows

### 4.1 Public card interaction

```mermaid
sequenceDiagram
  participant V as Visitor
  participant Web as Public card UI
  participant API as API
  participant DB as PostgreSQL
  V->>Web: Open /#/priya
  Web->>API: GET /api/v1/public/cards/priya
  API->>DB: Fetch active card + ordered links
  DB-->>API: Card data
  API-->>Web: Public-safe fields
  Web->>API: POST /api/v1/public/events (card_view)
  API->>DB: Insert anonymous event
  Web-->>V: Card, copy link, QR, booking action
```

Do not expose private dashboard data, auth secrets, or internal email logs in public-card payloads.

### 4.2 Booking flow (timezone + race safety)

1. Visitor requests slots with a date range, meeting type, and IANA visitor timezone.
2. Server expands host-local weekly windows into concrete UTC intervals for each date, safely handling timezone offsets and daylight-saving boundaries.
3. Server removes intervals that cannot fit the meeting duration, fall outside the owner's minimum notice or maximum booking horizon, or conflict with a confirmed Meetzy booking expanded by the owner's before/after buffers.
4. UI displays resulting UTC instants formatted for visitor timezone. Browser values are **not** the source of truth.
5. Visitor submits `{meetingTypeId, startAt, visitorName, visitorEmail, visitorTimezone, idempotencyKey}`.
6. Server validates input, owner/card status, meeting type, timing policy, and availability **again**.
7. Within a database transaction, server takes an owner-scoped advisory lock, rechecks buffers against confirmed bookings, then inserts the confirmed booking, upserts a lead, and inserts notifications/email-log/events. A PostgreSQL exclusion constraint prevents overlapping confirmed bookings for one host; return **409** for an overlap or buffer conflict.
8. Return booking confirmation/public reference and a route to download `.ics`.

**Important:** a read-then-write availability check without DB enforcement has a race condition. Use a database constraint or equivalent serializable/locking strategy, map exclusion violation to HTTP 409, and test with concurrent requests.

### 4.3 Cancellation flow

- Use a high-entropy, single-purpose cancellation secret in the visitor's confirmation view/link.
- Store only its hash; verify token and deadline server-side before marking `cancelled`.
- Record `booking_cancelled` analytics event and owner notification + simulated email log.
- A cancelled booking no longer blocks availability. Ensure replay is safe/idempotent.

### 4.4 Rescheduling flow

- The visitor's existing booking token authorizes both slot lookup and the move; the public reference alone is insufficient.
- Reject cancelled bookings and starts inside the one-hour cutoff with distinct **409** errors.
- Revalidate the target slot against current availability, owner buffers/notice/horizon and concurrent bookings under the owner-scoped advisory lock; keep the exclusion constraint as the exact-overlap backstop.
- Move the existing row in place so the reference, token, duration and visitor timezone stay stable; release the old interval, bump `reschedule_count`/`rescheduled_at`, and return the new interval.
- Record `booking_rescheduled` analytics, owner notification and simulated visitor email with idempotent keys; the `.ics` uses the new time and a bumped `SEQUENCE`.

### 4.5 Lead creation

- Booking submission supplies visitor contact information → lead upsert by `(owner_id, normalized_email)`.
- Anonymous card view, link click, and vCard download → event only.
- Use events to report attributed source; avoid claiming unverified CRM pipeline outcomes.

## 5. Indicative REST API contract

Prefix: `/api/v1`; owner routes require auth; public endpoints are rate-limited.

| Method | Path | Purpose |
|---|---|---|
| POST | `/auth/login` | Create demo session |
| POST | `/auth/logout` | Invalidate current session |
| GET | `/auth/me` | Current owner |
| GET | `/me/card` | Owner's editable card |
| PATCH | `/me/card` | Edit fields/theme |
| PUT | `/me/card/links` | Replace/reorder link collection atomically |
| GET | `/public/cards/:handle` | Public-safe card data |
| GET | `/public/cards/:handle/vcard` | Download `.vcf` |
| POST | `/public/events` | Record rate-limited public card_view/card_save/link_click events **only** |
| GET | `/me/availability` | Fetch weekly rules |
| PUT | `/me/availability` | Replace/update weekly rules |
| GET | `/me/booking-rules` | Fetch buffers, minimum notice and booking horizon |
| PUT | `/me/booking-rules` | Atomically replace booking rules |
| GET | `/me/meeting-types` | List meeting types |
| PUT | `/me/meeting-types` | Configure supported durations |
| GET | `/public/cards/:handle/slots?date=YYYY-MM-DD&typeId=...&timezone=...` | UTC slots and visitor-local display metadata |
| POST | `/public/cards/:handle/bookings` | Create booking; HTTP 201 or 409 |
| POST | `/public/bookings/:reference/cancel` | Cancel with secure token |
| GET | `/public/bookings/:reference/reschedule-slots?token=...&date=...` | Token-protected alternative slots |
| POST | `/public/bookings/:reference/reschedule` | Move a confirmed booking with the secure token |
| GET | `/public/bookings/:reference/ics?token=...` | Download invite with authorized access |
| GET | `/me/bookings` | Owner booking list |
| GET | `/me/leads` | Owner identified leads |
| GET | `/me/analytics?from=...&to=...` | Event counts and funnel |
| GET | `/me/notifications` | Owner feed + unread count |
| PATCH | `/me/notifications/:id/read` | Mark notification as read |
| GET | `/me/emails` | Simulated outbound email records |

**API example — booking request**

```json
{
  "meetingTypeId": "meeting-type-uuid",
  "startAt": "2026-12-02T05:30:00Z",
  "visitorTimezone": "Asia/Kolkata",
  "visitorName": "Aarav Sharma",
  "visitorEmail": "aarav@example.com",
  "note": "Discuss a potential collaboration",
  "idempotencyKey": "random-unique-request-key"
}
```

**Conflict response (409)**

```json
{
  "code": "SLOT_UNAVAILABLE",
  "message": "This time was just booked. Please choose another slot."
}
```

## 6. Time and availability rules

- Persist meeting start/end using UTC-aware PostgreSQL `timestamptz`.
- Persist the owner's IANA zone and weekday + local time windows separately. **Do not** hardcode `+05:30` into general date calculations.
- Choose an explicit weekday convention: **0 = Sunday, 6 = Saturday** throughout server and DB.
- Treat availability windows and bookings as half-open intervals `[start, end)` so back-to-back appointments are allowed when no buffer is configured.
- Permit meeting starts only when the **entire** requested duration fits the open window.
- Use a configurable slot grid (proposed 15 minutes), booking notice, and horizon as product policies, not hardcoded assumptions.
- For external calendar integration later, add integration tokens and busy-time checks before promising cross-calendar protection.

## 7. Security, resilience, and accessibility

- Validate every write; sanitize output; use parameterized queries/ORM safely.
- Authenticate owner-only APIs and authorize **every** requested row by `owner_id`.
- Hash passwords and session tokens, set cookie protections, and use CSRF defenses where applicable.
- Rate limit login, public event ingestion, slots, and booking endpoints. Avoid bot-inflated analytics.
- Never show cancellation secrets, hashed passwords, or session tokens in logs/analytics.
- Prefer a transaction and unique request key to prevent duplicated notifications/emails on retries.
- Test keyboard navigation, focus states, form error messages, and mobile layouts.

## 8. Deployment topology

The demo is packaged as a self-hosted Docker Compose stack:

1. `db` — PostgreSQL 16 with a named volume and `pg_isready` healthcheck.
2. `migrate` — one-shot API image running migrations plus the idempotent demo seed.
3. `api` — non-root Node runtime; starts only after the database is healthy and migrations complete; exposes `/health` liveness and `/ready` database readiness.
4. `web` — nginx serving the Vite build and proxying `/api/` to the API, so the browser stays same-origin and no CORS is required.

Production configuration is validated at startup: weak/placeholder session secrets, non-PostgreSQL URLs, invalid ports/TTLs and non-simulated email modes fail fast. `SIGTERM` drains the HTTP server and PostgreSQL pool. GitHub Actions verifies lint, typecheck, build, unit tests, API integrations, focused browser paths and a full Compose smoke test. See [`DEPLOYMENT.md`](DEPLOYMENT.md).

## 9. Directory structure (suggestion)

```text
meetzy/
├── apps/
│   ├── web/                 # public card + owner dashboard
│   └── api/                 # REST API, modular monolith
├── packages/
│   └── shared/              # types, validation constants
├── database/
│   ├── migrations/
│   └── seeds/
├── docs/
│   ├── 01-PRD.md
│   ├── 02-SYSTEM-ARCHITECTURE.md
│   ├── 03-DATABASE-DESIGN.md
│   ├── 04-PRODUCT-BACKLOG.md
│   ├── 05-DEVELOPMENT-PLAN.md
│   └── story-execution/
└── README.md
```

Adapt to any pre-existing repository structure instead of duplicating packages.
