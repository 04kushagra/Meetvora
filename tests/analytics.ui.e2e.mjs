// Browser e2e for MZ-022 — analytics totals, 7/30-day windows and ratio.
// Creates an isolated owner with controlled events, logs in, verifies the
// dashboard labels/numbers and both windows, then deletes the fixture.
// Requires: database migrated, API running (npm run dev:api), web running (npm run dev:web).
// Usage: npm run test:analytics:ui
import { setTimeout as nodeSetTimeout } from 'node:timers';
import { chromium } from 'playwright';
import pg from 'pg';
import { loadEnv } from '../database/lib.mjs';

loadEnv();

const sleep = (ms) => new Promise((r) => nodeSetTimeout(r, ms));
const WEB = process.env.WEB_URL ?? 'http://localhost:5173';
const DATABASE_URL = process.env.DATABASE_URL;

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

async function insertEvents(db, ownerId, cardId, type, count, age) {
  await db.query(
    `INSERT INTO activity_events (owner_id, card_id, event_type, created_at)
     SELECT $1, $2, $3, now() - $4::interval
       FROM generate_series(1, $5::int)`,
    [ownerId, cardId, type, age, count],
  );
}

async function main() {
  if (!DATABASE_URL) throw new Error('DATABASE_URL is required');

  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  const suffix = Date.now().toString(36);
  const email = `analytics-ui-${suffix}@example.test`;
  const handle = `aui${suffix}`;
  const password = 'analytics-ui-pass-123';
  let ownerId = null;

  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on('pageerror', (err) => console.error(`page error: ${err.message}`));

  const value = async (testId) => (await page.getByTestId(testId).innerText()).trim();
  const statIds = [
    'analytics-card-views',
    'analytics-card-saves',
    'analytics-link-clicks',
    'analytics-bookings',
    'analytics-cancellations',
    'analytics-conversion',
  ];

  try {
    const { rows: owners } = await db.query(
      `INSERT INTO users (email, password_hash, display_name, handle, timezone)
       VALUES ($1, crypt($2, gen_salt('bf')), 'Analytics UI Owner', $3, 'Asia/Tokyo')
       RETURNING id`,
      [email, password, handle],
    );
    ownerId = owners[0].id;
    const { rows: cards } = await db.query(
      'INSERT INTO cards (user_id, headline) VALUES ($1, $2) RETURNING id',
      [ownerId, 'Analytics test card'],
    );
    const cardId = cards[0].id;

    await insertEvents(db, ownerId, cardId, 'card_view', 10, '2 days');
    await insertEvents(db, ownerId, cardId, 'card_save', 3, '2 days');
    await insertEvents(db, ownerId, cardId, 'link_click', 4, '2 days');
    await insertEvents(db, ownerId, cardId, 'booking_created', 2, '2 days');
    await insertEvents(db, ownerId, cardId, 'booking_cancelled', 1, '2 days');
    // Outside 7 days but inside 30.
    await insertEvents(db, ownerId, cardId, 'card_view', 5, '15 days');

    await page.goto(`${WEB}/login`, { waitUntil: 'networkidle' });
    await page.getByTestId('login-email').fill(email);
    await page.getByTestId('login-password').fill(password);
    await page.getByTestId('login-submit').click();
    await page.getByTestId('dashboard-private').waitFor({ state: 'visible' });
    await page.getByTestId('tab-analytics').click();
    await page.getByTestId('analytics-panel').waitFor({ state: 'visible' });

    check(
      'analytics loads the default 7-day totals',
      await waitFor(async () => (await value('analytics-card-views')) === '10'),
      JSON.stringify({
        views: await value('analytics-card-views').catch(() => '?'),
        panel: await page.getByTestId('analytics-panel').innerText().catch(() => '?'),
      }),
    );
    const seven = {
      views: await value('analytics-card-views'),
      saves: await value('analytics-card-saves'),
      clicks: await value('analytics-link-clicks'),
      bookings: await value('analytics-bookings'),
      cancellations: await value('analytics-cancellations'),
      conversion: await value('analytics-conversion'),
    };
    const panelText = await page.getByTestId('analytics-panel').innerText();
    check(
      'event totals and ratio are labelled with real 7-day values',
      seven.saves === '3' &&
        seven.clicks === '4' &&
        seven.bookings === '2' &&
        seven.cancellations === '1' &&
        seven.conversion === '20%',
      JSON.stringify(seven),
    );
    const labelsVisible = [
      'Card views',
      'Contact saves',
      'Link clicks',
      'Bookings',
      'Cancellations',
      'View → booked',
    ].every((label) => panelText.includes(label));
    check('all six metric labels are visible', labelsVisible, panelText);
    const label7 = await value('analytics-window-label');
    check(
      'date window and timezone are labelled',
      label7.includes('Last 7 days') && label7.includes('Asia/Tokyo') && label7.includes('since'),
      label7,
    );
    check(
      '7-day toggle is active',
      (await page.getByTestId('analytics-window-7').getAttribute('aria-pressed')) === 'true' &&
        (await page.getByTestId('analytics-window-30').getAttribute('aria-pressed')) === 'false',
    );
    check(
      'breakdown bars render the event totals',
      (await page.getByTestId('analytics-bar-card-views').innerText()).includes('10') &&
        (await page.getByTestId('analytics-bar-link-clicks').innerText()).includes('4') &&
        (await page.getByTestId('analytics-bar-bookings').innerText()).includes('2'),
    );

    await page.getByTestId('analytics-window-30').click();
    check(
      '30-day toggle refreshes totals and ratio',
      await waitFor(async () => (await value('analytics-card-views')) === '15'),
      JSON.stringify({
        views: await value('analytics-card-views').catch(() => '?'),
        ratio: await value('analytics-conversion').catch(() => '?'),
      }),
    );
    check(
      '30-day events include older views while bookings stay in window',
      (await value('analytics-card-views')) === '15' &&
        (await value('analytics-bookings')) === '2' &&
        (await value('analytics-conversion')) === '13.3%',
      JSON.stringify({
        views: await value('analytics-card-views'),
        bookings: await value('analytics-bookings'),
        conversion: await value('analytics-conversion'),
      }),
    );
    check(
      '30-day toggle and label update',
      (await page.getByTestId('analytics-window-30').getAttribute('aria-pressed')) === 'true' &&
        (await value('analytics-window-label')).includes('Last 30 days'),
    );
    check(
      'no fictional revenue or CRM pipeline metrics are shown',
      !/revenue|pipeline|\bmrr\b|arr\b/i.test(await page.getByTestId('analytics-panel').innerText()),
      await page.getByTestId('analytics-panel').innerText(),
    );

    check(
      'all six metric cards remain visible in both windows',
      (
        await Promise.all(statIds.map((id) => page.getByTestId(id).isVisible()))
      ).every(Boolean),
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
