// Integration tests for MZ-023 — owner dashboard overview.
// Spawns its own API (NODE_ENV=test, :4100), creates two isolated owners with
// bookings, leads and view events, verifies navigation metrics, next-booking
// ordering/limit and owner isolation, then cleans up. Usage: npm run test:overview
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

const getOverview = (cookie) =>
  fetch(`${BASE}/me/overview`, { headers: cookie ? { cookie } : {} });

async function addBooking(db, ownerId, typeId, reference, name, startAt, status = 'confirmed') {
  await db.query(
    `INSERT INTO bookings
       (owner_id, meeting_type_id, visitor_name, visitor_email, visitor_timezone,
        start_at, end_at, status, public_reference, cancelled_at)
     VALUES ($1, $2, $3, $4, 'Asia/Kolkata', $5, $6, $7, $8, $9)`,
    [
      ownerId,
      typeId,
      name,
      `${reference.toLowerCase()}@example.test`,
      startAt,
      new Date(startAt.getTime() + 30 * 60_000),
      status,
      reference,
      status === 'cancelled' ? new Date() : null,
    ],
  );
}

async function main() {
  if (!DATABASE_URL) throw new Error('DATABASE_URL is required');

  let api;
  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  const suffix = Date.now().toString(36);
  const ownerAEmail = `overview-a-${suffix}@example.test`;
  const ownerAHandle = `ovw${suffix}`;
  const ownerAPassword = 'overview-owner-a-pass-123';
  const ownerBEmail = `overview-b-${suffix}@example.test`;
  const ownerBHandle = `ovx${suffix}`;
  const ownerBPassword = 'overview-owner-b-pass-123';
  let ownerAId = null;
  let ownerBId = null;

  try {
    api = await startApi();

    const { rows: ownersA } = await db.query(
      `INSERT INTO users (email, password_hash, display_name, handle, timezone)
       VALUES ($1, crypt($2, gen_salt('bf')), 'Overview A', $3, 'Asia/Kolkata')
       RETURNING id`,
      [ownerAEmail, ownerAPassword, ownerAHandle],
    );
    ownerAId = ownersA[0].id;
    const { rows: cardsA } = await db.query(
      'INSERT INTO cards (user_id) VALUES ($1) RETURNING id',
      [ownerAId],
    );
    const cardAId = cardsA[0].id;
    const { rows: typesA } = await db.query(
      "INSERT INTO meeting_types (owner_id, title, duration_minutes) VALUES ($1, 'Discovery Call', 30) RETURNING id",
      [ownerAId],
    );
    const typeAId = typesA[0].id;

    const { rows: ownersB } = await db.query(
      `INSERT INTO users (email, password_hash, display_name, handle, timezone)
       VALUES ($1, crypt($2, gen_salt('bf')), 'Overview B', $3, 'Asia/Tokyo')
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
    await addBooking(db, ownerAId, typeAId, `OVW-A1-${suffix.toUpperCase()}`, 'Ada One', new Date(now + 1 * DAY_MS));
    await addBooking(db, ownerAId, typeAId, `OVW-A2-${suffix.toUpperCase()}`, 'Ada Two', new Date(now + 2 * DAY_MS));
    await addBooking(db, ownerAId, typeAId, `OVW-A3-${suffix.toUpperCase()}`, 'Ada Three', new Date(now + 3 * DAY_MS));
    await addBooking(db, ownerAId, typeAId, `OVW-A4-${suffix.toUpperCase()}`, 'Ada Four', new Date(now + 4 * DAY_MS));
    await addBooking(db, ownerAId, typeAId, `OVW-AC-${suffix.toUpperCase()}`, 'Cancelled', new Date(now + 1 * DAY_MS + 60 * 60_000), 'cancelled');
    await addBooking(db, ownerAId, typeAId, `OVW-AP-${suffix.toUpperCase()}`, 'Past', new Date(now - 1 * DAY_MS));
    await addBooking(db, ownerBId, typeBId, `OVW-B1-${suffix.toUpperCase()}`, 'Bea One', new Date(now + 5 * DAY_MS));

    await db.query(
      `INSERT INTO leads (owner_id, normalized_email, display_email, name)
       VALUES ($1, $2, $2, 'Lead One'), ($1, $3, $3, 'Lead Two'), ($1, $4, $4, NULL)`,
      [ownerAId, `ovw-lead1-${suffix}@example.test`, `ovw-lead2-${suffix}@example.test`, `ovw-lead3-${suffix}@example.test`],
    );
    await db.query(
      `INSERT INTO leads (owner_id, normalized_email, display_email, name)
       VALUES ($1, $2, $2, 'Owner B Lead')`,
      [ownerBId, `ovw-lead-b-${suffix}@example.test`],
    );
    await db.query(
      `INSERT INTO activity_events (owner_id, card_id, event_type, created_at)
       VALUES ($1, $2, 'card_view', now() - interval '1 day'),
              ($1, $2, 'card_view', now() - interval '3 days'),
              ($1, $2, 'card_view', now() - interval '10 days'),
              ($1, $2, 'card_save', now() - interval '1 day')`,
      [ownerAId, cardAId],
    );

    const cookieA = await login(ownerAEmail, ownerAPassword);
    const cookieB = await login(ownerBEmail, ownerBPassword);

    const anon = await getOverview('');
    check('unauthenticated overview request returns 401', anon.status === 401, `got ${anon.status}`);

    const resA = await getOverview(cookieA);
    const bodyA = await resA.json();
    check('owner overview request succeeds', resA.status === 200, `got ${resA.status}`);
    check(
      'metrics count upcoming confirmed bookings, leads and last-7-day views',
      bodyA.metrics?.upcomingBookings === 4 &&
        bodyA.metrics?.leads === 3 &&
        bodyA.metrics?.cardViews7d === 2,
      JSON.stringify(bodyA.metrics),
    );
    check(
      'next bookings are capped at three, ordered by start time, confirmed only',
      bodyA.nextBookings?.length === 3 &&
        bodyA.nextBookings[0].visitorName === 'Ada One' &&
        bodyA.nextBookings[1].visitorName === 'Ada Two' &&
        bodyA.nextBookings[2].visitorName === 'Ada Three' &&
        bodyA.nextBookings.every((b, index, all) => index === 0 || b.startAt > all[index - 1].startAt),
      JSON.stringify(bodyA.nextBookings?.map((b) => b.visitorName)),
    );
    check(
      'next booking rows expose only dashboard-safe fields',
      JSON.stringify(Object.keys(bodyA.nextBookings[0]).sort()) ===
        JSON.stringify(['endAt', 'meetingTitle', 'reference', 'startAt', 'visitorEmail', 'visitorName']) &&
        bodyA.nextBookings[0].meetingTitle === 'Discovery Call' &&
        bodyA.nextBookings[0].reference.startsWith(`OVW-A1-${suffix.toUpperCase()}`),
      JSON.stringify(bodyA.nextBookings[0]),
    );

    const resB = await getOverview(cookieB);
    const bodyB = await resB.json();
    check(
      'owner B sees only their own overview',
      resB.status === 200 &&
        bodyB.metrics?.upcomingBookings === 1 &&
        bodyB.metrics?.leads === 1 &&
        bodyB.metrics?.cardViews7d === 0 &&
        bodyB.nextBookings?.length === 1 &&
        bodyB.nextBookings[0].visitorName === 'Bea One' &&
        bodyB.nextBookings[0].meetingTitle === 'Owner B Call',
      JSON.stringify(bodyB),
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
