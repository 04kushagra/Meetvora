// Browser e2e for MZ-015 — public booking form and confirmation (Playwright + Chrome).
// Requires: database migrated/seeded, API running (npm run dev:api), web running (npm run dev:web).
// Usage: npm run test:bookings:ui
import { setTimeout as nodeSetTimeout } from 'node:timers';
import { chromium } from 'playwright';
import pg from 'pg';
import { loadEnv } from '../database/lib.mjs';

loadEnv();

const sleep = (ms) => new Promise((r) => nodeSetTimeout(r, ms));
const WEB = process.env.WEB_URL ?? 'http://localhost:5173';
const EMAIL = process.env.DEMO_EMAIL;
const DATABASE_URL = process.env.DATABASE_URL;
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

async function waitFor(fn, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await fn()) return true;
    if (Date.now() > deadline) return false;
    await sleep(150);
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
function futureWeekday(ahead = 16) {
  let date = addDays(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date()),
    ahead,
  );
  while (weekday(date) === 0 || weekday(date) === 6) date = addDays(date, 1);
  return date;
}
function dateInZone(iso, timeZone) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(new Date(iso));
}
function timeInZone(iso, timeZone) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso));
}
function icsDate(iso) {
  return new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

async function fillBooking(page, handle, date, name, email) {
  await page.goto(`${WEB}/cards/${handle}`, { waitUntil: 'networkidle' });
  await page.getByTestId('booking-panel').waitFor({ state: 'visible' });
  await page.getByTestId('booking-date').fill(date);
  const loaded = await waitFor(async () => (await page.getByTestId('booking-slot').count()) > 0);
  if (!loaded) throw new Error('no slots loaded');
  await page.getByTestId('booking-slot').first().click();
  await page.getByTestId('booking-form').waitFor({ state: 'visible' });
  await page.getByTestId('booking-name').fill(name);
  await page.getByTestId('booking-email').fill(email);
  await page.getByTestId('booking-note').fill('Looking forward to it.');
}

async function main() {
  if (!EMAIL || !DATABASE_URL) throw new Error('DEMO_EMAIL and DATABASE_URL must be set');

  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  const prefix = `ui-booking-${Date.now().toString(36)}`;
  const email = `${prefix}@Example.Test`;
  const normalized = email.toLowerCase();
  const otherEmail = `${prefix}-other@example.test`;
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ timezoneId: VISITOR_TZ });
  let pageA;
  let pageB;
  let reference = null;

  try {
    const { rows: users } = await db.query('SELECT handle FROM users WHERE email = $1', [EMAIL]);
    const handle = users[0].handle;
    const date = futureWeekday();

    pageA = await context.newPage();
    pageA.on('pageerror', (err) => console.error(`page A error: ${err.message}`));
    await fillBooking(pageA, handle, date, 'UI Booking Tester', email);
    const startAt = await pageA.getByTestId('booking-slot').first().getAttribute('data-start');
    const endAt = new Date(new Date(startAt).getTime() + 30 * 60_000).toISOString();
    check(
      'selecting a slot opens the booking form',
      (await pageA.getByTestId('booking-form').isVisible()) &&
        (await pageA.getByTestId('booking-slot').first().getAttribute('aria-pressed')) === 'true',
    );
    check(
      'detected visitor timezone is used',
      (await pageA.getByTestId('booking-timezone').inputValue()) === VISITOR_TZ,
    );

    // A second page holds the same stale slot to exercise the 409 UI path.
    pageB = await context.newPage();
    await fillBooking(pageB, handle, date, 'Second Visitor', otherEmail);

    await pageA.getByTestId('booking-submit').click();
    await pageA.getByTestId('booking-confirm').waitFor({ state: 'visible' });
    reference = (await pageA.getByTestId('booking-reference').innerText()).trim();
    check('booking confirmation shows a public reference', /^MV-[A-F0-9]{16}$/.test(reference), reference);
    check(
      'confirmation shows the visitor-local date/time and state',
      (await pageA.getByTestId('booking-confirm-when').innerText()).includes(
        `${dateInZone(startAt, VISITOR_TZ)} · ${timeInZone(startAt, VISITOR_TZ)}`,
      ) &&
        (await pageA.getByTestId('booking-confirm').innerText()).toLowerCase().includes('confirmed'),
      await pageA.getByTestId('booking-confirm').innerText(),
    );

    const icsHref = await pageA.getByTestId('booking-ics').getAttribute('href');
    const ics = await pageA.evaluate(async (href) => {
      const res = await fetch(href);
      return {
        status: res.status,
        contentType: res.headers.get('content-type') ?? '',
        body: await res.text(),
      };
    }, icsHref);
    check(
      'confirmation downloads a valid calendar invite',
      ics.status === 200 &&
        /text\/calendar/.test(ics.contentType) &&
        ics.body.startsWith('BEGIN:VCALENDAR\r\n') &&
        ics.body.includes(`UID:${reference}@meetvora.app`) &&
        ics.body.includes(`DTSTART:${icsDate(startAt)}`) &&
        ics.body.includes(`DTEND:${icsDate(endAt)}`),
      JSON.stringify({ status: ics.status, type: ics.contentType, start: icsDate(startAt) }),
    );

    const { rows: saved } = await db.query(
      `SELECT visitor_name, visitor_email, visitor_timezone, status
         FROM bookings WHERE public_reference = $1`,
      [reference],
    );
    check(
      'booking is persisted with visitor identity and timezone',
      saved[0] &&
        saved[0].visitor_name === 'UI Booking Tester' &&
        saved[0].visitor_email === normalized &&
        saved[0].visitor_timezone === VISITOR_TZ &&
        saved[0].status === 'confirmed',
      JSON.stringify(saved[0]),
    );

    // Stale second page: server rejects the now-taken slot with a 409.
    await pageB.getByTestId('booking-submit').click();
    const conflict = await waitFor(async () =>
      pageB.getByTestId('booking-slot-error').isVisible(),
    );
    const conflictText = conflict ? await pageB.getByTestId('booking-slot-error').innerText() : '';
    check('stale slot shows a friendly conflict message', conflict && /taken/i.test(conflictText), conflictText);
    check(
      'conflict clears the form and refreshes slots',
      !(await pageB.getByTestId('booking-form').isVisible().catch(() => false)),
    );

    // "Book another time" returns to the picker with the booked slot removed.
    await pageA.getByTestId('booking-another').click();
    await pageA.getByTestId('booking-panel').waitFor({ state: 'visible' });
    await waitFor(async () => (await pageA.getByTestId('booking-slot').count()) > 0);
    const gone = await waitFor(async () => {
      const starts = await pageA.getByTestId('booking-slot').evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute('data-start')),
      );
      return !starts.includes(startAt);
    });
    check('booked slot is removed after booking another', gone);

    const { rows: count } = await db.query(
      'SELECT count(*)::int AS n FROM bookings WHERE visitor_email LIKE $1',
      [`${prefix}%`],
    );
    check('conflicting attempt created no second booking', count[0].n === 1, JSON.stringify(count));
  } finally {
    await db
      .query(
        'DELETE FROM email_logs WHERE booking_id IN (SELECT id FROM bookings WHERE visitor_email LIKE $1)',
        [`${prefix}%`],
      )
      .catch(() => {});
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
        'DELETE FROM activity_events WHERE booking_id IN (SELECT id FROM bookings WHERE visitor_email LIKE $1)',
        [`${prefix}%`],
      )
      .catch(() => {});
    await db.query('DELETE FROM bookings WHERE visitor_email LIKE $1', [`${prefix}%`]).catch(() => {});
    await db.query('DELETE FROM leads WHERE normalized_email LIKE $1', [`${prefix}%`]).catch(() => {});
    await db.end().catch(() => {});
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
