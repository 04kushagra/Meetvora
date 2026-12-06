// Browser e2e for MZ-027 — simulated email records.
// Creates an isolated owner with confirmation, new-lead and cancellation email
// records, then checks the Emails tab banner, newest-first list, recipient /
// subject / template / reference / owner-timezone timestamp rendering, body
// preview and the empty state. Deletes the fixture afterwards.
// Requires: database migrated, API running (npm run dev:api), web running (npm run dev:web).
// Usage: npm run test:emails:ui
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

function emailWhen(iso) {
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
  const email = `emails-ui-${suffix}@example.test`;
  const handle = `emi${suffix}`;
  const password = 'emails-ui-pass-123';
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
       VALUES ($1, crypt($2, gen_salt('bf')), 'Emails UI Owner', $3, $4)
       RETURNING id`,
      [email, password, handle, OWNER_TZ],
    );
    ownerId = owners[0].id;
    await db.query('INSERT INTO cards (user_id) VALUES ($1)', [ownerId]);
    const { rows: types } = await db.query(
      "INSERT INTO meeting_types (owner_id, title, duration_minutes) VALUES ($1, 'Discovery Call', 30) RETURNING id",
      [ownerId],
    );
    const start = new Date(Date.now() - 3 * 60 * 60_000);
    const end = new Date(start.getTime() + 30 * 60_000);
    const reference = `MV-EMAIL${suffix.toUpperCase()}`;
    const { rows: bookings } = await db.query(
      `INSERT INTO bookings
         (owner_id, meeting_type_id, visitor_name, visitor_email, visitor_timezone,
          start_at, end_at, status, public_reference)
       VALUES ($1, $2, 'Nina Mailer', $3, $4, $5, $6, 'cancelled', $7)
       RETURNING id`,
      [ownerId, types[0].id, `nina-${suffix}@example.test`, OWNER_TZ, start, end, reference],
    );
    const bookingId = bookings[0].id;

    const confirmationAt = new Date(Date.now() - 3 * 60 * 60_000);
    const leadAt = new Date(Date.now() - 2 * 60 * 60_000);
    const cancelledAt = new Date(Date.now() - 60 * 60_000);
    const visitorEmail = `nina-${suffix}@example.test`;
    const { rows: inserted } = await db.query(
      `INSERT INTO email_logs
         (owner_id, booking_id, recipient_email, template_key, subject, body_text,
          created_at, event_key)
       VALUES
         ($1, $2, $6, 'booking_confirmation', 'Booking confirmed: Discovery Call',
          'Hi Nina, your booking is confirmed.', $3, $8),
         ($1, $2, $7, 'new_lead', 'New lead: Nina Mailer',
          'Nina Mailer is now a lead.', $4, $9),
         ($1, $2, $6, 'booking_cancelled', 'Booking cancelled: Discovery Call',
          'Nina cancelled Discovery Call.', $5, $10)
       RETURNING id, template_key`,
      [
        ownerId,
        bookingId,
        confirmationAt,
        leadAt,
        cancelledAt,
        visitorEmail,
        email,
        `booking_confirmed:${bookingId}:visitor`,
        `new_lead:ui-${suffix}:owner`,
        `booking_cancelled:${bookingId}:visitor`,
      ],
    );
    check('fixture inserted one email record per template', inserted.length === 3);

    await page.goto(`${WEB}/login`, { waitUntil: 'networkidle' });
    await page.getByTestId('login-email').fill(email);
    await page.getByTestId('login-password').fill(password);
    await page.getByTestId('login-submit').click();
    await page.getByTestId('dashboard-private').waitFor({ state: 'visible' });

    await page.getByTestId('tab-emails').click();
    await page.getByTestId('emails-panel').waitFor({ state: 'visible' });

    check(
      'emails tab clearly labels records as simulated and not delivered',
      (await page.getByTestId('emails-simulated-banner').isVisible()) &&
        (await page.getByTestId('emails-simulated-banner').innerText()).includes(
          'Simulated — not delivered',
        ) &&
        (await page.getByTestId('emails-simulated-banner').innerText()).includes(
          'No SMTP provider is connected',
        ),
      await page.getByTestId('emails-simulated-banner').innerText(),
    );
    check(
      'panel explains these are simulated records and states the owner timezone',
      (await page.getByTestId('emails-panel').innerText()).includes('Simulated records') &&
        (await page.getByTestId('emails-panel').innerText()).includes(`times shown in ${OWNER_TZ}`),
    );

    const rows = page.getByTestId('email-row');
    check(
      'feed lists all email records',
      await waitFor(async () => (await rows.count()) === 3),
      String(await rows.count().catch(() => 0)),
    );
    const templateOrder = await rows.evaluateAll((elements) =>
      elements.map((element) => element.getAttribute('data-template')),
    );
    check(
      'email records are ordered newest first',
      JSON.stringify(templateOrder) ===
        '["booking_cancelled","new_lead","booking_confirmation"]',
      JSON.stringify(templateOrder),
    );

    const cancelledRow = rows.nth(0);
    check(
      'cancellation row shows subject, recipient and template',
      (await cancelledRow.getByTestId('email-subject').innerText()).includes(
        'Booking cancelled: Discovery Call',
      ) &&
        (await cancelledRow.getByTestId('email-recipient').innerText()).includes(
          `nina-${suffix}@example.test`,
        ) &&
        (await cancelledRow.getByTestId('email-template').innerText()).trim() ===
          'Booking cancellation',
      await cancelledRow.innerText(),
    );
    check(
      'cancellation row shows the booking reference and owner-timezone timestamp',
      (await cancelledRow.getByTestId('email-meta').innerText()).includes(reference) &&
        (await cancelledRow.getByTestId('email-created-at').innerText()).trim() ===
          emailWhen(cancelledAt.toISOString()),
      JSON.stringify({
        meta: await cancelledRow.getByTestId('email-meta').innerText(),
        expected: emailWhen(cancelledAt.toISOString()),
      }),
    );
    check(
      'lead row shows the owner recipient and lead template',
      (await rows.nth(1).getByTestId('email-recipient').innerText()).includes(email) &&
        (await rows.nth(1).getByTestId('email-template').innerText()).trim() === 'New lead alert',
    );
    check(
      'confirmation row shows the visitor recipient and confirmation template',
      (await rows.nth(2).getByTestId('email-recipient').innerText()).includes(
        `nina-${suffix}@example.test`,
      ) &&
        (await rows.nth(2).getByTestId('email-template').innerText()).trim() ===
          'Booking confirmation' &&
        (await rows.nth(2).getByTestId('email-created-at').innerText()).trim() ===
          emailWhen(confirmationAt.toISOString()),
    );
    check(
      'every row repeats the simulated-not-delivered badge',
      (await page.getByTestId('email-simulated-badge').count()) === 3 &&
        (await page
          .getByTestId('email-simulated-badge')
          .evaluateAll((elements) =>
            elements.every((element) => element.textContent.includes('Simulated — not delivered')),
          )),
    );

    await cancelledRow.getByText('Preview body').click();
    check(
      'email body can be previewed without claiming delivery',
      (await cancelledRow.getByTestId('email-body').isVisible()) &&
        (await cancelledRow.getByTestId('email-body').innerText()).includes(
          'Nina cancelled Discovery Call.',
        ),
    );

    // Empty the log and prove the empty state remains honest after a reload.
    await db.query('DELETE FROM email_logs WHERE owner_id = $1', [ownerId]);
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByTestId('tab-emails').click();
    check(
      'empty email log shows an honest empty state',
      await waitFor(async () => (await page.getByTestId('emails-empty').isVisible())),
      await page.getByTestId('emails-panel').innerText().catch(() => 'missing'),
    );
    check(
      'empty state explains which simulated emails will appear',
      (await page.getByTestId('emails-empty').innerText()).includes('No simulated emails yet') &&
        (await page.getByTestId('emails-empty').innerText()).includes('new-lead alerts') &&
        (await page.getByTestId('emails-simulated-banner').innerText()).includes(
          'Simulated — not delivered',
        ),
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
