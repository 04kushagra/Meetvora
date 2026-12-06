// Browser e2e for MZ-025 — loading, empty and recoverable error states.
// Creates an isolated owner with an empty dashboard, forces each major screen's
// API to fail through Playwright route interception, and proves the UI shows a
// human-readable error with a retry that recovers to the honest empty state.
// Also covers the session check failure and the public card load failure.
// Requires: database migrated, API running (npm run dev:api), web running (npm run dev:web).
// Usage: npm run test:ui-states
import { setTimeout as nodeSetTimeout } from 'node:timers';
import { chromium } from 'playwright';
import pg from 'pg';
import { loadEnv } from '../database/lib.mjs';

loadEnv();

const sleep = (ms) => new Promise((r) => nodeSetTimeout(r, ms));
const WEB = process.env.WEB_URL ?? 'http://localhost:5173';
const DATABASE_URL = process.env.DATABASE_URL;
const OWNER_TZ = 'Asia/Kolkata';
const ERROR_MESSAGE = 'Could not load. Please try again.';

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

async function visible(page, testId) {
  return page
    .getByTestId(testId)
    .isVisible()
    .catch(() => false);
}

/**
 * Intercept an endpoint and fail it until the test flips `state.mode` to
 * 'pass'. `passCardThenFailLinks` lets the next request through and then goes
 * back to failing, which mounts the links editor after the card editor
 * recovers.
 */
async function routeControl(page, pattern, { delayMs = 0 } = {}) {
  const state = { mode: 'fail', delayMs };
  const handler = async (route) => {
    if (state.mode === 'pass') {
      await route.continue();
      return;
    }
    if (state.mode === 'passCardThenFailLinks') {
      state.mode = 'fail';
      await route.continue();
      return;
    }
    if (state.delayMs) await sleep(state.delayMs);
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ message: ERROR_MESSAGE }),
    });
  };
  await page.route(pattern, handler);
  return {
    state,
    unroute: () => page.unroute(pattern, handler),
  };
}

async function expectRecoverable(
  page,
  label,
  { tab, pattern, errorId, retryId, ready },
) {
  const control = await routeControl(page, pattern);
  await page.getByTestId(`tab-${tab}`).click();
  const errored = await waitFor(() => visible(page, errorId));
  check(
    `${label} shows a recoverable error`,
    errored,
    await page.getByTestId(`panel-${tab}`).innerText().catch(() => 'panel missing'),
  );
  check(
    `${label} error is human readable`,
    /could not load/i.test(await page.getByTestId(errorId).innerText().catch(() => '')),
  );
  check(`${label} error offers a retry`, await visible(page, retryId));

  control.state.mode = 'pass';
  await page.getByTestId(retryId).click();
  check(`${label} retry recovers to a usable state`, await ready());
  await control.unroute();
}

async function login(page, email, password) {
  await page.goto(`${WEB}/login`, { waitUntil: 'networkidle' });
  await page.getByTestId('login-email').fill(email);
  await page.getByTestId('login-password').fill(password);
  await page.getByTestId('login-submit').click();
  await page.getByTestId('dashboard-private').waitFor({ state: 'visible' });
}

