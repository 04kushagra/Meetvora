// Browser e2e for MZ-012 — weekly availability editor (Playwright + system Chrome).
// Requires: database migrated/seeded, API running (npm run dev:api), web running (npm run dev:web).
// Usage: npm run test:availability:ui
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

async function main() {
  if (!EMAIL || !PASSWORD) throw new Error('DEMO_EMAIL and DEMO_PASSWORD must be set');

  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  let page;
  let original = null;
  try {
    page = await browser.newPage();
    page.on('pageerror', (err) => console.error(`page error: ${err.message}`));

    await page.goto(`${WEB}/login`, { waitUntil: 'networkidle' });
    await page.getByTestId('login-email').fill(EMAIL);
    await page.getByTestId('login-password').fill(PASSWORD);
    await page.getByTestId('login-submit').click();
    await page.getByTestId('tab-availability').click();
    await page.getByTestId('availability-panel').waitFor({ state: 'visible' });

    const api = () =>
      page.evaluate(() =>
        fetch('/api/v1/me/availability', { credentials: 'include' }).then((r) => r.json()),
      );
    original = (await api()).rules;

    const tz = await page.getByTestId('availability-timezone').innerText();
    check('editor shows the owner timezone', tz.trim() === 'Asia/Kolkata', tz);

    const seeded = await api();
    check(
      'seeded weekdays are enabled Mon–Fri',
      JSON.stringify(seeded.rules.filter((r) => r.isActive).map((r) => r.weekday)) ===
        JSON.stringify([1, 2, 3, 4, 5]),
      JSON.stringify(seeded.rules),
    );
    check(
      'seeded window is 09:00–17:00',
      (await page.getByTestId('day-start-1-0').inputValue()) === '09:00' &&
        (await page.getByTestId('day-end-1-0').inputValue()) === '17:00',
    );
    check('Saturday starts disabled', !(await page.getByTestId('day-toggle-6').isChecked()));
    check('Sunday starts disabled', !(await page.getByTestId('day-toggle-0').isChecked()));

    // AC1: enable Saturday with its own window and persist
    await page.getByTestId('day-toggle-6').check();
    await page.getByTestId('day-start-6-0').fill('10:00');
    await page.getByTestId('day-end-6-0').fill('14:00');
    await page.getByTestId('save-availability').click();
    const saturdaySaved = await waitFor(async () =>
      (await api()).rules.some(
        (r) => r.weekday === 6 && r.start === '10:00' && r.end === '14:00' && r.isActive,
      ),
    );
    check('enabled weekend window persists', saturdaySaved, JSON.stringify((await api()).rules));

    // AC1/AC2: split Monday into two non-overlapping windows
    await page.getByTestId('day-end-1-0').fill('12:00');
    await page.getByTestId('add-window-1').click();
    await page.getByTestId('day-start-1-1').fill('13:00');
    await page.getByTestId('day-end-1-1').fill('15:00');
    await page.getByTestId('save-availability').click();
    const splitSaved = await waitFor(async () => {
      const monday = (await api()).rules.filter((r) => r.weekday === 1);
      return (
        monday.length === 2 &&
        monday[0].start === '09:00' &&
        monday[0].end === '12:00' &&
        monday[1].start === '13:00' &&
        monday[1].end === '15:00'
      );
    });
    check('split windows persist for the same day', splitSaved, JSON.stringify((await api()).rules));

    // AC2: overlapping windows show an error and are not saved
    const beforeOverlap = JSON.stringify((await api()).rules);
    await page.getByTestId('day-start-1-1').fill('11:00');
    await page.getByTestId('save-availability').click();
    const overlapError = await waitFor(async () => page.getByTestId('availability-error').isVisible());
    const overlapText = overlapError ? await page.getByTestId('availability-error').innerText() : '';
    check('overlap shows a validation error', overlapError && /overlap/i.test(overlapText), overlapText);
    check('overlap was not persisted', JSON.stringify((await api()).rules) === beforeOverlap);
    await page.getByTestId('day-start-1-1').fill('13:00');

    // AC1: disabling a weekday persists isActive=false
    await page.getByTestId('day-toggle-3').uncheck();
    await page.getByTestId('save-availability').click();
    const disabledSaved = await waitFor(async () =>
      (await api()).rules.some((r) => r.weekday === 3 && r.isActive === false),
    );
    check('disabled weekday persists as inactive', disabledSaved, JSON.stringify((await api()).rules));

    // Persistence across a reload
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByTestId('tab-availability').click();
    await page.getByTestId('availability-panel').waitFor({ state: 'visible' });
    check('saved Saturday survives a reload', await page.getByTestId('day-toggle-6').isChecked());
    check('disabled Wednesday survives a reload', !(await page.getByTestId('day-toggle-3').isChecked()));
    check(
      'split Monday survives a reload',
      (await page.getByTestId('day-start-1-1').inputValue()) === '13:00',
    );
  } finally {
    try {
      if (page && original) {
        await page.evaluate(
          (rules) =>
            fetch('/api/v1/me/availability', {
              method: 'PUT',
              headers: { 'content-type': 'application/json' },
              credentials: 'include',
              body: JSON.stringify({ rules }),
            }),
          original,
        );
      }
    } catch {
      // browser may already be closed
    }
    await browser.close();
  }

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
