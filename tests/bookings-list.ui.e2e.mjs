// Browser e2e for MZ-024 — owner booking list.
// Creates an isolated owner in Asia/Tokyo with upcoming, past and cancelled
// bookings, then verifies the dashboard filters, timezone-aware formatting,
// status distinction and empty state while the browser itself runs in a
// different timezone. Deletes the fixture afterwards.
// Requires: database migrated, API running (npm run dev:api), web running (npm run dev:web).
// Usage: npm run test:bookings:list:ui
import { setTimeout as nodeSetTimeout } from 'node:timers';
import { chromium } from 'playwright';
import pg from 'pg';
import { loadEnv } from '../database/lib.mjs';

loadEnv();

const sleep = (ms) => new Promise((r) => nodeSetTimeout(r, ms));
const WEB = process.env.WEB_URL ?? 'http://localhost:5173';
const DATABASE_URL = process.env.DATABASE_URL;
const OWNER_TZ = 'Asia/Tokyo';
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

async function waitFor(fn, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await fn()) return true;
    if (Date.now() > deadline) return false;
    await sleep(150);
  }
}

function bookingWhen(iso) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: OWNER_TZ,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso));
}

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
     VALUES ($1, $2, $3, $4, 'America/New_York', $5, $6, $7, $8, $9)`,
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

  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  const suffix = Date.now().toString(36);
  const email = `bookings-list-ui-${suffix}@example.test`;
  const handle = `blu${suffix}`;
  const password = 'bookings-list-ui-pass-123';
  let ownerId = null;

  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    timezoneId: 'America/New_York',
  });
  const page = await context.newPage();
  page.on('pageerror', (err) => console.error(`page error: ${err.message}`));
  const value = async (testId) => (await page.getByTestId(testId).innerText()).trim();

  try {
    const { rows: owners } = await db.query(
      `INSERT INTO users (email, password_hash, display_name, handle, timezone)
       VALUES ($1, crypt($2, gen_salt('bf')), 'Bookings UI Owner', $3, $4)
       RETURNING id`,
      [email, password, handle, OWNER_TZ],
    );
    ownerId = owners[0].id;
    await db.query('INSERT INTO cards (user_id) VALUES ($1)', [ownerId]);
    const { rows: types } = await db.query(
      "INSERT INTO meeting_types (owner_id, title, duration_minutes) VALUES ($1, 'Discovery Call', 30) RETURNING id",
      [ownerId],
    );
    const typeId = types[0].id;

    const now = Date.now();
    const upcomingStart = new Date(now + 2 * DAY_MS);
    const pastStart = new Date(now - 2 * DAY_MS);
    const cancelledStart = new Date(now + 3 * DAY_MS);
    const cancelledAt = new Date(now - 2 * 60 * 60_000);
    const upper = suffix.toUpperCase();

    await addBooking(
      db,
      ownerId,
      typeId,
      `BLU-1-${upper}`,
      `uma-${suffix}@example.test`,
      'Uma Upcoming',
      upcomingStart,
    );
    await addBooking(
      db,
      ownerId,
      typeId,
      `BLU-2-${upper}`,
      `pia-${suffix}@example.test`,
      'Pia Past',
      pastStart,
    );
    await addBooking(
      db,
      ownerId,
      typeId,
      `BLU-3-${upper}`,
      `cara-${suffix}@example.test`,
      'Cara Cancelled',
      cancelledStart,
      'cancelled',
      cancelledAt,
    );

    await page.goto(`${WEB}/login`, { waitUntil: 'networkidle' });
    await page.getByTestId('login-email').fill(email);
    await page.getByTestId('login-password').fill(password);
    await page.getByTestId('login-submit').click();
    await page.getByTestId('dashboard-private').waitFor({ state: 'visible' });
    await page.getByTestId('tab-bookings').click();
    await page.getByTestId('bookings-panel').waitFor({ state: 'visible' });

    check(
      'bookings panel loads the default upcoming view',
      await waitFor(async () => (await value('bookings-count-upcoming')) === '1'),
      JSON.stringify({
        upcoming: await value('bookings-count-upcoming').catch(() => '?'),
        rows: await page.getByTestId('booking-row').count(),
      }),
    );
    check(
      'view pills show upcoming, past and cancelled counts',
      (await value('bookings-count-upcoming')) === '1' &&
        (await value('bookings-count-past')) === '1' &&
        (await value('bookings-count-cancelled')) === '1',
      JSON.stringify({
        upcoming: await value('bookings-count-upcoming'),
        past: await value('bookings-count-past'),
        cancelled: await value('bookings-count-cancelled'),
      }),
    );
    check(
      'upcoming is the active view',
      (await page.getByTestId('bookings-view-upcoming').getAttribute('aria-pressed')) === 'true' &&
        (await page.getByTestId('bookings-view-past').getAttribute('aria-pressed')) === 'false' &&
        (await page.getByTestId('bookings-view-cancelled').getAttribute('aria-pressed')) === 'false',
    );
    check(
      'panel states that times use the owner timezone',
      (await page.getByTestId('bookings-panel').innerText()).includes(`times shown in ${OWNER_TZ}`),
    );

    const upcomingRows = page.getByTestId('booking-row');
    check('upcoming view lists only the future booking', (await upcomingRows.count()) === 1);
    check(
      'booking row shows visitor, type, duration and email',
      (await upcomingRows.nth(0).innerText()).includes('Uma Upcoming') &&
        (await upcomingRows.nth(0).innerText()).includes('Discovery Call') &&
        (await upcomingRows.nth(0).innerText()).includes('30 min') &&
        (await upcomingRows.nth(0).innerText()).includes(`uma-${suffix}@example.test`),
      await upcomingRows.nth(0).innerText(),
    );
    check(
      'booking date and time use the owner timezone, not the browser timezone',
      (await value('booking-when')) === bookingWhen(upcomingStart.toISOString()),
      JSON.stringify({ shown: await value('booking-when'), expected: bookingWhen(upcomingStart.toISOString()) }),
    );
    check(
      'upcoming booking is clearly marked confirmed',
      (await value('booking-status')).toLowerCase() === 'confirmed' &&
        (await upcomingRows.nth(0).getAttribute('data-status')) === 'confirmed',
    );

    await page.getByTestId('bookings-view-past').click();
    check(
      'past view loads the past confirmed booking',
      await waitFor(async () =>
        (await page.getByTestId('bookings-panel').innerText()).includes('Pia Past'),
      ),
      await page.getByTestId('bookings-panel').innerText().catch(() => 'missing'),
    );
    check(
      'past view hides upcoming and cancelled rows',
      (await page.getByTestId('booking-row').count()) === 1 &&
        (await page.getByTestId('booking-row').nth(0).getAttribute('data-reference')) ===
          `BLU-2-${upper}` &&
        !(await page.getByTestId('bookings-panel').innerText()).includes('Uma Upcoming') &&
        !(await page.getByTestId('bookings-panel').innerText()).includes('Cara Cancelled'),
      await page.getByTestId('bookings-panel').innerText(),
    );
    check(
      'past meeting time is formatted in the owner timezone',
      (await value('booking-when')) === bookingWhen(pastStart.toISOString()),
      JSON.stringify({ shown: await value('booking-when'), expected: bookingWhen(pastStart.toISOString()) }),
    );

    await page.getByTestId('bookings-view-cancelled').click();
    check(
      'cancelled view loads the cancelled booking',
      await waitFor(async () =>
        (await page.getByTestId('bookings-panel').innerText()).includes('Cara Cancelled'),
      ),
      await page.getByTestId('bookings-panel').innerText().catch(() => 'missing'),
    );
    const cancelledRow = page.getByTestId('booking-row');
    check(
      'cancelled booking is clearly distinguished as cancelled',
      (await cancelledRow.count()) === 1 &&
        (await cancelledRow.nth(0).getAttribute('data-status')) === 'cancelled' &&
        (await value('booking-status')).toLowerCase() === 'cancelled' &&
        (await cancelledRow.nth(0).innerText()).includes('Uma Upcoming') === false,
      await cancelledRow.nth(0).innerText(),
    );
    check(
      'cancellation timestamp is shown in the owner timezone',
      (await value('booking-cancelled-at')).includes(bookingWhen(cancelledAt.toISOString())) &&
        (await value('booking-cancelled-at')).toLowerCase().includes('cancelled'),
      await value('booking-cancelled-at'),
    );

    // Remove all fixtures and prove the empty states are honest per view.
    await db.query('DELETE FROM activity_events WHERE owner_id = $1', [ownerId]);
    await db.query('DELETE FROM bookings WHERE owner_id = $1', [ownerId]);
    await page.getByTestId('bookings-view-past').click();
    check(
      'empty past view explains there are no past meetings',
      await waitFor(async () => (await page.getByTestId('bookings-empty').isVisible().catch(() => false))),
      await page.getByTestId('bookings-panel').innerText().catch(() => 'missing'),
    );
    check(
      'empty state message is specific to the past view',
      (await page.getByTestId('bookings-empty').innerText()).includes('No past meetings yet.'),
      await page.getByTestId('bookings-empty').innerText(),
    );
    check(
      'counts refresh to zero when the owner has no bookings',
      (await value('bookings-count-upcoming')) === '0' &&
        (await value('bookings-count-past')) === '0' &&
        (await value('bookings-count-cancelled')) === '0',
      JSON.stringify({
        upcoming: await value('bookings-count-upcoming'),
        past: await value('bookings-count-past'),
        cancelled: await value('bookings-count-cancelled'),
      }),
    );

    await page.getByTestId('bookings-view-upcoming').click();
    check(
      'empty upcoming view invites the owner to share their card',
      await waitFor(async () =>
        (await page.getByTestId('bookings-empty').innerText()).includes('No upcoming meetings.'),
      ),
      await page.getByTestId('bookings-empty').innerText().catch(() => 'missing'),
    );
  } finally {
    if (ownerId) await db.query('DELETE FROM users WHERE id = $1', [ownerId]).catch(() => {});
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
