// Integration tests for MZ-012 — weekly availability editor.
// Self-contained: spawns its own API (NODE_ENV=test, :4100), uses the seeded
// demo owner, restores every mutation. Usage: npm run test:availability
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

const getSchedule = (cookie) =>
  fetch(`${BASE}/me/availability`, cookie ? { headers: { Cookie: cookie } } : undefined);

const putSchedule = (cookie, body) =>
  fetch(`${BASE}/me/availability`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify(body),
  });

async function main() {
  if (!DATABASE_URL || !EMAIL || !PASSWORD) throw new Error('env required');

  let api;
  let cookie;
  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  let original = null;

  try {
    api = await startApi();

    // AC3 precondition: auth required
    check('anonymous GET returns 401', (await getSchedule(null)).status === 401);
    check('anonymous PUT returns 401', (await putSchedule(null, { rules: [] })).status === 401);

    cookie = await login();
    const initialRes = await getSchedule(cookie);
    const initial = await initialRes.json();
    original = initial.rules;
    check('GET returns owner timezone', initial.timezone === 'Asia/Kolkata', initial.timezone);
    check(
      'seed is Mon–Fri 09:00–17:00 active',
      initial.rules.length === 5 &&
        initial.rules.every(
          (r) => r.weekday >= 1 && r.weekday <= 5 && r.start === '09:00' && r.end === '17:00' && r.isActive,
        ),
      JSON.stringify(initial.rules),
    );

    // AC1/AC2: save split, weekend and inactive-day rules
    const custom = [
      { weekday: 1, start: '10:00', end: '12:00', isActive: true },
      { weekday: 1, start: '13:00', end: '15:30', isActive: true },
      { weekday: 6, start: '09:00', end: '10:00', isActive: true },
      { weekday: 0, start: '09:00', end: '17:00', isActive: false },
    ];
    const put = await putSchedule(cookie, { rules: custom });
    const putBody = await put.json();
    check('valid schedule accepted', put.status === 200, `got ${put.status} ${JSON.stringify(putBody)}`);
    check(
      'response returns the saved rules sorted by weekday',
      JSON.stringify(putBody.rules) ===
        JSON.stringify([
          custom[3],
          custom[0],
          custom[1],
          custom[2],
        ]),
      JSON.stringify(putBody.rules),
    );
    const after = await getSchedule(cookie).then((r) => r.json());
    check('rules persist (replace semantics)', JSON.stringify(after.rules) === JSON.stringify(putBody.rules));
    const { rows: dbRows } = await db.query(
      `SELECT weekday, to_char(start_local, 'HH24:MI') AS start,
              to_char(end_local, 'HH24:MI') AS end, is_active
         FROM availability_rules WHERE owner_id =
           (SELECT id FROM users WHERE email = $1)
        ORDER BY weekday, start_local`,
      [EMAIL],
    );
    check(
      'database rows match the saved schedule',
      JSON.stringify(dbRows.map((r) => ({ ...r, isActive: r.is_active, is_active: undefined }))) ===
        JSON.stringify([
          { weekday: 0, start: '09:00', end: '17:00', isActive: false },
          { weekday: 1, start: '10:00', end: '12:00', isActive: true },
          { weekday: 1, start: '13:00', end: '15:30', isActive: true },
          { weekday: 6, start: '09:00', end: '10:00', isActive: true },
        ]),
      JSON.stringify(dbRows),
    );

    // AC2: overlapping active windows in one day are rejected atomically
    const overlap = await putSchedule(cookie, {
      rules: [
        { weekday: 2, start: '09:00', end: '12:00', isActive: true },
        { weekday: 2, start: '11:00', end: '13:00', isActive: true },
      ],
    });
    check('overlapping windows rejected with 400', overlap.status === 400, `got ${overlap.status}`);
    const unchanged = await getSchedule(cookie).then((r) => r.json());
    check('rejected PUT changes nothing', JSON.stringify(unchanged.rules) === JSON.stringify(after.rules));

    // AC1: invalid rules are rejected
    const invalids = [
      ['missing rules', {}],
      ['rules not array', { rules: {} }],
      ['too many rules', { rules: Array.from({ length: 22 }, () => ({ weekday: 1, start: '09:00', end: '10:00', isActive: true })) }],
      ['weekday 7', { rules: [{ weekday: 7, start: '09:00', end: '10:00', isActive: true }] }],
      ['weekday string', { rules: [{ weekday: '1', start: '09:00', end: '10:00', isActive: true }] }],
      ['start 9:00', { rules: [{ weekday: 1, start: '9:00', end: '10:00', isActive: true }] }],
      ['end 24:00', { rules: [{ weekday: 1, start: '09:00', end: '24:00', isActive: true }] }],
      ['equal start/end', { rules: [{ weekday: 1, start: '10:00', end: '10:00', isActive: true }] }],
      ['end before start', { rules: [{ weekday: 1, start: '10:00', end: '09:00', isActive: true }] }],
      ['isActive string', { rules: [{ weekday: 1, start: '09:00', end: '10:00', isActive: 'yes' }] }],
      ['unknown field', { rules: [{ weekday: 1, start: '09:00', end: '10:00', isActive: true, timezone: 'UTC' }] }],
      ['rule not object', { rules: ['x'] }],
      ['body array', []],
    ];
    for (const [name, body] of invalids) {
      const res = await putSchedule(cookie, body);
      check(`${name} rejected with 400`, res.status === 400, `got ${res.status}`);
    }
    const still = await getSchedule(cookie).then((r) => r.json());
    check('all rejected PUTs changed nothing', JSON.stringify(still.rules) === JSON.stringify(after.rules));
  } finally {
    if (cookie && original) {
      await putSchedule(cookie, { rules: original }).catch(() => {});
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