async function main() {
  if (!DATABASE_URL) throw new Error('DATABASE_URL is required');

  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  const suffix = Date.now().toString(36);
  const email = `ui-states-${suffix}@example.test`;
  const handle = `uis${suffix}`;
  const password = 'ui-states-pass-123';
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
       VALUES ($1, crypt($2, gen_salt('bf')), 'UI States Owner', $3, $4)
       RETURNING id`,
      [email, password, handle, OWNER_TZ],
    );
    ownerId = owners[0].id;
    await db.query('INSERT INTO cards (user_id, is_published) VALUES ($1, TRUE)', [ownerId]);
    await db.query(
      "INSERT INTO meeting_types (owner_id, title, duration_minutes) VALUES ($1, 'Discovery Call', 30)",
      [ownerId],
    );
    await db.query(
      "INSERT INTO availability_rules (owner_id, weekday, start_local, end_local) VALUES ($1, 1, '09:00', '17:00')",
      [ownerId],
    );

    // The overview is mounted by the dashboard shell, so fail it before login.
    const overview = await routeControl(page, '**/api/v1/me/overview', { delayMs: 600 });
    await login(page, email, password);

    check('overview shows a loading state while data is pending', await waitFor(() => visible(page, 'overview-loading'), 2000));
    check('overview surfaces a load failure', await waitFor(() => visible(page, 'overview-error')));
    check(
      'overview failure includes the API message and a retry',
      (await page.getByTestId('overview-error').innerText()).includes(ERROR_MESSAGE) &&
        (await visible(page, 'overview-retry')),
    );
    overview.state.mode = 'pass';
    await page.getByTestId('overview-retry').click();
    check(
      'overview retry recovers to the honest empty state',
      await waitFor(() => visible(page, 'overview-empty')),
    );
    await overview.unroute();

    await expectRecoverable(page, 'bookings', {
      tab: 'bookings',
      pattern: '**/api/v1/me/bookings*',
      errorId: 'bookings-error',
      retryId: 'bookings-retry',
      ready: () => waitFor(() => visible(page, 'bookings-empty')),
    });

    await expectRecoverable(page, 'leads', {
      tab: 'leads',
      pattern: '**/api/v1/me/leads*',
      errorId: 'leads-error',
      retryId: 'leads-retry',
      ready: () => waitFor(() => visible(page, 'leads-empty')),
    });

    await expectRecoverable(page, 'analytics', {
      tab: 'analytics',
      pattern: '**/api/v1/me/analytics*',
      errorId: 'analytics-error',
      retryId: 'analytics-retry',
      ready: () =>
        waitFor(
          async () =>
            (await page.getByTestId('analytics-card-views').innerText().catch(() => '…')) === '0',
        ),
    });

    await expectRecoverable(page, 'notifications', {
      tab: 'notifications',
      pattern: '**/api/v1/me/notifications',
      errorId: 'notifications-error',
      retryId: 'notifications-retry',
      ready: () => waitFor(() => visible(page, 'notifications-empty')),
    });

    await expectRecoverable(page, 'emails', {
      tab: 'emails',
      pattern: '**/api/v1/me/emails',
      errorId: 'emails-error',
      retryId: 'emails-retry',
      ready: () => waitFor(() => visible(page, 'emails-empty')),
    });

    // My Card loads the card editor and, once it succeeds, the links editor.
    const card = await routeControl(page, '**/api/v1/me/card');
    await page.getByTestId('tab-my-card').click();
    check('my card surfaces a load failure', await waitFor(() => visible(page, 'card-error')));
    check('my card failure offers a retry', await visible(page, 'card-retry'));
    card.state.mode = 'passCardThenFailLinks';
    await page.getByTestId('card-retry').click();
    check('my card retry restores the editor', await waitFor(() => page.locator('#card-identity').isVisible()));
    check(
      'links surface their own load failure once the card loads',
      await waitFor(() => visible(page, 'links-error')),
    );
    check('links failure offers a retry', await visible(page, 'links-retry'));
    card.state.mode = 'pass';
    await page.getByTestId('links-retry').click();
    check(
      'links retry restores the empty link editor',
      await waitFor(async () => (await visible(page, 'links-empty')) && (await visible(page, 'links-manager'))),
    );
    await card.unroute();

    await expectRecoverable(page, 'availability', {
      tab: 'availability',
      pattern: '**/api/v1/me/availability*',
      errorId: 'availability-error',
      retryId: 'availability-retry',
      ready: () =>
        waitFor(async () => (await visible(page, 'availability-timezone')) && !(await visible(page, 'availability-error'))),
    });

    await expectRecoverable(page, 'meeting types', {
      tab: 'meeting-types',
      pattern: '**/api/v1/me/meeting-types*',
      errorId: 'meeting-types-error',
      retryId: 'meeting-types-retry',
      ready: () => waitFor(() => visible(page, 'meeting-type-row-30')),
    });

    // Session restoration gets its own retry instead of looking signed-out.
    const auth = await routeControl(page, '**/api/v1/auth/me');
    await page.reload({ waitUntil: 'networkidle' });
    check('failed session check shows a recoverable error', await waitFor(() => visible(page, 'auth-error')));
    check(
      'session error explains the problem without redirecting',
      (await page.getByTestId('auth-error').innerText()).includes('Couldn’t check your session') &&
        page.url().includes('/dashboard'),
      page.url(),
    );
    auth.state.mode = 'pass';
    await page.getByTestId('auth-retry').click();
    check('session retry restores the dashboard', await waitFor(() => visible(page, 'dashboard-private')));
    await auth.unroute();

    // Public card: a network/server failure must not pretend the card is gone.
    const publicPage = await context.newPage();
    publicPage.on('pageerror', (err) => console.error(`public page error: ${err.message}`));
    const publicCard = await routeControl(publicPage, `**/api/v1/public/cards/${handle}`);
    await publicPage.goto(`${WEB}/cards/${handle}`, { waitUntil: 'domcontentloaded' });
    check('public card surfaces a load failure', await waitFor(() => visible(publicPage, 'public-card-error')));
    check(
      'public card failure is distinguished from a missing card',
      (await publicPage.getByTestId('public-card-error').innerText()).includes('Couldn’t load this card') &&
        (await publicPage.getByTestId('card-not-found').count()) === 0,
    );
    publicCard.state.mode = 'pass';
    await publicPage.getByTestId('public-card-retry').click();
    check('public card retry renders the card', await waitFor(() => visible(publicPage, 'public-card')));
    check(
      'public card retry does not show the not-found state',
      (await publicPage.getByTestId('card-not-found').count()) === 0,
    );
    await publicCard.unroute();
    await publicPage.close();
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
