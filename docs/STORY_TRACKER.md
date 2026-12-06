# Meetzy MVP — Story Tracker

**Last reviewed:** Not yet reviewed  
**Status definitions:** To do, Ready, In Progress, In Review, Done, Blocked.  
**Rule:** Never mark a story Done without passing all acceptance criteria and noting verification evidence.

| Story | EPIC | Title | Priority | Status | GitHub Issue / PR | Evidence / Notes |
|---|---|---|---|---|---|---|
| [MZ-001](stories/EPIC-01/MZ-001.md) | EPIC-01 | Establish repository structure | P0 | Done | — | Workspace scaffolded (NestJS api, Vite web, shared pkg); lint+typecheck+health smoke pass; README commands documented |
| [MZ-002](stories/EPIC-01/MZ-002.md) | EPIC-01 | Install database and migration pipeline | P0 | Done | — | `db:migrate` runner + `0001_init.sql`; fresh Postgres 16 test: 12 tables, overlap constraint, lead unique, extensions verified; idempotent re-run = no-op |
| [MZ-003](stories/EPIC-01/MZ-003.md) | EPIC-01 | Seed Priya demo data | P0 | Done | — | `db:seed`: Priya/priya card + 5 links + Mon–Fri schedule + 3 types; double-run idempotent (counts stable, password verifies after re-seed); creds from env only |
| [MZ-023](stories/EPIC-01/MZ-023.md) | EPIC-01 | Dashboard navigation and overview | P0 | To do | — | — |
| [MZ-004](stories/EPIC-02/MZ-004.md) | EPIC-02 | Demo login and logout | P0 | Done | — | `POST /auth/login|logout`, `GET /auth/me` + httpOnly cookie session (HMAC-hashed token, 7d TTL); `npm run test:auth` 23/23, `npm run test:ui` 8/8 (Playwright), lint/typecheck/build clean |
| [MZ-005](stories/EPIC-02/MZ-005.md) | EPIC-02 | Owner authorization | P0 | Done | — | SessionGuard identity-only scoping proven by `test:authz` 8/8: 401 anon, cross-owner booking/lead/email reads blocked both directions, client `owner_id` ignored, fixture route gated to NODE_ENV=test |
| [MZ-006](stories/EPIC-03/MZ-006.md) | EPIC-03 | Edit card details | P0 | Done | — | `GET/PATCH /me/card` (whitelist+length+http(s) URL validation) + public-safe `GET /public/cards/:handle`; `test:card` 13/13 incl. persistence, 400s, unpublished/unknown 404, case-insensitive handle |
| [MZ-007](stories/EPIC-03/MZ-007.md) | EPIC-03 | Manage and reorder social links | P0 | Done | — | `PUT /me/card/links` atomic replace (array order → `position`, ≤20 links, http(s)/mailto/tel URLs) + `LinksManager` UI with drag-and-drop and ▲/▼ keyboard alternative; `test:links` 14/14, `test:links:ui` 7/7 (Playwright), regression `test:card` 13/13 + `test:authz` 8/8 + `test:auth` 23/23 + `test:ui` 8/8, lint/typecheck clean |
| [MZ-008](stories/EPIC-03/MZ-008.md) | EPIC-03 | Select eight card themes | P0 | Done | — | 8 themes synced across migration/API/web; live preview + persisted PATCH; public card renders saved theme; `test:theme:ui` 24/24 (contrast ≥4.5 each, reload, 390px), `test:card` 15/15; regressions + lint/typecheck/build clean |
| [MZ-009](stories/EPIC-03/MZ-009.md) | EPIC-03 | Public card and contact save | P0 | Done | — | Anonymous public card + vCard 3.0 download (`<handle>.vcf`) + `POST /public/cards/:handle/events` tracking `card_save` only; unknown/unpublished 404; `test:public` 14/14, `test:public:ui` 11/11; regressions + lint/typecheck/build clean |
| [MZ-010](stories/EPIC-04/MZ-010.md) | EPIC-04 | Resolve unique personal handles | P0 | Done | — | Handle edit via PATCH /me/card: lowercase normalization, 3–30 format, reserved terms 400, CITEXT uniqueness → 409; `/#/handle` + `/handle` aliases; `test:handle` 21/21, `test:handle:ui` 12/12; regressions + lint/typecheck/build clean |
| [MZ-011](stories/EPIC-04/MZ-011.md) | EPIC-04 | Copy link and show QR code | P0 | Done | — | Single `cardUrl` feeds header/copy/QR/share; clipboard helper with execCommand fallback + success/error status; QR SVG data-url/label match; public Web Share + clipboard fallback; `test:share:ui` 12/12; regressions + lint/typecheck/build clean |
| [MZ-012](stories/EPIC-05/MZ-012.md) | EPIC-05 | Weekly availability editor | P0 | Done | — | `GET/PUT /me/availability` atomic replace in owner timezone; weekday toggles, split windows, overlap/format validation; editor with save/error states; `test:availability` 24/24, `test:availability:ui` 13/13; regressions + lint/typecheck/build clean |
| [MZ-013](stories/EPIC-05/MZ-013.md) | EPIC-05 | Meeting types 30/45/60 | P0 | Done | — | `GET/PUT /me/meeting-types` fixed 30/45/60 with owner-scoped ids + atomic updates; public endpoint exposes active types only; toggle editor with save/error states; `test:meeting-types` 22/22, `test:meeting-types:ui` 9/9; regressions + lint/typecheck/build clean |
| [MZ-014](stories/EPIC-05/MZ-014.md) | EPIC-05 | Generate timezone-correct slots | P0 | Done | — | Public `GET /public/cards/:handle/slots` walks active owner windows − confirmed bookings; UTC instants + visitor IANA conversion, ±1-day scan and DST; public slot picker with duration/date/timezone; `test:slots` 29/29, `test:slots:ui` 12/12; full regression + lint/typecheck/build clean |
| [MZ-015](stories/EPIC-06/MZ-015.md) | EPIC-06 | Create a booking | P0 | Done | — | Public `POST /public/cards/:handle/bookings` validates name/email/active type/IANA zone/UTC instant, revalidates the live slot and inserts a confirmed row transactionally with `MV-` reference; DB overlap maps to 409 `SLOT_UNAVAILABLE`; public form + confirmation + stale-slot recovery; `test:bookings` 34/34, `test:bookings:ui` 9/9; full regression + lint/typecheck/build clean |
| [MZ-016](stories/EPIC-06/MZ-016.md) | EPIC-06 | Prevent double booking under concurrency | P0 | Done | — | DB `no_confirmed_booking_overlap` exclusion + 409 `SLOT_UNAVAILABLE` mapping; 10-way parallel same-slot test yields one confirmed row, cross-duration overlap one winner, direct SQL confirmed overlap 23P01 and cancelled allowed; `test:bookings:concurrency` 13/13; full regression + lint/typecheck/build clean |
| [MZ-017](stories/EPIC-06/MZ-017.md) | EPIC-06 | Provide `.ics` calendar invitation | P0 | Done | — | Creation returns a one-time access token (SHA-256 stored); `GET /public/bookings/:reference/calendar.ics?token=…` returns folded CRLF iCalendar with UID, UTC DTSTART/DTEND, summary/description, organizer/attendee and 404 on bad token/unknown/cancelled; confirmation UI downloads it; `test:calendar` 20/20, `test:bookings` 34/34, `test:bookings:ui` 10/10; full regression + lint/typecheck/build clean |
| [MZ-018](stories/EPIC-06/MZ-018.md) | EPIC-06 | Cancel booking securely | P0 | Done | — | Token-only `POST /public/bookings/:reference/cancel` (reference alone 404), 1-hour cutoff 409 `CANCELLATION_CLOSED`, transactional status/cancelled_at update releases the slot, records `booking_cancelled` analytics + unread owner notification + simulated visitor email with idempotent event keys; repeat/parallel cancels safe; public inline-confirm UI + cancelled state; `test:cancellation` 28/28, `test:cancellation:ui` 11/11; full regression + lint/typecheck/build clean |
| [MZ-024](stories/EPIC-06/MZ-024.md) | EPIC-06 | Owner booking list | P0 | To do | — | — |
| [MZ-019](stories/EPIC-07/MZ-019.md) | EPIC-07 | Upsert lead from booking | P0 | Done | — | Transactional owner-scoped lead upsert (`UNIQUE(owner_id, normalized_email)`) with trimmed display email, latest name and `last_seen_at`; bookings store `lead_id`; repeat/parallel bookings converge on one row; `test:leads` 13/13, `test:bookings` 35/35; full regression + lint/typecheck/build clean |
| [MZ-020](stories/EPIC-07/MZ-020.md) | EPIC-07 | View captured leads | P0 | Done | — | Session-scoped `GET /me/leads` with name/email/source/first-last seen, `q` search and 100-char bound; anonymous events never create leads; dashboard Leads panel with search, count, loading/error/empty states; `test:leads:view` 15/15, `test:leads:ui` 10/10; full regression + lint/typecheck/build clean |
| [MZ-021](stories/EPIC-08/MZ-021.md) | EPIC-08 | Capture card and link events | P0 | Done | — | Public `card_view`/`card_save`/`link_click` events with card/link references, 120/min/IP+handle limiter (429 `RATE_LIMITED`), server-owned transactional `booking_created`, public link ids, UI view/click tracking and no lead creation; `test:events` 24/24, `test:events:ui` 7/7; full regression + lint/typecheck/build clean |
| [MZ-022](stories/EPIC-08/MZ-022.md) | EPIC-08 | Analytics aggregates and funnel | P0 | Done | — | Session-scoped `GET /me/analytics?window=7\|30` with five event totals, rolling since boundary and safe views→bookings ratio (`null` on zero views); dashboard 7d/30d toggle, six labelled metrics, proportional breakdown and honest empty state, no revenue metrics; `test:analytics` 19/19, `test:analytics:ui` 11/11; full regression + lint/typecheck/build clean |
| [MZ-026](stories/EPIC-09/MZ-026.md) | EPIC-09 | Owner notification bell | P0 | To do | — | — |
| [MZ-027](stories/EPIC-09/MZ-027.md) | EPIC-09 | Simulated email records | P0 | To do | — | — |
| [MZ-025](stories/EPIC-10/MZ-025.md) | EPIC-10 | UI loading/error/empty states | P0 | To do | — | — |
| [MZ-028](stories/EPIC-10/MZ-028.md) | EPIC-10 | API input validation and secure defaults | P0 | To do | — | — |
| [MZ-029](stories/EPIC-10/MZ-029.md) | EPIC-10 | Automated critical path tests | P0 | To do | — | — |
| [MZ-030](stories/EPIC-10/MZ-030.md) | EPIC-10 | Demo release checklist and documentation | P0 | To do | — | — |

## Suggested implementation order

1. **MZ-001 → MZ-003:** Audit, DB/migrations, demo seed.
2. **MZ-004 → MZ-005:** Demo auth + owner data boundaries.
3. **MZ-006 → MZ-011:** Digital card, links, public card, QR.
4. **MZ-012 → MZ-018:** Availability, slots, booking, concurrency, .ics and cancellation.
5. **MZ-019 → MZ-022:** Leads, events and analytics.
6. **MZ-023 → MZ-027:** Complete dashboard experience, notification bell and emails log (dashboard shell can start earlier).
7. **MZ-028 → MZ-030:** Quality, security checks, docs and demo release.

## Update policy

When starting a story: link its GitHub Issue and create implementation notes if useful. When completing: note PR, tests run, observed outcomes and any limitations; close the issue only after review.
