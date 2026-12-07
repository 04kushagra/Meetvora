// Integration tests for MZ-031 (buffers, minimum notice, booking horizon) and
// MZ-032 (token-protected rescheduling).
// Self-contained: spawns its own API (NODE_ENV=test, :4100), creates an
// isolated owner, exercises the public booking surface and removes the fixture.
// Usage: npm run test:scheduling
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers';
import pg from 'pg';
import { loadEnv } from '../database/lib.mjs';

loadEnv();

const DATABASE_URL = process.env.DATABASE_URL;
const PORT = 4100;
const BASE = `http://localhost:${PORT}/api/v1`;
const COOKIE_NAME = 'meetvora_session';
const TZ = 'UTC';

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

function todayInTz(timeZone) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function timeInTz(iso, timeZone) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(iso));
}

function icsDate(iso) {
  return new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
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
    await new Promise((resolve) => sleep(resolve, 500));
  }
  child.kill();
  throw new Error(`API did not start:\n${log}`);
}

const getRules = (cookie) =>
  fetch(`${BASE}/me/booking-rules`, cookie ? { headers: { Cookie: cookie } } : undefined);

const putRules = (cookie, body) =>
  fetch(`${BASE}/me/booking-rules`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body),
  });

const getSlots = (handle, date, duration = '30') =>
  fetch(
    `${BASE}/public/cards/${encodeURIComponent(handle)}/slots?${new URLSearchParams({
      date,
      duration,
      timezone: TZ,
    })}`,
  );

