# Meetzy MVP — Database Design

**Database:** PostgreSQL | **Naming:** snake_case | **IDs:** UUID | **Timestamps:** UTC-aware `timestamptz`

`../database/schema.sql` contains an executable starter schema for a **new database**. It is not a migration for an existing repository; assess existing tables and migration tooling before applying.

## 1. ER diagram

```mermaid
erDiagram
  USERS ||--|| CARDS : owns
  USERS ||--o{ SESSIONS : authenticates
  CARDS ||--o{ CARD_LINKS : includes
  USERS ||--o{ AVAILABILITY_RULES : configures
  USERS ||--o{ MEETING_TYPES : offers
  USERS ||--o{ BOOKINGS : hosts
  MEETING_TYPES ||--o{ BOOKINGS : classifies
  USERS ||--o{ LEADS : manages
  LEADS |o--o{ BOOKINGS : associated_with
  USERS ||--o{ ACTIVITY_EVENTS : measures
  CARDS ||--o{ ACTIVITY_EVENTS : attracts
  USERS ||--o{ NOTIFICATIONS : receives
  USERS ||--o{ EMAIL_LOGS : views
  BOOKINGS |o--o{ EMAIL_LOGS : triggers
```

## 2. Tables

| Table | Essential columns | Rules / purpose |
|---|---|---|
| `users` | `id`, `email`, `password_hash`, `display_name`, `handle`, `timezone`, `buffer_before_minutes`, `buffer_after_minutes`, `min_notice_minutes`, `max_horizon_days` | Unique email + case-insensitive unique handle; one owner per demo account; booking rules default to `0` (no buffer/limit) |
| `sessions` | `id`, `user_id`, `token_hash`, `expires_at`, `revoked_at` | Server-side revocable session; never store plain token |
| `cards` | `id`, `user_id`, `headline`, `company`, `bio`, `phone`, `website`, `location`, `avatar_url`, `theme_key`, `is_published` | One public card per owner; eight allowed theme keys |
| `card_links` | `id`, `card_id`, `label`, `url`, `position` | Drag-reorder by integer position; URL allowlist in API validation |
| `availability_rules` | `id`, `owner_id`, `weekday`, `start_local`, `end_local`, `is_active` | Weekly time windows interpreted in owner's `users.timezone`; weekday 0=Sun |
| `meeting_types` | `id`, `owner_id`, `title`, `duration_minutes`, `is_active` | Duration ∈ 30,45,60 minutes |
| `leads` | `id`, `owner_id`, `normalized_email`, `display_email`, `name`, `source`, `first_seen_at`, `last_seen_at` | Unique `(owner_id, normalized_email)`; identifiable contacts only |
| `bookings` | `id`, `owner_id`, `meeting_type_id`, `lead_id`, `start_at`, `end_at`, `visitor_name`, `visitor_email`, `visitor_timezone`, `status`, `public_reference`, `cancel_token_hash`, `idempotency_key`, `reschedule_count`, `rescheduled_at` | UTC intervals; owner-level no-overlap constraint for confirmed bookings; reschedule count drives `.ics` `SEQUENCE` |
| `activity_events` | `id`, `owner_id`, `card_id`, `event_type`, `link_id`, `booking_id`, `lead_id`, `anonymous_session_key`, `created_at` | Append-only engagement analytics; anonymous events allowed; booking types include `booking_created`, `booking_cancelled`, `booking_rescheduled` |
| `notifications` | `id`, `owner_id`, `type`, `title`, `body`, `read_at`, `event_key`, `created_at` | Owner bell feed; stable `event_key` helps avoid duplicate notifications; booking types include `booking_rescheduled` |
| `email_logs` | `id`, `owner_id`, `booking_id`, `recipient_email`, `template_key`, `subject`, `body_text`, `delivery_mode`, `status`, `event_key`, `created_at` | Simulation only: `delivery_mode=simulated`, `status=simulated` |

### Theme keys (proposed labels)

`classic`, `midnight`, `ocean`, `forest`, `sunset`, `lavender`, `slate`, `coral`. These are design tokens, not claims that visual assets already exist.

## 3. Integrity and constraints

### A. Race-proof meeting bookings

This is the most important DB invariant. Two confirmed bookings for the same owner may **not overlap**.

```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE bookings
ADD CONSTRAINT no_confirmed_booking_overlap
EXCLUDE USING gist (
  owner_id WITH =,
  tstzrange(start_at, end_at, '[)') WITH &&
)
WHERE (status = 'confirmed');
```

- `start_at < end_at` enforced with a check constraint.
- `[)` interval semantics allow `10:00–10:30` and `10:30–11:00` to coexist.
- App also confirms booking is in active availability window and meeting type duration matches.
- Owner buffers expand existing confirmed bookings outward during slot generation and booking revalidation; buffer violations return **409**.
- Booking creation and rescheduling take an owner-scoped `pg_advisory_xact_lock` so concurrent requests cannot both pass a buffer check.
- An exclusion violation (`SQLSTATE 23P01`) is mapped to HTTP **409 Conflict**.
- One booking remains valid if two requests attempt overlapping intervals at the same time.

### B. Lead deduplication

Use `normalized_email = lower(trim(email))` as a **demo normalization policy**. Do not strip dots or plus-tags from local parts; that could merge distinct mailboxes. Enforce:

```sql
UNIQUE (owner_id, normalized_email)
```

This ensures a prospect can exist independently under different card owners.

### C. Handle uniqueness

Use case-insensitive uniqueness (`citext`) and validate allowed handle characters before insertion. Reserved slugs are an application-level denylist. Display slugs in lowercase.

### D. Ownership

Every private domain table carries `owner_id` or is reachable from `users.id` with explicit auth checks; APIs must filter on authenticated owner to prevent IDOR bugs. Foreign keys alone do not replace authorization.

## 4. Index strategy

- `users(handle)` unique: public card lookup.
- `bookings(owner_id, start_at)`: owner calendar and upcoming list.
- `leads(owner_id, normalized_email)` unique: upsert/dedupe.
- `activity_events(owner_id, created_at, event_type)`: date-range analytics.
- `notifications(owner_id, read_at, created_at)`: unread count and latest feed.
- `email_logs(owner_id, created_at)`: Emails tab ordering.
- `sessions(token_hash)` unique: safe session lookup.

## 5. Data rules and retention

- Times in `bookings` are absolute instants; local rules belong in the host timezone.
- Keep no unauthenticated visitor email until the visitor supplies it through a booking (or another explicit contact form if added later).
- Default event metadata must not include raw tokens, secrets, or full IP addresses.
- `email_logs` contains personal data even when simulated; do not seed with real people's information.
- For real-user pilots, define retention, deletion/export, privacy notice, and consent policy before collection.

## 6. Seed strategy

Create one account with display name **Priya**, handle `priya`, `timezone='Asia/Kolkata'`, one published themed card, ordered social links, weekdays/time windows, three meeting types, and optional **fictitious** historical activity. Read demo login secrets from environment or seed configuration. Do not commit usable credentials to the repository.

## 7. Migration and test guidance

1. Create extensions and tables in dependency order.
2. Install the booking exclusion constraint and uniqueness/indexes.
3. Write seed script with safe idempotent upserts.
4. Unit-test email normalization, weekday rules, theme and duration validation.
5. Integration-test two simultaneous confirmed booking insertions on overlapping UTC intervals.
6. Verify cancelled bookings release previously occupied intervals.
7. Run schema migrations in CI against a clean test PostgreSQL instance.
