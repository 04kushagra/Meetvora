// Integration tests for MZ-014 — timezone-correct slot generation.
// Self-contained: spawns its own API (NODE_ENV=test, :4100), uses the seeded
// demo owner, inserts/removes its own bookings. Usage: npm run test:slots
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers';
import pg from 'pg';
import { loadEnv } from '../database/lib.mjs';

loadEnv();

const DATABASE_URL = process.env.DATABASE_URL;
const EMAIL = process.env.DEMO_EMAIL;
const PASSWORD = process.env.DEMO_PASSWORD;
const COOKIE_NAME = 'meetvora_session';
const PORT = 4100;
const BASE = `http://localhost:${PORT}/api/v1`;
const OWNER_TZ = 'Asia/Kolkata';
const VISITOR_TZ = 'America/New_York';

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

/** Next weekday at least `ahead` days out, so no slot is in the past. */
function futureWeekday(ahead = 14) {
  let date = addDays(todayInTz(OWNER_TZ), ahead);
  while (weekday(date) === 0 || weekday(date) === 6) date = addDays(date, 1);
  return date;
}

/** A future Friday: the following Saturday has no owner rules, so the
 * visitor-day slot count is stable (no next-day early-morning spillover). */
function futureFriday(ahead = 15) {
  let date = addDays(todayInTz(OWNER_TZ), ahead);
  while (weekday(date) !== 5) date = addDays(date, 1);
  return date;
}

function timeInTz(iso, timeZone) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(iso));
}

function dateInTz(iso, timeZone) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso));
}

