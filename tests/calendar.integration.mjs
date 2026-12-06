// Integration tests for MZ-017 — downloadable .ics calendar invite.
// Spawns its own API (NODE_ENV=test, :4100), creates a booking, verifies the
// invite and its token protection, then cleans up. Usage: npm run test:calendar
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
function futureWeekday(ahead = 18) {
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
function icsDate(iso) {
  return new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}
function utf8Bytes(value) {
  let bytes = 0;
  for (const char of value) {
    const code = char.codePointAt(0);
    bytes += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4;
  }
  return bytes;
}

function parseIcsDate(value) {
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(value);
  if (!match) return null;
  const [, y, mo, d, h, mi, s] = match;
  return new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s)).toISOString();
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

const getIcs = (reference, token) => {
  const query = token === undefined ? '' : `?token=${encodeURIComponent(token)}`;
  return fetch(`${BASE}/public/bookings/${encodeURIComponent(reference)}/calendar.ics${query}`);
};

async function main() {
  if (!DATABASE_URL || !EMAIL || !PASSWORD) throw new Error('env required');

  let api;
  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  const prefix = `calendar-${Date.now().toString(36)}`;
  const visitorEmail = `${prefix}@example.test`;
  const note = `Discuss roadmap; budget, and "Q1" — line one.\nLine two ${'x'.repeat(140)}`;
  let reference = null;

  try {
    api = await startApi();
    const { rows: owners } = await db.query(
      `SELECT u.id, u.handle, u.email, u.display_name
         FROM users u WHERE u.email = $1`,
      [EMAIL],
    );
    const owner = owners[0];
    const { rows: types } = await db.query(
      `SELECT id, title FROM meeting_types
        WHERE owner_id = $1 AND duration_minutes = 30 AND is_active`,
      [owner.id],
    );
    const type = types[0];
    const date = futureWeekday();
    const slots = await getSlots(owner.handle, { date, duration: '30', timezone: OWNER_TZ });
    const slot = slots.slots[0];

    const created = await fetch(`${BASE}/public/cards/${owner.handle}/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Calendar Tester',
        email: visitorEmail,
        meetingTypeId: type.id,
        startAt: slot.startAt,
        timezone: OWNER_TZ,
        note,
      }),
    });
    const createdBody = await created.json();
    reference = createdBody.booking.reference;
    const token = createdBody.booking.accessToken;
    check('booking fixture created', created.status === 201 && Boolean(reference) && Boolean(token));

    const { rows: saved } = await db.query(
      `SELECT start_at, end_at, created_at, cancel_token_hash
         FROM bookings WHERE public_reference = $1`,
      [reference],
    );
    const booking = saved[0];
    check(
      'only the token hash is persisted',
      booking &&
        booking.cancel_token_hash &&
        booking.cancel_token_hash !== token &&
        booking.cancel_token_hash.length === 64,
    );

    const res = await getIcs(reference, token);
    const body = await res.text();
    check('valid token returns 200', res.status === 200, `got ${res.status} ${body.slice(0, 200)}`);
    check(
      'response is an attachment with calendar content type',
      /text\/calendar/.test(res.headers.get('content-type') ?? '') &&
        /attachment/.test(res.headers.get('content-disposition') ?? '') &&
        (res.headers.get('content-disposition') ?? '').includes(reference) &&
        res.headers.get('cache-control') === 'no-store',
      JSON.stringify({
        type: res.headers.get('content-type'),
        disposition: res.headers.get('content-disposition'),
      }),
    );

    check(
      'file uses CRLF line endings only',
      body.endsWith('\r\n') && !/(^|[^\r])\n/.test(body),
    );
    const physical = body.split('\r\n').filter((line) => line.length > 0);
    check(
      'every physical line is folded within 75 octets',
      physical.every((line) => utf8Bytes(line) <= 75),
      JSON.stringify(physical.filter((line) => utf8Bytes(line) > 75)),
    );
    const unfolded = body.replace(/\r\n[ \t]/g, '');
    const lines = unfolded.split('\r\n').filter((line) => line.length > 0);
    const field = (name) => {
      const line = lines.find((candidate) => candidate.startsWith(`${name}:`));
      return line ? line.slice(name.length + 1) : null;
    };
    check(
      'VCALENDAR/VEVENT envelope is valid',
      lines[0] === 'BEGIN:VCALENDAR' &&
        lines.includes('VERSION:2.0') &&
        lines.includes('PRODID:-//Meetvora//Meetvora Calendar//EN') &&
        lines.includes('METHOD:PUBLISH') &&
        lines.includes('BEGIN:VEVENT') &&
        lines.includes('STATUS:CONFIRMED') &&
        lines[lines.length - 2] === 'END:VEVENT' &&
        lines[lines.length - 1] === 'END:VCALENDAR',
      JSON.stringify(lines.slice(0, 8)),
    );
    check('UID is stable and unique to the booking', field('UID') === `${reference}@meetvora.app`, field('UID'));
    check(
      'DTSTAMP is the UTC creation instant',
      field('DTSTAMP') === icsDate(booking.created_at),
      `${field('DTSTAMP')} vs ${icsDate(booking.created_at)}`,
    );
    check(
      'DTSTART/DTEND round-trip to the stored UTC instants',
      parseIcsDate(field('DTSTART')) === booking.start_at.toISOString() &&
        parseIcsDate(field('DTEND')) === booking.end_at.toISOString(),
      `${field('DTSTART')} / ${field('DTEND')}`,
    );
    check('SUMMARY is the meeting title', field('SUMMARY') === type.title, field('SUMMARY'));
    const description = field('DESCRIPTION') ?? '';
    check(
      'DESCRIPTION carries owner/handle and the escaped note',
      description.includes(`Booked via Meetvora with ${owner.display_name} (@${owner.handle}).`) &&
        description.includes('Discuss roadmap\\; budget\\, and "Q1"') &&
        description.includes('\\nLine two') &&
        description.includes('x'.repeat(140)),
      description,
    );
    check(
      'ORGANIZER/ATTENDEE identify the owner and visitor',
      (lines.find((line) => line.startsWith('ORGANIZER;CN=')) ?? '').includes(
        `mailto:${owner.email}`,
      ) &&
        (lines.find((line) => line.startsWith('ATTENDEE;CN=')) ?? '').includes(
          `mailto:${visitorEmail}`,
        ),
    );

    // Token protection: reference alone, wrong token and unknown references fail.
    check('missing token returns 404', (await getIcs(reference)).status === 404);
    check('empty token returns 404', (await getIcs(reference, '')).status === 404);
    check('wrong token returns 404', (await getIcs(reference, 'not-the-token')).status === 404);
    check(
      'correct token for a different reference returns 404',
      (await getIcs('MV-0000000000000000', token)).status === 404,
    );
    check(
      'unknown reference returns 404',
      (await getIcs(`MV-${'A'.repeat(16)}`, token)).status === 404,
    );

    await db.query('UPDATE bookings SET status = $2 WHERE public_reference = $1', [reference, 'cancelled']);
    check('cancelled booking invite returns 404', (await getIcs(reference, token)).status === 404);
    await db.query('UPDATE bookings SET status = $2 WHERE public_reference = $1', [reference, 'confirmed']);

    const again = await getIcs(reference, token).then((r) => r.text());
    check('repeat download is stable', again === body);
  } finally {
    await db
      .query(
        `DELETE FROM notifications n
          USING bookings b
          WHERE (b.public_reference = $1 OR b.visitor_email = $2)
            AND (n.event_key = 'new_booking:' || b.id::text
              OR n.event_key = 'new_lead:' || b.lead_id::text)`,
        [reference, visitorEmail],
      )
      .catch(() => {});
    await db
      .query(
        `DELETE FROM email_logs
          WHERE booking_id IN (
            SELECT id FROM bookings WHERE public_reference = $1 OR visitor_email = $2
          )`,
        [reference, visitorEmail],
      )
      .catch(() => {});
    if (reference) {
      await db
        .query('DELETE FROM activity_events WHERE booking_id IN (SELECT id FROM bookings WHERE public_reference = $1)', [
          reference,
        ])
        .catch(() => {});
      await db.query('DELETE FROM bookings WHERE public_reference = $1', [reference]).catch(() => {});
    }
    await db
      .query('DELETE FROM activity_events WHERE booking_id IN (SELECT id FROM bookings WHERE visitor_email = $1)', [
        visitorEmail,
      ])
      .catch(() => {});
    await db.query('DELETE FROM bookings WHERE visitor_email = $1', [visitorEmail]).catch(() => {});
    await db.query('DELETE FROM leads WHERE normalized_email = $1', [visitorEmail]).catch(() => {});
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
