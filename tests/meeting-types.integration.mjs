// Integration tests for MZ-013 — meeting types 30/45/60.
// Self-contained: spawns its own API (NODE_ENV=test, :4100), uses the seeded
// demo owner, restores every mutation. Usage: npm run test:meeting-types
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

const getMine = (cookie) =>
  fetch(`${BASE}/me/meeting-types`, cookie ? { headers: { Cookie: cookie } } : undefined);

const putMine = (cookie, body) =>
  fetch(`${BASE}/me/meeting-types`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify(body),
  });

const getPublic = (handle) => fetch(`${BASE}/public/cards/${handle}/meeting-types`);

async function main() {
  if (!DATABASE_URL || !EMAIL || !PASSWORD) throw new Error('env required');

  let api;
  let cookie;
  let handle;
  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  let original = null;
  let otherUserId = null;

  try {
    api = await startApi();
    check('anonymous GET returns 401', (await getMine(null)).status === 401);
    check('anonymous PUT returns 401', (await putMine(null, { types: [] })).status === 401);
    check('unknown public handle returns 404', (await getPublic('zz-no-such-handle')).status === 404);

    cookie = await login();
    const { rows: owners } = await db.query('SELECT id, handle FROM users WHERE email = $1', [EMAIL]);
    handle = owners[0].handle;
    const initialRes = await getMine(cookie);
    const initial = await initialRes.json();
    original = initial.types;
    check(
      'seed exposes exactly 30/45/60',
      initial.types.map((t) => t.durationMinutes).join(',') === '30,45,60',
      JSON.stringify(initial.types),
    );
    check('all seeded types are active', initial.types.every((t) => t.isActive));

    const pub = await getPublic(handle);
    const pubBody = await pub.json();
    check('public endpoint returns active types', pub.status === 200 && pubBody.types.length === 3);
    check(
      'public projection hides owner/isActive fields',
      pubBody.types.every(
        (t) => Object.keys(t).sort().join(',') === 'durationMinutes,id,title',
      ),
      JSON.stringify(pubBody.types),
    );

    // AC1/AC2: disable 45 and verify the public flow only sees 30/60
    const disabled = initial.types.map((t) => ({ ...t, isActive: t.durationMinutes !== 45 }));
    const put = await putMine(cookie, { types: disabled });
    check('valid toggle accepted', put.status === 200, `got ${put.status}`);
    const after = await getMine(cookie).then((r) => r.json());
    check(
      'owner sees 45 disabled',
      after.types.find((t) => t.durationMinutes === 45)?.isActive === false,
      JSON.stringify(after.types),
    );
    const pubAfter = await getPublic(handle).then((r) => r.json());
    check(
      'public flow only shows active 30/60',
      pubAfter.types.map((t) => t.durationMinutes).join(',') === '30,60',
      JSON.stringify(pubAfter.types),
    );

    // AC3: unsupported durations / duplicates / mismatches are rejected
    const repl = (duration, patch) =>
      initial.types.map((t) => (t.durationMinutes === duration ? { ...t, ...patch } : t));
    const invalids = [
      ['unsupported duration 15', { types: repl(45, { durationMinutes: 15 }) }],
      ['unsupported duration 90', { types: repl(45, { durationMinutes: 90 }) }],
      ['duplicate 30', { types: repl(45, { durationMinutes: 30 }) }],
      ['missing 60', { types: initial.types.filter((t) => t.durationMinutes !== 60) }],
      ['wrong isActive type', { types: repl(45, { isActive: 'yes' }) }],
      ['empty title', { types: repl(45, { title: '   ' }) }],
      ['unknown field', { types: repl(45, { ownerId: 'x' }) }],
      ['body array', []],
      ['missing types', {}],
    ];
    for (const [name, body] of invalids) {
      const res = await putMine(cookie, body);
      check(`${name} rejected with 400`, res.status === 400, `got ${res.status}`);
    }

    const suffix = Date.now().toString(36);
    const { rows: others } = await db.query(
      `INSERT INTO users (email, password_hash, display_name, handle)
       VALUES ($1, 'x', 'Other Owner', 'types-other') RETURNING id`,
      [`types-${suffix}@example.test`],
    );
    otherUserId = others[0].id;
    const { rows: foreignTypes } = await db.query(
      `INSERT INTO meeting_types (owner_id, title, duration_minutes)
       VALUES ($1, 'Other 30', 30) RETURNING id`,
      [otherUserId],
    );
    const foreignId = foreignTypes[0].id;
    const foreign = await putMine(cookie, { types: repl(30, { id: foreignId }) });
    check('foreign meeting type id rejected with 400', foreign.status === 400, `got ${foreign.status}`);
    const own45 = initial.types.find((t) => t.durationMinutes === 45);
    const mismatched = await putMine(cookie, { types: repl(30, { id: own45.id }) });
    check('id/duration mismatch rejected with 400', mismatched.status === 400, `got ${mismatched.status}`);
    const still = await getMine(cookie).then((r) => r.json());
    check(
      'rejected updates changed nothing',
      JSON.stringify(still.types) === JSON.stringify(after.types),
      JSON.stringify(still.types),
    );
  } finally {
    if (cookie && original) {
      await putMine(cookie, { types: original }).catch(() => {});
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
