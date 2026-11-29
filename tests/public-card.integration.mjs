// Integration tests for MZ-009 — public card + anonymous card_save tracking.
// Self-contained: spawns its own API (NODE_ENV=test, :4100), uses the seeded
// demo owner, restores every mutation. Usage: npm run test:public
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers';
import pg from 'pg';
import { loadEnv } from '../database/lib.mjs';

loadEnv();

const DATABASE_URL = process.env.DATABASE_URL;
const EMAIL = process.env.DEMO_EMAIL;
const PORT = 4100;
const BASE = `http://localhost:${PORT}/api/v1`;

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

async function startApi() {
  const child = spawn('node', ['apps/api/dist/main'], {
    env: { ...process.env, NODE_ENV: 'test', API_PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`${BASE}/health`);
      if (r.ok) return child;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => sleep(r, 500));
  }
  child.kill();
  throw new Error(`API did not start:\n${log}`);
}

const get = (path) => fetch(`${BASE}${path}`);
const postEvent = (handle, body) =>
  fetch(`${BASE}/public/cards/${handle}/events`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

async function countSaves(db, cardId) {
  const { rows } = await db.query(
    `SELECT count(*)::int AS n FROM activity_events
      WHERE card_id = $1 AND event_type = 'card_save'`,
    [cardId],
  );
  return rows[0].n;
}

async function main() {
  if (!DATABASE_URL || !EMAIL) throw new Error('DATABASE_URL and DEMO_EMAIL are required');

  let api;
  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  const testStart = new Date();
  let owner;
  let card;
  let published = null;

  try {
    api = await startApi();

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

    // AC1: public read without authentication
    const pub = await get(`/public/cards/${owner.handle}`);
    const pubBody = await pub.json();
    check('anonymous GET public card returns 200', pub.status === 200, `got ${pub.status}`);
    check(
      'public projection has identity fields',
      typeof pubBody.card?.displayName === 'string' && pubBody.card.displayName.length > 0,
      JSON.stringify(pubBody.card),
    );
    check(
      'public projection hides owner id/email',
      !('id' in (pubBody.card ?? {})) && !('email' in (pubBody.card ?? {})),
      Object.keys(pubBody.card ?? {}).join(','),
    );

    // AC2: card_save event is accepted and persisted anonymously
    const before = await countSaves(db, card.id);
    const save = await postEvent(owner.handle, { type: 'card_save' });
    check('valid card_save accepted with 204', save.status === 204, `got ${save.status}`);
    const after = await countSaves(db, card.id);
    check('card_save persisted for the card owner', after === before + 1, `${before} → ${after}`);

    // Negative paths: nothing is written for rejected payloads
    const badType = await postEvent(owner.handle, { type: 'booking_created' });
    check('non-public event type rejected with 400', badType.status === 400, `got ${badType.status}`);
    const missingType = await postEvent(owner.handle, {});
    check('missing event type rejected with 400', missingType.status === 400, `got ${missingType.status}`);
    const extraField = await postEvent(owner.handle, { type: 'card_save', ownerId: owner.id });
    check('unknown event field rejected with 400', extraField.status === 400, `got ${extraField.status}`);
    const arrayBody = await postEvent(owner.handle, []);
    check('array body rejected with 400', arrayBody.status === 400, `got ${arrayBody.status}`);
    check(
      'rejected events did not change the count',
      (await countSaves(db, card.id)) === after,
      `expected ${after}`,
    );

    // AC3: unknown handle → 404, both read and write
    const unknown = await get('/public/cards/zz-no-such-handle');
    check('unknown handle returns 404', unknown.status === 404, `got ${unknown.status}`);
    const unknownSave = await postEvent('zz-no-such-handle', { type: 'card_save' });
    check('unknown handle save returns 404', unknownSave.status === 404, `got ${unknownSave.status}`);

    // AC3: unpublished card → 404, both read and write
    await db.query('UPDATE cards SET is_published = false WHERE id = $1', [card.id]);
    const hidden = await get(`/public/cards/${owner.handle}`);
    check('unpublished card returns 404', hidden.status === 404, `got ${hidden.status}`);
    const hiddenSave = await postEvent(owner.handle, { type: 'card_save' });
    check('unpublished card save returns 404', hiddenSave.status === 404, `got ${hiddenSave.status}`);
  } finally {
    if (owner && card && published !== null) {
      await db
        .query('UPDATE cards SET is_published = $1 WHERE id = $2', [published, card.id])
        .catch(() => {});
      // Remove only the events created by this test run.
      await db
        .query(
          `DELETE FROM activity_events
            WHERE card_id = $1 AND event_type = 'card_save' AND created_at >= $2`,
          [card.id, testStart],
        )
        .catch(() => {});
    }
    await db.end().catch(() => {});
    if (api) api.kill();
  }

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
