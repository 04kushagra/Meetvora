// Browser e2e for MZ-014 — public slot picker with visitor timezone (Playwright + Chrome).
// Requires: database migrated/seeded, API running (npm run dev:api), web running (npm run dev:web).
// Usage: npm run test:slots:ui
import { setTimeout as nodeSetTimeout } from 'node:timers';
import { chromium } from 'playwright';
import { loadEnv } from '../database/lib.mjs';

loadEnv();

const sleep = (ms) => new Promise((r) => nodeSetTimeout(r, ms));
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

async function waitFor(fn, timeoutMs = 8000) {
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
function futureWeekday() {
  let date = addDays(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date()),
    14,
  );
  while (weekday(date) === 0 || weekday(date) === 6) date = addDays(date, 1);
  return date;
}

async function main() {
  if (!EMAIL || !PASSWORD) throw new Error('DEMO_EMAIL and DEMO_PASSWORD must be set');

  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ timezoneId: 'America/New_York' });
  let page;
  try {
    page = await context.newPage();
    page.on('pageerror', (err) => console.error(`page error: ${err.message}`));

    await page.goto(`${WEB}/login`, { waitUntil: 'networkidle' });
    await page.getByTestId('login-email').fill(EMAIL);
    await page.getByTestId('login-password').fill(PASSWORD);
    await page.getByTestId('login-submit').click();
    await page.getByTestId('tab-my-card').waitFor({ state: 'visible' });
    const handle = await page.evaluate(() =>
      fetch('/api/v1/me/card', { credentials: 'include' })
        .then((r) => r.json())
        .then((d) => d.card.handle),
    );

    const date = futureWeekday();
    const apiSlots = (timezone, duration) =>
      page.evaluate(
        async ({ h, d, tz, dur }) => {
          const params = new URLSearchParams({ date: d, duration: String(dur), timezone: tz });
          const res = await fetch(`/api/v1/public/cards/${h}/slots?${params}`);
          const body = await res.json();
          return { status: res.status, slots: body.slots ?? [] };
        },
        { h: handle, d: date, tz: timezone, dur: duration },
      );

    await page.goto(`${WEB}/cards/${handle}`, { waitUntil: 'networkidle' });
    await page.getByTestId('booking-panel').waitFor({ state: 'visible' });

    check('public card shows the booking panel', await page.getByTestId('booking-panel').isVisible());
    check(
      'all three supported durations are offered',
      (await page.getByTestId('booking-type-30').count()) === 1 &&
        (await page.getByTestId('booking-type-45').count()) === 1 &&
        (await page.getByTestId('booking-type-60').count()) === 1,
    );
    check(
      'visitor timezone is detected from the browser',
      (await page.getByTestId('booking-timezone').inputValue()) === 'America/New_York',
      await page.getByTestId('booking-timezone').inputValue(),
    );

    await page.getByTestId('booking-date').fill(date);
    const loaded = await waitFor(async () => (await page.getByTestId('booking-slot').count()) > 0);
    check('selecting a date loads slots', loaded);

    const ny = await apiSlots('America/New_York', 30);
    const nyLabels = await page.getByTestId('booking-slot').allInnerTexts();
    check(
      'UI slot list matches the API for the visitor timezone',
      ny.slots.length === nyLabels.length,
      `${ny.slots.length} API vs ${nyLabels.length} UI`,
    );
    const firstStart = await page.getByTestId('booking-slot').first().getAttribute('data-start');
    const expectedLabel = await page.evaluate(
      (iso) =>
        new Intl.DateTimeFormat('en-US', {
          timeZone: 'America/New_York',
          hour: 'numeric',
          minute: '2-digit',
        }).format(new Date(iso)),
      firstStart,
    );
    check(
      'slot labels render in the visitor timezone',
      nyLabels[0]?.trim() === expectedLabel,
      `${nyLabels[0]} vs ${expectedLabel}`,
    );

    // 45 and 60 minute selections re-fetch and keep the visitor timezone.
    await page.getByTestId('booking-type-45').click();
    const refetched45 = await waitFor(async () => (await apiSlots('America/New_York', 45)).slots.length === (await page.getByTestId('booking-slot').count()));
    check('45 minute selection reloads matching slots', refetched45);
    check(
      '45 minute button is pressed',
      (await page.getByTestId('booking-type-45').getAttribute('aria-pressed')) === 'true',
    );
    await page.getByTestId('booking-type-60').click();
    const refetched60 = await waitFor(async () => (await apiSlots('America/New_York', 60)).slots.length === (await page.getByTestId('booking-slot').count()));
    check('60 minute selection reloads matching slots', refetched60);

    // Switching to the owner timezone shows the full window and 09:00 start.
    await page.getByTestId('booking-timezone').selectOption('Asia/Kolkata');
    const swapped = await waitFor(
      async () => (await page.getByTestId('booking-slot').count()) === 8,
    );
    check('timezone switch refetches slots', swapped, String(await page.getByTestId('booking-slot').count()));
    check(
      'owner-timezone 60 minute day starts at 9:00 AM',
      (await page.getByTestId('booking-slot').first().innerText()).trim() === '9:00 AM',
      await page.getByTestId('booking-slot').first().innerText(),
    );
    check(
      'date stays selected across duration/timezone changes',
      (await page.getByTestId('booking-date').inputValue()) === date,
    );
  } finally {
    await context.close();
    await browser.close();
  }

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
