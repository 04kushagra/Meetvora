// Browser e2e for MZ-013 — meeting type toggles (Playwright + system Chrome).
// Requires: database migrated/seeded, API running (npm run dev:api), web running (npm run dev:web).
// Usage: npm run test:meeting-types:ui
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
    await page.getByTestId('tab-meeting-types').click();
    await page.getByTestId('meeting-types-panel').waitFor({ state: 'visible' });

    const ownerTypes = () =>
      page.evaluate(() =>
        fetch('/api/v1/me/meeting-types', { credentials: 'include' })
          .then((r) => r.json())
          .then((d) => d.types),
      );
    const types = await ownerTypes();
    original = types;
    check(
      'editor shows 30/45/60',
      types.map((t) => t.durationMinutes).join(',') === '30,45,60',
      JSON.stringify(types),
    );
    for (const duration of [30, 45, 60]) {
      check(
        `type ${duration} starts enabled`,
        await page.getByTestId(`meeting-type-toggle-${duration}`).isChecked(),
      );
    }

    // AC1/AC2: disable 45, save, and check the public view
    const handle = await page.evaluate(() =>
      fetch('/api/v1/me/card', { credentials: 'include' })
        .then((r) => r.json())
        .then((d) => d.card.handle),
    );
    await page.getByTestId('meeting-type-toggle-45').uncheck();
    await page.getByTestId('save-meeting-types').click();
    const disabled = await waitFor(async () =>
      (await ownerTypes()).some((t) => t.durationMinutes === 45 && !t.isActive),
    );
    check('45 minute type disabled and persisted', disabled, JSON.stringify(await ownerTypes()));
    const publicAfter = await page.evaluate(
      (h) => fetch(`/api/v1/public/cards/${h}/meeting-types`).then((r) => r.json()),
      handle,
    );
    check(
      'public endpoint hides the disabled type',
      publicAfter.types.map((t) => t.durationMinutes).join(',') === '30,60',
      JSON.stringify(publicAfter.types),
    );

    // Persistence across reload (the dashboard reopens on Overview; navigate back)
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByTestId('tab-meeting-types').click();
    await page.getByTestId('meeting-types-panel').waitFor({ state: 'visible' });
    check(
      'disabled type survives reload',
      !(await page.getByTestId('meeting-type-toggle-45').isChecked()),
    );

    // Re-enable for repeatable runs
    await page.getByTestId('meeting-type-toggle-45').check();
    await page.getByTestId('save-meeting-types').click();
    const enabled = await waitFor(async () =>
      (await ownerTypes()).every((t) => t.durationMinutes === 45 ? t.isActive : true),
    );
    check('45 minute type re-enabled', enabled, JSON.stringify(await ownerTypes()));
    const publicRestored = await page.evaluate(
      (h) => fetch(`/api/v1/public/cards/${h}/meeting-types`).then((r) => r.json()),
      handle,
    );
    check(
      'public endpoint shows all three again',
      publicRestored.types.length === 3,
      JSON.stringify(publicRestored.types),
    );
  } finally {
    try {
      if (page && original) {
        await page.evaluate(
          (types) =>
            fetch('/api/v1/me/meeting-types', {
              method: 'PUT',
              headers: { 'content-type': 'application/json' },
              credentials: 'include',
              body: JSON.stringify({ types }),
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
