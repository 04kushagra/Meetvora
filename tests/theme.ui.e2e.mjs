/* global document, window, getComputedStyle */
// Browser e2e for MZ-008 — eight card themes, live preview, persistence and
// public-card rendering (Playwright + system Chrome).
// Requires: database migrated/seeded, API running (npm run dev:api), web running (npm run dev:web).
// Usage: npm run test:theme:ui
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

async function waitFor(fn, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await fn()) return true;
    if (Date.now() > deadline) return false;
    await sleep(200);
  }
}

/** Computed preview colours + WCAG contrast ratio for the active theme. */
function previewColours(page) {
  return page.evaluate(() => {
    const el = document.querySelector('[data-testid="theme-preview"]');
    const cs = getComputedStyle(el);
    const parse = (value) => {
      const m = value.match(/\d+(\.\d+)?/g);
      return m ? m.slice(0, 3).map(Number) : [0, 0, 0];
    };
    const luminance = ([r, g, b]) => {
      const channel = (c) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    };
    const text = luminance(parse(cs.color));
    const bg = luminance(parse(cs.backgroundColor));
    const ratio = (Math.max(text, bg) + 0.05) / (Math.min(text, bg) + 0.05);
    return { contrast: ratio, background: cs.backgroundColor, theme: el.dataset.theme };
  });
}

async function main() {
  if (!EMAIL || !PASSWORD) throw new Error('DEMO_EMAIL and DEMO_PASSWORD must be set');

  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  let page;
  let initialTheme;
  try {
    page = await browser.newPage();
    page.on('pageerror', (err) => console.error(`page error: ${err.message}`));

    await page.goto(`${WEB}/login`, { waitUntil: 'networkidle' });
    await page.getByTestId('login-email').fill(EMAIL);
    await page.getByTestId('login-password').fill(PASSWORD);
    await page.getByTestId('login-submit').click();
    await page.getByTestId('tab-my-card').click();
    await page.getByTestId('theme-swatches').waitFor({ state: 'visible' });

    const swatches = page.getByTestId('theme-swatch');
    const count = await swatches.count();
    check('editor offers exactly eight themes', count === 8, `found ${count}`);

    initialTheme = await page
      .locator('[data-testid="theme-swatch"][data-selected="true"]')
      .getAttribute('data-theme');
    check('a theme is selected initially', Boolean(initialTheme), String(initialTheme));

    // AC2: every selection updates the live preview; AC3: readable text contrast.
    const keys = await swatches.evaluateAll((els) => els.map((el) => el.dataset.theme));
    for (const key of keys) {
      await page.locator(`[data-testid="theme-swatch"][data-theme="${key}"]`).click();
      const applied = await waitFor(async () => (await previewColours(page)).theme === key);
      check(`selecting ${key} updates the preview`, applied, key);
      if (applied) {
        const { contrast } = await previewColours(page);
        check(`${key} preview text contrast ≥ 4.5`, contrast >= 4.5, contrast.toFixed(2));
      }
    }

    // Persist a theme different from the seeded one, then reload.
    const target = initialTheme === 'forest' ? 'ocean' : 'forest';
    await page.locator(`[data-testid="theme-swatch"][data-theme="${target}"]`).click();
    await waitFor(async () => (await previewColours(page)).theme === target);
    const targetPreview = await previewColours(page);

    await page.getByTestId('save-card').click();
    const saved = await waitFor(async () => {
      const body = await page.evaluate(() =>
        fetch('/api/v1/me/card', { credentials: 'include' }).then((r) => r.json()),
      );
      return body.card?.themeKey === target;
    });
    check('selected theme persists through PATCH /me/card', saved, target);

    await page.reload({ waitUntil: 'networkidle' });
    await page.getByTestId('tab-my-card').click();
    await page.getByTestId('theme-swatches').waitFor({ state: 'visible' });
    const restored = await page
      .locator('[data-testid="theme-swatch"][data-selected="true"]')
      .getAttribute('data-theme');
    check('selection survives a reload', restored === target, String(restored));

    // Public card must render the saved theme.
    await page.goto(`${WEB}/cards/priya`, { waitUntil: 'networkidle' });
    await page.getByTestId('public-card').waitFor({ state: 'visible' });
    const publicTheme = await page.getByTestId('public-card').getAttribute('data-theme');
    const publicBg = await page
      .getByTestId('public-card')
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    check('public card uses the saved theme', publicTheme === target, String(publicTheme));
    check(
      'public card background matches the preview',
      publicBg === targetPreview.background,
      `${publicBg} vs ${targetPreview.background}`,
    );

    // AC3: mobile layout has no horizontal overflow.
    await page.setViewportSize({ width: 390, height: 844 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    check('public card fits a 390px viewport', overflow <= 1, `overflow ${overflow}px`);

    // Restore the seeded theme for repeatable runs.
    const restoredStatus = await page.evaluate(
      (themeKey) =>
        fetch('/api/v1/me/card', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ themeKey }),
        }).then((r) => r.status),
      initialTheme,
    );
    check('demo card theme restored', restoredStatus === 200, `status ${restoredStatus}`);
  } finally {
    try {
      if (page) {
        await page.evaluate(
          (themeKey) =>
            fetch('/api/v1/me/card', {
              method: 'PATCH',
              headers: { 'content-type': 'application/json' },
              credentials: 'include',
              body: JSON.stringify({ themeKey }),
            }),
          initialTheme ?? 'graphite',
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
