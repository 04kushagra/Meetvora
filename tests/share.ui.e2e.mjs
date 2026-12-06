/* global navigator, document, window */
// Browser e2e for MZ-011 — copy canonical URL, QR rendering and public share
// on desktop (clipboard) and mobile (Web Share API).
// Requires: database migrated/seeded, API running (npm run dev:api), web running (npm run dev:web).
// Usage: npm run test:share:ui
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
  let ownerContext;
  let visitorContext;
  let mobileContext;
  try {
    // ---- owner: copy link + QR -------------------------------------------------
    ownerContext = await browser.newContext();
    await ownerContext.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: WEB });
    const page = await ownerContext.newPage();
    page.on('pageerror', (err) => console.error(`page error: ${err.message}`));

    await page.goto(`${WEB}/login`, { waitUntil: 'networkidle' });
    await page.getByTestId('login-email').fill(EMAIL);
    await page.getByTestId('login-password').fill(PASSWORD);
    await page.getByTestId('login-submit').click();
    await page.getByTestId('card-url').waitFor({ state: 'visible' });
    await page.getByTestId('tab-my-card').click();

    const canonical = (await page.getByTestId('card-url').innerText()).trim();
    const handle = await page.evaluate(() =>
      fetch('/api/v1/me/card', { credentials: 'include' })
        .then((r) => r.json())
        .then((d) => d.card.handle),
    );
    check(
      'dashboard shows the canonical demo URL',
      canonical === `${WEB}/cards/${handle}`,
      canonical,
    );

    // AC2: QR uses the same canonical URL
    const qrUrl = (await page.getByTestId('qr-url').innerText()).trim();
    const qrData = await page.getByTestId('qr-code').getAttribute('data-url');
    check('QR label matches the canonical URL', qrUrl === canonical, qrUrl);
    check('QR encodes the canonical URL', qrData === canonical, String(qrData));
    check('QR SVG is rendered', (await page.getByTestId('qr-code').locator('svg').count()) === 1);

    // AC1: copy succeeds and copies the exact canonical URL
    await page.getByTestId('copy-link').click();
    const copied = await waitFor(async () =>
      (await page.getByTestId('copy-feedback').innerText()).includes('Copied'),
    );
    check('copy shows success feedback', copied);
    const clipboard = await page.evaluate(() => navigator.clipboard.readText());
    check('clipboard contains the exact canonical URL', clipboard === canonical, clipboard);

    // AC1: copy failure is surfaced
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: () => Promise.reject(new Error('denied')) },
      });
      document.execCommand = () => false;
    });
    await page.getByTestId('copy-link').click();
    const failed = await waitFor(async () =>
      (await page.getByTestId('copy-feedback').innerText()).includes('failed'),
    );
    check('copy shows error feedback', failed);

    // AC2: opening the QR URL lands on the right public card
    visitorContext = await browser.newContext();
    await visitorContext.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: WEB });
    const visitor = await visitorContext.newPage();
    await visitor.addInitScript(() => {
      Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
    });
    await visitor.goto(canonical, { waitUntil: 'networkidle' });
    await visitor.getByTestId('public-card').waitFor({ state: 'visible' });
    const visitorName = (await visitor.locator('[data-testid="public-card"] h1').innerText()).trim();
    check('QR URL opens the correct public card', visitorName.length > 0, visitorName);

    // AC3: desktop share falls back to the clipboard
    await visitor.getByTestId('share-card').click();
    const shared = await waitFor(async () =>
      (await visitor.getByTestId('share-feedback').innerText()).includes('copied'),
    );
    check('desktop share shows clipboard feedback', shared);
    const sharedText = await visitor.evaluate(() => navigator.clipboard.readText());
    check('desktop share copies the canonical URL', sharedText === canonical, sharedText);

    // AC3: mobile share uses the Web Share API with the same URL
    mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const mobile = await mobileContext.newPage();
    await mobile.addInitScript(() => {
      window.__shared = null;
      Object.defineProperty(navigator, 'share', {
        configurable: true,
        value: async (data) => {
          window.__shared = data;
        },
      });
    });
    await mobile.goto(canonical, { waitUntil: 'networkidle' });
    await mobile.getByTestId('share-card').click();
    const mobileShared = await waitFor(
      () => mobile.evaluate(() => window.__shared !== null),
    );
    const payload = await mobile.evaluate(() => window.__shared);
    check('mobile share invokes Web Share', mobileShared);
    check('mobile share URL is canonical', payload?.url === canonical, String(payload?.url));
  } finally {
    if (mobileContext) await mobileContext.close().catch(() => {});
    if (visitorContext) await visitorContext.close().catch(() => {});
    if (ownerContext) await ownerContext.close().catch(() => {});
    await browser.close();
  }

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
