// Integration tests for MZ-022 — owner-scoped analytics aggregates and funnel.
// Spawns its own API (NODE_ENV=test, :4100), creates two isolated owners with
// controlled event timestamps, verifies 7/30-day totals, conversion math,
// zero-denominator handling, owner isolation and validation, then cleans up.
// Usage: npm run test:analytics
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

const getAnalytics = (cookie, query = '') =>
  fetch(`${BASE}/me/analytics${query}`, { headers: cookie ? { cookie } : {} });

async function insertEvents(db, ownerId, cardId, type, count, age) {
  await db.query(
    `INSERT INTO activity_events (owner_id, card_id, event_type, created_at)
     SELECT $1, $2, $3, now() - $4::interval
       FROM generate_series(1, $5::int)`,
    [ownerId, cardId, type, age, count],
  );
}

async function main() {
  if (!DATABASE_URL) throw new Error('DATABASE_URL is required');

  let api;
  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  const suffix = Date.now().toString(36);
  const ownerAEmail = `analytics-a-${suffix}@example.test`;
  const ownerAHandle = `ana${suffix}`;
  const ownerAPassword = 'analytics-owner-a-pass-123';
  const ownerBEmail = `analytics-b-${suffix}@example.test`;
  const ownerBHandle = `anb${suffix}`;
  const ownerBPassword = 'analytics-owner-b-pass-123';
  let ownerAId = null;
  let ownerBId = null;

  try {
    api = await startApi();

    const { rows: ownersA } = await db.query(
      `INSERT INTO users (email, password_hash, display_name, handle, timezone)
       VALUES ($1, crypt($2, gen_salt('bf')), 'Analytics A', $3, 'Asia/Kolkata')
       RETURNING id`,
      [ownerAEmail, ownerAPassword, ownerAHandle],
    );
    ownerAId = ownersA[0].id;
    const { rows: cardsA } = await db.query(
      'INSERT INTO cards (user_id) VALUES ($1) RETURNING id',
      [ownerAId],
    );
    const cardAId = cardsA[0].id;

    const { rows: ownersB } = await db.query(
      `INSERT INTO users (email, password_hash, display_name, handle, timezone)
       VALUES ($1, crypt($2, gen_salt('bf')), 'Analytics B', $3, 'Asia/Tokyo')
       RETURNING id`,
      [ownerBEmail, ownerBPassword, ownerBHandle],
    );
    ownerBId = ownersB[0].id;
    const { rows: cardsB } = await db.query(
      'INSERT INTO cards (user_id) VALUES ($1) RETURNING id',
      [ownerBId],
    );
    const cardBId = cardsB[0].id;

    // Owner A: recent events inside 7 days.
    await insertEvents(db, ownerAId, cardAId, 'card_view', 4, '1 day');
    await insertEvents(db, ownerAId, cardAId, 'card_save', 2, '2 days');
    await insertEvents(db, ownerAId, cardAId, 'link_click', 1, '2 days');
    await insertEvents(db, ownerAId, cardAId, 'booking_created', 1, '3 days');
    await insertEvents(db, ownerAId, cardAId, 'booking_cancelled', 1, '1 day');
    // Owner A: older events inside 30 days but outside 7.
    await insertEvents(db, ownerAId, cardAId, 'card_view', 10, '20 days');
    await insertEvents(db, ownerAId, cardAId, 'booking_created', 1, '20 days');
    // Owner B: own traffic only, with zero bookings (zero denominator).
    await insertEvents(db, ownerBId, cardBId, 'card_view', 7, '1 day');

    const cookieA = await login(ownerAEmail, ownerAPassword);
    const cookieB = await login(ownerBEmail, ownerBPassword);

    const anon = await getAnalytics('');
    check('unauthenticated analytics request returns 401', anon.status === 401, `got ${anon.status}`);

    const sevenRes = await getAnalytics(cookieA);
    const seven = await sevenRes.json();
    check('default analytics request succeeds', sevenRes.status === 200, `got ${sevenRes.status}`);
    check('default window is 7 days', seven.windowDays === 7, JSON.stringify(seven.windowDays));
    check(
      'last 7 days totals count only recent owner events',
      seven.totals?.cardViews === 4 &&
        seven.totals?.cardSaves === 2 &&
        seven.totals?.linkClicks === 1 &&
        seven.totals?.bookings === 1 &&
        seven.totals?.cancellations === 1,
      JSON.stringify(seven.totals),
    );
    check(
      'last 7 days views-to-bookings ratio is 25%',
      seven.conversion?.cardViews === 4 &&
        seven.conversion?.bookings === 1 &&
        seven.conversion?.percent === 25,
      JSON.stringify(seven.conversion),
    );
    check(
      'since timestamp is a rolling 7-day boundary',
      Math.abs(Date.now() - new Date(seven.since).getTime() - 7 * DAY_MS) < 60_000,
      seven.since,
    );
    check(
      'summary reports the owner timezone',
      seven.timezone === 'Asia/Kolkata',
      seven.timezone,
    );

    const thirtyRes = await getAnalytics(cookieA, '?window=30');
    const thirty = await thirtyRes.json();
    check('explicit 30-day window succeeds', thirtyRes.status === 200);
    check(
      'last 30 days includes older events',
      thirty.windowDays === 30 &&
        thirty.totals?.cardViews === 14 &&
        thirty.totals?.cardSaves === 2 &&
        thirty.totals?.linkClicks === 1 &&
        thirty.totals?.bookings === 2 &&
        thirty.totals?.cancellations === 1,
      JSON.stringify({ window: thirty.windowDays, totals: thirty.totals }),
    );
    check(
      '30-day ratio uses bookings and views in that window',
      thirty.conversion?.percent === 14.3,
      JSON.stringify(thirty.conversion),
    );
    check(
      '30-day since boundary is older than the 7-day one',
      new Date(thirty.since).getTime() < new Date(seven.since).getTime(),
    );

    // Owner isolation + zero denominator.
    const bRes = await getAnalytics(cookieB);
    const b = await bRes.json();
    check(
      'owner B sees only their own totals',
      bRes.status === 200 &&
        b.totals?.cardViews === 7 &&
        b.totals?.bookings === 0 &&
        b.totals?.cardSaves === 0 &&
        b.totals?.linkClicks === 0 &&
        b.totals?.cancellations === 0,
      JSON.stringify(b.totals),
    );
    check(
      'zero bookings with views yields a safe 0% ratio',
      b.conversion?.cardViews === 7 &&
        b.conversion?.bookings === 0 &&
        b.conversion?.percent === 0,
      JSON.stringify(b.conversion),
    );

    // Truly zero-denominator owner: owner B with no views at all.
    await db.query('DELETE FROM activity_events WHERE owner_id = $1', [ownerBId]);
    const emptyRes = await getAnalytics(cookieB, '?window=30');
    const empty = await emptyRes.json();
    check(
      'owner with no events gets zero totals and a null ratio',
      empty.totals?.cardViews === 0 &&
        empty.totals?.bookings === 0 &&
        empty.conversion?.percent === null,
      JSON.stringify(empty),
    );

    for (const query of ['?window=14', '?window=abc', '?window=7&window=30', '?window=7.0']) {
      const res = await getAnalytics(cookieA, query);
      check(`invalid window ${query} returns 400`, res.status === 400, `got ${res.status}`);
    }
    check(
      'response exposes only summary fields',
      JSON.stringify(Object.keys(seven).sort()) ===
        JSON.stringify(['conversion', 'since', 'timezone', 'totals', 'windowDays']) &&
        JSON.stringify(Object.keys(seven.totals).sort()) ===
          JSON.stringify(['bookings', 'cardSaves', 'cardViews', 'cancellations', 'linkClicks'].sort()),
      Object.keys(seven).join(','),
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
