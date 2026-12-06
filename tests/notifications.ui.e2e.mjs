// Browser e2e for MZ-026 — owner notification bell and feed.
// Creates an isolated owner with two unread and one read notification, checks
// the bell badge, feed rendering, persistent per-item mark-as-read, owner
// timezone formatting and the empty state. Deletes the fixture afterwards.
// Requires: database migrated, API running (npm run dev:api), web running (npm run dev:web).
// Usage: npm run test:notifications:ui
import { setTimeout as nodeSetTimeout } from 'node:timers';
import { chromium } from 'playwright';
import pg from 'pg';
import { loadEnv } from '../database/lib.mjs';

loadEnv();

const sleep = (ms) => new Promise((r) => nodeSetTimeout(r, ms));
const WEB = process.env.WEB_URL ?? 'http://localhost:5173';
const DATABASE_URL = process.env.DATABASE_URL;
const OWNER_TZ = 'Asia/Tokyo';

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

function notificationWhen(iso) {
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

async function main() {
  if (!DATABASE_URL) throw new Error('DATABASE_URL is required');

  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  const suffix = Date.now().toString(36);
  const email = `notifications-ui-${suffix}@example.test`;
  const handle = `nui${suffix}`;
  const password = 'notifications-ui-pass-123';
  let ownerId = null;

  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    timezoneId: 'America/New_York',
  });
  const page = await context.newPage();
  page.on('pageerror', (err) => console.error(`page error: ${err.message}`));

  try {
    const { rows: owners } = await db.query(
      `INSERT INTO users (email, password_hash, display_name, handle, timezone)
       VALUES ($1, crypt($2, gen_salt('bf')), 'Notifications UI Owner', $3, $4)
       RETURNING id`,
      [email, password, handle, OWNER_TZ],
    );
    ownerId = owners[0].id;
    await db.query('INSERT INTO cards (user_id) VALUES ($1)', [ownerId]);

    const newBookingAt = new Date(Date.now() - 60 * 60_000);
    const cancelledAt = new Date(Date.now() - 2 * 60 * 60_000);
    const leadAt = new Date(Date.now() - 3 * 60 * 60_000);
    const { rows: inserted } = await db.query(
      `INSERT INTO notifications (owner_id, type, title, body, created_at, read_at, event_key)
       VALUES
         ($1, 'new_lead', 'New lead', 'Nina (nina@example.test) is now a lead.', $2, $2, $5),
         ($1, 'booking_cancelled', 'Booking cancelled', 'Nina cancelled Discovery Call.', $3, NULL, $6),
         ($1, 'new_booking', 'New booking', 'Nina booked Discovery Call.', $4, NULL, $7)
       RETURNING id, type`,
      [
        ownerId,
        leadAt,
        cancelledAt,
        newBookingAt,
        `new_lead:ui-${suffix}`,
        `booking_cancelled:ui-${suffix}`,
        `new_booking:ui-${suffix}`,
      ],
    );
    const bookingNotificationId = inserted.find((row) => row.type === 'new_booking').id;
    const cancelledNotificationId = inserted.find((row) => row.type === 'booking_cancelled').id;

    await page.goto(`${WEB}/login`, { waitUntil: 'networkidle' });
    await page.getByTestId('login-email').fill(email);
    await page.getByTestId('login-password').fill(password);
    await page.getByTestId('login-submit').click();
    await page.getByTestId('dashboard-private').waitFor({ state: 'visible' });

    check(
      'bell shows the unread count from the feed',
      await waitFor(async () => (await page.getByTestId('notifications-badge').innerText()) === '2'),
      JSON.stringify({
        badge: await page.getByTestId('notifications-badge').innerText().catch(() => 'missing'),
        label: await page.getByTestId('notifications-bell').getAttribute('aria-label'),
      }),
    );
    check(
      'bell label announces the unread count',
      (await page.getByTestId('notifications-bell').getAttribute('aria-label')) ===
        'Notifications, 2 unread',
    );

    await page.getByTestId('notifications-bell').click();
    check(
      'bell opens the notifications tab',
      (await page.getByTestId('tab-notifications').getAttribute('aria-selected')) === 'true' &&
        (await page.getByTestId('notifications-panel').isVisible()),
    );

    const rows = page.getByTestId('notification-row');
    check(
      'feed lists every notification newest first',
      await waitFor(async () => (await rows.count()) === 3),
      String(await rows.count().catch(() => 0)),
    );
    const typeOrder = await rows.evaluateAll((elements) =>
      elements.map((element) => element.getAttribute('data-type')),
    );
    check(
      'feed rows are ordered newest first',
      JSON.stringify(typeOrder) === '["new_booking","booking_cancelled","new_lead"]',
      JSON.stringify(typeOrder),
    );
    check(
      'feed rows show titles, bodies and owner-timezone timestamps',
      (await rows.nth(0).innerText()).includes('New booking') &&
        (await rows.nth(0).innerText()).includes('Nina booked Discovery Call.') &&
        (await rows.nth(0).innerText()).includes(notificationWhen(newBookingAt.toISOString())) &&
        (await rows.nth(1).innerText()).includes('Booking cancelled') &&
        (await rows.nth(1).innerText()).includes(notificationWhen(cancelledAt.toISOString())),
      await rows.nth(0).innerText(),
    );
    check(
      'unread notifications are marked and read notifications are not',
      (await page.getByTestId('notification-unread-dot').count()) === 2 &&
        (await rows.nth(0).getAttribute('data-read')) === 'false' &&
        (await rows.nth(1).getAttribute('data-read')) === 'false' &&
        (await rows.nth(2).getAttribute('data-read')) === 'true' &&
        (await page.getByTestId('notification-mark-read').count()) === 2,
    );
    check(
      'read notification exposes a read label',
      (await rows.nth(2).getByTestId('notification-read-label').innerText()).trim() === 'Read',
    );
    check(
      'panel states the owner timezone',
      (await page.getByTestId('notifications-panel').innerText()).includes(`times shown in ${OWNER_TZ}`),
    );

    const bookingRow = page.locator(
      `[data-testid="notification-row"][data-id="${bookingNotificationId}"]`,
    );
    await bookingRow.getByTestId('notification-mark-read').click();
    check(
      'marking a notification read updates the row and bell count',
      await waitFor(
        async () =>
          (await bookingRow.getAttribute('data-read')) === 'true' &&
          (await page.getByTestId('notifications-badge').innerText()) === '1',
      ),
      JSON.stringify({
        read: await bookingRow.getAttribute('data-read').catch(() => '?'),
        badge: await page.getByTestId('notifications-badge').innerText().catch(() => '?'),
      }),
    );
    check(
      'read row swaps the action for a read label',
      (await bookingRow.getByTestId('notification-read-label').isVisible()) &&
        (await bookingRow.getByTestId('notification-mark-read').count()) === 0,
    );

    // A full reload must retain the server-side read state and remaining count.
    await page.reload({ waitUntil: 'networkidle' });
    check(
      'read state and unread count survive a reload',
      await waitFor(
        async () =>
          (await page.getByTestId('notifications-badge').innerText()) === '1' &&
          (await page.getByTestId('notifications-badge').isVisible()),
      ),
      await page.getByTestId('notifications-bell').getAttribute('aria-label'),
    );
    await page.getByTestId('notifications-bell').click();
    await page.getByTestId('notifications-panel').waitFor({ state: 'visible' });
    const reloadedBookingRow = page.locator(
      `[data-testid="notification-row"][data-id="${bookingNotificationId}"]`,
    );
    check(
      'server-persisted read state is shown after reload',
      (await reloadedBookingRow.getAttribute('data-read')) === 'true' &&
        (await page.locator('[data-testid="notification-unread-dot"]').count()) === 1,
    );

    const cancelledRow = page.locator(
      `[data-testid="notification-row"][data-id="${cancelledNotificationId}"]`,
    );
    await cancelledRow.getByTestId('notification-mark-read').click();
    check(
      'marking the last unread notification hides the bell badge',
      await waitFor(
        async () =>
          (await page.getByTestId('notifications-badge').count()) === 0 &&
          (await page.locator('[data-testid="notification-unread-dot"]').count()) === 0,
      ),
      JSON.stringify({
        badges: await page.getByTestId('notifications-badge').count(),
        dots: await page.locator('[data-testid="notification-unread-dot"]').count(),
      }),
    );

    // Empty the feed and prove the empty state is honest after a reload.
    await db.query('DELETE FROM notifications WHERE owner_id = $1', [ownerId]);
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByTestId('notifications-bell').click();
    check(
      'empty feed shows an honest empty state and no bell badge',
      await waitFor(async () => (await page.getByTestId('notifications-empty').isVisible())),
      await page.getByTestId('notifications-panel').innerText().catch(() => 'missing'),
    );
    check(
      'empty state explains which events will appear',
      (await page.getByTestId('notifications-empty').innerText()).includes('No notifications yet') &&
        (await page.getByTestId('notifications-empty').innerText()).includes('leads') &&
        (await page.getByTestId('notifications-badge').count()) === 0,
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
