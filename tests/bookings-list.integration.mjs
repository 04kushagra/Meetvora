// Integration tests for MZ-024 — owner booking list.
// Spawns its own API (NODE_ENV=test, :4100), creates two isolated owners with
// confirmed upcoming/past and cancelled bookings, verifies filters, ordering,
// counts, field shape and owner isolation, then cleans up.
// Usage: npm run test:bookings:list
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers';
import pg from 'pg';
import { loadEnv } from '../database/lib.mjs';

loadEnv();

const DATABASE_URL = process.env.DATABASE_URL;
const PORT = 4100;
const BASE = `http://localhost:${PORT}/api/v1`;
const COOKIE_NAME = 'meetvora_session';
const DAY_MS = 24 * 60 * 60 * 1000;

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

function setCookiesOf(res) {
  if (typeof res.headers.getSetCookie === 'function') return res.headers.getSetCookie();
  const single = res.headers.get('set-cookie');
  return single ? [single] : [];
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

async function login(email, password) {
  const res = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (res.status !== 200) throw new Error(`login failed: ${res.status}`);
  const raw = setCookiesOf(res).find((cookie) => cookie.startsWith(`${COOKIE_NAME}=`));
  if (!raw) throw new Error('session cookie missing');
  return raw.split(';')[0];
}

const getBookings = (cookie, query = '') =>
  fetch(`${BASE}/me/bookings${query}`, { headers: cookie ? { cookie } : {} });

async function addBooking(
  db,
  ownerId,
  typeId,
  reference,
  email,
  name,
  startAt,
  status = 'confirmed',
  cancelledAt = null,
) {
  await db.query(
    `INSERT INTO bookings
       (owner_id, meeting_type_id, visitor_name, visitor_email, visitor_timezone,
        start_at, end_at, status, public_reference, cancelled_at)
     VALUES ($1, $2, $3, $4, 'Asia/Kolkata', $5, $6, $7, $8, $9)`,
    [
      ownerId,
      typeId,
      name,
      email,
      startAt,
      new Date(startAt.getTime() + 30 * 60_000),
      status,
      reference,
      cancelledAt,
    ],
  );
}

async function main() {
  if (!DATABASE_URL) throw new Error('DATABASE_URL is required');

  let api;
  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  const suffix = Date.now().toString(36);
  const ownerAEmail = `bookings-list-a-${suffix}@example.test`;
  const ownerAHandle = `bls${suffix}`;
  const ownerAPassword = 'bookings-list-a-pass-123';
  const ownerBEmail = `bookings-list-b-${suffix}@example.test`;
  const ownerBHandle = `blt${suffix}`;
  const ownerBPassword = 'bookings-list-b-pass-123';
  let ownerAId = null;
  let ownerBId = null;

  try {
    api = await startApi();

    const { rows: ownersA } = await db.query(
      `INSERT INTO users (email, password_hash, display_name, handle, timezone)
       VALUES ($1, crypt($2, gen_salt('bf')), 'Bookings A', $3, 'Asia/Kolkata')
       RETURNING id`,
      [ownerAEmail, ownerAPassword, ownerAHandle],
    );
    ownerAId = ownersA[0].id;
    await db.query('INSERT INTO cards (user_id) VALUES ($1)', [ownerAId]);
    const { rows: typesA } = await db.query(
      "INSERT INTO meeting_types (owner_id, title, duration_minutes) VALUES ($1, 'Discovery Call', 30) RETURNING id",
      [ownerAId],
    );
    const typeAId = typesA[0].id;

    const { rows: ownersB } = await db.query(
      `INSERT INTO users (email, password_hash, display_name, handle, timezone)
       VALUES ($1, crypt($2, gen_salt('bf')), 'Bookings B', $3, 'Asia/Tokyo')
       RETURNING id`,
      [ownerBEmail, ownerBPassword, ownerBHandle],
    );
    ownerBId = ownersB[0].id;
    await db.query('INSERT INTO cards (user_id) VALUES ($1)', [ownerBId]);
    const { rows: typesB } = await db.query(
      "INSERT INTO meeting_types (owner_id, title, duration_minutes) VALUES ($1, 'Owner B Call', 45) RETURNING id",
      [ownerBId],
    );
    const typeBId = typesB[0].id;

    const now = Date.now();
    const upcomingSoon = new Date(now + 2 * DAY_MS);
    const upcomingLater = new Date(now + 4 * DAY_MS);
    const pastRecent = new Date(now - 1 * DAY_MS);
    const pastOlder = new Date(now - 5 * DAY_MS);
    const cancelledFuture = new Date(now + 3 * DAY_MS);
    const cancelledPast = new Date(now - 2 * DAY_MS);
    const cancelledAt = new Date(now - 2 * 60 * 60_000);
    const upper = suffix.toUpperCase();

    await addBooking(
      db,
      ownerAId,
      typeAId,
      `BLS-1-${upper}`,
      `uma-${suffix}@example.test`,
      'Uma Upcoming',
      upcomingSoon,
    );
    await addBooking(
      db,
      ownerAId,
      typeAId,
      `BLS-2-${upper}`,
      `ursula-${suffix}@example.test`,
      'Ursula Later',
      upcomingLater,
    );
    await addBooking(
      db,
      ownerAId,
      typeAId,
      `BLS-3-${upper}`,
      `pia-${suffix}@example.test`,
      'Pia Recent',
      pastRecent,
    );
    await addBooking(
      db,
      ownerAId,
      typeAId,
      `BLS-4-${upper}`,
      `paul-${suffix}@example.test`,
      'Paul Older',
      pastOlder,
    );
    await addBooking(
      db,
      ownerAId,
      typeAId,
      `BLS-5-${upper}`,
      `cara-${suffix}@example.test`,
      'Cara Cancelled',
      cancelledFuture,
      'cancelled',
      cancelledAt,
    );
    await addBooking(
      db,
      ownerAId,
      typeAId,
      `BLS-6-${upper}`,
      `chris-${suffix}@example.test`,
      'Chris Cancelled',
      cancelledPast,
      'cancelled',
      cancelledAt,
    );
    await addBooking(
      db,
      ownerBId,
      typeBId,
      `BLT-1-${upper}`,
      `bea-${suffix}@example.test`,
      'Bea Other',
      new Date(now + 1 * DAY_MS),
    );

    const cookieA = await login(ownerAEmail, ownerAPassword);
    const cookieB = await login(ownerBEmail, ownerBPassword);

    const anon = await getBookings('');
    check('unauthenticated booking list returns 401', anon.status === 401, `got ${anon.status}`);

    const defaultRes = await getBookings(cookieA);
    const upcoming = await defaultRes.json();
    check('default booking list succeeds', defaultRes.status === 200, `got ${defaultRes.status}`);
    check('default view is upcoming', upcoming.view === 'upcoming', upcoming.view);
    check(
      'all three counts cover the owner bookings',
      upcoming.counts?.upcoming === 2 &&
        upcoming.counts?.past === 2 &&
        upcoming.counts?.cancelled === 2,
      JSON.stringify(upcoming.counts),
    );
    check(
      'upcoming view lists only future confirmed bookings, soonest first',
      upcoming.bookings?.length === 2 &&
        upcoming.bookings[0].visitorName === 'Uma Upcoming' &&
        upcoming.bookings[1].visitorName === 'Ursula Later' &&
        upcoming.bookings.every((booking) => booking.status === 'confirmed'),
      JSON.stringify(upcoming.bookings?.map((booking) => booking.visitorName)),
    );
    check(
      'booking rows expose date/time, visitor, type and status',
      upcoming.bookings?.[0]?.reference === `BLS-1-${upper}` &&
        upcoming.bookings[0].visitorEmail === `uma-${suffix}@example.test` &&
        upcoming.bookings[0].meetingTitle === 'Discovery Call' &&
        upcoming.bookings[0].durationMinutes === 30 &&
        upcoming.bookings[0].startAt === upcomingSoon.toISOString() &&
        upcoming.bookings[0].endAt === new Date(upcomingSoon.getTime() + 30 * 60_000).toISOString() &&
        upcoming.bookings[0].cancelledAt === null,
      JSON.stringify(upcoming.bookings?.[0]),
    );
    check(
      'booking rows expose only dashboard-safe fields',
      JSON.stringify(Object.keys(upcoming.bookings[0]).sort()) ===
        JSON.stringify([
          'cancelledAt',
          'durationMinutes',
          'endAt',
          'meetingTitle',
          'reference',
          'startAt',
          'status',
          'visitorEmail',
          'visitorName',
        ]),
      Object.keys(upcoming.bookings[0]).join(','),
    );

    const pastRes = await getBookings(cookieA, '?view=past');
    const past = await pastRes.json();
    check('past view succeeds', pastRes.status === 200 && past.view === 'past');
    check(
      'past view lists confirmed meetings most recent first',
      past.bookings?.length === 2 &&
        past.bookings[0].visitorName === 'Pia Recent' &&
        past.bookings[1].visitorName === 'Paul Older' &&
        past.bookings.every((booking) => booking.status === 'confirmed'),
      JSON.stringify(past.bookings?.map((booking) => booking.visitorName)),
    );
    check(
      'past view carries the same owner counts',
      past.counts?.upcoming === 2 && past.counts?.past === 2 && past.counts?.cancelled === 2,
      JSON.stringify(past.counts),
    );

    const cancelledRes = await getBookings(cookieA, '?view=cancelled');
    const cancelled = await cancelledRes.json();
    check('cancelled view succeeds', cancelledRes.status === 200 && cancelled.view === 'cancelled');
    check(
      'cancelled view lists only cancelled bookings, latest start first',
      cancelled.bookings?.length === 2 &&
        cancelled.bookings[0].visitorName === 'Cara Cancelled' &&
        cancelled.bookings[1].visitorName === 'Chris Cancelled' &&
        cancelled.bookings.every((booking) => booking.status === 'cancelled'),
      JSON.stringify(cancelled.bookings?.map((booking) => booking.visitorName)),
    );
    check(
      'cancelled bookings carry a cancellation timestamp',
      cancelled.bookings?.every(
        (booking) => booking.cancelledAt === cancelledAt.toISOString(),
      ),
      JSON.stringify(cancelled.bookings?.map((booking) => booking.cancelledAt)),
    );

    const bRes = await getBookings(cookieB);
    const b = await bRes.json();
    check(
      'owner B sees only their own booking and counts',
      bRes.status === 200 &&
        b.counts?.upcoming === 1 &&
        b.counts?.past === 0 &&
        b.counts?.cancelled === 0 &&
        b.bookings?.length === 1 &&
        b.bookings[0].visitorName === 'Bea Other' &&
        b.bookings[0].meetingTitle === 'Owner B Call' &&
        b.bookings[0].durationMinutes === 45,
      JSON.stringify(b),
    );

    for (const query of [
      '?view=all',
      '?view=Upcoming',
      '?view=upcoming&view=past',
      '?view=',
    ]) {
      const res = await getBookings(cookieA, query);
      check(`invalid view ${query} returns 400`, res.status === 400, `got ${res.status}`);
    }

    check(
      'response exposes only list, counts and active view',
      JSON.stringify(Object.keys(upcoming).sort()) ===
        JSON.stringify(['bookings', 'counts', 'view']) &&
        JSON.stringify(Object.keys(upcoming.counts).sort()) ===
          JSON.stringify(['cancelled', 'past', 'upcoming']),
      Object.keys(upcoming).join(','),
    );
  } finally {
    if (ownerAId) await db.query('DELETE FROM users WHERE id = $1', [ownerAId]).catch(() => {});
    if (ownerBId) await db.query('DELETE FROM users WHERE id = $1', [ownerBId]).catch(() => {});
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
