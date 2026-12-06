// Integration tests for MZ-015 — public booking creation.
// Self-contained: spawns its own API (NODE_ENV=test, :4100), uses the seeded
// demo owner, cleans up every booking it creates. Usage: npm run test:bookings
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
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
function futureWeekday(ahead = 16) {
  let date = addDays(todayInTz(OWNER_TZ), ahead);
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
  const prefix = `booking-test-${Date.now().toString(36)}`;
  const email = `${prefix}@Example.Test`;
  const normalized = email.toLowerCase();
  let restore = null;

  try {
    api = await startApi();

    const { rows: owners } = await db.query('SELECT id, handle FROM users WHERE email = $1', [EMAIL]);
    const owner = owners[0];
    const { rows: cardRows } = await db.query('SELECT is_published FROM cards WHERE user_id = $1', [
      owner.id,
    ]);
    const { rows: types } = await db.query(
      `SELECT id, title, duration_minutes, is_active FROM meeting_types
        WHERE owner_id = $1 ORDER BY duration_minutes`,
      [owner.id],
    );
    restore = {
      published: cardRows[0].is_published,
      types: types.map((t) => ({ id: t.id, isActive: t.is_active })),
    };
    const type30 = types.find((t) => t.duration_minutes === 30);
    const type45 = types.find((t) => t.duration_minutes === 45);
    const date = futureWeekday();
    const base = { date, duration: '30', timezone: OWNER_TZ };
    const slotsRes = await getSlots(owner.handle, base);
    const slots = (await slotsRes.json()).slots;
    check('slot fixture is available', slotsRes.status === 200 && slots.length >= 3, JSON.stringify(slots));

    const valid = {
      name: '  Ada Lovelace  ',
      email,
      meetingTypeId: type30.id,
      startAt: slots[0].startAt,
      timezone: OWNER_TZ,
      note: '  First meeting  ',
    };
    const created = await postBooking(owner.handle, valid);
    const createdBody = await created.json();
    check('valid public booking returns 201', created.status === 201, `got ${created.status} ${JSON.stringify(createdBody)}`);
    const booking = createdBody.booking ?? {};
    check(
      'success response exposes reference, token, confirmation and slot',
      booking.status === 'confirmed' &&
        /^MV-[A-F0-9]{16}$/.test(booking.reference ?? '') &&
        /^[A-Za-z0-9_-]{32}$/.test(booking.accessToken ?? '') &&
        booking.accessToken !== booking.reference &&
        booking.startAt === slots[0].startAt &&
        booking.endAt === slots[0].endAt &&
        booking.durationMinutes === 30 &&
        booking.timezone === OWNER_TZ &&
        booking.meetingType?.id === type30.id,
      JSON.stringify(booking),
    );
    check(
      'success projection hides owner/internal fields',
      Object.keys(booking).sort().join(',') ===
        'accessToken,durationMinutes,endAt,meetingType,reference,startAt,status,timezone',
      Object.keys(booking).join(','),
    );

    const { rows: saved } = await db.query(
      `SELECT b.status, b.owner_id, b.meeting_type_id, b.visitor_name, b.visitor_email,
              b.visitor_timezone, b.note, b.start_at, b.end_at, b.public_reference,
              b.cancel_token_hash
         FROM bookings b WHERE b.public_reference = $1`,
      [booking.reference],
    );
    check(
      'booking is persisted as confirmed with normalized identity',
      saved[0] &&
        saved[0].status === 'confirmed' &&
        saved[0].owner_id === owner.id &&
        saved[0].meeting_type_id === type30.id &&
        saved[0].visitor_name === 'Ada Lovelace' &&
        saved[0].visitor_email === normalized &&
        saved[0].visitor_timezone === OWNER_TZ &&
        saved[0].note === 'First meeting' &&
        saved[0].start_at.toISOString() === slots[0].startAt &&
        saved[0].end_at.toISOString() === slots[0].endAt &&
        saved[0].cancel_token_hash ===
          createHash('sha256').update(booking.accessToken).digest('hex') &&
        saved[0].cancel_token_hash !== booking.accessToken,
      JSON.stringify(saved[0]),
    );

    const { rows: leadRows } = await db.query(
      `SELECT l.id, l.normalized_email, l.display_email, l.name, l.source
         FROM leads l JOIN bookings b ON b.lead_id = l.id
        WHERE b.public_reference = $1`,
      [booking.reference],
    );
    check(
      'booking is linked to an owner-scoped lead',
      leadRows[0] &&
        leadRows[0].normalized_email === normalized &&
        leadRows[0].display_email === email.trim() &&
        leadRows[0].name === 'Ada Lovelace' &&
        leadRows[0].source === 'booking',
      JSON.stringify(leadRows[0]),
    );

    const after = await getSlots(owner.handle, base).then((r) => r.json());
    check(
      'booked slot disappears from public availability',
      !after.slots.some((s) => s.startAt === slots[0].startAt),
      JSON.stringify(after.slots),
    );

    const duplicate = await postBooking(owner.handle, { ...valid, email: `${prefix}-dup@example.test` });
    const duplicateBody = await duplicate.json();
    check(
      'duplicate slot returns 409 SLOT_UNAVAILABLE',
      duplicate.status === 409 && duplicateBody.error === 'SLOT_UNAVAILABLE',
      `got ${duplicate.status} ${JSON.stringify(duplicateBody)}`,
    );
    const { rows: countAfterDup } = await db.query(
      'SELECT count(*)::int AS n FROM bookings WHERE start_at = $1 AND owner_id = $2',
      [slots[0].startAt, owner.id],
    );
    check('duplicate attempt created no second row', countAfterDup[0].n === 1, JSON.stringify(countAfterDup));

    const second = await postBooking(owner.handle, {
      ...valid,
      name: 'Grace Hopper',
      email: `${prefix}-second@example.test`,
      startAt: slots[1].startAt,
      note: undefined,
    });
    const secondBody = await second.json();
    check(
      'a second non-overlapping slot can be booked',
      second.status === 201 && secondBody.booking.reference !== booking.reference,
      `got ${second.status} ${JSON.stringify(secondBody)}`,
    );

    const invalids = [
      ['body array', []],
      ['missing name', { ...valid, name: undefined }],
      ['blank name', { ...valid, name: '   ' }],
      ['name too long', { ...valid, name: 'x'.repeat(121) }],
      ['missing email', { ...valid, email: undefined }],
      ['bad email', { ...valid, email: 'not-an-email' }],
      ['email too long', { ...valid, email: `${'x'.repeat(250)}@a.test` }],
      ['missing meeting type', { ...valid, meetingTypeId: undefined }],
      ['bad meeting type uuid', { ...valid, meetingTypeId: 'not-a-uuid' }],
      ['unknown meeting type', { ...valid, meetingTypeId: '00000000-0000-4000-8000-000000000000' }],
      ['missing startAt', { ...valid, startAt: undefined }],
      ['offset startAt', { ...valid, startAt: '2027-03-08T09:00:00+05:30' }],
      ['impossible startAt', { ...valid, startAt: '2027-02-30T09:00:00Z' }],
      ['date-only startAt', { ...valid, startAt: '2027-03-08' }],
      ['missing timezone', { ...valid, timezone: undefined }],
      ['bad timezone', { ...valid, timezone: 'Mars/Olympus' }],
      ['note not a string', { ...valid, note: 42 }],
      ['note too long', { ...valid, note: 'x'.repeat(1001) }],
      ['unknown field', { ...valid, ownerId: 'x' }],
    ];
    for (const [name, body] of invalids) {
      const res = await postBooking(owner.handle, body);
      check(`${name} rejected with 400`, res.status === 400, `got ${res.status}`);
    }

    const offGrid = new Date(new Date(slots[2].startAt).getTime() + 15 * 60_000).toISOString();
    const offGridRes = await postBooking(owner.handle, { ...valid, startAt: offGrid });
    check('off-grid startAt returns 409', offGridRes.status === 409, `got ${offGridRes.status}`);
    const pastRes = await postBooking(owner.handle, {
      ...valid,
      startAt: new Date(Date.now() - 60 * 60_000).toISOString(),
    });
    check('past startAt returns 409', pastRes.status === 409, `got ${pastRes.status}`);

    const slots45 = await getSlots(owner.handle, { date, duration: '45', timezone: OWNER_TZ }).then(
      (r) => r.json(),
    );
    await db.query('UPDATE meeting_types SET is_active = FALSE WHERE id = $1', [type45.id]);
    const inactive = await postBooking(owner.handle, {
      ...valid,
      meetingTypeId: type45.id,
      startAt: slots45.slots[0].startAt,
    });
    check('inactive meeting type rejected with 400', inactive.status === 400, `got ${inactive.status}`);
    await db.query('UPDATE meeting_types SET is_active = TRUE WHERE id = $1', [type45.id]);

    const unknown = await postBooking('zz-no-such-handle', valid);
    check('unknown handle returns 404', unknown.status === 404, `got ${unknown.status}`);
    await db.query('UPDATE cards SET is_published = FALSE WHERE user_id = $1', [owner.id]);
    const unpublished = await postBooking(owner.handle, valid);
    check('unpublished card returns 404', unpublished.status === 404, `got ${unpublished.status}`);
    await db.query('UPDATE cards SET is_published = TRUE WHERE user_id = $1', [owner.id]);

    const { rows: total } = await db.query(
      'SELECT count(*)::int AS n FROM bookings WHERE visitor_email LIKE $1',
      [`${prefix}%`],
    );
    check('only the two valid requests created rows', total[0].n === 2, JSON.stringify(total));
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
    if (restore) {
      await db
        .query(
          'UPDATE cards SET is_published = $2 WHERE user_id = (SELECT id FROM users WHERE email = $1)',
          [EMAIL, restore.published],
        )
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
