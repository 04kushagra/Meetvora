// End-to-end critical path for MZ-029: public card link → booking → .ics →
// owner dashboard. Creates an isolated owner, books as a visitor through the
// real public UI, downloads the calendar invite and confirms the booking in
// the owner's dashboard. Also checks the persisted lead/notification/email
// side effects, then removes all fixtures.
// Requires: database migrated, API running (npm run dev:api), web running (npm run dev:web).
// Usage: npm run test:critical:ui
import { setTimeout as nodeSetTimeout } from 'node:timers';
import { chromium } from 'playwright';
import pg from 'pg';
import { loadEnv } from '../database/lib.mjs';

loadEnv();

const sleep = (ms) => new Promise((r) => nodeSetTimeout(r, ms));
const WEB = process.env.WEB_URL ?? 'http://localhost:5173';
const DATABASE_URL = process.env.DATABASE_URL;
const OWNER_TZ = 'Asia/Kolkata';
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

function todayInZone(timeZone) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function icsDate(iso) {
  return new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

function bookingWhen(iso, timeZone) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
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
  const ownerEmail = `critical-${suffix}@example.test`;
  const ownerHandle = `crt${suffix}`;
  const ownerPassword = 'critical-path-pass-123';
  const visitorName = 'Nadia Visitor';
  const visitorEmail = `critical-guest-${suffix}@Example.Test`;
  const visitorEmailNormalized = visitorEmail.toLowerCase();
  let ownerId = null;

  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({
    timezoneId: VISITOR_TZ,
    viewport: { width: 1280, height: 900 },
  });
  const visitorPage = await context.newPage();
  visitorPage.on('pageerror', (err) => console.error(`visitor page error: ${err.message}`));

  try {
    const { rows: owners } = await db.query(
      `INSERT INTO users (email, password_hash, display_name, handle, timezone)
       VALUES ($1, crypt($2, gen_salt('bf')), 'Critical Path Owner', $3, $4)
       RETURNING id`,
      [ownerEmail, ownerPassword, ownerHandle, OWNER_TZ],
    );
    ownerId = owners[0].id;
    const { rows: cards } = await db.query(
      `INSERT INTO cards (user_id, headline, company, bio, is_published)
       VALUES ($1, 'Book a critical path demo', 'Meetvora QA', 'Testing the full journey.', TRUE)
       RETURNING id`,
      [ownerId],
    );
    const cardId = cards[0].id;
    await db.query(
      `INSERT INTO card_links (card_id, label, url, position)
       VALUES ($1, 'Project site', 'https://example.test/critical-path', 0)`,
      [cardId],
    );
    for (let weekday = 0; weekday <= 6; weekday++) {
      await db.query(
        `INSERT INTO availability_rules (owner_id, weekday, start_local, end_local, is_active)
         VALUES ($1, $2, '09:00', '17:00', TRUE)`,
        [ownerId, weekday],
      );
    }
    const { rows: types } = await db.query(
      `INSERT INTO meeting_types (owner_id, title, duration_minutes, is_active)
       VALUES ($1, 'Intro Call', 30, TRUE)
       RETURNING id`,
      [ownerId],
    );
    const typeId = types[0].id;

    // 1. Public link → card renders with its links and booking panel.
    await visitorPage.goto(`${WEB}/cards/${ownerHandle}`, { waitUntil: 'networkidle' });
    await visitorPage.getByTestId('public-card').waitFor({ state: 'visible' });
    check(
      'public link renders the owner card and its public link',
      (await visitorPage.getByTestId('public-link').count()) >= 1 &&
        (await visitorPage.getByTestId('public-card').innerText()).includes('Critical Path Owner'),
    );

    // 2. Pick a future date in the visitor's timezone and book the first slot.
    const date = addDays(todayInZone(VISITOR_TZ), 21);
    await visitorPage.getByTestId('booking-panel').waitFor({ state: 'visible' });
    await visitorPage.getByTestId('booking-date').fill(date);
    const slotsLoaded = await waitFor(
      async () => (await visitorPage.getByTestId('booking-slot').count()) > 0,
    );
    check('public booking shows slots for the chosen visitor date', slotsLoaded);
    const firstSlot = visitorPage.getByTestId('booking-slot').first();
    const startAt = await firstSlot.getAttribute('data-start');
    await firstSlot.click();
    await visitorPage.getByTestId('booking-form').waitFor({ state: 'visible' });
    check(
      'selecting a slot opens the visitor form',
      (await firstSlot.getAttribute('aria-pressed')) === 'true' &&
        (await visitorPage.getByTestId('booking-timezone').inputValue()) === VISITOR_TZ,
    );

    await visitorPage.getByTestId('booking-name').fill(visitorName);
    await visitorPage.getByTestId('booking-email').fill(visitorEmail);
    await visitorPage.getByTestId('booking-note').fill('Critical path smoke note.');
    await visitorPage.getByTestId('booking-submit').click();
    await visitorPage.getByTestId('booking-confirm').waitFor({ state: 'visible' });
    const reference = (await visitorPage.getByTestId('booking-reference').innerText()).trim();
    check(
      'visitor receives a confirmed booking reference',
      /^MV-[A-F0-9]{16}$/.test(reference) &&
        (await visitorPage.getByTestId('booking-confirm').innerText()).toLowerCase().includes('confirmed'),
      reference,
    );

    // 3. .ics download carries the real meeting window and both parties.
    const icsHref = await visitorPage.getByTestId('booking-ics').getAttribute('href');
    const ics = await visitorPage.evaluate(async (href) => {
      const res = await fetch(href);
      return {
        status: res.status,
        contentType: res.headers.get('content-type') ?? '',
        filename: res.headers.get('content-disposition') ?? '',
        body: await res.text(),
      };
    }, icsHref);
    const endAt = new Date(new Date(startAt).getTime() + 30 * 60_000).toISOString();
    const unfoldedIcs = ics.body.replace(/\r\n[ \t]/g, '');
    check(
      'calendar invite downloads as a confirmed meeting',
      ics.status === 200 &&
        /text\/calendar/.test(ics.contentType) &&
        ics.filename.includes(`meetvora-${reference}.ics`) &&
        ics.body.startsWith('BEGIN:VCALENDAR\r\n') &&
        unfoldedIcs.includes(`UID:${reference}@meetvora.app`) &&
        unfoldedIcs.includes(`DTSTART:${icsDate(startAt)}`) &&
        unfoldedIcs.includes(`DTEND:${icsDate(endAt)}`) &&
        unfoldedIcs.includes('SUMMARY:Intro Call') &&
        unfoldedIcs.includes('STATUS:CONFIRMED') &&
        unfoldedIcs.includes(`mailto:${visitorEmailNormalized}`),
      JSON.stringify({
        status: ics.status,
        type: ics.contentType,
        filename: ics.filename,
        body: ics.body.slice(0, 600),
      }),
    );

    // 4. Booking side effects are visible to the owner.
    const { rows: stored } = await db.query(
      `SELECT b.status, b.lead_id, l.normalized_email, l.name
         FROM bookings b JOIN leads l ON l.id = b.lead_id
        WHERE b.public_reference = $1`,
      [reference],
    );
    check(
      'booking persists as confirmed and links its normalized lead',
      stored[0]?.status === 'confirmed' &&
        stored[0]?.normalized_email === visitorEmailNormalized &&
        stored[0]?.name === visitorName,
      JSON.stringify(stored[0]),
    );
    const { rows: sideEffects } = await db.query(
      `SELECT
         (SELECT count(*)::int FROM notifications WHERE owner_id = $1) AS notifications,
         (SELECT count(*)::int FROM email_logs WHERE owner_id = $1) AS emails,
         (SELECT count(*)::int FROM email_logs WHERE owner_id = $1 AND status = 'simulated') AS simulated,
         (SELECT count(*)::int FROM activity_events
           WHERE owner_id = $1 AND event_type = 'booking_created') AS booking_events`,
      [ownerId],
    );
    check(
      'booking creates owner notifications, simulated emails and analytics',
      sideEffects[0].notifications === 2 &&
        sideEffects[0].emails === 2 &&
        sideEffects[0].simulated === 2 &&
        sideEffects[0].booking_events === 1,
      JSON.stringify(sideEffects[0]),
    );

    // 5. Owner dashboard → Bookings shows the visitor's new meeting.
    const ownerPage = await context.newPage();
    ownerPage.on('pageerror', (err) => console.error(`owner page error: ${err.message}`));
    await ownerPage.goto(`${WEB}/login`, { waitUntil: 'networkidle' });
    await ownerPage.getByTestId('login-email').fill(ownerEmail);
    await ownerPage.getByTestId('login-password').fill(ownerPassword);
    await ownerPage.getByTestId('login-submit').click();
    await ownerPage.getByTestId('dashboard-private').waitFor({ state: 'visible' });
    await ownerPage.getByTestId('tab-bookings').click();
    await ownerPage.getByTestId('bookings-panel').waitFor({ state: 'visible' });
    const rowLoaded = await waitFor(
      async () => (await ownerPage.getByTestId('booking-row').count()) === 1,
    );
    check('owner dashboard lists the visitor booking', rowLoaded);
    const row = ownerPage.getByTestId('booking-row').first();
    check(
      'owner booking row matches the reference, visitor and meeting type',
      (await row.getAttribute('data-reference')) === reference &&
        (await row.getAttribute('data-status')) === 'confirmed' &&
        (await row.getByTestId('booking-visitor').innerText()) === visitorName &&
        (await row.getByTestId('booking-type').innerText()).includes('Intro Call') &&
        (await row.getByTestId('booking-type').innerText()).includes('30 min') &&
        (await row.getByTestId('booking-type').innerText()).includes(visitorEmailNormalized),
      await row.innerText(),
    );
    check(
      'owner sees the meeting in the owner timezone',
      (await row.getByTestId('booking-when').innerText()) === bookingWhen(startAt, OWNER_TZ) &&
        (await row.getByTestId('booking-status').innerText()).toLowerCase() === 'confirmed',
      JSON.stringify({
        shown: await row.getByTestId('booking-when').innerText(),
        expected: bookingWhen(startAt, OWNER_TZ),
      }),
    );

    const { rows: afterDashboard } = await db.query(
      `SELECT status FROM bookings WHERE public_reference = $1`,
      [reference],
    );
    check(
      'dashboard visit leaves the booking and meeting type intact',
      afterDashboard[0]?.status === 'confirmed' &&
        (await db.query('SELECT 1 FROM meeting_types WHERE id = $1', [typeId])).rowCount === 1,
    );
    await ownerPage.close();

    // 6. UAT 14: the same public card and booking form work at mobile width.
    const mobilePage = await context.newPage();
    mobilePage.on('pageerror', (err) => console.error(`mobile page error: ${err.message}`));
    await mobilePage.setViewportSize({ width: 390, height: 844 });
    await mobilePage.goto(`${WEB}/cards/${ownerHandle}`, { waitUntil: 'networkidle' });
    await mobilePage.getByTestId('booking-panel').waitFor({ state: 'visible' });
    const mobileOverflow = await mobilePage.evaluate(
      () =>
        globalThis.document.documentElement.scrollWidth -
        globalThis.document.documentElement.clientWidth,
    );
    check(
      'mobile public card and booking panel fit 390px',
      mobileOverflow <= 1,
      `overflow ${mobileOverflow}px`,
    );

    await mobilePage.getByTestId('booking-date').fill(date);
    await waitFor(async () => (await mobilePage.getByTestId('booking-slot').count()) > 0);
    await mobilePage.getByTestId('booking-slot').first().click();
    await mobilePage.getByTestId('booking-form').waitFor({ state: 'visible' });
    const mobileFormOverflow = await mobilePage.evaluate(
      () =>
        globalThis.document.documentElement.scrollWidth -
        globalThis.document.documentElement.clientWidth,
    );
    check(
      'mobile booking form is visible and usable without horizontal overflow',
      mobileFormOverflow <= 1 &&
        (await mobilePage.getByTestId('booking-name').isVisible()) &&
        (await mobilePage.getByTestId('booking-email').isVisible()) &&
        (await mobilePage.getByTestId('booking-submit').isVisible()),
      `overflow ${mobileFormOverflow}px`,
    );
    await mobilePage.getByTestId('booking-name').fill('Mobile Visitor');
    await mobilePage.getByTestId('booking-email').fill(`mobile-${suffix}@example.test`);
    await mobilePage.getByTestId('booking-submit').click();
    await mobilePage.getByTestId('booking-confirm').waitFor({ state: 'visible' });
    const mobileReference = (await mobilePage.getByTestId('booking-reference').innerText()).trim();
    check(
      'mobile booking completes with a confirmation',
      /^MV-[A-F0-9]{16}$/.test(mobileReference) &&
        (await mobilePage.getByTestId('booking-confirm').isVisible()),
      mobileReference,
    );
    await mobilePage.close();
  } finally {
    if (ownerId) {
      await db.query('DELETE FROM email_logs WHERE owner_id = $1', [ownerId]).catch(() => {});
      await db.query('DELETE FROM notifications WHERE owner_id = $1', [ownerId]).catch(() => {});
      await db.query('DELETE FROM activity_events WHERE owner_id = $1', [ownerId]).catch(() => {});
      await db.query('DELETE FROM bookings WHERE owner_id = $1', [ownerId]).catch(() => {});
      await db.query('DELETE FROM leads WHERE owner_id = $1', [ownerId]).catch(() => {});
      await db.query('DELETE FROM users WHERE id = $1', [ownerId]).catch(() => {});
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
