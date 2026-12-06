/* global document, DataTransfer, DragEvent */
// Browser e2e for MZ-007 — link add/edit/remove + drag-and-drop and keyboard
// reordering (Playwright + system Chrome).
// Requires: database migrated/seeded, API running (npm run dev:api), web running (npm run dev:web).
// Usage: npm run test:links:ui
import { setTimeout as nodeSetTimeout } from 'node:timers';
import { chromium } from 'playwright';
import { loadEnv } from '../database/lib.mjs';

loadEnv();

const sleep = (ms) => new Promise((r) => nodeSetTimeout(r, ms));

const WEB = process.env.WEB_URL ?? 'http://localhost:5173';
const EMAIL = process.env.DEMO_EMAIL;
const PASSWORD = process.env.DEMO_PASSWORD;
const NEW_LABEL = 'ZZ Test Link';
const NEW_URL = 'https://zz-test.example';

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

async function labels(page) {
  const items = page.getByTestId('link-item');
  const out = [];
  for (let i = 0; i < (await items.count()); i++) {
    out.push(await items.nth(i).getByTestId('link-label').inputValue());
  }
  return out;
}

function move(arr, from, to) {
  const next = [...arr];
  const [m] = next.splice(from, 1);
  next.splice(to, 0, m);
  return next;
}

async function main() {
  if (!EMAIL || !PASSWORD) throw new Error('DEMO_EMAIL and DEMO_PASSWORD must be set');

  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  let page;
  try {
    page = await browser.newPage();
    page.on('pageerror', (err) => console.error(`page error: ${err.message}`));

    // Login (same flow as MZ-004 e2e; sign-in lives at /login since the redesign)
    await page.goto(`${WEB}/login`, { waitUntil: 'networkidle' });
    await page.getByTestId('login-email').fill(EMAIL);
    await page.getByTestId('login-password').fill(PASSWORD);
    await page.getByTestId('login-submit').click();
    await page.getByTestId('tab-my-card').click();
    await page.getByTestId('links-manager').waitFor({ state: 'visible' });

    // Cleanup leftovers from an earlier crashed run
    let guard = 0;
    while ((await labels(page)).includes(NEW_LABEL) && guard++ < 10) {
      const idx = (await labels(page)).indexOf(NEW_LABEL);
      await page.getByTestId('link-item').nth(idx).getByTestId('link-remove').click();
      await waitFor(async () => !(await labels(page)).includes(NEW_LABEL));
    }

    // Capture the full original collection (label+url) so order can be restored later
    const initialLinks = await page.evaluate(() =>
      fetch('/api/v1/me/card', { credentials: 'include' })
        .then((r) => r.json())
        .then((d) => d.card.links.map(({ label, url }) => ({ label, url }))),
    );
    const initial = initialLinks.map((l) => l.label);
    check('links list renders seeded links', initial.length > 0, JSON.stringify(initial));

    // AC1: add through the UI
    await page.getByTestId('new-link-label').fill(NEW_LABEL);
    await page.getByTestId('new-link-url').fill(NEW_URL);
    await page.getByTestId('link-add').click();
    const added = await waitFor(async () => (await labels(page)).length === initial.length + 1);
    check('add appends a new link row', added, JSON.stringify(await labels(page)));

    // AC2: keyboard alternative — ▲ moves the last row up one position
    const afterAdd = await labels(page);
    const lastIdx = afterAdd.length - 1;
    const expectedKeyboard = move(afterAdd, lastIdx, lastIdx - 1);
    await page.getByTestId('link-item').nth(lastIdx).getByTestId('link-up').click();
    const keyboardOk = await waitFor(async () =>
      JSON.stringify(await labels(page)) === JSON.stringify(expectedKeyboard),
    );
    check('keyboard ▲ reorders and persists to state', keyboardOk, JSON.stringify(await labels(page)));

    // AC2: drag-and-drop — drag row 0 onto row 2
    const beforeDrag = await labels(page);
    const expectedDrag = move(beforeDrag, 0, 2);
    await page.evaluate(() => {
      const items = document.querySelectorAll('[data-testid="link-item"]');
      const dt = new DataTransfer();
      items[0].dispatchEvent(new DragEvent('dragstart', { dataTransfer: dt, bubbles: true }));
      items[2].dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
      items[2].dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
      items[0].dispatchEvent(new DragEvent('dragend', { dataTransfer: dt, bubbles: true }));
    });
    const dragOk = await waitFor(async () =>
      JSON.stringify(await labels(page)) === JSON.stringify(expectedDrag),
    );
    check('drag-and-drop reorders rows', dragOk, JSON.stringify(await labels(page)));

    // AC2: order survives a full refresh (server-side positions)
    const beforeReload = await labels(page);
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByTestId('tab-my-card').click();
    await page.getByTestId('links-manager').waitFor({ state: 'visible' });
    const persisted = await waitFor(async () =>
      JSON.stringify(await labels(page)) === JSON.stringify(beforeReload),
    );
    check('order persists after refresh', persisted, JSON.stringify(await labels(page)));

    // AC1: remove the row added by this test
    const current = await labels(page);
    const newIdx = current.indexOf(NEW_LABEL);
    if (newIdx >= 0) {
      await page.getByTestId('link-item').nth(newIdx).getByTestId('link-remove').click();
    }
    const removed = await waitFor(async () => !(await labels(page)).includes(NEW_LABEL));
    check('remove deletes the row', removed, JSON.stringify(await labels(page)));

    // Reorders changed server-side positions: restore the original collection
    // (replace-all without ids, same semantics as the integration test) and verify.
    await page.evaluate(
      (links) =>
        fetch('/api/v1/me/card/links', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(links),
        }),
      initialLinks,
    );
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByTestId('tab-my-card').click();
    await page.getByTestId('links-manager').waitFor({ state: 'visible' });

    // Final state equals the seeded state
    const finalLabels = await labels(page);
    check(
      'demo card restored to original links',
      JSON.stringify(finalLabels) === JSON.stringify(initial),
      JSON.stringify(finalLabels),
    );
  } finally {
    // Best-effort cleanup if a check failed midway
    try {
      if (page) {
        let guard = 0;
        while ((await labels(page)).includes(NEW_LABEL) && guard++ < 10) {
          const idx = (await labels(page)).indexOf(NEW_LABEL);
          await page.getByTestId('link-item').nth(idx).getByTestId('link-remove').click();
          await sleep(400);
        }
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
