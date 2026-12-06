// Integration tests for MZ-019 — one owner-scoped lead per booking email.
// Spawns its own API (NODE_ENV=test, :4100), creates repeat bookings with the
// same normalized email, verifies the lead is updated instead of duplicated,
// links bookings to the lead and cleans everything up.
// Usage: npm run test:leads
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
function futureWeekday(ahead = 20) {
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
  fetch(`${BASE}/public/cards/${handle}/slots?${new URLSearchParams(params)}`);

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
  const prefix = `lead-test-${Date.now().toString(36)}`;
  const baseEmail = `${prefix}@Example.TEST`;
  const normalized = baseEmail.toLowerCase();
  const secondEmail = `${prefix}-second@example.test`;
  const raceEmail = `${prefix}-race@example.test`;

  try {
    api = await startApi();
    const { rows: owners } = await db.query('SELECT id, handle FROM users WHERE email = $1', [EMAIL]);
    const owner = owners[0];
    const { rows: types } = await db.query(
      `SELECT id, title FROM meeting_types
        WHERE owner_id = $1 AND duration_minutes = 30 AND is_active`,
      [owner.id],
    );
    const type30 = types[0];
    const date = futureWeekday();
    const base = { date, duration: '30', timezone: OWNER_TZ };
    const slots = (await getSlots(owner.handle, base).then((r) => r.json())).slots;
    check('fixture has at least six 30-minute slots', slots.length >= 6, JSON.stringify(slots));

    const book = (name, email, startAt) =>
      postBooking(owner.handle, {
        name,
        email,
        meetingTypeId: type30.id,
        startAt,
        timezone: OWNER_TZ,
      });

    // First booking creates the lead with the trimmed display email and
    // normalized email used for uniqueness.
    const first = await book('  Ada Lovelace  ', `  ${baseEmail}  `, slots[0].startAt);
    const firstBody = await first.json();
    check('first booking succeeds', first.status === 201, `got ${first.status}`);

    const { rows: firstLead } = await db.query(
      `SELECT id, owner_id, normalized_email, display_email, name, source,
              first_seen_at, last_seen_at
         FROM leads WHERE owner_id = $1 AND normalized_email = $2`,
      [owner.id, normalized],
    );
    check(
      'booking creates one normalized lead',
      firstLead.length === 1 &&
        firstLead[0].normalized_email === normalized &&
        firstLead[0].display_email === baseEmail.trim() &&
        firstLead[0].name === 'Ada Lovelace' &&
        firstLead[0].source === 'booking' &&
        firstLead[0].first_seen_at instanceof Date &&
        firstLead[0].last_seen_at instanceof Date,
      JSON.stringify(firstLead[0]),
    );
    check(
      'lead is scoped to the booking owner',
      firstLead[0].owner_id === owner.id,
      JSON.stringify(firstLead[0]),
    );

    const { rows: firstBooking } = await db.query(
      'SELECT lead_id FROM bookings WHERE public_reference = $1',
      [firstBody.booking.reference],
    );
    check(
      'booking row stores the created lead id',
      firstBooking[0].lead_id === firstLead[0].id,
      JSON.stringify(firstBooking[0]),
    );

    // Same email in a different case and a changed name updates the same row.
    await new Promise((r) => sleep(r, 20));
    const second = await book(
      'Ada L. Updated',
      `${prefix.toUpperCase()}@example.test`,
      slots[1].startAt,
    );
    check('repeat booking with the same normalized email succeeds', second.status === 201);
    const { rows: repeatLead } = await db.query(
      `SELECT id, normalized_email, display_email, name, first_seen_at, last_seen_at
         FROM leads WHERE owner_id = $1 AND normalized_email = $2`,
      [owner.id, normalized],
    );
    check(
      'repeat booking updates the existing lead without a duplicate',
      repeatLead.length === 1 &&
        repeatLead[0].id === firstLead[0].id &&
        repeatLead[0].normalized_email === normalized &&
        repeatLead[0].display_email === `${prefix.toUpperCase()}@example.test` &&
        repeatLead[0].name === 'Ada L. Updated' &&
        repeatLead[0].first_seen_at.getTime() === firstLead[0].first_seen_at.getTime() &&
        repeatLead[0].last_seen_at.getTime() >= firstLead[0].last_seen_at.getTime(),
      JSON.stringify(repeatLead[0]),
    );
    const { rows: linkedBookings } = await db.query(
      `SELECT public_reference, lead_id FROM bookings
        WHERE visitor_email = $1 ORDER BY created_at`,
      [normalized],
    );
    check(
      'both bookings reference the same lead',
      linkedBookings.length === 2 &&
        linkedBookings.every((row) => row.lead_id === firstLead[0].id),
      JSON.stringify(linkedBookings),
    );

    // A different normalized email is a separate lead for the same owner.
    const other = await book('Grace Hopper', secondEmail, slots[2].startAt);
    check('booking with a different email succeeds', other.status === 201);
    const { rows: allLeads } = await db.query(
      'SELECT normalized_email FROM leads WHERE owner_id = $1 AND normalized_email LIKE $2 ORDER BY normalized_email',
      [owner.id, `${prefix}%`],
    );
    check(
      'different emails remain separate owner-scoped leads',
      allLeads.length === 2 &&
        allLeads.some((row) => row.normalized_email === normalized) &&
        allLeads.some((row) => row.normalized_email === secondEmail),
      JSON.stringify(allLeads),
    );

    // Parallel bookings for the same new email must converge on one lead.
    const race = await Promise.all([
      book('Race One', raceEmail, slots[3].startAt),
      book('Race Two', `${prefix}-RACE@example.test`, slots[4].startAt),
    ]);
    check(
      'parallel bookings with the same email both succeed',
      race.every((res) => res.status === 201),
      JSON.stringify(race.map((res) => res.status)),
    );
    const { rows: raceLeads } = await db.query(
      'SELECT id FROM leads WHERE owner_id = $1 AND normalized_email = $2',
      [owner.id, raceEmail],
    );
    const { rows: raceBookings } = await db.query(
      'SELECT lead_id FROM bookings WHERE visitor_email = $1',
      [raceEmail],
    );
    check(
      'parallel bookings converge on one lead',
      raceLeads.length === 1 &&
        raceBookings.length === 2 &&
        raceBookings.every((row) => row.lead_id === raceLeads[0].id),
      JSON.stringify({ leads: raceLeads.length, bookings: raceBookings }),
    );

    const { rows: total } = await db.query(
      'SELECT count(*)::int AS n FROM leads WHERE owner_id = $1 AND normalized_email LIKE $2',
      [owner.id, `${prefix}%`],
    );
    check('only three leads exist for five bookings', total[0].n === 3, JSON.stringify(total[0]));
  } finally {
    await db
      .query(
        `DELETE FROM notifications n
          USING bookings b
          WHERE b.visitor_email LIKE $1
            AND (n.event_key = 'new_booking:' || b.id::text
              OR n.event_key = 'new_lead:' || b.lead_id::text)`,
        [`${prefix}%`],
      )
      .catch(() => {});
    await db
      .query(
        'DELETE FROM email_logs WHERE booking_id IN (SELECT id FROM bookings WHERE visitor_email LIKE $1)',
        [`${prefix}%`],
      )
      .catch(() => {});
    await db
      .query(
        'DELETE FROM activity_events WHERE booking_id IN (SELECT id FROM bookings WHERE visitor_email LIKE $1)',
        [`${prefix}%`],
      )
      .catch(() => {});
    await db.query('DELETE FROM bookings WHERE visitor_email LIKE $1', [`${prefix}%`]).catch(() => {});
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
