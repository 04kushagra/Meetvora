// Integration tests for MZ-005 — owner authorization.
// Self-contained: builds nothing, spawns its own API (NODE_ENV=test on :4100,
// NODE_ENV=development on :4101 for the route-gating check), seeds two owners'
// rows, proves cross-owner reads are blocked. Usage: npm run test:authz
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers';
import pg from 'pg';
import { loadEnv } from '../database/lib.mjs';

loadEnv();

const DATABASE_URL = process.env.DATABASE_URL;
const SECRET = process.env.SESSION_SECRET;
const EMAIL = process.env.DEMO_EMAIL;
const PASSWORD = process.env.DEMO_PASSWORD;
const COOKIE_NAME = 'meetvora_session';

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

function setCookiesOf(res) {
  if (typeof res.headers.getSetCookie === 'function') return res.headers.getSetCookie();
  const single = res.headers.get('set-cookie');
  return single ? [single] : [];
}

async function startApi(port, nodeEnv) {
  const child = spawn('node', ['apps/api/dist/main'], {
    env: { ...process.env, NODE_ENV: nodeEnv, API_PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://localhost:${port}/api/v1/health`);
      if (r.ok) return child;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => sleep(r, 500));
  }
  child.kill();
  throw new Error(`API (:${port}, ${nodeEnv}) did not start:\n${log}`);
}

async function login(base, email, password) {
  const res = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (res.status !== 200) throw new Error(`login failed: ${res.status}`);
  const raw = setCookiesOf(res).find((c) => c.startsWith(`${COOKIE_NAME}=`));
  return raw ? raw.split(';')[0] : null;
}

async function main() {
  if (!DATABASE_URL || !SECRET || !EMAIL || !PASSWORD) {
    throw new Error('DATABASE_URL, SESSION_SECRET, DEMO_EMAIL, DEMO_PASSWORD required');
  }

  const suffix = `${Date.now()}`;
  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();

  const ids = { bookings: [], leads: [], email_logs: [], meeting_types: [], ownerB: null };
  let testApi;
  let devApi;
  const TEST_PORT = 4100;
  const DEV_PORT = 4101;
  const TEST_BASE = `http://localhost:${TEST_PORT}/api/v1`;

  try {
    // --- Seed two owners with one row each in every scoped table ---
    const { rows: aRows } = await db.query('SELECT id FROM users WHERE email = $1', [EMAIL]);
    if (!aRows.length) throw new Error('demo owner missing — run db:seed first');
    const ownerA = aRows[0].id;

    const { rows: bRows } = await db.query(
      `INSERT INTO users (email, password_hash, display_name, handle, timezone)
       VALUES ($1, crypt($2, gen_salt('bf')), 'Owner B', $3, 'Asia/Kolkata')
       RETURNING id`,
      [`owner-b-${suffix}@example.test`, 'owner-b-pass-123', `ob${suffix}`],
    );
    ids.ownerB = bRows[0].id;

    const mkBooking = async (owner, reference) => {
      const { rows: mt } = await db.query(
        `INSERT INTO meeting_types (owner_id, title, duration_minutes)
         VALUES ($1, 'T', 30) RETURNING id`,
        [owner],
      );
      ids.meeting_types.push(mt[0].id);
      const { rows: b } = await db.query(
        `INSERT INTO bookings
           (owner_id, meeting_type_id, visitor_name, visitor_email, visitor_timezone,
            start_at, end_at, public_reference)
         VALUES ($1, $2, 'V', $3, 'Asia/Kolkata',
                 now() + interval '1 day', now() + interval '1 day 30 min', $4)
         RETURNING id`,
        [owner, mt[0].id, `v-${suffix}@example.test`, reference],
      );
      ids.bookings.push(b[0].id);
      return b[0].id;
    };
    const mkLead = async (owner) => {
      const { rows: l } = await db.query(
        `INSERT INTO leads (owner_id, normalized_email, display_email)
         VALUES ($1, $2, $2) RETURNING id`,
        [owner, `lead-${suffix}-${owner.slice(0, 8)}@example.test`],
      );
      ids.leads.push(l[0].id);
      return l[0].id;
    };
    const mkEmail = async (owner) => {
      const { rows: e } = await db.query(
        `INSERT INTO email_logs (owner_id, recipient_email, template_key, subject, event_key)
         VALUES ($1, $2, 't', 's', $3) RETURNING id`,
        [owner, `e-${suffix}@example.test`, `ek-${suffix}-${owner.slice(0, 8)}`],
      );
      ids.email_logs.push(e[0].id);
      return e[0].id;
    };

    const aBooking = await mkBooking(ownerA, `ref-a-${suffix}`);
    const bBooking = await mkBooking(ids.ownerB, `ref-b-${suffix}`);
    const aLead = await mkLead(ownerA);
    const bLead = await mkLead(ids.ownerB);
    const aEmail = await mkEmail(ownerA);
    const bEmail = await mkEmail(ids.ownerB);

    // --- Start the API under test (fixture route registered) ---
    testApi = await startApi(TEST_PORT, 'test');
    const cookieA = await login(TEST_BASE, EMAIL, PASSWORD);
    const cookieB = await login(TEST_BASE, `owner-b-${suffix}@example.test`, 'owner-b-pass-123');

    // AC2: unauthenticated → 401
    const anon = await fetch(`${TEST_BASE}/test/owner-scope/bookings`);
    check('unauthenticated request returns 401', anon.status === 401, `got ${anon.status}`);

    const getRows = async (table, cookie, qs = '') => {
      const res = await fetch(`${TEST_BASE}/test/owner-scope/${table}${qs}`, {
        headers: { Cookie: cookie },
      });
      return { status: res.status, rows: res.ok ? await res.json() : [] };
    };

    // AC3: cross-owner reads blocked for owner A
    const bk = await getRows('bookings', cookieA);
    check(
      'A: bookings scoped to A (B booking invisible)',
      bk.status === 200 &&
        bk.rows.some((r) => r.id === aBooking) &&
        !bk.rows.some((r) => r.id === bBooking),
      JSON.stringify({ status: bk.status, count: bk.rows.length }),
    );
    const ld = await getRows('leads', cookieA);
    check(
      'A: leads scoped to A (B lead invisible)',
      ld.status === 200 &&
        ld.rows.some((r) => r.id === aLead) &&
        !ld.rows.some((r) => r.id === bLead),
    );
    const em = await getRows('email_logs', cookieA);
    check(
      'A: email_logs scoped to A (B email invisible)',
      em.status === 200 &&
        em.rows.some((r) => r.id === aEmail) &&
        !em.rows.some((r) => r.id === bEmail),
    );

    // AC1: identity from session — client-supplied owner_id is ignored
    const forged = await getRows('bookings', cookieA, `?owner_id=${ids.ownerB}`);
    check(
      'client-supplied owner_id is ignored',
      forged.status === 200 &&
        !forged.rows.some((r) => r.id === bBooking) &&
        forged.rows.some((r) => r.id === aBooking),
    );

    // AC3 (other direction): owner B sees only B's rows
    const bkB = await getRows('bookings', cookieB);
    check(
      'B: bookings scoped to B (A booking invisible)',
      bkB.status === 200 &&
        bkB.rows.some((r) => r.id === bBooking) &&
        !bkB.rows.some((r) => r.id === aBooking),
    );

    // Unknown table → 404 (whitelist enforced, no SQL from raw input)
    const bad = await fetch(`${TEST_BASE}/test/owner-scope/users`, {
      headers: { Cookie: cookieA },
    });
    check('non-whitelisted table returns 404', bad.status === 404, `got ${bad.status}`);

    // Route gating: fixture must NOT exist outside NODE_ENV=test
    devApi = await startApi(DEV_PORT, 'development');
    const DEV_BASE = `http://localhost:${DEV_PORT}/api/v1`;
    const devRes = await fetch(`${DEV_BASE}/test/owner-scope/bookings`, {
      headers: { Cookie: cookieA },
    });
    check(
      'fixture route absent outside NODE_ENV=test',
      devRes.status === 404,
      `got ${devRes.status}`,
    );
  } finally {
    // --- Cleanup test data ---
    try {
      for (const [table, list] of Object.entries(ids)) {
        if (table === 'ownerB') continue;
        for (const id of list) await db.query(`DELETE FROM ${table} WHERE id = $1`, [id]);
      }
      if (ids.ownerB) await db.query('DELETE FROM users WHERE id = $1', [ids.ownerB]);
    } catch (err) {
      console.error(`cleanup warning: ${err.message}`);
    }
    await db.end();
    testApi?.kill();
    devApi?.kill();
  }

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
