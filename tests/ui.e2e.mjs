// Browser e2e for MZ-004 — demo login and logout (Playwright + system Chrome).
// Requires: database migrated/seeded, API running (npm run dev:api), web running (npm run dev:web).
// Usage: npm run test:ui
import { chromium } from 'playwright';
import { loadEnv } from '../database/lib.mjs';

loadEnv();

const WEB = process.env.WEB_URL ?? 'http://localhost:5173';
const EMAIL = process.env.DEMO_EMAIL;
const PASSWORD = process.env.DEMO_PASSWORD;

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

async function main() {
  if (!EMAIL || !PASSWORD) {
    throw new Error('DEMO_EMAIL and DEMO_PASSWORD must be set (env or .env).');
  }

  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    page.on('pageerror', (err) => console.error(`page error: ${err.message}`));

    // 1. Private dashboard is gated: anonymous visitors see the login form.
    //    (Root / is the landing page since the redesign; sign-in lives at /login.)
    await page.goto(`${WEB}/login`, { waitUntil: 'networkidle' });
    const loginVisible = await page.getByTestId('login-email').isVisible();
    check('anonymous visitor is shown the login form', loginVisible);
    check(
      'private dashboard is not rendered without a session',
      (await page.getByTestId('dashboard-private').count()) === 0,
    );

    // 2. Invalid credentials show a generic error and stay on the form.
    await page.getByTestId('login-email').fill(EMAIL);
    await page.getByTestId('login-password').fill('wrong-password-123');
    await page.getByTestId('login-submit').click();
    await page.getByTestId('login-error').waitFor({ state: 'visible' });
    const errorText = (await page.getByTestId('login-error').textContent()) ?? '';
    check(
      'wrong password shows the generic error message',
      errorText.includes('Invalid email or password'),
      errorText,
    );
    check(
      'failed login does not open the dashboard',
      (await page.getByTestId('dashboard-private').count()) === 0,
    );

    // 3. Valid credentials open the private dashboard.
    await page.getByTestId('login-password').fill(PASSWORD);
    await page.getByTestId('login-submit').click();
    await page.getByTestId('dashboard-private').waitFor({ state: 'visible' });
    const tabSelected = await page.getByTestId('tab-overview').getAttribute('aria-selected');
    const priyaUrl = ((await page.getByTestId('card-url').textContent()) ?? '').includes('priya');
    check('valid login opens the dashboard overview for Priya', tabSelected === 'true' && priyaUrl);

    // 4. Refresh retains the authenticated state (server-side session cookie).
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByTestId('dashboard-private').waitFor({ state: 'visible' });
    check('page refresh keeps the owner signed in', true);

    // 5. Logout revokes the session and returns to the login form.
    await page.getByTestId('logout-button').click();
    await page.getByTestId('login-email').waitFor({ state: 'visible' });
    check('logout returns to the login form', true);

    // 6. The revoked session no longer works even if the cookie were replayed.
    const me = await page.request.get(`${WEB}/api/v1/auth/me`);
    check('session cookie no longer authenticates after logout', me.status() === 401, `got ${me.status()}`);
  } finally {
    await browser.close();
  }
}

main()
  .then(() => {
    console.log(`\n${passed} passed, ${failures.length} failed`);
    if (failures.length > 0) {
      console.error(`FAILED: ${failures.join('; ')}`);
      process.exit(1);
    }
  })
  .catch((err) => {
    console.error(`test run failed: ${err.message}`);
    process.exit(1);
  });
