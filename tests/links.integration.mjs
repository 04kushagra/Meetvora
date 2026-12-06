// Integration tests for MZ-007 — manage and reorder social links.
// Self-contained: spawns its own API (NODE_ENV=test, :4100), restores the demo
// card's original links afterwards. Usage: npm run test:links
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers';
import pg from 'pg';
import { loadEnv } from '../database/lib.mjs';

loadEnv();

const EMAIL = process.env.DEMO_EMAIL;
const PASSWORD = process.env.DEMO_PASSWORD;
const COOKIE_NAME = 'meetvora_session';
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

async function login() {
  const res = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  if (res.status !== 200) throw new Error(`login failed: ${res.status}`);
  const raw = res.headers.getSetCookie().find((c) => c.startsWith(`${COOKIE_NAME}=`));
  return raw.split(';')[0];
}

const putLinks = (cookie, body) =>
  fetch(`${BASE}/me/card/links`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify(body),
  });

const getCard = (cookie) => fetch(`${BASE}/me/card`, { headers: { Cookie: cookie } });

async function main() {
  if (!EMAIL || !PASSWORD) throw new Error('env required');

  let api;
  let cookie;
  let original = null;

  try {
    api = await startApi();

    const anon = await putLinks([], []);
    check('unauthenticated PUT /me/card/links returns 401', anon.status === 401, `got ${anon.status}`);

    cookie = await login();
    const initial = await getCard(cookie);
    const initialBody = await initial.json();
    original = initialBody.card.links;
    check('seeded card starts with links', Array.isArray(original) && original.length > 0);

    // AC1: add
    let res = await putLinks(cookie, [
      ...original.map(({ id, label, url }) => ({ id, label, url })),
      { label: 'Mastodon', url: 'https://mastodon.example/@priya' },
    ]);
    let body = await res.json();
    check(
      'add appends a link',
      res.status === 200 && body.links.at(-1)?.label === 'Mastodon',
      `status ${res.status}`,
    );
    const withNew = body.links;

    // AC2: reorder + edit + remove atomically; positions become 0..n-1
    const head = withNew[withNew.length - 1]; // newest link moves to the front
    const rest = withNew.slice(0, -1).map(({ id, label, url }) => ({
      id,
      label: label === 'GitHub' ? 'GitHub (edited)' : label,
      url,
    }));
    const reordered = [head, ...rest].slice(0, withNew.length - 1); // drops one → remove
    res = await putLinks(cookie, reordered);
    body = await res.json();
    const expectedOrder = reordered.map((l) => l.label);
    const actualOrder = body.links.map((l) => l.label);
    check(
      'reorder/edit/remove applied in one call',
      res.status === 200 &&
        JSON.stringify(actualOrder) === JSON.stringify(expectedOrder) &&
        body.links.length === reordered.length,
      `status ${res.status} got=${actualOrder.join('|')}`,
    );

    // AC2: positions persisted as 0..n-1 in the database
    const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    const { rows: pos } = await db.query(
      `SELECT cl.position FROM card_links cl
         JOIN cards c ON c.id = cl.card_id
         JOIN users u ON u.id = c.user_id
        WHERE u.email = $1 ORDER BY cl.position`,
      [EMAIL],
    );
    await db.end();
    check(
      'positions stored as 0..n-1 in DB',
      pos.length === body.links.length && pos.every((r, i) => r.position === i),
      JSON.stringify(pos.map((r) => r.position)),
    );

    // AC2: persistence across a fresh request
    const again = await getCard(cookie);
    const againBody = await again.json();
    check(
      'order persists after refresh',
      JSON.stringify(againBody.card.links.map((l) => l.label)) === JSON.stringify(actualOrder),
    );

    // AC1 validation failures — each must leave the collection unchanged
    const before = againBody.card.links;
    const cases = [
      ['non-http(s)/mailto/tel URL', [{ label: 'x', url: 'javascript:alert(1)' }]],
      ['empty label', [{ label: '   ', url: 'https://x.example' }]],
      ['unknown field', [{ label: 'x', url: 'https://x.example', position: 5 }]],
      ['more than 20 links', Array.from({ length: 21 }, (_, i) => ({ label: `l${i}`, url: 'https://x.example' }))],
      ['unknown link id', [{ id: '00000000-0000-4000-8000-000000000000', label: 'x', url: 'https://x.example' }]],
    ];
    for (const [name, payload] of cases) {
      const r = await putLinks(cookie, payload);
      check(`${name} → 400`, r.status === 400, `got ${r.status}`);
    }
    const after = await (await getCard(cookie)).json();
    check(
      'failed PUTs change nothing (atomicity)',
      JSON.stringify(after.card.links) === JSON.stringify(before),
    );

    // AC3: public card carries the same stable order (public-safe: no ids)
    const pub = await (await fetch(`${BASE}/public/cards/priya`)).json();
    check(
      'public card links match owner order',
      JSON.stringify(pub.card.links.map((l) => l.label)) === JSON.stringify(actualOrder),
      JSON.stringify(pub.card.links?.map((l) => l.label)),
    );
    check(
      'public links expose an id, label and url only',
      pub.card.links.every((l) => Object.keys(l).sort().join(',') === 'id,label,url'),
      JSON.stringify(pub.card.links?.[0]),
    );
  } finally {
    // Restore the demo card's original links. Ids may no longer exist (the test
    // itself deletes rows), so restore WITHOUT ids — replace-all semantics.
    try {
      if (original && cookie) {
        const res = await putLinks(
          cookie,
          original.map(({ label, url }) => ({ label, url })),
        );
        if (!res.ok) console.error(`cleanup warning: restore failed with ${res.status}`);
      }
    } catch (err) {
      console.error(`cleanup warning: ${err.message}`);
    }
    api?.kill();
  }

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
