// Browser e2e for MZ-023 — dashboard navigation and overview.
// Creates an isolated owner with bookings/leads/events, verifies the full tab
// set, default overview, metrics, next bookings, keyboard navigation,
// responsive tab access and placeholders, then deletes the fixture.
// Requires: database migrated, API running (npm run dev:api), web running (npm run dev:web).
// Usage: npm run test:overview:ui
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
const TAB_KEYS = [
  ['overview', 'Overview'],
  ['my-card', 'My Card'],
  ['availability', 'Availability'],
  ['meeting-types', 'Meeting Types'],
  ['bookings', 'Bookings'],
  ['leads', 'Leads'],
  ['analytics', 'Analytics'],
  ['notifications', 'Notifications'],
  ['emails', 'Emails'],
];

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

function timeLabel(iso) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: OWNER_TZ,
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso));
}

async function addBooking(db, ownerId, typeId, reference, name, startAt, status = 'confirmed') {
  await db.query(
    `INSERT INTO bookings
       (owner_id, meeting_type_id, visitor_name, visitor_email, visitor_timezone,
        start_at, end_at, status, public_reference, cancelled_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      ownerId,
      typeId,
      name,
      `${reference.toLowerCase()}@example.test`,
      OWNER_TZ,
      startAt,
      new Date(startAt.getTime() + 30 * 60_000),
      status,
      reference,
      status === 'cancelled' ? new Date() : null,
    ],
  );
}

async function main() {
  if (!DATABASE_URL) throw new Error('DATABASE_URL is required');

  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  const suffix = Date.now().toString(36);
  const email = `overview-ui-${suffix}@example.test`;
  const handle = `ou${suffix}`;
  const password = 'overview-ui-pass-123';
  let ownerId = null;

  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  page.on('pageerror', (err) => console.error(`page error: ${err.message}`));
  const value = async (testId) => (await page.getByTestId(testId).innerText()).trim();

  try {
    const { rows: owners } = await db.query(
      `INSERT INTO users (email, password_hash, display_name, handle, timezone)
       VALUES ($1, crypt($2, gen_salt('bf')), 'Overview UI Owner', $3, $4)
       RETURNING id`,
      [email, password, handle, OWNER_TZ],
    );
    ownerId = owners[0].id;
    const { rows: cards } = await db.query(
      'INSERT INTO cards (user_id) VALUES ($1) RETURNING id',
      [ownerId],
    );
    const cardId = cards[0].id;
    const { rows: types } = await db.query(
      "INSERT INTO meeting_types (owner_id, title, duration_minutes) VALUES ($1, 'Overview Call', 30) RETURNING id",
      [ownerId],
    );
    const typeId = types[0].id;

    const now = Date.now();
    const firstStart = new Date(now + 2 * DAY_MS);
    const secondStart = new Date(now + 3 * DAY_MS);
    await addBooking(db, ownerId, typeId, `OVU-1-${suffix.toUpperCase()}`, 'Olive First', firstStart);
    await addBooking(db, ownerId, typeId, `OVU-2-${suffix.toUpperCase()}`, 'Olive Second', secondStart);
    await addBooking(db, ownerId, typeId, `OVU-3-${suffix.toUpperCase()}`, 'Olive Past', new Date(now - DAY_MS));
    await addBooking(
      db,
      ownerId,
      typeId,
      `OVU-4-${suffix.toUpperCase()}`,
      'Olive Cancelled',
      new Date(now + 4 * DAY_MS),
      'cancelled',
    );
    await db.query(
      `INSERT INTO leads (owner_id, normalized_email, display_email, name)
       VALUES ($1, $2, $2, 'Overview Lead One'), ($1, $3, $3, 'Overview Lead Two')`,
      [ownerId, `ovu-lead1-${suffix}@example.test`, `ovu-lead2-${suffix}@example.test`],
    );
    await db.query(
      `INSERT INTO activity_events (owner_id, card_id, event_type, created_at)
       VALUES ($1, $2, 'card_view', now() - interval '1 day'),
              ($1, $2, 'card_view', now() - interval '2 days'),
              ($1, $2, 'card_view', now() - interval '3 days'),
              ($1, $2, 'card_view', now() - interval '12 days')`,
      [ownerId, cardId],
    );

    await page.goto(`${WEB}/login`, { waitUntil: 'networkidle' });
    await page.getByTestId('login-email').fill(email);
    await page.getByTestId('login-password').fill(password);
    await page.getByTestId('login-submit').click();
    await page.getByTestId('dashboard-private').waitFor({ state: 'visible' });
    await page.getByTestId('overview-panel').waitFor({ state: 'visible' });

    check(
      'login opens the overview tab by default',
      (await page.getByTestId('tab-overview').getAttribute('aria-selected')) === 'true' &&
        (await page.getByTestId('panel-overview').isVisible()),
    );
    const tablist = page.getByRole('tablist', { name: 'Dashboard sections' });
    check('dashboard exposes an accessible tablist', await tablist.isVisible());
    const labels = [];
    for (const [key, label] of TAB_KEYS) {
      const tab = page.getByTestId(`tab-${key}`);
      labels.push((await tab.innerText()).trim());
      check(`navigation exposes ${label}`, await tab.isVisible());
    }
    check(
      'navigation labels match the MVP capability set',
      JSON.stringify(labels) === JSON.stringify(TAB_KEYS.map(([, label]) => label)),
      JSON.stringify(labels),
    );
    check(
      'only the active tab is in the tab order',
      (await page.getByTestId('tab-overview').getAttribute('tabindex')) === '0' &&
        (await page.getByTestId('tab-my-card').getAttribute('tabindex')) === '-1',
    );

    check(
      'overview metrics show upcoming bookings, leads and 7-day views',
      await waitFor(async () => (await value('overview-metric-upcoming')) === '2'),
      JSON.stringify({
        upcoming: await value('overview-metric-upcoming').catch(() => '?'),
        leads: await value('overview-metric-leads').catch(() => '?'),
        views: await value('overview-metric-views').catch(() => '?'),
      }),
    );
    check(
      'metric values count only the expected fixtures',
      (await value('overview-metric-upcoming')) === '2' &&
        (await value('overview-metric-leads')) === '2' &&
        (await value('overview-metric-views')) === '3',
      JSON.stringify({
        upcoming: await value('overview-metric-upcoming'),
        leads: await value('overview-metric-leads'),
        views: await value('overview-metric-views'),
      }),
    );
    check(
      'welcome header names the owner and timezone',
      (await page.getByTestId('overview-panel').innerText()).includes('Welcome back, Overview UI Owner') &&
        (await page.getByTestId('overview-panel').innerText()).includes(OWNER_TZ),
    );

    const rows = page.getByTestId('overview-next-booking');
    check(
      'next confirmed bookings are listed in start order',
      (await rows.count()) === 2 &&
        (await rows.nth(0).innerText()).includes('Olive First') &&
        (await rows.nth(1).innerText()).includes('Olive Second'),
      await rows.allInnerTexts().catch(() => 'missing'),
    );
    check(
      'next booking row shows meeting, visitor email and owner-local time',
      (await rows.nth(0).innerText()).includes('Overview Call') &&
        (await rows.nth(0).innerText()).includes(`ovu-1-${suffix}@example.test`) &&
        (await rows.nth(0).innerText()).includes(timeLabel(firstStart.toISOString())),
      await rows.nth(0).innerText(),
    );
    check(
      'past and cancelled bookings are omitted',
      !(await page.getByTestId('overview-panel').innerText()).includes('Olive Past') &&
        !(await page.getByTestId('overview-panel').innerText()).includes('Olive Cancelled'),
    );

    // Keyboard tab navigation (WAI-ARIA pattern).
    await page.getByTestId('tab-overview').focus();
    await page.keyboard.press('ArrowRight');
    check(
      'ArrowRight selects and focuses the next tab',
      (await page.getByTestId('tab-my-card').getAttribute('aria-selected')) === 'true' &&
        (await page.evaluate(() => globalThis.document.activeElement?.id)) === 'tab-my-card',
      await page.evaluate(() => globalThis.document.activeElement?.id),
    );
    await page.keyboard.press('End');
    check(
      'End selects the last tab',
      (await page.getByTestId('tab-emails').getAttribute('aria-selected')) === 'true' &&
        (await page.getByTestId('panel-emails').isVisible()),
    );
    check(
      'emails panel is clearly simulated and honest when empty',
      (await page.getByTestId('emails-simulated-banner').innerText()).includes(
        'Simulated — not delivered',
      ) &&
        (await waitFor(async () => await page.getByTestId('emails-empty').isVisible())),
      await page.getByTestId('emails-panel').innerText(),
    );
    await page.keyboard.press('Home');
    check(
      'Home returns to the first tab',
      (await page.getByTestId('tab-overview').getAttribute('aria-selected')) === 'true' &&
        (await page.getByTestId('panel-overview').isVisible()),
    );

    // Capability panels remain reachable.
    for (const [key, panelTestId] of [
      ['meeting-types', 'meeting-types-panel'],
      ['notifications', 'notifications-panel'],
    ]) {
      await page.getByTestId(`tab-${key}`).click();
      check(
        `${key} tab renders its panel`,
        (await page.getByTestId(`tab-${key}`).getAttribute('aria-selected')) === 'true' &&
          (await page.getByTestId(panelTestId).isVisible()),
      );
    }
    check(
      'notifications tab shows an honest empty feed',
      await waitFor(async () =>
        (await page.getByTestId('notifications-panel').innerText()).includes('No notifications yet'),
      ),
      await page.getByTestId('notifications-panel').innerText(),
    );
    await page.getByTestId('tab-notifications').focus();
    await page.keyboard.press('ArrowLeft');
    check(
      'ArrowLeft wraps to the previous tab',
      (await page.getByTestId('tab-analytics').getAttribute('aria-selected')) === 'true',
    );

    // Quick action on overview routes to the existing bookings tab.
    await page.getByTestId('tab-overview').click();
    await page.getByTestId('overview-panel').getByRole('button', { name: 'All bookings' }).click();
    check(
      'overview quick action opens the bookings tab',
      (await page.getByTestId('tab-bookings').getAttribute('aria-selected')) === 'true' &&
        (await page.getByTestId('panel-bookings').isVisible()),
    );

    // Responsive navigation remains usable at mobile width.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId('tab-overview').click();
    await page.getByTestId('overview-panel').waitFor({ state: 'visible' });
    check(
      'overview remains visible at mobile width',
      await page.getByTestId('overview-panel').isVisible(),
    );
    await page.getByTestId('tab-emails').scrollIntoViewIfNeeded();
    check('off-screen tabs can be scrolled into view on mobile', await page.getByTestId('tab-emails').isVisible());
    await page.getByTestId('tab-emails').click();
    check(
      'mobile tab selection still works',
      (await page.getByTestId('panel-emails').isVisible()) &&
        (await page.getByTestId('tab-emails').getAttribute('aria-selected')) === 'true',
    );
    const overflow = await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth,
    );
    check('dashboard has no page-level horizontal overflow', overflow <= 1, `${overflow}px`);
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
