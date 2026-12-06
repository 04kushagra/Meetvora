// Browser e2e for MZ-020 — owner leads list, search and empty state.
// Requires: database migrated/seeded, API running (npm run dev:api), web running (npm run dev:web).
// Usage: npm run test:leads:ui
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

async function waitFor(fn, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await fn()) return true;
    if (Date.now() > deadline) return false;
    await sleep(150);
  }
}

function dateLabel(iso) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: OWNER_TZ,
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(new Date(iso));
}
function dateTimeLabel(iso) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: OWNER_TZ,
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso));
}

async function login(page, email, password) {
  await page.goto(`${WEB}/login`, { waitUntil: 'networkidle' });
  await page.getByTestId('login-email').fill(email);
  await page.getByTestId('login-password').fill(password);
  await page.getByTestId('login-submit').click();
  await page.getByTestId('dashboard-private').waitFor({ state: 'visible' });
  await page.getByTestId('tab-leads').click();
  await page.getByTestId('leads-panel').waitFor({ state: 'visible' });
}

async function main() {
  if (!EMAIL || !PASSWORD || !DATABASE_URL) throw new Error('env required');

  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  const suffix = Date.now().toString(36);
  const prefix = `ui-leads-${suffix}`;
  const ownerBEmail = `ui-leads-owner-b-${suffix}@example.test`;
  const ownerBHandle = `ulb${suffix}`;
  const ownerBPassword = 'ui-leads-owner-b-pass';
  const alphaEmail = `${prefix}-alpha@example.test`;
  const alphaDisplay = `${prefix}-Alpha@Example.Test`;
  const betaEmail = `${prefix}-beta@example.test`;
  const firstSeen = new Date(Date.now() - 4 * 24 * 60 * 60_000).toISOString();
  const alphaLastSeen = new Date(Date.now() - 3 * 24 * 60 * 60_000).toISOString();
  const betaLastSeen = new Date(Date.now() - 30 * 60_000).toISOString();
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const contextA = await browser.newContext();
  const contextB = await browser.newContext();
  let ownerAId = null;
  let ownerBId = null;

  try {
    const { rows: owners } = await db.query('SELECT id FROM users WHERE email = $1', [EMAIL]);
    ownerAId = owners[0].id;
    await db.query(
      `INSERT INTO leads
         (owner_id, normalized_email, display_email, name, source, first_seen_at, last_seen_at)
       VALUES ($1, $2, $3, 'UI Alice', 'booking', $4, $5),
              ($1, $6, $6, NULL, 'booking', $7, $8)`,
      [
        ownerAId,
        alphaEmail,
        alphaDisplay,
        firstSeen,
        alphaLastSeen,
        betaEmail,
        new Date(Date.now() - 2 * 24 * 60 * 60_000).toISOString(),
        betaLastSeen,
      ],
    );

    const pageA = await contextA.newPage();
    pageA.on('pageerror', (err) => console.error(`page A error: ${err.message}`));
    await login(pageA, EMAIL, PASSWORD);
    const search = pageA.getByTestId('leads-search');
    await search.fill(prefix);
    const loaded = await waitFor(async () => (await pageA.getByTestId('lead-row').count()) === 2);
    check('search filters the owner leads list to the two fixtures', loaded);
    const countText = (await pageA.getByTestId('leads-count').innerText()).trim();
    check(
      'lead count reflects the filtered and total rows',
      /^2 of \d+ leads$/.test(countText),
      countText,
    );

    const rows = pageA.getByTestId('lead-row');
    const alpha = rows.filter({ hasText: alphaDisplay });
    const beta = rows.filter({ hasText: betaEmail });
    check(
      'lead row shows name, email, booking source and first/last seen',
      (await alpha.count()) === 1 &&
        (await alpha.getByTestId('lead-name').innerText()).trim() === 'UI Alice' &&
        (await alpha.getByTestId('lead-email').innerText()).trim() === alphaDisplay &&
        (await alpha.getByTestId('lead-source').innerText()).trim() === 'Booking' &&
        (await alpha.getByTestId('lead-first-seen').innerText()).trim() === dateLabel(firstSeen) &&
        (await alpha.getByTestId('lead-last-seen').innerText()).trim() ===
          dateTimeLabel(alphaLastSeen),
      `${await alpha.innerText().catch(() => 'missing')}`,
    );
    check(
      'missing names fall back to a neutral label',
      (await beta.count()) === 1 &&
        (await beta.getByTestId('lead-name').innerText()).trim() === 'Unnamed contact',
      await beta.innerText().catch(() => 'missing'),
    );
    check(
      'rows are ordered by last seen descending',
      (await rows.nth(0).getByTestId('lead-email').innerText()).trim() === betaEmail,
      await rows.nth(0).innerText(),
    );

    await search.fill('ui alice');
    check(
      'name search is case-insensitive',
      (await waitFor(async () => (await pageA.getByTestId('lead-row').count()) === 1)) &&
        (await pageA.getByTestId('lead-name').innerText()).trim() === 'UI Alice',
    );
    await search.fill('no-such-lead-anywhere');
    check(
      'search with no matches shows the empty state',
      await waitFor(async () => pageA.getByTestId('leads-empty').isVisible()),
    );
    check(
      'no-match empty state explains the search',
      (await pageA.getByTestId('leads-empty').innerText()).includes('No leads match your search'),
      await pageA.getByTestId('leads-empty').innerText(),
    );
    await search.fill('');

    // A fresh owner with no leads sees the real empty state (owner isolation).
    await db.query(
      `INSERT INTO users (email, password_hash, display_name, handle, timezone)
       VALUES ($1, crypt($2, gen_salt('bf')), 'UI Owner B', $3, 'Asia/Tokyo')
       RETURNING id`,
      [ownerBEmail, ownerBPassword, ownerBHandle],
    );
    const { rows: ownersB } = await db.query('SELECT id FROM users WHERE email = $1', [ownerBEmail]);
    ownerBId = ownersB[0].id;
    await db.query('INSERT INTO cards (user_id) VALUES ($1)', [ownerBId]);

    const pageB = await contextB.newPage();
    pageB.on('pageerror', (err) => console.error(`page B error: ${err.message}`));
    await login(pageB, ownerBEmail, ownerBPassword);
    check(
      'owner with no leads sees the empty state',
      await waitFor(async () => pageB.getByTestId('leads-empty').isVisible()),
    );
    check(
      'empty state does not leak owner A leads',
      (await pageB.getByTestId('lead-row').count()) === 0 &&
        (await pageB.getByTestId('leads-empty').innerText()).includes('No leads yet'),
      await pageB.getByTestId('leads-empty').innerText(),
    );
  } finally {
    if (ownerAId) {
      await db
        .query('DELETE FROM leads WHERE owner_id = $1 AND normalized_email LIKE $2', [
          ownerAId,
          `${prefix}%`,
        ])
        .catch(() => {});
    }
    if (ownerBId) {
      await db.query('DELETE FROM users WHERE id = $1', [ownerBId]).catch(() => {});
    }
    await db.end().catch(() => {});
    await contextA.close().catch(() => {});
    await contextB.close().catch(() => {});
    await browser.close().catch(() => {});
  }

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
