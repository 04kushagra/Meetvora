// Browser e2e for MZ-018 — token-protected cancellation from the public card.
// Requires: database migrated/seeded, API running (npm run dev:api), web running (npm run dev:web).
// Usage: npm run test:cancellation:ui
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
function futureWeekday(ahead = 19) {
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
  await page.getByTestId('booking-note').fill('Planning to cancel this one.');
}

async function main() {
  if (!EMAIL || !DATABASE_URL) throw new Error('DEMO_EMAIL and DATABASE_URL must be set');

  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  const prefix = `ui-cancel-${Date.now().toString(36)}`;
  const email = `${prefix}@Example.Test`;
  const normalized = email.toLowerCase();
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ timezoneId: VISITOR_TZ });
  let page;
  let bookingId = null;
  let reference = null;

  try {
    const { rows: users } = await db.query('SELECT handle FROM users WHERE email = $1', [EMAIL]);
    const handle = users[0].handle;
    const date = futureWeekday();

    page = await context.newPage();
    page.on('pageerror', (err) => console.error(`page error: ${err.message}`));
    await fillBooking(page, handle, date, 'UI Cancel Tester', email);
    const startAt = await page.getByTestId('booking-slot').first().getAttribute('data-start');

    await page.getByTestId('booking-submit').click();
    await page.getByTestId('booking-confirm').waitFor({ state: 'visible' });
    reference = (await page.getByTestId('booking-reference').innerText()).trim();
    const icsHref = await page.getByTestId('booking-ics').getAttribute('href');
    check('booking fixture created through the UI', /^MV-[A-F0-9]{16}$/.test(reference), reference);
    check(
      'confirmation offers calendar download and cancellation',
      Boolean(icsHref) &&
        (await page.getByTestId('booking-ics').isVisible()) &&
        (await page.getByTestId('booking-cancel').isVisible()),
    );

    // The inline confirmation can be dismissed without changing the booking.
    await page.getByTestId('booking-cancel').click();
    await page.getByTestId('booking-cancel-confirm-panel').waitFor({ state: 'visible' });
    check('cancel asks for inline confirmation first', true);
    await page.getByTestId('booking-cancel-dismiss').click();
    check(
      'dismissing cancellation keeps the booking',
      !(await page.getByTestId('booking-cancel-confirm-panel').isVisible()) &&
        (await page.getByTestId('booking-confirm').isVisible()),
    );

    await page.getByTestId('booking-cancel').click();
    await page.getByTestId('booking-cancel-confirm').click();
    await page.getByTestId('booking-cancelled').waitFor({ state: 'visible' });
    check(
      'cancelled panel shows reference and cancelled status',
      (await page.getByTestId('booking-cancelled-reference').innerText()).trim() === reference &&
        (await page.getByTestId('booking-cancelled-status').innerText()).trim() === 'cancelled',
      await page.getByTestId('booking-cancelled').innerText(),
    );
    check(
      'cancelled panel shows the visitor-local date/time',
      (await page.getByTestId('booking-cancelled-when').innerText()).includes(
        `${dateInZone(startAt, VISITOR_TZ)} · ${timeInZone(startAt, VISITOR_TZ)}`,
      ),
      await page.getByTestId('booking-cancelled-when').innerText(),
    );
    check(
      'calendar download disappears after cancellation',
      (await page.getByTestId('booking-ics').count()) === 0,
    );

    const icsAfterCancel = await page.evaluate(async (href) => {
      const res = await fetch(href);
      return res.status;
    }, icsHref);
    check('cancelled booking invite returns 404', icsAfterCancel === 404, String(icsAfterCancel));

    const { rows: saved } = await db.query(
      `SELECT id, status, cancelled_at, visitor_email
         FROM bookings WHERE public_reference = $1`,
      [reference],
    );
    bookingId = saved[0]?.id ?? null;
    check(
      'booking row is cancelled with a timestamp',
      saved[0] &&
        saved[0].status === 'cancelled' &&
        saved[0].cancelled_at instanceof Date &&
        saved[0].visitor_email === normalized,
      JSON.stringify(saved[0]),
    );

    const { rows: counts } = await db.query(
      `SELECT
         (SELECT count(*)::int FROM activity_events
           WHERE booking_id = $1 AND event_type = 'booking_cancelled') AS events,
         (SELECT count(*)::int FROM notifications
           WHERE event_key = $2 AND type = 'booking_cancelled') AS notifications,
         (SELECT count(*)::int FROM email_logs
           WHERE event_key = $3 AND template_key = 'booking_cancelled'
             AND delivery_mode = 'simulated' AND status = 'simulated') AS emails`,
      [
        bookingId,
        `booking_cancelled:${bookingId}`,
        `booking_cancelled:${bookingId}:visitor`,
      ],
    );
    check(
      'cancellation side effects are recorded once',
      counts[0].events === 1 && counts[0].notifications === 1 && counts[0].emails === 1,
      JSON.stringify(counts[0]),
    );

    // "Book another time" returns to the picker and the released slot is back.
    await page.getByTestId('booking-another').click();
    await page.getByTestId('booking-panel').waitFor({ state: 'visible' });
    await waitFor(async () => (await page.getByTestId('booking-slot').count()) > 0);
    const released = await waitFor(async () => {
      const starts = await page.getByTestId('booking-slot').evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute('data-start')),
      );
      return starts.includes(startAt);
    });
    check('cancelled slot is available again in the picker', released);
  } finally {
    if (bookingId) {
      await db
        .query('DELETE FROM email_logs WHERE booking_id = $1', [bookingId])
        .catch(() => {});
      await db
        .query(
          `DELETE FROM notifications n
            USING bookings b
            WHERE (b.id = $1::uuid OR b.public_reference = $2 OR b.visitor_email LIKE $3)
              AND (n.event_key = 'booking_cancelled:' || b.id::text
                OR n.event_key = 'new_booking:' || b.id::text
                OR n.event_key = 'new_lead:' || b.lead_id::text)`,
          [bookingId, reference, `${prefix}%`],
        )
        .catch(() => {});
      await db
        .query('DELETE FROM activity_events WHERE booking_id = $1', [bookingId])
        .catch(() => {});
      await db.query('DELETE FROM bookings WHERE id = $1', [bookingId]).catch(() => {});
    }
    if (reference) {
      await db
        .query(
          'DELETE FROM activity_events WHERE booking_id IN (SELECT id FROM bookings WHERE public_reference = $1)',
          [reference],
        )
        .catch(() => {});
      await db.query('DELETE FROM bookings WHERE public_reference = $1', [reference]).catch(() => {});
    }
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