const postBooking = (handle, body) =>
  fetch(`${BASE}/public/cards/${encodeURIComponent(handle)}/bookings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

const postCancel = (reference, token) =>
  fetch(`${BASE}/public/bookings/${encodeURIComponent(reference)}/cancel`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  });

const getRescheduleSlots = (reference, token, date) =>
  fetch(
    `${BASE}/public/bookings/${encodeURIComponent(reference)}/reschedule-slots?${new URLSearchParams({
      token,
      date,
    })}`,
  );

const postReschedule = (reference, body) =>
  fetch(`${BASE}/public/bookings/${encodeURIComponent(reference)}/reschedule`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

async function login(email, password) {
  const res = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (res.status !== 200) throw new Error(`login failed: ${res.status}`);
  const setCookies =
    typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : [res.headers.get('set-cookie') ?? ''];
  const raw = setCookies.find((cookie) => cookie.startsWith(`${COOKIE_NAME}=`));
  return raw.split(';')[0];
}

function slotAt(slots, time) {
  return slots.find((slot) => timeInTz(slot.startAt, TZ) === time) ?? null;
}

async function main() {
  if (!DATABASE_URL) throw new Error('DATABASE_URL is required');

  let api;
  let ownerId = null;
  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();

  const suffix = Date.now().toString(36);
  const ownerEmail = `rules-${suffix}@example.test`;
  const ownerHandle = `rls${suffix}`;
  const ownerPassword = 'rules-test-pass-123';
  const visitorEmail = `rules-guest-${suffix}@example.test`;

  try {
    api = await startApi();

    const { rows: owners } = await db.query(
      `INSERT INTO users (email, password_hash, display_name, handle, timezone)
       VALUES ($1, crypt($2, gen_salt('bf')), 'Rules Owner', $3, $4)
       RETURNING id`,
      [ownerEmail, ownerPassword, ownerHandle, TZ],
    );
    ownerId = owners[0].id;
    await db.query(
      `INSERT INTO cards (user_id, headline, is_published)
       VALUES ($1, 'Booking rules fixture', TRUE)`,
      [ownerId],
    );
    for (let weekday = 0; weekday <= 6; weekday++) {
      await db.query(
        `INSERT INTO availability_rules (owner_id, weekday, start_local, end_local, is_active)
         VALUES ($1, $2, '09:00', '17:00', TRUE)`,
        [ownerId, weekday],
      );
    }
    const { rows: types } = await db.query(
      `INSERT INTO meeting_types (owner_id, title, duration_minutes, is_active)
       VALUES ($1, 'Rules Call', 30, TRUE)
       RETURNING id`,
      [ownerId],
    );
    const typeId = types[0].id;

    // --- booking rules endpoint ------------------------------------------------
    check('anonymous GET booking rules returns 401', (await getRules(null)).status === 401);
    check(
      'anonymous PUT booking rules returns 401',
      (await putRules(null, { bufferBeforeMinutes: 0, bufferAfterMinutes: 0, minNoticeMinutes: 0, maxHorizonDays: 0 }))
        .status === 401,
    );

    const cookie = await login(ownerEmail, ownerPassword);
    const initialRules = await getRules(cookie);
    const initial = await initialRules.json();
    check(
      'new owner starts with no buffers, notice or horizon',
      initialRules.status === 200 &&
        initial.bufferBeforeMinutes === 0 &&
        initial.bufferAfterMinutes === 0 &&
        initial.minNoticeMinutes === 0 &&
        initial.maxHorizonDays === 0,
      JSON.stringify(initial),
    );

    const defaults = {
      bufferBeforeMinutes: 0,
      bufferAfterMinutes: 0,
      minNoticeMinutes: 0,
      maxHorizonDays: 0,
    };
    check(
      'negative buffer is rejected',
      (await putRules(cookie, { ...defaults, bufferBeforeMinutes: -1 })).status === 400,
    );
    check(
      'missing rule fields are rejected',
      (await putRules(cookie, { bufferBeforeMinutes: 5 })).status === 400,
    );
    check(
      'unknown rule fields are rejected',
      (await putRules(cookie, { ...defaults, surprise: 1 })).status === 400,
    );
    check(
      'fractional values are rejected',
      (await putRules(cookie, { ...defaults, minNoticeMinutes: 1.5 })).status === 400,
    );

    const savedRules = { bufferBeforeMinutes: 15, bufferAfterMinutes: 15, minNoticeMinutes: 60, maxHorizonDays: 30 };
    const saved = await putRules(cookie, savedRules);
    const savedBody = await saved.json();
    check(
      'valid booking rules round-trip',
      saved.status === 200 &&
        savedBody.bufferBeforeMinutes === 15 &&
        savedBody.bufferAfterMinutes === 15 &&
        savedBody.minNoticeMinutes === 60 &&
        savedBody.maxHorizonDays === 30,
      JSON.stringify(savedBody),
    );
    check(
      'saved booking rules are returned by GET',
      JSON.stringify(await (await getRules(cookie)).json()) === JSON.stringify(savedRules),
    );

    // --- notice and horizon ---------------------------------------------------
    const date = addDays(todayInTz(TZ), 3);
    const farDate = addDays(todayInTz(TZ), 10);

    await putRules(cookie, defaults);
    const farSlotsRes = await getSlots(ownerHandle, farDate);
    const farSlots = (await farSlotsRes.json()).slots ?? [];
    const farSlot = slotAt(farSlots, '10:00');
    check('fixture has a far-future slot', farSlotsRes.status === 200 && Boolean(farSlot), JSON.stringify(farSlots));

    await putRules(cookie, { ...defaults, minNoticeMinutes: 43200 });
    const noticeSlots = (await (await getSlots(ownerHandle, farDate)).json()).slots ?? [];
    check('minimum notice filters every slot inside the window', noticeSlots.length === 0, JSON.stringify(noticeSlots));
    const tooSoon = await postBooking(ownerHandle, {
      name: 'Too Soon',
      email: `too-soon-${suffix}@example.test`,
      meetingTypeId: typeId,
      startAt: farSlot.startAt,
      timezone: TZ,
    });
    check(
      'booking inside minimum notice returns 409',
      tooSoon.status === 409 && (await tooSoon.json()).error === 'SLOT_UNAVAILABLE',
    );

    await putRules(cookie, { ...defaults, maxHorizonDays: 5 });
    check(
      'booking horizon hides later dates',
      ((await (await getSlots(ownerHandle, farDate)).json()).slots ?? []).length === 0,
    );
    const nearSlots = (await (await getSlots(ownerHandle, date)).json()).slots ?? [];
    check('booking horizon keeps dates inside the window', nearSlots.length > 0, JSON.stringify(nearSlots));

    // --- buffers --------------------------------------------------------------
    await putRules(cookie, defaults);
    const slots = (await (await getSlots(ownerHandle, date)).json()).slots ?? [];
    const at0900 = slotAt(slots, '09:00');
    const at0930 = slotAt(slots, '09:30');
    const at1000 = slotAt(slots, '10:00');
    const at1030 = slotAt(slots, '10:30');
    const at1100 = slotAt(slots, '11:00');
    const at1300 = slotAt(slots, '13:00');
    const at1500 = slotAt(slots, '15:00');
    const at1600 = slotAt(slots, '16:00');
    check(
      'fixture exposes the needed 30-minute slots',
      Boolean(at0900 && at0930 && at1000 && at1030 && at1100 && at1300 && at1500 && at1600),
      JSON.stringify(slots),
    );

    const created = await postBooking(ownerHandle, {
      name: 'Buffer Visitor',
      email: visitorEmail,
      meetingTypeId: typeId,
      startAt: at1000.startAt,
      timezone: TZ,
    });
    const booking = (await created.json()).booking;
    check('fixture booking created at 10:00', created.status === 201, JSON.stringify(booking));

    await putRules(cookie, { ...defaults, bufferBeforeMinutes: 15 });
    const beforeSlots = (await (await getSlots(ownerHandle, date)).json()).slots ?? [];
    check(
      'buffer before blocks the preceding slot but not the following one',
      !slotAt(beforeSlots, '09:30') && Boolean(slotAt(beforeSlots, '10:30')),
      JSON.stringify(beforeSlots.map((slot) => timeInTz(slot.startAt, TZ))),
    );

    await putRules(cookie, { ...defaults, bufferAfterMinutes: 15 });
    const afterSlots = (await (await getSlots(ownerHandle, date)).json()).slots ?? [];
    check(
      'buffer after blocks the following slot but not the preceding one',
      !slotAt(afterSlots, '10:30') && Boolean(slotAt(afterSlots, '09:30')),
      JSON.stringify(afterSlots.map((slot) => timeInTz(slot.startAt, TZ))),
    );

    await putRules(cookie, { ...defaults, bufferBeforeMinutes: 15, bufferAfterMinutes: 15 });
    const bothSlots = (await (await getSlots(ownerHandle, date)).json()).slots ?? [];
    check(
      'both buffers block adjacent slots on either side',
      !slotAt(bothSlots, '09:30') && !slotAt(bothSlots, '10:30'),
      JSON.stringify(bothSlots.map((slot) => timeInTz(slot.startAt, TZ))),
    );
    const bufferedBooking = await postBooking(ownerHandle, {
      name: 'Buffer Conflict',
      email: `buffer-conflict-${suffix}@example.test`,
      meetingTypeId: typeId,
      startAt: at1030.startAt,
      timezone: TZ,
    });
    check(
      'booking inside a buffer returns 409',
      bufferedBooking.status === 409 && (await bufferedBooking.json()).error === 'SLOT_UNAVAILABLE',
    );

    // --- buffer race ----------------------------------------------------------
    const bufferRaceDate = addDays(date, 1);
    const bufferRaceSlots =
      (await (await getSlots(ownerHandle, bufferRaceDate)).json()).slots ?? [];
    const race0900 = slotAt(bufferRaceSlots, '09:00');
    const race0930 = slotAt(bufferRaceSlots, '09:30');
    check('buffer race fixture exposes adjacent slots', Boolean(race0900 && race0930));
    const [raceA, raceB] = await Promise.all([
      postBooking(ownerHandle, {
        name: 'Buffer Race A',
        email: `buffer-race-a-${suffix}@example.test`,
        meetingTypeId: typeId,
        startAt: race0900.startAt,
        timezone: TZ,
      }),
      postBooking(ownerHandle, {
        name: 'Buffer Race B',
        email: `buffer-race-b-${suffix}@example.test`,
        meetingTypeId: typeId,
        startAt: race0930.startAt,
        timezone: TZ,
      }),
    ]);
    const raceStatuses = [raceA.status, raceB.status].sort((a, b) => a - b);
    check(
      'parallel bookings cannot both violate a buffer',
      raceStatuses[0] === 201 && raceStatuses[1] === 409,
      JSON.stringify(raceStatuses),
    );
    const raceConflict = raceA.status === 409 ? raceA : raceB;
    const raceConflictBody = await raceConflict.json().catch(() => ({}));
    const { rows: raceRows } = await db.query(
      `SELECT count(*)::int AS count FROM bookings
        WHERE owner_id = $1 AND status = 'confirmed'
          AND start_at >= $2 AND start_at < $3`,
      [ownerId, `${bufferRaceDate}T00:00:00Z`, `${addDays(bufferRaceDate, 1)}T00:00:00Z`],
    );
    check(
      'buffer race returns SLOT_UNAVAILABLE and persists one booking',
      raceConflictBody.error === 'SLOT_UNAVAILABLE' && raceRows[0]?.count === 1,
      JSON.stringify({ raceConflictBody, raceRows: raceRows[0] }),
    );

    // --- rescheduling ---------------------------------------------------------
    await putRules(cookie, defaults);
    const rescheduleSlotsRes = await getRescheduleSlots(booking.reference, booking.accessToken, date);
    const rescheduleSlotsBody = await rescheduleSlotsRes.json();
    const rescheduleOptions = rescheduleSlotsBody.slots ?? [];
    check(
      'reschedule slots require the token and exclude the current time',
      rescheduleSlotsRes.status === 200 &&
        !slotAt(rescheduleOptions, '10:00') &&
        Boolean(slotAt(rescheduleOptions, '13:00')),
      JSON.stringify(rescheduleOptions),
    );
    check(
      'wrong token cannot list reschedule slots',
      (await getRescheduleSlots(booking.reference, 'wrong-token', date)).status === 404,
    );
    check(
      'wrong token cannot reschedule',
      (await postReschedule(booking.reference, { token: 'wrong-token', startAt: at1300.startAt }))
        .status === 404,
    );
    check(
      'reschedule rejects unknown fields',
      (await postReschedule(booking.reference, { token: booking.accessToken, startAt: at1300.startAt, extra: 1 }))
        .status === 400,
    );
    check(
      'reschedule rejects malformed startAt',
      (await postReschedule(booking.reference, { token: booking.accessToken, startAt: '2026-02-30T10:00:00Z' }))
        .status === 400,
    );

    const moved = await postReschedule(booking.reference, {
      token: booking.accessToken,
      startAt: at1300.startAt,
    });
    const movedBody = await moved.json();
    check(
      'reschedule returns the confirmed booking at the new time',
      moved.status === 200 &&
        movedBody.booking?.reference === booking.reference &&
        movedBody.booking?.startAt === at1300.startAt &&
        movedBody.booking?.status === 'confirmed',
      JSON.stringify(movedBody),
    );

    const afterMoveSlots = (await (await getSlots(ownerHandle, date)).json()).slots ?? [];
    check(
      'reschedule releases the old slot and blocks the new one',
      Boolean(slotAt(afterMoveSlots, '10:00')) && !slotAt(afterMoveSlots, '13:00'),
      JSON.stringify(afterMoveSlots.map((slot) => timeInTz(slot.startAt, TZ))),
    );

    const { rows: stored } = await db.query(
      `SELECT id, start_at, end_at, status, reschedule_count, rescheduled_at
         FROM bookings WHERE public_reference = $1`,
      [booking.reference],
    );
    check(
      'reschedule persists the new interval and increments its sequence',
      stored[0]?.status === 'confirmed' &&
        stored[0]?.start_at.toISOString() === at1300.startAt &&
        stored[0]?.reschedule_count === 1 &&
        stored[0]?.rescheduled_at instanceof Date,
      JSON.stringify(stored[0]),
    );

    const bookingId = stored[0]?.id;
    const { rows: sideEffects } = await db.query(
      `SELECT
         (SELECT count(*)::int FROM notifications
           WHERE owner_id = $1 AND type = 'booking_rescheduled'
             AND event_key LIKE $2) AS notifications,
         (SELECT count(*)::int FROM email_logs
           WHERE owner_id = $1 AND template_key = 'booking_rescheduled'
             AND event_key LIKE $2) AS emails,
         (SELECT count(*)::int FROM activity_events
           WHERE booking_id = $3 AND event_type = 'booking_rescheduled') AS events`,
      [ownerId, `booking_rescheduled:${bookingId}:%`, bookingId],
    );
    check(
      'reschedule records its owner notification, simulated email and activity',
      sideEffects[0].notifications === 1 &&
        sideEffects[0].emails === 1 &&
        sideEffects[0].events === 1,
      JSON.stringify(sideEffects[0]),
    );

    const icsRes = await fetch(
      `${BASE}/public/bookings/${encodeURIComponent(booking.reference)}/calendar.ics?token=${encodeURIComponent(booking.accessToken)}`,
    );
    const ics = await icsRes.text();
    const unfolded = ics.replace(/\r\n[ \t]/g, '');
    check(
      'rescheduled .ics carries the new time and a bumped sequence',
      icsRes.status === 200 &&
        unfolded.includes(`DTSTART:${icsDate(at1300.startAt)}`) &&
        unfolded.includes('SEQUENCE:1'),
      ics.slice(0, 300),
    );

    const idempotent = await postReschedule(booking.reference, {
      token: booking.accessToken,
      startAt: at1300.startAt,
    });
    const afterIdempotent = await db.query(
      'SELECT reschedule_count FROM bookings WHERE public_reference = $1',
      [booking.reference],
    );
    check(
      'rescheduling to the same time is a no-op',
      idempotent.status === 200 && afterIdempotent.rows[0]?.reschedule_count === 1,
    );

    // --- reschedule race ------------------------------------------------------
    const rescheduleRaceDate = addDays(date, 2);
    const rescheduleRaceSlots =
      (await (await getSlots(ownerHandle, rescheduleRaceDate)).json()).slots ?? [];
    const raceTarget = slotAt(rescheduleRaceSlots, '14:00');
    const raceSourceA = slotAt(rescheduleRaceSlots, '11:00');
    const raceSourceB = slotAt(rescheduleRaceSlots, '12:00');
    check(
      'reschedule race fixture exposes source and target slots',
      Boolean(raceTarget && raceSourceA && raceSourceB),
      JSON.stringify(rescheduleRaceSlots.map((slot) => timeInTz(slot.startAt, TZ))),
    );
    const [sourceBookingA, sourceBookingB] = await Promise.all([
      postBooking(ownerHandle, {
        name: 'Move Race A',
        email: `move-race-a-${suffix}@example.test`,
        meetingTypeId: typeId,
        startAt: raceSourceA.startAt,
        timezone: TZ,
      }),
      postBooking(ownerHandle, {
        name: 'Move Race B',
        email: `move-race-b-${suffix}@example.test`,
        meetingTypeId: typeId,
        startAt: raceSourceB.startAt,
        timezone: TZ,
      }),
    ]);
    const sourceBodyA = (await sourceBookingA.json()).booking;
    const sourceBodyB = (await sourceBookingB.json()).booking;
    check(
      'reschedule race fixture created two source bookings',
      sourceBookingA.status === 201 && sourceBookingB.status === 201,
    );
    const [moveA, moveB] = await Promise.all([
      postReschedule(sourceBodyA.reference, {
        token: sourceBodyA.accessToken,
        startAt: raceTarget.startAt,
      }),
      postReschedule(sourceBodyB.reference, {
        token: sourceBodyB.accessToken,
        startAt: raceTarget.startAt,
      }),
    ]);
    const moveStatuses = [moveA.status, moveB.status].sort((a, b) => a - b);
    check(
      'parallel reschedules to one slot have exactly one winner',
      moveStatuses[0] === 200 && moveStatuses[1] === 409,
      JSON.stringify(moveStatuses),
    );
    const losingMove = moveA.status === 409 ? moveA : moveB;
    const losingMoveBody = await losingMove.json().catch(() => ({}));
    const { rows: targetRows } = await db.query(
      `SELECT count(*)::int AS count FROM bookings
        WHERE owner_id = $1 AND status = 'confirmed' AND start_at = $2`,
      [ownerId, raceTarget.startAt],
    );
    check(
      'losing reschedule returns SLOT_UNAVAILABLE and keeps one target booking',
      losingMoveBody.error === 'SLOT_UNAVAILABLE' && targetRows[0]?.count === 1,
      JSON.stringify({ losingMoveBody, targetRows: targetRows[0] }),
    );

    const cancelledBooking = await postBooking(ownerHandle, {
      name: 'Cancelled Visitor',
      email: `cancelled-${suffix}@example.test`,
      meetingTypeId: typeId,
      startAt: at1500.startAt,
      timezone: TZ,
    });
    const cancelledBody = (await cancelledBooking.json()).booking;
    await postCancel(cancelledBody.reference, cancelledBody.accessToken);
    const rescheduleCancelled = await postReschedule(cancelledBody.reference, {
      token: cancelledBody.accessToken,
      startAt: at1030.startAt,
    });
    check(
      'cancelled bookings cannot be rescheduled',
      rescheduleCancelled.status === 409 &&
        (await rescheduleCancelled.json()).error === 'BOOKING_NOT_ACTIVE',
    );

    const lateBooking = await postBooking(ownerHandle, {
      name: 'Late Visitor',
      email: `late-${suffix}@example.test`,
      meetingTypeId: typeId,
      startAt: at1600.startAt,
      timezone: TZ,
    });
    const lateBody = (await lateBooking.json()).booking;
    const soon = new Date(Date.now() + 30 * 60_000);
    await db.query(
      `UPDATE bookings SET start_at = $2, end_at = $3 WHERE public_reference = $1`,
      [lateBody.reference, soon, new Date(soon.getTime() + 30 * 60_000)],
    );
    const closed = await postReschedule(lateBody.reference, {
      token: lateBody.accessToken,
      startAt: at1030.startAt,
    });
    check(
      'rescheduling closes inside the one-hour cutoff',
      closed.status === 409 && (await closed.json()).error === 'RESCHEDULE_CLOSED',
    );
  } finally {
    if (ownerId) {
      await db.query('DELETE FROM users WHERE id = $1', [ownerId]).catch(() => {});
    }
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
