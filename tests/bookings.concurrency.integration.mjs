// Concurrency integration tests for MZ-016 — no overlapping confirmed bookings.
// Spawns its own API (NODE_ENV=test, :4100), fires parallel public booking
// requests and verifies the DB exclusion rule. Usage: npm run test:bookings:concurrency
import { spawn } from 'node:child_process';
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
function futureWeekday(ahead = 17) {
  let date = addDays(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: OWNER_TZ,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date()),
    ahead,
  );
  while (weekday(date) === 0 || weekday(date) === 6) date = addDays(date, 1);
  return date;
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
  fetch(`${BASE}/public/cards/${handle}/slots?${new URLSearchParams(params)}`).then((r) => r.json());

const postBooking = (handle, body) =>
  fetch(`${BASE}/public/cards/${handle}/bookings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

async function main() {
  if (!DATABASE_URL || !EMAIL || !PASSWORD) throw new Error('env required');

  let api;
  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  const prefix = `race-${Date.now().toString(36)}`;
  const references = [];
  let owner = null;

  try {
    api = await startApi();
    const { rows: owners } = await db.query('SELECT id, handle FROM users WHERE email = $1', [EMAIL]);
    owner = owners[0];
    const { rows: types } = await db.query(
      'SELECT id, duration_minutes FROM meeting_types WHERE owner_id = $1',
      [owner.id],
    );
    const type30 = types.find((t) => t.duration_minutes === 30);
    const type60 = types.find((t) => t.duration_minutes === 60);
    const date = futureWeekday();
    const slots30 = await getSlots(owner.handle, { date, duration: '30', timezone: OWNER_TZ });
    check('fixture has at least three 30-minute slots', slots30.slots.length >= 3);
    const target = slots30.slots[0];

    // AC3: 10 simultaneous requests for the exact same slot. Validation may
    // pass for all of them, so the DB exclusion rule is the deciding guard.
    const attempt = (i, startAt = target.startAt, meetingTypeId = type30.id) =>
      postBooking(owner.handle, {
        name: `Racer ${i}`,
        email: `${prefix}-${i}@example.test`,
        meetingTypeId,
        startAt,
        timezone: OWNER_TZ,
        note: 'parallel',
      });
    const responses = await Promise.all(Array.from({ length: 10 }, (_, i) => attempt(i)));
    const statuses = responses.map((r) => r.status);
    const bodies = await Promise.all(responses.map((r) => r.json().catch(() => ({}))));
    check(
      'exactly one of 10 parallel overlapping requests succeeds',
      statuses.filter((s) => s === 201).length === 1,
      JSON.stringify(statuses),
    );
    check(
      'every losing request returns 409',
      statuses.filter((s) => s === 409).length === 9,
      JSON.stringify(statuses),
    );
    check(
      'every conflict body uses SLOT_UNAVAILABLE',
      bodies.filter((b) => b.error === 'SLOT_UNAVAILABLE').length === 9,
      JSON.stringify(bodies.filter((b) => b.statusCode !== 201)),
    );
    const { rows: sameSlot } = await db.query(
      `SELECT count(*)::int AS n FROM bookings
        WHERE owner_id = $1 AND start_at = $2 AND status = 'confirmed'`,
      [owner.id, target.startAt],
    );
    const { rows: created } = await db.query(
      'SELECT count(*)::int AS n FROM bookings WHERE visitor_email LIKE $1',
      [`${prefix}%`],
    );
    check('DB has exactly one confirmed row for the contested slot', sameSlot[0].n === 1, JSON.stringify(sameSlot));
    check('no losing request persisted a row', created[0].n === 1, JSON.stringify(created));

    // Two non-overlapping requests in parallel must both succeed.
    const free = (await getSlots(owner.handle, { date, duration: '30', timezone: OWNER_TZ })).slots;
    const [freeA, freeB] = free;
    const parallelFree = await Promise.all([
      postBooking(owner.handle, {
        name: 'Free A',
        email: `${prefix}-free-a@example.test`,
        meetingTypeId: type30.id,
        startAt: freeA.startAt,
        timezone: OWNER_TZ,
      }),
      postBooking(owner.handle, {
        name: 'Free B',
        email: `${prefix}-free-b@example.test`,
        meetingTypeId: type30.id,
        startAt: freeB.startAt,
        timezone: OWNER_TZ,
      }),
    ]);
    check(
      'parallel non-overlapping requests both succeed',
      parallelFree.every((r) => r.status === 201),
      JSON.stringify(parallelFree.map((r) => r.status)),
    );

    // AC1/AC3: a 60-minute booking and a 30-minute booking starting 30
    // minutes later overlap; only one may be confirmed.
    for (const r of parallelFree) {
      const body = await r.json();
      if (body.booking?.reference) references.push(body.booking.reference);
    }
    const remaining30 = (await getSlots(owner.handle, { date, duration: '30', timezone: OWNER_TZ })).slots;
    const remaining60 = (await getSlots(owner.handle, { date, duration: '60', timezone: OWNER_TZ })).slots;
    const followedBy30 = remaining60.find((s) =>
      remaining30.some(
        (candidate) =>
          candidate.startAt === new Date(new Date(s.startAt).getTime() + 30 * 60_000).toISOString(),
      ),
    );
    check('cross-duration overlapping pair fixture exists', Boolean(followedBy30));
    const sixtyStart = followedBy30.startAt;
    const thirtyStart = new Date(new Date(sixtyStart).getTime() + 30 * 60_000).toISOString();
    const cross = await Promise.all([
      postBooking(owner.handle, {
        name: 'Long Meeting',
        email: `${prefix}-cross-60@example.test`,
        meetingTypeId: type60.id,
        startAt: sixtyStart,
        timezone: OWNER_TZ,
      }),
      postBooking(owner.handle, {
        name: 'Short Meeting',
        email: `${prefix}-cross-30@example.test`,
        meetingTypeId: type30.id,
        startAt: thirtyStart,
        timezone: OWNER_TZ,
      }),
    ]);
    const crossStatuses = cross.map((r) => r.status);
    check(
      'cross-duration overlapping requests produce one success and one conflict',
      crossStatuses.filter((s) => s === 201).length === 1 &&
        crossStatuses.filter((s) => s === 409).length === 1,
      JSON.stringify(crossStatuses),
    );
    for (const r of cross) {
      if (r.status === 201) {
        const body = await r.json();
        references.push(body.booking.reference);
      } else {
        const body = await r.json();
        check('cross-duration conflict body uses SLOT_UNAVAILABLE', body.error === 'SLOT_UNAVAILABLE');
      }
    }
    const { rows: overlapCount } = await db.query(
      `SELECT count(*)::int AS n FROM bookings
        WHERE owner_id = $1 AND status = 'confirmed'
          AND start_at < $3 AND end_at > $2`,
      [owner.id, sixtyStart, new Date(new Date(sixtyStart).getTime() + 60 * 60_000).toISOString()],
    );
    check('DB has one confirmed row for the overlapping cross-duration window', overlapCount[0].n === 1, JSON.stringify(overlapCount));

    // AC1: direct DB-level proof — confirmed overlaps are rejected by the
    // exclusion constraint, while cancelled rows may overlap.
    const dbFree = (await getSlots(owner.handle, { date, duration: '30', timezone: OWNER_TZ })).slots[0];
    const dbStart = new Date(dbFree.startAt);
    const dbEnd = new Date(dbFree.endAt);
    const overlapStart = new Date(dbStart.getTime() + 15 * 60_000).toISOString();
    const overlapEnd = new Date(dbStart.getTime() + 45 * 60_000).toISOString();
    const dbRef = `DB-${prefix}`;
    await db.query(
      `INSERT INTO bookings
         (owner_id, meeting_type_id, visitor_name, visitor_email, visitor_timezone,
          start_at, end_at, status, public_reference)
       VALUES ($1, $2, 'DB Confirmed', $3, $4, $5, $6, 'confirmed', $7)`,
      [owner.id, type30.id, `${prefix}-db@example.test`, OWNER_TZ, dbStart, dbEnd, dbRef],
    );
    references.push(dbRef);
    let exclusionCode = null;
    try {
      await db.query(
        `INSERT INTO bookings
           (owner_id, meeting_type_id, visitor_name, visitor_email, visitor_timezone,
            start_at, end_at, status, public_reference)
         VALUES ($1, $2, 'DB Overlap', $3, $4, $5, $6, 'confirmed', $7)`,
        [
          owner.id,
          type30.id,
          `${prefix}-db-overlap@example.test`,
          OWNER_TZ,
          overlapStart,
          overlapEnd,
          `${dbRef}-overlap`,
        ],
      );
    } catch (err) {
      exclusionCode = err.code;
    }
    check('DB exclusion constraint rejects an overlapping confirmed row', exclusionCode === '23P01', String(exclusionCode));
    const cancelledRef = `${dbRef}-cancelled`;
    let cancelledError = null;
    try {
      await db.query(
        `INSERT INTO bookings
           (owner_id, meeting_type_id, visitor_name, visitor_email, visitor_timezone,
            start_at, end_at, status, public_reference)
         VALUES ($1, $2, 'DB Cancelled', $3, $4, $5, $6, 'cancelled', $7)`,
        [
          owner.id,
          type30.id,
          `${prefix}-db-cancelled@example.test`,
          OWNER_TZ,
          overlapStart,
          overlapEnd,
          cancelledRef,
        ],
      );
      references.push(cancelledRef);
    } catch (err) {
      cancelledError = err;
    }
    check('cancelled rows may overlap without violating the rule', !cancelledError, String(cancelledError));
  } finally {
    await db
      .query(
        `DELETE FROM notifications n
          USING bookings b
          WHERE (b.visitor_email LIKE $1 OR b.public_reference = ANY($2::text[]))
            AND (n.event_key = 'new_booking:' || b.id::text
              OR n.event_key = 'new_lead:' || b.lead_id::text)`,
        [`${prefix}%`, references],
      )
      .catch(() => {});
    await db
      .query(
        `DELETE FROM email_logs
          WHERE booking_id IN (
            SELECT id FROM bookings
             WHERE visitor_email LIKE $1 OR public_reference = ANY($2::text[])
          )`,
        [`${prefix}%`, references],
      )
      .catch(() => {});
    await db
      .query(
        `DELETE FROM activity_events
          WHERE booking_id IN (
            SELECT id FROM bookings
             WHERE visitor_email LIKE $1 OR public_reference = ANY($2::text[])
          )`,
        [`${prefix}%`, references],
      )
      .catch(() => {});
    await db.query('DELETE FROM bookings WHERE visitor_email LIKE $1', [`${prefix}%`]).catch(() => {});
    await db.query('DELETE FROM leads WHERE normalized_email LIKE $1', [`${prefix}%`]).catch(() => {});
    if (references.length) {
      await db.query('DELETE FROM bookings WHERE public_reference = ANY($1::text[])', [references]).catch(() => {});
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
