// Browser e2e for MZ-010 — handle editing, reserved terms, unique public URL
// and the /#/handle demo alias (Playwright + system Chrome).
// Requires: database migrated/seeded, API running (npm run dev:api), web running (npm run dev:web).
// Usage: npm run test:handle:ui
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
    await sleep(200);
  }
}

async function main() {
  if (!EMAIL || !PASSWORD) throw new Error('DEMO_EMAIL and DEMO_PASSWORD must be set');

  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  let page;
  let anon;
  let original = null;
  let target = null;

  try {
    page = await browser.newPage();
    page.on('pageerror', (err) => console.error(`page error: ${err.message}`));

    await page.goto(`${WEB}/login`, { waitUntil: 'networkidle' });
    await page.getByTestId('login-email').fill(EMAIL);
    await page.getByTestId('login-password').fill(PASSWORD);
    await page.getByTestId('login-submit').click();
    await page.getByTestId('tab-my-card').click();
    await page.getByTestId('field-handle').waitFor({ state: 'visible' });

    original = await page.getByTestId('field-handle').inputValue();
    target = original === 'priya-e2e' ? 'priya-e2e-2' : 'priya-e2e';
    check('editor exposes the current handle', original.length >= 3, original);

    // AC1: reserved term is rejected with a readable error
    await page.getByTestId('field-handle').fill('admin');
    await page.getByTestId('save-card').click();
    const reservedShown = await waitFor(async () => page.getByTestId('card-error').isVisible());
    const reservedText = reservedShown ? await page.getByTestId('card-error').innerText() : '';
    check('reserved handle shows an error', reservedShown && /reserved/i.test(reservedText), reservedText);
    const unchanged = await page.evaluate(() =>
      fetch('/api/v1/me/card', { credentials: 'include' }).then((r) => r.json()),
    );
    check('reserved handle was not persisted', unchanged.card.handle === original, unchanged.card.handle);

    // AC1/AC2: uppercase input is normalized and the new URL is live
    await page.getByTestId('field-handle').fill(target.toUpperCase());
    await page.getByTestId('save-card').click();
    const saved = await waitFor(async () => {
      const body = await page.evaluate(() =>
        fetch('/api/v1/me/card', { credentials: 'include' }).then((r) => r.json()),
      );
      return body.card?.handle === target;
    });
    check('new handle persists (normalized lowercase)', saved, target);
    const fieldValue = await page.getByTestId('field-handle').inputValue();
    check('field shows the normalized handle', fieldValue === target, fieldValue);
    const canonicalUpdated = await waitFor(async () =>
      (await page.getByTestId('card-url').innerText()).includes(`/cards/${target}`),
    );
    const canonical = await page.getByTestId('card-url').innerText();
    check('dashboard share URL updates', canonicalUpdated, canonical);

    // AC2: /#/handle resolves the same public card without authentication
    anon = await browser.newContext();
    const visitor = await anon.newPage();
    await visitor.goto(`${WEB}/#/${target}`, { waitUntil: 'networkidle' });
    await visitor.getByTestId('public-card').waitFor({ state: 'visible' });
    const visitorName = (await visitor.locator('[data-testid="public-card"] h1').innerText()).trim();
    check('hash alias renders the public card', visitorName.length > 0, visitorName);
    await visitor.goto(`${WEB}/cards/${target}`, { waitUntil: 'networkidle' });
    check('path URL renders the same card', await visitor.getByTestId('public-card').isVisible());

    // AC3: old handle is now a not-found screen, not another profile
    await visitor.goto(`${WEB}/cards/${original}`, { waitUntil: 'networkidle' });
    check('old handle shows not-found', await visitor.getByTestId('card-not-found').isVisible());
    await visitor.goto(`${WEB}/#/zz-no-such-handle`, { waitUntil: 'networkidle' });
    check('unknown hash handle shows not-found', await visitor.getByTestId('card-not-found').isVisible());

    // Restore the demo handle through the UI and verify the old URL works again
    await page.getByTestId('field-handle').fill(original);
    await page.getByTestId('save-card').click();
    const restored = await waitFor(async () => {
      const body = await page.evaluate(() =>
        fetch('/api/v1/me/card', { credentials: 'include' }).then((r) => r.json()),
      );
      return body.card?.handle === original;
    });
    check('demo handle restored', restored, original);
    await visitor.goto(`${WEB}/#/${original}`, { waitUntil: 'networkidle' });
    const aliasRestored = await waitFor(async () =>
      visitor.getByTestId('public-card').isVisible(),
    );
    check('demo /#/handle alias works after restore', aliasRestored);
  } finally {
    try {
      if (page && original) {
        await page.evaluate(
          (handle) =>
            fetch('/api/v1/me/card', {
              method: 'PATCH',
              headers: { 'content-type': 'application/json' },
              credentials: 'include',
              body: JSON.stringify({ handle }),
            }),
          original,
        );
      }
    } catch {
      // browser may already be closed
    }
    if (anon) await anon.close().catch(() => {});
    await browser.close();
  }

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
