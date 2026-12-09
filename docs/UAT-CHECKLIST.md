# Demo UAT checklist

Manual-review checklist for the Meetvora demo MVP. Every item is backed by an automated suite; the last full regression was run on **2026-12-09** against the MZ-033 deployment-readiness tree (MZ-031 booking rules + MZ-032 rescheduling + MZ-033 deployment).

**Result: 17 / 17 UAT checks pass (14 MVP + 2 scheduling extensions + deployment readiness).**

Environment: PostgreSQL 16 in Docker, seeded demo owner `priya@example.test`, NestJS API on `localhost:4000`, Vite web on `localhost:5173`, headless system Chrome via Playwright; deployment check uses the Compose stack on `localhost:8080`.

## PRD UAT checks

| # | Check | Automated evidence | Result |
|---|---|---|---|
| 1 | Published public card matches the latest owner edits and selected theme. | `test:public` 14/14, `test:theme:ui` 24/24 | Pass |
| 2 | Reordered custom links appear publicly in matching order. | `test:links` 14/14, `test:links:ui` 7/7 | Pass |
| 3 | QR code resolves to the same public URL as copy-link. | `test:share:ui` 12/12 (canonical URL, QR data, clipboard and opened QR URL) | Pass |
| 4 | A nonexistent handle shows not-found rather than another owner's data. | `test:public` 14/14, `test:public:ui` 11/11, `test:handle:ui` 12/12 | Pass |
| 5 | Viewer timezone changes displayed wall-clock time, not the underlying instant. | `test:slots` 29/29, `test:slots:ui` 12/12, `test:bookings:ui` 10/10 | Pass |
| 6 | 30-, 45- and 60-minute slots fit only inside allowed windows. | `test:unit` 14/14 (grid/tail boundaries), `test:slots` 29/29 | Pass |
| 7 | An already booked slot cannot be booked again and returns 409. | `test:bookings` 35/35, `test:bookings:ui` 10/10 (stale-slot conflict, no success screen) | Pass |
| 8 | Concurrent overlapping requests result in at most one confirmed booking. | `test:bookings:concurrency` 13/13 (parallel requests + DB exclusion constraint) | Pass |
| 9 | `.ics` file imports with correct start/end UTC instants. | `test:calendar` 20/20, `test:critical:ui` 14/14 (`DTSTART`/`DTEND`, `UID`, attendee) | Pass |
| 10 | Booking the same normalized email for one owner does not duplicate the lead. | `test:leads` 13/13, `test:bookings` 35/35 | Pass |
| 11 | An anonymous card view creates an event, not a lead. | `test:events` 24/24 | Pass |
| 12 | Booking/cancellation creates a notification and a clearly simulated email record. | `test:notifications` 24/24, `test:emails` 18/18, `test:notifications:ui` 16/16, `test:emails:ui` 13/13 | Pass |
| 13 | An owner cannot access another owner's private leads, booking details or emails. | `test:authz` 8/8, `test:security` 26/26 | Pass |
| 14 | Mobile card, booking form, keyboard navigation and empty states work. | `test:critical:ui` 14/14 (390px card + full mobile booking), `test:overview:ui` 32/32 (keyboard tabs, mobile layout), `test:ui-states` 45/45, `test:theme:ui` 24/24 | Pass |

## Post-MVP scheduling extension checks

| # | Check | Automated evidence | Result |
|---|---|---|---|
| 15 | Owner buffers, minimum notice and booking horizon enforce zero-default policies, hide invalid slots and reject buffer/notice conflicts with 409. | `test:scheduling` 40/40 (shared), `test:scheduling:ui` 11/11, `test:unit` 24/24 | Pass |
| 16 | A visitor with the booking token can move a confirmed booking, the old slot is released, the new one is blocked and reschedule side effects/`.ics` sequence are recorded. | `test:scheduling` 40/40 (shared), `test:scheduling:ui` 11/11 | Pass |

## Deployment readiness check

| # | Check | Automated evidence | Result |
|---|---|---|---|
| 17 | The production container stack starts with health-gated migrations, liveness/readiness pass through nginx, weak secrets are refused, secure cookies are set and `SIGTERM` shuts down cleanly. | `test:deploy` 15/15, `test:unit` 24/24, Docker Compose smoke (API/web healthy through `:8080`), CI workflow | Pass |

## Demo safety audit

| Requirement | Evidence |
|---|---|
| Fictitious data only | Seed uses Priya, `priya@example.test`, `example.test` links and synthetic test fixtures. No real people or customer records. |
| No real payments | No payment/billing/checkout SDK or endpoint exists in `apps/`, `packages/` or `database/`; payments are explicitly out of scope in the PRD. |
| No real email delivery | No SMTP/nodemailer/SendGrid/Mailgun/Postmark/Resend dependency or network send path. `email_logs.delivery_mode` and `status` only allow `simulated`, and the Emails tab shows `Simulated — not delivered`. |
| Token safety | Session tokens are stored as HMAC-SHA256 hashes and cancellation tokens as SHA-256; `test:security` checks tables and API logs. |
| Reproducible demo | `npm run db:reset` clears all application data, keeps the schema, and re-seeds Priya. |

## Reproduce

```bash
# Prerequisites
npm install
cp .env.example .env          # set DATABASE_URL, SESSION_SECRET, DEMO_* values
npm run db:migrate
npm run db:seed
npm run dev:api               # terminal 1
npm run dev:web               # terminal 2

# UAT evidence (select any group)
npm run test:unit
npm run test:deploy
npm run test:public
npm run test:links
npm run test:share:ui
npm run test:handle:ui
npm run test:slots
npm run test:slots:ui
npm run test:bookings
npm run test:bookings:ui
npm run test:bookings:concurrency
npm run test:calendar
npm run test:scheduling
npm run test:leads
npm run test:notifications
npm run test:emails
npm run test:notifications:ui
npm run test:emails:ui
npm run test:scheduling:ui
npm run test:authz
npm run test:security
npm run test:overview:ui
npm run test:ui-states
npm run test:theme:ui
npm run test:critical:ui

# Container deployment smoke
cp .env.example .env          # set POSTGRES_PASSWORD, SESSION_SECRET, DEMO_PASSWORD
docker compose up --build -d
npm run deploy:smoke
docker compose down -v
```

Integration suites build the API and spawn their own instance on port 4100; browser suites use the running dev servers. The exact full-regression counts are recorded in [`STORY_TRACKER.md`](STORY_TRACKER.md) and the EPIC-10 story notes.

## Known limitations

The full list is in [README → Demo safety and known limitations](../README.md#demo-safety-and-known-limitations). Highlights:

- Single-owner demo; no teams, SSO, MFA or account lifecycle.
- No external calendar sync, so external commitments are not considered.
- No real email delivery and no payment processing by design.
- In-process rate limits reset on restart and are not shared across API instances.
- Browser tests run headless system Chrome only.
