// Integration tests for MZ-010 — unique personal handles.
// Self-contained: spawns its own API (NODE_ENV=test, :4100), uses the seeded
// demo owner, restores every mutation. Usage: npm run test:handle
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers';
import pg from 'pg';
import { loadEnv } from '../database/lib.mjs';

loadEnv();

const DATABASE_URL = process.env.DATABASE_URL;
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

const patch = (cookie, body) =>
  fetch(`${BASE}/me/card`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify(body),
  });

const getPublic = (handle) => fetch(`${BASE}/public/cards/${encodeURIComponent(handle)}`);

async function main() {
  if (!DATABASE_URL || !EMAIL || !PASSWORD) throw new Error('env required');

  let api;
  let cookie;
  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  let original = null;
  let otherUserId = null;

  try {
    api = await startApi();
    cookie = await login();

    const me = await fetch(`${BASE}/me/card`, { headers: { Cookie: cookie } }).then((r) => r.json());
    original = me.card.handle;
    check('seeded handle is valid', /^[a-z0-9][a-z0-9_-]{2,29}$/.test(original), original);

    // AC1: normalization + persistence + case-insensitive public lookup
    const upper = 'PRIYA-TEST';
    const changed = await patch(cookie, { handle: upper });
    const changedBody = await changed.json();
    check('valid handle accepted', changed.status === 200, `got ${changed.status}`);
    check(
      'handle is stored lowercase',
      changedBody.card?.handle === 'priya-test',
      String(changedBody.card?.handle),
    );
    check('new handle resolves publicly', (await getPublic('PRIYA-TEST')).status === 200);
    check('old handle no longer resolves', (await getPublic(original)).status === 404);

    const restored = await patch(cookie, { handle: original });
    check('original handle can be restored', restored.status === 200, `got ${restored.status}`);

    // AC1: reserved terms (case-insensitive)
    for (const reserved of ['admin', 'API', 'login', 'dashboard', 'settings']) {
      const res = await patch(cookie, { handle: reserved });
      const body = await res.json();
      check(
        `reserved handle "${reserved}" rejected with 400`,
        res.status === 400 && /reserved/i.test(String(body.message)),
        `got ${res.status} ${JSON.stringify(body)}`,
      );
    }

    // AC1: format validation
    for (const invalid of ['ab', '-abc', 'abc!', 'a'.repeat(31), '', null, 123]) {
      const res = await patch(cookie, { handle: invalid });
      check(`invalid handle ${JSON.stringify(invalid)} rejected with 400`, res.status === 400, `got ${res.status}`);
    }

    // AC1: case-insensitive uniqueness across owners
    const suffix = Date.now().toString(36);
    const { rows: created } = await db.query(
      `INSERT INTO users (email, password_hash, display_name, handle)
       VALUES ($1, 'x', 'Other Owner', 'taken-handle') RETURNING id`,
      [`handle-test-${suffix}@example.test`],
    );
    otherUserId = created[0].id;
    const conflict = await patch(cookie, { handle: 'TAKEN-HANDLE' });
    const conflictBody = await conflict.json();
    check(
      'handle taken by another owner returns 409',
      conflict.status === 409 && /taken/i.test(String(conflictBody.message)),
      `got ${conflict.status} ${JSON.stringify(conflictBody)}`,
    );
    const still = await fetch(`${BASE}/me/card`, { headers: { Cookie: cookie } }).then((r) => r.json());
    check('failed handle update changes nothing', still.card.handle === original, String(still.card.handle));

    // AC3: unknown handle stays a 404, never another profile
    check('unknown handle returns 404', (await getPublic('zz-no-such-handle')).status === 404);
  } finally {
    if (cookie && original) {
      await patch(cookie, { handle: original }).catch(() => {});
    }
    if (otherUserId) {
      await db.query('DELETE FROM users WHERE id = $1', [otherUserId]).catch(() => {});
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
