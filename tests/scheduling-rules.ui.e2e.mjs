// Browser e2e for MZ-031/MZ-032 — booking rules in the owner dashboard and
// visitor self-service rescheduling from the public card.
// Requires: database migrated/seeded, API running (npm run dev:api), web running (npm run dev:web).
// Usage: npm run test:scheduling:ui
import { setTimeout as nodeSetTimeout } from 'node:timers';
import { chromium } from 'playwright';
import pg from 'pg';
import { loadEnv } from '../database/lib.mjs';

loadEnv();

const sleep = (ms) => new Promise((r) => nodeSetTimeout(r, ms));
const WEB = process.env.WEB_URL ?? 'http://localhost:5173';
const EMAIL = process.env.DEMO_EMAIL;
const PASSWORD = process.env.DEMO_PASSWORD;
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

async function rulesFromPage(page) {
  return page.evaluate(() =>
    fetch('/api/v1/me/booking-rules', { credentials: 'include' }).then(async (r) => ({
      status: r.status,
      body: r.ok ? await r.json() : null,
    })),
  );
}

async function main() {
  if (!EMAIL || !PASSWORD || !DATABASE_URL) {
    throw new Error('DEMO_EMAIL, DEMO_PASSWORD and DATABASE_URL must be set');
  }

  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  const prefix = `ui-rules-${Date.now().toString(36)}`;
  const visitorEmail = `${prefix}@Example.Test`;
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ timezoneId: VISITOR_TZ });
  let page;
  let originalRules = null;
  let reference = null;
  let bookingId = null;

  try {
    const { rows: users } = await db.query(
      'SELECT id, handle FROM users WHERE email = $1',
      [EMAIL],
    );
    if (!users[0]) throw new Error('demo owner is not seeded');
    const ownerId = users[0].id;
    const handle = users[0].handle;
    const date = futureWeekday();

    page = await context.newPage();
    page.on('pageerror', (err) => console.error(`page error: ${err.message}`));

    // --- booking rules panel --------------------------------------------------
    await page.goto(`${WEB}/login`, { waitUntil: 'networkidle' });
    await page.getByTestId('login-email').fill(EMAIL);
    await page.getByTestId('login-password').fill(PASSWORD);
    await page.getByTestId('login-submit').click();
    await page.getByTestId('tab-availability').click();
    await page.getByTestId('booking-rules-panel').waitFor({ state: 'visible' });
    await page.getByTestId('booking-rules-loading').waitFor({ state: 'detached' }).catch(() => {});

    const initial = await rulesFromPage(page);
    check(
      'booking rules panel loads the owner policy',
      initial.status === 200 &&
        typeof initial.body?.bufferBeforeMinutes === 'number' &&
        typeof initial.body?.maxHorizonDays === 'number',
      JSON.stringify(initial),
    );
    originalRules = initial.body;
    check(
      'panel inputs mirror the stored policy',
      Number(await page.getByTestId('booking-rules-bufferBeforeMinutes').inputValue()) ===
        originalRules.bufferBeforeMinutes &&
        Number(await page.getByTestId('booking-rules-maxHorizonDays').inputValue()) ===
          originalRules.maxHorizonDays,
    );

    const wanted = {
      bufferBeforeMinutes: 15,
      bufferAfterMinutes: 20,
      minNoticeMinutes: 60,
      maxHorizonDays: 30,
    };
    for (const [key, value] of Object.entries(wanted)) {
      await page.getByTestId(`booking-rules-${key}`).fill(String(value));
    }
    await page.getByTestId('save-booking-rules').click();
    const saved = await waitFor(async () => {
      const result = await rulesFromPage(page);
      return JSON.stringify(result.body) === JSON.stringify(wanted);
    });
    check('saving rules persists every policy field', saved, JSON.stringify(await rulesFromPage(page)));

    await page.reload({ waitUntil: 'networkidle' });
    await page.getByTestId('tab-availability').click();
    await page.getByTestId('booking-rules-panel').waitFor({ state: 'visible' });
    await page.getByTestId('booking-rules-loading').waitFor({ state: 'detached' }).catch(() => {});
    check(
      'saved rules survive a reload',
      Number(await page.getByTestId('booking-rules-bufferBeforeMinutes').inputValue()) === 15 &&
        Number(await page.getByTestId('booking-rules-bufferAfterMinutes').inputValue()) === 20 &&
        Number(await page.getByTestId('booking-rules-minNoticeMinutes').inputValue()) === 60 &&
        Number(await page.getByTestId('booking-rules-maxHorizonDays').inputValue()) === 30,
    );

    // Reset so the booking/reschedule flow is not constrained by notice.
    const reset = await page.evaluate(() =>
      fetch('/api/v1/me/booking-rules', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          bufferBeforeMinutes: 15,
          bufferAfterMinutes: 15,
          minNoticeMinutes: 0,
          maxHorizonDays: 0,
        }),
      }).then((r) => r.ok),
    );
    check('rules can be reset for the booking flow', reset);

    // --- create a booking through the public card -----------------------------
    await page.goto(`${WEB}/cards/${handle}`, { waitUntil: 'networkidle' });
    await page.getByTestId('booking-panel').waitFor({ state: 'visible' });
    await page.getByTestId('booking-date').fill(date);
    const slotsLoaded = await waitFor(
      async () => (await page.getByTestId('booking-slot').count()) > 0,
    );
    if (!slotsLoaded) throw new Error(`no slots loaded for ${date}`);
    const oldStart = await page.getByTestId('booking-slot').first().getAttribute('data-start');
    await page.getByTestId('booking-slot').first().click();
    await page.getByTestId('booking-form').waitFor({ state: 'visible' });
    await page.getByTestId('booking-name').fill('UI Reschedule Tester');
    await page.getByTestId('booking-email').fill(visitorEmail);
    await page.getByTestId('booking-note').fill('Planning to move this one.');
    await page.getByTestId('booking-submit').click();
    await page.getByTestId('booking-confirm').waitFor({ state: 'visible' });
    reference = (await page.getByTestId('booking-reference').innerText()).trim();
    check('fixture booking created through the UI', /^MV-[A-F0-9]{16}$/.test(reference), reference);

    // --- reschedule from the confirmation panel -------------------------------
    await page.getByTestId('booking-reschedule').click();
    await page.getByTestId('booking-reschedule-panel').waitFor({ state: 'visible' });
    const rescheduleLoaded = await waitFor(
      async () => (await page.getByTestId('booking-reschedule-slot').count()) > 0,
    );
    if (!rescheduleLoaded) throw new Error('no reschedule slots loaded');
    const newStart = await page
      .getByTestId('booking-reschedule-slot')
      .first()
      .getAttribute('data-start');
    check('reschedule excludes the current time', newStart !== oldStart, `${oldStart} vs ${newStart}`);

    await page.getByTestId('booking-reschedule-slot').first().click();
    await page.getByTestId('booking-reschedule-success').waitFor({ state: 'visible' });
    check(
      'reschedule confirms the new time in the panel',
      (await page.getByTestId('booking-reschedule-success').innerText()).includes('Booking moved to'),
    );
    check(
      'confirmation panel shows the rescheduled time',
      (await page.getByTestId('booking-confirm-when').innerText()).includes(
        new Intl.DateTimeFormat('en-US', {
          timeZone: VISITOR_TZ,
          hour: 'numeric',
          minute: '2-digit',
        }).format(new Date(newStart)),
      ),
      await page.getByTestId('booking-confirm-when').innerText(),
    );

    const { rows: stored } = await db.query(
      `SELECT id, start_at, status, reschedule_count, rescheduled_at
         FROM bookings WHERE public_reference = $1`,
      [reference],
    );
    bookingId = stored[0]?.id ?? null;
    check(
      'reschedule persists the new interval',
      stored[0]?.status === 'confirmed' &&
        stored[0]?.start_at.toISOString() === newStart &&
        stored[0]?.reschedule_count === 1 &&
        stored[0]?.rescheduled_at instanceof Date,
      JSON.stringify(stored[0]),
    );

    const eventKey = `booking_rescheduled:${bookingId}:${newStart}`;
    const { rows: sideEffects } = await db.query(
      `SELECT
         (SELECT count(*)::int FROM notifications
           WHERE owner_id = $1 AND type = 'booking_rescheduled'
             AND event_key = $2) AS notifications,
         (SELECT count(*)::int FROM email_logs
           WHERE owner_id = $1 AND template_key = 'booking_rescheduled'
             AND event_key = $3) AS emails,
         (SELECT count(*)::int FROM activity_events
           WHERE booking_id = $4 AND event_type = 'booking_rescheduled') AS events`,
      [ownerId, eventKey, `${eventKey}:visitor`, bookingId],
    );
    check(
      'reschedule records notification, simulated email and activity',
      sideEffects[0].notifications === 1 &&
        sideEffects[0].emails === 1 &&
        sideEffects[0].events === 1,
      JSON.stringify(sideEffects[0]),
    );
  } finally {
    if (bookingId) {
      await db.query('DELETE FROM email_logs WHERE booking_id = $1', [bookingId]).catch(() => {});
      await db
        .query('DELETE FROM notifications WHERE event_key LIKE $1', [`%:${bookingId}:%`])
        .catch(() => {});
      await db
        .query('DELETE FROM notifications WHERE event_key LIKE $1', [`%:${bookingId}`])
        .catch(() => {});
      await db.query('DELETE FROM activity_events WHERE booking_id = $1', [bookingId]).catch(() => {});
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
      .query('DELETE FROM activity_events WHERE booking_id IN (SELECT id FROM bookings WHERE visitor_email LIKE $1)', [
        `${prefix}%`,
      ])
      .catch(() => {});
    await db.query('DELETE FROM bookings WHERE visitor_email LIKE $1', [`${prefix}%`]).catch(() => {});
    await db.query('DELETE FROM leads WHERE normalized_email LIKE $1', [`${prefix}%`]).catch(() => {});
    if (originalRules) {
      await db
        .query(
          `UPDATE users
              SET buffer_before_minutes = $2,
                  buffer_after_minutes = $3,
                  min_notice_minutes = $4,
                  max_horizon_days = $5
            WHERE email = $1`,
          [
            EMAIL,
            originalRules.bufferBeforeMinutes,
            originalRules.bufferAfterMinutes,
            originalRules.minNoticeMinutes,
            originalRules.maxHorizonDays,
          ],
        )
        .catch(() => {});
    }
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
