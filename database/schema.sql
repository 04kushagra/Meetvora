-- Meetvora MVP starter schema for a NEW PostgreSQL database.
-- Review before applying to an existing app; add migrations instead of destructive replacement.
-- Recommended PostgreSQL 14+.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email CITEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  handle CITEXT NOT NULL UNIQUE,
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  buffer_before_minutes SMALLINT NOT NULL DEFAULT 0 CHECK (buffer_before_minutes BETWEEN 0 AND 240),
  buffer_after_minutes SMALLINT NOT NULL DEFAULT 0 CHECK (buffer_after_minutes BETWEEN 0 AND 240),
  min_notice_minutes INTEGER NOT NULL DEFAULT 0 CHECK (min_notice_minutes BETWEEN 0 AND 43200),
  max_horizon_days SMALLINT NOT NULL DEFAULT 0 CHECK (max_horizon_days BETWEEN 0 AND 365),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT handle_format CHECK (handle::text ~ '^[a-zA-Z0-9][a-zA-Z0-9_-]{2,29}$')
);

CREATE TABLE IF NOT EXISTS sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS cards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  headline TEXT NOT NULL DEFAULT '',
  company TEXT NOT NULL DEFAULT '',
  bio TEXT NOT NULL DEFAULT '',
  phone TEXT,
  website TEXT,
  location TEXT,
  avatar_url TEXT,
  theme_key TEXT NOT NULL DEFAULT 'classic',
  is_published BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT card_theme_allowed CHECK (theme_key IN
    ('classic','midnight','ocean','forest','sunset','lavender','slate','coral'))
);

CREATE TABLE IF NOT EXISTS card_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  card_id UUID NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  url TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0 CHECK (position >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS card_links_position_idx ON card_links(card_id, position, id);

CREATE TABLE IF NOT EXISTS availability_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  weekday SMALLINT NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_local TIME NOT NULL,
  end_local TIME NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT valid_local_window CHECK (start_local < end_local)
);
CREATE INDEX IF NOT EXISTS availability_rules_owner_idx ON availability_rules(owner_id, weekday);

CREATE TABLE IF NOT EXISTS meeting_types (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  duration_minutes SMALLINT NOT NULL CHECK (duration_minutes IN (30,45,60)),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, owner_id)
);

CREATE TABLE IF NOT EXISTS leads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  normalized_email TEXT NOT NULL,
  display_email TEXT NOT NULL,
  name TEXT,
  source TEXT NOT NULL DEFAULT 'booking',
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT leads_email_nonblank CHECK (length(trim(normalized_email)) > 0),
  UNIQUE (owner_id, normalized_email),
  UNIQUE (id, owner_id)
);

CREATE TABLE IF NOT EXISTS bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  meeting_type_id UUID NOT NULL,
  lead_id UUID,
  visitor_name TEXT NOT NULL,
  visitor_email TEXT NOT NULL,
  visitor_timezone TEXT NOT NULL,
  note TEXT,
  start_at TIMESTAMPTZ NOT NULL,
  end_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','cancelled')),
  public_reference TEXT NOT NULL UNIQUE,
  cancel_token_hash TEXT UNIQUE,
  idempotency_key TEXT,
  reschedule_count INTEGER NOT NULL DEFAULT 0 CHECK (reschedule_count >= 0),
  rescheduled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  cancelled_at TIMESTAMPTZ,
  CONSTRAINT valid_booking_interval CHECK (start_at < end_at),
  CONSTRAINT meeting_type_same_owner FOREIGN KEY (meeting_type_id, owner_id)
    REFERENCES meeting_types(id, owner_id),
  CONSTRAINT lead_same_owner FOREIGN KEY (lead_id, owner_id)
    REFERENCES leads(id, owner_id),
  CONSTRAINT booking_unique_request UNIQUE (owner_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS bookings_owner_start_idx ON bookings(owner_id, start_at);
ALTER TABLE bookings
  ADD CONSTRAINT no_confirmed_booking_overlap
  EXCLUDE USING gist (
    owner_id WITH =,
    tstzrange(start_at, end_at, '[)') WITH &&
  ) WHERE (status = 'confirmed');

CREATE TABLE IF NOT EXISTS activity_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  card_id UUID REFERENCES cards(id) ON DELETE SET NULL,
  lead_id UUID REFERENCES leads(id) ON DELETE SET NULL,
  booking_id UUID REFERENCES bookings(id) ON DELETE SET NULL,
  link_id UUID REFERENCES card_links(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL CHECK (event_type IN
    ('card_view','card_save','link_click','booking_created','booking_cancelled','booking_rescheduled')),
  anonymous_session_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS activity_owner_day_idx
  ON activity_events(owner_id, created_at DESC, event_type);

CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('new_booking','booking_cancelled','new_lead','booking_rescheduled')),
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  event_key TEXT UNIQUE,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notifications_owner_unread_idx
  ON notifications(owner_id, read_at, created_at DESC);

CREATE TABLE IF NOT EXISTS email_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  booking_id UUID REFERENCES bookings(id) ON DELETE SET NULL,
  recipient_email TEXT NOT NULL,
  template_key TEXT NOT NULL,
  subject TEXT NOT NULL,
  body_text TEXT NOT NULL DEFAULT '',
  delivery_mode TEXT NOT NULL DEFAULT 'simulated' CHECK (delivery_mode = 'simulated'),
  status TEXT NOT NULL DEFAULT 'simulated' CHECK (status = 'simulated'),
  event_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS email_logs_owner_created_idx
  ON email_logs(owner_id, created_at DESC);

COMMIT;

-- Application-level validations still required:
-- 1. reserved handles; valid timezones; URL validation; minimum booking notice/horizon
-- 2. reject overlapping weekly availability windows per weekday
-- 3. meeting start/end duration must match the chosen type and fit the weekly rule
-- 4. ensure activity_event.card_id/link_id and booking_id belong to owner_id
-- 5. normalize lead emails before INSERT/UPSERT; sanitize analytics and PII
-- 6. map exclusion constraint error SQLSTATE 23P01 to HTTP 409
