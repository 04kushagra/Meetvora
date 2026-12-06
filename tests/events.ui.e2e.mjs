// Browser e2e for MZ-021 — public card_view and link_click tracking.
// Requires: database migrated/seeded, API running (npm run dev:api), web running (npm run dev:web).
// Usage: npm run test:events:ui
import { setTimeout as nodeSetTimeout } from 'node:timers';
import { chromium } from 'playwright';
import pg from 'pg';
import { loadEnv } from '../database/lib.mjs';

loadEnv();

const sleep = (ms) => new Promise((r) => nodeSetTimeout(r, ms));
const WEB = process.env.WEB_URL ?? 'http://localhost:5173';
const EMAIL = process.env.DEMO_EMAIL;
const DATABASE_URL = process.env.DATABASE_URL;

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

async function main() {
  if (!DATABASE_URL || !EMAIL) throw new Error('env required');

  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  const testStart = new Date();
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage();
  page.on('pageerror', (err) => console.error(`page error: ${err.message}`));
  let owner;
  let card;

  const countType = async (type) => {
    const { rows } = await db.query(
      'SELECT count(*)::int AS n FROM activity_events WHERE card_id = $1 AND event_type = $2',
      [card.id, type],
    );
    return rows[0].n;
  };

  try {
    const { rows: owners } = await db.query('SELECT id, handle FROM users WHERE email = $1', [
      EMAIL,
    ]);
    owner = owners[0];
    const { rows: cards } = await db.query('SELECT id FROM cards WHERE user_id = $1', [owner.id]);
    card = cards[0];
    const { rows: links } = await db.query(
      'SELECT id FROM card_links WHERE card_id = $1 ORDER BY position, id LIMIT 1',
      [card.id],
    );
    check('fixture card has a link to click', links.length === 1, JSON.stringify(links));
    const link = links[0];

    const { rows: leadsBefore } = await db.query(
      'SELECT count(*)::int AS n FROM leads WHERE owner_id = $1',
      [owner.id],
    );
    const viewsBefore = await countType('card_view');
    const clicksBefore = await countType('link_click');

    await page.goto(`${WEB}/cards/${owner.handle}`, { waitUntil: 'networkidle' });
    await page.getByTestId('public-card').waitFor({ state: 'visible' });

    check(
      'viewing a public card records one card_view event',
      await waitFor(async () => (await countType('card_view')) === viewsBefore + 1),
      `${viewsBefore} → ${await countType('card_view')}`,
    );
    const { rows: viewRows } = await db.query(
      `SELECT owner_id, lead_id, booking_id, link_id
         FROM activity_events
        WHERE card_id = $1 AND event_type = 'card_view'
        ORDER BY created_at DESC LIMIT 1`,
      [card.id],
    );
    check(
      'card_view stays anonymous and company-scoped',
      viewRows[0].owner_id === owner.id &&
        viewRows[0].lead_id === null &&
        viewRows[0].booking_id === null &&
        viewRows[0].link_id === null,
      JSON.stringify(viewRows[0]),
    );

    // Prevent the target=_blank navigation; React's click handler still runs.
    await page.evaluate(() => {
      globalThis.document.querySelector('[data-testid="public-link"]')?.addEventListener(
        'click',
        (event) => event.preventDefault(),
        { capture: true },
      );
    });
    await page.getByTestId('public-link').first().click();
    check(
      'clicking a public link records one link_click event',
      await waitFor(async () => (await countType('link_click')) === clicksBefore + 1),
      `${clicksBefore} → ${await countType('link_click')}`,
    );
    const { rows: clickRows } = await db.query(
      `SELECT owner_id, lead_id, link_id
         FROM activity_events
        WHERE card_id = $1 AND event_type = 'link_click'
        ORDER BY created_at DESC LIMIT 1`,
      [card.id],
    );
    check(
      'link_click references the clicked link without a lead',
      clickRows[0].owner_id === owner.id &&
        clickRows[0].lead_id === null &&
        clickRows[0].link_id === link.id,
      JSON.stringify(clickRows[0]),
    );

    const { rows: leadsAfter } = await db.query(
      'SELECT count(*)::int AS n FROM leads WHERE owner_id = $1',
      [owner.id],
    );
    check(
      'anonymous card activity never creates a contact lead',
      leadsAfter[0].n === leadsBefore[0].n,
      JSON.stringify({ before: leadsBefore[0].n, after: leadsAfter[0].n }),
    );
    check(
      'page produced no duplicate view events',
      (await countType('card_view')) === viewsBefore + 1,
      JSON.stringify({ viewsBefore, viewsAfter: await countType('card_view') }),
    );
  } finally {
    if (card) {
      await db
        .query(
          `DELETE FROM activity_events
            WHERE card_id = $1 AND event_type IN ('card_view','link_click') AND created_at >= $2`,
          [card.id, testStart],
        )
        .catch(() => {});
    }
    await db.end().catch(() => {});
    await browser.close().catch(() => {});
  }

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
