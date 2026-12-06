// Browser e2e for MZ-009 — anonymous public card, vCard download and
// card_save tracking (Playwright + system Chrome).
// Requires: database migrated/seeded, API running (npm run dev:api), web running (npm run dev:web).
// Usage: npm run test:public:ui
import { readFileSync } from 'node:fs';
import { setTimeout as nodeSetTimeout } from 'node:timers';
import { chromium } from 'playwright';
import pg from 'pg';
import { loadEnv } from '../database/lib.mjs';

loadEnv();

const sleep = (ms) => new Promise((r) => nodeSetTimeout(r, ms));
const WEB = process.env.WEB_URL ?? 'http://localhost:5173';
const DATABASE_URL = process.env.DATABASE_URL;
const EMAIL = process.env.DEMO_EMAIL;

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
  if (!DATABASE_URL || !EMAIL) throw new Error('DATABASE_URL and DEMO_EMAIL are required');

  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  const testStart = new Date();
  let owner;
  let card;
  let published = null;

  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  let page;
  try {
    const { rows: owners } = await db.query('SELECT id, handle FROM users WHERE email = $1', [
      EMAIL,
    ]);
    owner = owners[0];
    const { rows: cards } = await db.query(
      'SELECT id, is_published FROM cards WHERE user_id = $1',
      [owner.id],
    );
    card = cards[0];
    published = card.is_published;

    const countSaves = async () => {
      const { rows } = await db.query(
        `SELECT count(*)::int AS n FROM activity_events
          WHERE card_id = $1 AND event_type = 'card_save'`,
        [card.id],
      );
      return rows[0].n;
    };

    page = await browser.newPage({ acceptDownloads: true });
    page.on('pageerror', (err) => console.error(`page error: ${err.message}`));

    // AC1: anonymous visitor (no login) sees the published card
    await page.goto(`${WEB}/cards/${owner.handle}`, { waitUntil: 'networkidle' });
    await page.getByTestId('public-card').waitFor({ state: 'visible' });
    const name = (await page.locator('[data-testid="public-card"] h1').innerText()).trim();
    check('public card renders without authentication', name.length > 0, name);
    check(
      'save-contact action is visible',
      await page.getByTestId('save-contact').isVisible(),
    );

    // AC2: save downloads a valid .vcf
    const before = await countSaves();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('save-contact').click(),
    ]);
    const filename = download.suggestedFilename();
    check('download is a .vcf file', filename.endsWith('.vcf'), filename);
    const file = readFileSync(await download.path(), 'utf8');
    check('vCard has BEGIN/END markers', /BEGIN:VCARD/.test(file) && /END:VCARD/.test(file));
    check('vCard declares version 3.0', /^VERSION:3\.0\r?$/m.test(file));
    check('vCard contains the display name', file.includes(`FN:${name}`), file.split('\n')[3]);
    check('vCard contains contact details', /^TEL/m.test(file) && /^URL/m.test(file));
    check('vCard uses CRLF line endings', file.includes('\r\n'));

    const tracked = await waitFor(async () => (await countSaves()) === before + 1);
    check('save is tracked as a card_save event', tracked, `${before} → ${await countSaves()}`);

    // AC3: unknown and unpublished cards show the not-found state
    await page.goto(`${WEB}/cards/zz-no-such-handle`, { waitUntil: 'networkidle' });
    check(
      'unknown handle shows not-found state',
      await page.getByTestId('card-not-found').isVisible(),
    );

    await db.query('UPDATE cards SET is_published = false WHERE id = $1', [card.id]);
    await page.goto(`${WEB}/cards/${owner.handle}`, { waitUntil: 'networkidle' });
    check(
      'unpublished card shows not-found state',
      await page.getByTestId('card-not-found').isVisible(),
    );
  } finally {
    if (card && published !== null) {
      await db
        .query('UPDATE cards SET is_published = $1 WHERE id = $2', [published, card.id])
        .catch(() => {});
      await db
        .query(
          `DELETE FROM activity_events
            WHERE card_id = $1 AND event_type IN ('card_save','card_view') AND created_at >= $2`,
          [card.id, testStart],
        )
        .catch(() => {});
    }
    await db.end().catch(() => {});
    await browser.close();
  }

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