/** Monday before and Monday after the next US spring-forward, both future. */
function dstMondays() {
  const DAY = 86_400_000;
  for (let year = new Date().getUTCFullYear(); year < 2100; year++) {
    const march1 = new Date(Date.UTC(year, 2, 1));
    const firstSunday = 1 + ((7 - march1.getUTCDay()) % 7);
    const dstSunday = new Date(Date.UTC(year, 2, firstSunday + 7));
    const winter = new Date(dstSunday.getTime() - 6 * DAY); // Monday before
    if (winter.getTime() > Date.now() + 30 * DAY) {
      const summer = new Date(dstSunday.getTime() + DAY); // Monday after
      return { winter: winter.toISOString().slice(0, 10), summer: summer.toISOString().slice(0, 10) };
    }
  }
  throw new Error('could not find a future DST window');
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

async function login() {
  const res = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  if (res.status !== 200) throw new Error(`login failed: ${res.status}`);
  const raw = res.headers.getSetCookie().find((c) => c.startsWith(`${COOKIE_NAME}=`));
  return raw.split(';')[0];
}

const getSlots = (handle, params) => {
  const query = new URLSearchParams(params);
  return fetch(`${BASE}/public/cards/${handle}/slots?${query}`);
};

async function main() {
  if (!DATABASE_URL || !EMAIL || !PASSWORD) throw new Error('env required');

  let api;
  let cookie;
  let handle;
  let ownerId;
  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  const references = [];
  let restore = null;

  try {
    api = await startApi();

    const { rows: owners } = await db.query('SELECT id, handle FROM users WHERE email = $1', [EMAIL]);
    ownerId = owners[0].id;
    handle = owners[0].handle;
    const { rows: cardRows } = await db.query('SELECT is_published FROM cards WHERE user_id = $1', [
      ownerId,
    ]);
    const { rows: typeRows } = await db.query(
      `SELECT id, duration_minutes, is_active FROM meeting_types
        WHERE owner_id = $1 ORDER BY duration_minutes`,
      [ownerId],
    );
    restore = {
      published: cardRows[0].is_published,
      types: typeRows.map((t) => ({ id: t.id, isActive: t.is_active })),
    };

    const ownerDate = futureWeekday();
    const base = { date: ownerDate, timezone: OWNER_TZ };
    const res30 = await getSlots(handle, { ...base, duration: '30' });
    const body30 = await res30.json();
    check('owner-timezone 30 minute request succeeds', res30.status === 200, `got ${res30.status}`);
    check(
      'response carries visitor timezone, owner timezone, date and duration',
      body30.timezone === OWNER_TZ &&
        body30.ownerTimezone === OWNER_TZ &&
        body30.date === ownerDate &&
        body30.durationMinutes === 30,
      JSON.stringify(body30),
    );
    check(
      '30 minute day has 16 slots from 09:00 to 16:30 IST',
      body30.slots.length === 16 &&
        body30.slots[0].startAt === `${ownerDate}T03:30:00.000Z` &&
        body30.slots[15].startAt === `${ownerDate}T11:00:00.000Z`,
      JSON.stringify(body30.slots),
    );
    check(
      'instants are UTC and every slot is exactly 30 minutes',
      body30.slots.every(
        (s) => s.startAt.endsWith('Z') && new Date(s.endAt) - new Date(s.startAt) === 30 * 60_000,
      ),
    );
    check(
      'all slots stay inside the 09:00–17:00 owner window',
      body30.slots.every((s) => {
        const t = timeInTz(s.startAt, OWNER_TZ);
        return t >= '09:00' && t <= '16:30';
      }),
    );

    const body45 = await getSlots(handle, { ...base, duration: '45' }).then((r) => r.json());
    check(
      '45 minute slots fit the window (10 slots, last 15:45)',
      body45.slots.length === 10 && timeInTz(body45.slots[9].startAt, OWNER_TZ) === '15:45',
      JSON.stringify(body45.slots),
    );
    const body60 = await getSlots(handle, { ...base, duration: '60' }).then((r) => r.json());
    check(
      '60 minute slots fit the window (8 slots, last 16:00)',
      body60.slots.length === 8 && timeInTz(body60.slots[7].startAt, OWNER_TZ) === '16:00',
      JSON.stringify(body60.slots),
    );

    // AC2: visitor timezone date boundaries + day rollover. The owner window
    // starts before NY midnight, so only 10:30–16:30 IST fall on the NY date.
    const nyDate = futureFriday(15);
    const ny = await getSlots(handle, { date: nyDate, duration: '30', timezone: VISITOR_TZ }).then(
      (r) => r.json(),
    );
    check(
      'visitor date is converted from their zone (13 slots, first 05:00Z)',
      ny.slots.length === 13 && ny.slots[0].startAt === `${nyDate}T05:00:00.000Z`,
      JSON.stringify(ny.slots),
    );
    check(
      'every slot is on the requested visitor date',
      ny.slots.every((s) => dateInTz(s.startAt, VISITOR_TZ) === nyDate),
    );
    check(
      'first NY slot renders as midnight and spans six visitor-local hours',
      timeInTz(ny.slots[0].startAt, VISITOR_TZ) === '00:00' &&
        new Date(ny.slots[12].startAt) - new Date(ny.slots[0].startAt) === 6 * 60 * 60_000,
      JSON.stringify(ny.slots),
    );

    // AC3: DST in a non-IST zone — same local times, one hour apart in UTC.
    const { winter, summer } = dstMondays();
    check('DST test dates are Mondays', weekday(winter) === 1 && weekday(summer) === 1);
    const winterBody = await getSlots(handle, {
      date: winter,
      duration: '30',
      timezone: VISITOR_TZ,
    }).then((r) => r.json());
    const summerBody = await getSlots(handle, {
      date: summer,
      duration: '30',
      timezone: VISITOR_TZ,
    }).then((r) => r.json());
    check(
      'winter NY first slot is 05:00Z (10:30 IST = EST midnight)',
      winterBody.slots[0]?.startAt === `${winter}T05:00:00.000Z`,
      JSON.stringify(winterBody.slots),
    );
    check(
      'post-DST NY first slot is 04:00Z (09:30 IST = EDT midnight)',
      summerBody.slots[0]?.startAt === `${summer}T04:00:00.000Z`,
      JSON.stringify(summerBody.slots),
    );
    check(
      'same local midnight maps to different UTC hours across DST',
      timeInTz(winterBody.slots[0].startAt, VISITOR_TZ) === '00:00' &&
        timeInTz(summerBody.slots[0].startAt, VISITOR_TZ) === '00:00' &&
        new Date(winterBody.slots[0].startAt).getUTCHours() -
          new Date(summerBody.slots[0].startAt).getUTCHours() ===
          1,
      `${winterBody.slots[0]?.startAt} vs ${summerBody.slots[0]?.startAt}`,
    );
    check(
      'DST dates keep their visitor-local dates',
      winterBody.slots.every((s) => dateInTz(s.startAt, VISITOR_TZ) === winter) &&
        summerBody.slots.every((s) => dateInTz(s.startAt, VISITOR_TZ) === summer),
    );

    // Confirmed bookings remove their overlapping slot; cancelled ones do not.
    const type30 = typeRows.find((t) => t.duration_minutes === 30);
    const first = body30.slots[0];
    const second = body30.slots[1];
    const ref = `slot-test-${Date.now().toString(36)}`;
    references.push(ref, `${ref}-cancelled`);
    await db.query(
      `INSERT INTO bookings
         (owner_id, meeting_type_id, visitor_name, visitor_email, visitor_timezone,
          start_at, end_at, status, public_reference)
       VALUES ($1, $2, 'Slot Tester', 'slot@example.test', $3, $4, $5, 'confirmed', $6)`,
      [ownerId, type30.id, OWNER_TZ, first.startAt, first.endAt, ref],
    );
    await db.query(
      `INSERT INTO bookings
         (owner_id, meeting_type_id, visitor_name, visitor_email, visitor_timezone,
          start_at, end_at, status, public_reference)
       VALUES ($1, $2, 'Slot Tester', 'slot@example.test', $3, $4, $5, 'cancelled', $6)`,
      [ownerId, type30.id, OWNER_TZ, second.startAt, second.endAt, `${ref}-cancelled`],
    );
    const afterBookings = await getSlots(handle, { ...base, duration: '30' }).then((r) => r.json());
    check(
      'confirmed booking removes its overlapping slot',
      afterBookings.slots.length === 15 &&
        !afterBookings.slots.some((s) => s.startAt === first.startAt),
      JSON.stringify(afterBookings.slots),
    );
    check(
      'cancelled booking does not remove its slot',
      afterBookings.slots.some((s) => s.startAt === second.startAt),
    );

    // AC3: negative paths.
    const invalids = [
      ['duration 15', { ...base, duration: '15' }],
      ['duration 90', { ...base, duration: '90' }],
      ['duration abc', { ...base, duration: 'abc' }],
      ['missing duration', base],
      ['missing date', { duration: '30', timezone: OWNER_TZ }],
      ['impossible date', { ...base, date: '2027-02-30' }],
      ['short date', { ...base, date: '2027-2-3' }],
      ['bad timezone', { ...base, timezone: 'Mars/Olympus' }],
    ];
    for (const [name, params] of invalids) {
      const res = await getSlots(handle, params);
      check(`${name} rejected with 400`, res.status === 400, `got ${res.status}`);
    }
    check(
      'unknown handle returns 404',
      (await getSlots('zz-no-such-handle', { ...base, duration: '30' })).status === 404,
    );

    await db.query(
      'UPDATE meeting_types SET is_active = FALSE WHERE owner_id = $1 AND duration_minutes = 45',
      [ownerId],
    );
    check(
      'disabled meeting type rejects its duration with 400',
      (await getSlots(handle, { ...base, duration: '45' })).status === 400,
    );
    await db.query(
      'UPDATE meeting_types SET is_active = TRUE WHERE owner_id = $1 AND duration_minutes = 45',
      [ownerId],
    );

    await db.query('UPDATE cards SET is_published = FALSE WHERE user_id = $1', [ownerId]);
    check(
      'unpublished card returns 404',
      (await getSlots(handle, { ...base, duration: '30' })).status === 404,
    );
    await db.query('UPDATE cards SET is_published = TRUE WHERE user_id = $1', [ownerId]);

    // Login path is part of the public surface contract only indirectly; keep
    // the session cookie for cleanup symmetry with the other suites.
    cookie = await login();
    check('owner session still authenticates', cookie.startsWith(`${COOKIE_NAME}=`));
  } finally {
    if (references.length) {
      await db
        .query('DELETE FROM bookings WHERE public_reference = ANY($1::text[])', [references])
        .catch(() => {});
    }
    if (restore) {
      await db
        .query('UPDATE cards SET is_published = $2 WHERE user_id = $1', [ownerId, restore.published])
        .catch(() => {});
      for (const type of restore.types) {
        await db
          .query('UPDATE meeting_types SET is_active = $2 WHERE id = $1', [type.id, type.isActive])
          .catch(() => {});
      }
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
