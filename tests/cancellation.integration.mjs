// Integration tests for MZ-018 — secure booking cancellation.
// Spawns its own API (NODE_ENV=test, :4100), creates bookings through the
// public API, verifies token protection, the 1-hour cutoff, slot release and
// cancellation side effects, then cleans everything up.
// Usage: npm run test:cancellation
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers';
import pg from 'pg';
import { loadEnv } from '../database/lib.mjs';

loadEnv();

const DATABASE_URL = process.env.DATABASE_URL;
const EMAIL = process.env.DEMO_EMAIL;
const PASSWORD = process.env.DEMO_PASSWORD;
const PORT = 4100;
const BASE = `http://localhost:${PORT}/api/v1`;
const OWNER_TZ = 'Asia/Kolkata';

let passed = 0;
const failures = [];
function check(name, condition, detail = '') {
  if (condition) {
    passed++;
    console.log(`  ok  ${name}`);
  } else {
    failures.push(name);
    console.error(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function addDays(date, days) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function weekday(date) {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}
function todayInTz(timeZone) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}
function futureWeekday(ahead = 18) {
  let date = addDays(todayInTz(OWNER_TZ), ahead);
  while (weekday(date) === 0 || weekday(date) === 6) date = addDays(date, 1);
  return date;
}
function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

async function startApi() {
  const child = spawn('node', ['apps/api/dist/main'], {
    env: { ...process.env, NODE_ENV: 'test', API_PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`${BASE}/health`);
      if (r.ok) return child;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => sleep(r, 500));
  }
  child.kill();
  throw new Error(`API did not start:\n${log}`);
}

const getSlots = (handle, params) =>
  fetch(`${BASE}/public/cards/${handle}/slots?${new URLSearchParams(params)}`);

const postBooking = (handle, body) =>
  fetch(`${BASE}/public/cards/${handle}/bookings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

const postCancel = (reference, body) =>
  fetch(`${BASE}/public/bookings/${encodeURIComponent(reference)}/cancel`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

async function main() {
  if (!DATABASE_URL || !EMAIL || !PASSWORD) throw new Error('env required');

  let api;
  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  const prefix = `cancel-test-${Date.now().toString(36)}`;
  const created = [];
  const directReferences = [];

  try {
    api = await startApi();
    const { rows: owners } = await db.query('SELECT id, handle FROM users WHERE email = $1', [EMAIL]);
    const owner = owners[0];
    const { rows: cards } = await db.query('SELECT id FROM cards WHERE user_id = $1', [owner.id]);
    const card = cards[0];
    const { rows: types } = await db.query(
      `SELECT id, title FROM meeting_types
        WHERE owner_id = $1 AND duration_minutes = 30 AND is_active`,
      [owner.id],
    );
    const type30 = types[0];
    const date = futureWeekday();
    const base = { date, duration: '30', timezone: OWNER_TZ };
    const slots = (await getSlots(owner.handle, base).then((r) => r.json())).slots;
    check('fixture has at least three 30-minute slots', slots.length >= 3, JSON.stringify(slots));

    const book = async (name, email, startAt) => {
      const res = await postBooking(owner.handle, {
        name,
        email,
        meetingTypeId: type30.id,
        startAt,
        timezone: OWNER_TZ,
        note: `Cancellation test ${name}`,
      });
      const body = await res.json();
      if (body.booking) created.push(body.booking);
      return { res, body };
    };

    const a = await book('Cancel Alice', `${prefix}-a@Example.Test`, slots[0].startAt);
    const b = await book('Cancel Bob', `${prefix}-b@example.test`, slots[1].startAt);
    check(
      'two booking fixtures created',
      a.res.status === 201 && b.res.status === 201 && a.body.booking.reference !== b.body.booking.reference,
      JSON.stringify([a.res.status, b.res.status]),
    );
    const aRef = a.body.booking.reference;
    const aToken = a.body.booking.accessToken;
    const bRef = b.body.booking.reference;
    const bToken = b.body.booking.accessToken;

    // AC1: the reference alone, malformed tokens and a token belonging to a
    // different booking must not authorize cancellation.
    const unauthorized = [
      ['missing body token', {}],
      ['non-string token', { token: 123 }],
      ['empty token', { token: '' }],
      ['wrong token', { token: 'not-the-token' }],
      ['token for another booking', { token: bToken }],
    ];
    for (const [name, body] of unauthorized) {
      const res = await postCancel(aRef, body);
      check(`${name} rejected with 404`, res.status === 404, `got ${res.status}`);
    }
    const unknown = await postCancel(`MV-${'A'.repeat(16)}`, { token: aToken });
    check('unknown reference rejected with 404', unknown.status === 404, `got ${unknown.status}`);
    for (const [name, body] of [
      ['array body', []],
      ['unknown field', { token: aToken, ownerId: 'x' }],
    ]) {
      const res = await postCancel(aRef, body);
      check(`${name} rejected with 400`, res.status === 400, `got ${res.status}`);
    }

    const { rows: stillConfirmed } = await db.query(
      'SELECT status, cancelled_at FROM bookings WHERE public_reference = ANY($1::text[])',
      [[aRef, bRef]],
    );
    check(
      'rejected attempts leave both bookings confirmed',
      stillConfirmed.length === 2 &&
        stillConfirmed.every((row) => row.status === 'confirmed' && row.cancelled_at === null),
      JSON.stringify(stillConfirmed),
    );

    // AC2: valid cancellation changes status and releases the slot.
    const cancelled = await postCancel(aRef, { token: aToken });
    const cancelledBody = await cancelled.json();
    const cancelBooking = cancelledBody.booking ?? {};
    check('valid token cancels the booking', cancelled.status === 200, `got ${cancelled.status}`);
    check(
      'response reports cancelled state and exact interval',
      cancelBooking.status === 'cancelled' &&
        cancelBooking.reference === aRef &&
        cancelBooking.startAt === slots[0].startAt &&
        cancelBooking.endAt === slots[0].endAt &&
        cancelBooking.durationMinutes === 30 &&
        cancelBooking.meetingType?.id === type30.id &&
        !Number.isNaN(Date.parse(cancelBooking.cancelledAt)),
      JSON.stringify(cancelBooking),
    );
    check(
      'response hides token and owner/internal fields',
      Object.keys(cancelBooking).sort().join(',') ===
        'cancelledAt,durationMinutes,endAt,meetingType,reference,startAt,status,timezone',
      Object.keys(cancelBooking).join(','),
    );

    const { rows: storedA } = await db.query(
      'SELECT id, status, cancelled_at FROM bookings WHERE public_reference = $1',
      [aRef],
    );
    check(
      'booking row is cancelled with a timestamp',
      storedA[0].status === 'cancelled' &&
        storedA[0].cancelled_at instanceof Date &&
        storedA[0].cancelled_at.toISOString() === cancelBooking.cancelledAt,
      JSON.stringify(storedA[0]),
    );

    const released = await getSlots(owner.handle, base).then((r) => r.json());
    check(
      'cancelled slot returns to public availability',
      released.slots.some((slot) => slot.startAt === slots[0].startAt),
      JSON.stringify(released.slots),
    );

    // AC3: cancellation records analytics, notification and simulated email.
    const { rows: events } = await db.query(
      `SELECT event_type, owner_id, card_id, booking_id
         FROM activity_events
        WHERE booking_id = $1 AND event_type = 'booking_cancelled'`,
      [storedA[0].id],
    );
    check(
      'cancellation records one booking_cancelled analytics event',
      events.length === 1 &&
        events[0].event_type === 'booking_cancelled' &&
        events[0].owner_id === owner.id &&
        events[0].card_id === card.id &&
        events[0].booking_id === storedA[0].id,
      JSON.stringify(events),
    );

    const { rows: notifications } = await db.query(
      'SELECT type, title, body, event_key, read_at FROM notifications WHERE event_key = $1',
      [`booking_cancelled:${storedA[0].id}`],
    );
    check(
      'cancellation creates one unread owner notification',
      notifications.length === 1 &&
        notifications[0].type === 'booking_cancelled' &&
        notifications[0].title === 'Booking cancelled' &&
        notifications[0].body.includes('Cancel Alice') &&
        notifications[0].body.includes(type30.title) &&
        notifications[0].read_at === null,
      JSON.stringify(notifications),
    );

    const { rows: emails } = await db.query(
      'SELECT recipient_email, template_key, subject, body_text, delivery_mode, status, event_key FROM email_logs WHERE event_key = $1',
      [`booking_cancelled:${storedA[0].id}:visitor`],
    );
    check(
      'cancellation creates one simulated visitor email',
      emails.length === 1 &&
        emails[0].recipient_email === `${prefix}-a@example.test` &&
        emails[0].template_key === 'booking_cancelled' &&
        emails[0].subject.includes(type30.title) &&
        emails[0].body_text.includes(aRef) &&
        emails[0].delivery_mode === 'simulated' &&
        emails[0].status === 'simulated',
      JSON.stringify(emails),
    );

    const calendarAfterCancel = await fetch(
      `${BASE}/public/bookings/${encodeURIComponent(aRef)}/calendar.ics?token=${encodeURIComponent(aToken)}`,
    );
    check('cancelled booking invite is no longer available', calendarAfterCancel.status === 404);

    // Retrying with the same token is idempotent: no duplicate side effects.
    const repeat = await postCancel(aRef, { token: aToken });
    const repeatBody = await repeat.json();
    check(
      'repeat cancellation is idempotent',
      repeat.status === 200 &&
        repeatBody.booking.status === 'cancelled' &&
        repeatBody.booking.cancelledAt === cancelBooking.cancelledAt,
      JSON.stringify(repeatBody),
    );
    const { rows: repeatCounts } = await db.query(
      `SELECT
         (SELECT count(*)::int FROM activity_events WHERE booking_id = $1 AND event_type = 'booking_cancelled') AS events,
         (SELECT count(*)::int FROM notifications WHERE event_key = $2) AS notifications,
         (SELECT count(*)::int FROM email_logs WHERE event_key = $3) AS emails`,
      [storedA[0].id, `booking_cancelled:${storedA[0].id}`, `booking_cancelled:${storedA[0].id}:visitor`],
    );
    check(
      'repeat cancellation creates no duplicate side effects',
      repeatCounts[0].events === 1 &&
        repeatCounts[0].notifications === 1 &&
        repeatCounts[0].emails === 1,
      JSON.stringify(repeatCounts[0]),
    );

    // A released slot can be booked again.
    const rebooked = await book('Cancel Cara', `${prefix}-c@example.test`, slots[0].startAt);
    check(
      'released slot can be booked again',
      rebooked.res.status === 201,
      `got ${rebooked.res.status} ${JSON.stringify(rebooked.body)}`,
    );

    // Concurrent cancellation requests serialize and still produce one set of
    // side effects.
    const d = await book('Cancel Dana', `${prefix}-d@example.test`, slots[2].startAt);
    check('concurrent-cancel fixture created', d.res.status === 201);
    const dRef = d.body.booking.reference;
    const dToken = d.body.booking.accessToken;
    const [raceA, raceB] = await Promise.all([
      postCancel(dRef, { token: dToken }),
      postCancel(dRef, { token: dToken }),
    ]);
    check(
      'parallel cancellation requests both resolve successfully',
      raceA.status === 200 && raceB.status === 200,
      JSON.stringify([raceA.status, raceB.status]),
    );
    const { rows: dRow } = await db.query(
      'SELECT id, status FROM bookings WHERE public_reference = $1',
      [dRef],
    );
    const { rows: dCounts } = await db.query(
      `SELECT
         (SELECT count(*)::int FROM activity_events WHERE booking_id = $1 AND event_type = 'booking_cancelled') AS events,
         (SELECT count(*)::int FROM notifications WHERE event_key = $2) AS notifications,
         (SELECT count(*)::int FROM email_logs WHERE event_key = $3) AS emails`,
      [dRow[0].id, `booking_cancelled:${dRow[0].id}`, `booking_cancelled:${dRow[0].id}:visitor`],
    );
    check(
      'parallel cancellation produces one side-effect set',
      dRow[0].status === 'cancelled' &&
        dCounts[0].events === 1 &&
        dCounts[0].notifications === 1 &&
        dCounts[0].emails === 1,
      JSON.stringify({ status: dRow[0].status, ...dCounts[0] }),
    );

    // AC2: a booking inside the one-hour cutoff cannot be cancelled.
    const closedToken = randomBytes(24).toString('base64url');
    const closedReference = `MV-${randomBytes(8).toString('hex').toUpperCase()}`;
    directReferences.push(closedReference);
    const closedStart = new Date(Date.now() + 30 * 60_000);
    const closedEnd = new Date(Date.now() + 60 * 60_000);
    await db.query(
      `INSERT INTO bookings
         (owner_id, meeting_type_id, visitor_name, visitor_email, visitor_timezone,
          note, start_at, end_at, status, public_reference, cancel_token_hash)
       VALUES ($1, $2, 'Late Larry', $3, $4, 'closed window', $5, $6, 'confirmed', $7, $8)`,
      [
        owner.id,
        type30.id,
        `${prefix}-late@example.test`,
        OWNER_TZ,
        closedStart,
        closedEnd,
        closedReference,
        hashToken(closedToken),
      ],
    );
    const closed = await postCancel(closedReference, { token: closedToken });
    const closedBody = await closed.json();
    check(
      'cancellation inside the one-hour cutoff returns 409 CANCELLATION_CLOSED',
      closed.status === 409 && closedBody.error === 'CANCELLATION_CLOSED',
      `got ${closed.status} ${JSON.stringify(closedBody)}`,
    );
    const { rows: lateRow } = await db.query(
      `SELECT id, status, cancelled_at FROM bookings WHERE public_reference = $1`,
      [closedReference],
    );
    const { rows: lateCounts } = await db.query(
      `SELECT
         (SELECT count(*)::int FROM activity_events WHERE booking_id = $1 AND event_type = 'booking_cancelled') AS events,
         (SELECT count(*)::int FROM notifications WHERE event_key = $2) AS notifications,
         (SELECT count(*)::int FROM email_logs WHERE event_key = $3) AS emails`,
      [
        lateRow[0].id,
        `booking_cancelled:${lateRow[0].id}`,
        `booking_cancelled:${lateRow[0].id}:visitor`,
      ],
    );
    check(
      'closed-window booking stays confirmed with no side effects',
      lateRow[0].status === 'confirmed' &&
        lateRow[0].cancelled_at === null &&
        lateCounts[0].events === 0 &&
        lateCounts[0].notifications === 0 &&
        lateCounts[0].emails === 0,
      JSON.stringify({ status: lateRow[0].status, ...lateCounts[0] }),
    );
  } finally {
    const { rows } = await db
      .query(
        `SELECT id FROM bookings WHERE visitor_email LIKE $1
           OR public_reference = ANY($2::text[])`,
        [`${prefix}%`, directReferences],
      )
      .catch(() => ({ rows: [] }));
    const ids = rows.map((row) => row.id);
    if (ids.length) {
      await db
        .query('DELETE FROM email_logs WHERE booking_id = ANY($1::uuid[])', [ids])
        .catch(() => {});
      await db
        .query(
          `DELETE FROM notifications n
            USING bookings b
            WHERE b.id = ANY($1::uuid[])
              AND (n.event_key = 'booking_cancelled:' || b.id::text
                OR n.event_key = 'new_booking:' || b.id::text
                OR n.event_key = 'new_lead:' || b.lead_id::text)`,
          [ids],
        )
        .catch(() => {});
      await db
        .query('DELETE FROM activity_events WHERE booking_id = ANY($1::uuid[])', [ids])
        .catch(() => {});
      await db.query('DELETE FROM bookings WHERE id = ANY($1::uuid[])', [ids]).catch(() => {});
    }
    await db.query('DELETE FROM leads WHERE normalized_email LIKE $1', [`${prefix}%`]).catch(() => {});
    await db.end().catch(() => {});
    if (api) api.kill();
  }

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
