-- Booking rules and self-service rescheduling (MZ-031, MZ-032).
-- Buffers are owner-level and apply between confirmed bookings. Nightly
-- defaults preserve the previous behaviour (0 = no buffer / no limit).

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS buffer_before_minutes SMALLINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS buffer_after_minutes SMALLINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS min_notice_minutes INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS max_horizon_days SMALLINT NOT NULL DEFAULT 0;

ALTER TABLE users DROP CONSTRAINT IF EXISTS buffer_before_minutes_range;
ALTER TABLE users ADD CONSTRAINT buffer_before_minutes_range
  CHECK (buffer_before_minutes BETWEEN 0 AND 240);
ALTER TABLE users DROP CONSTRAINT IF EXISTS buffer_after_minutes_range;
ALTER TABLE users ADD CONSTRAINT buffer_after_minutes_range
  CHECK (buffer_after_minutes BETWEEN 0 AND 240);
ALTER TABLE users DROP CONSTRAINT IF EXISTS min_notice_minutes_range;
ALTER TABLE users ADD CONSTRAINT min_notice_minutes_range
  CHECK (min_notice_minutes BETWEEN 0 AND 43200);
ALTER TABLE users DROP CONSTRAINT IF EXISTS max_horizon_days_range;
ALTER TABLE users ADD CONSTRAINT max_horizon_days_range
  CHECK (max_horizon_days BETWEEN 0 AND 365);

ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS reschedule_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS rescheduled_at TIMESTAMPTZ;

ALTER TABLE bookings DROP CONSTRAINT IF EXISTS reschedule_count_nonnegative;
ALTER TABLE bookings ADD CONSTRAINT reschedule_count_nonnegative
  CHECK (reschedule_count >= 0);

-- Allow the reschedule side effects in the owner feed and analytics trail.
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('new_booking','booking_cancelled','new_lead','booking_rescheduled'));

ALTER TABLE activity_events DROP CONSTRAINT IF EXISTS activity_events_event_type_check;
ALTER TABLE activity_events ADD CONSTRAINT activity_events_event_type_check
  CHECK (event_type IN
    ('card_view','card_save','link_click','booking_created','booking_cancelled','booking_rescheduled'));
