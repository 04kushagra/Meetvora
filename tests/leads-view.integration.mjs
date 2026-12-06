// Integration tests for MZ-020 — owner-scoped captured leads list.
// Spawns its own API (NODE_ENV=test, :4100), seeds two owners' leads, verifies
// authentication/scoping, field projection, ordering, search and the fact that
// anonymous events never become identifiable leads. Usage: npm run test:leads:view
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

function setCookiesOf(res) {
  if (typeof res.headers.getSetCookie === 'function') return res.headers.getSetCookie();
  const single = res.headers.get('set-cookie');
  return single ? [single] : [];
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

async function login(email, password) {
  const res = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (res.status !== 200) throw new Error(`login failed: ${res.status}`);
  const raw = setCookiesOf(res).find((c) => c.startsWith(`${COOKIE_NAME}=`));
  if (!raw) throw new Error('session cookie missing');
  return raw.split(';')[0];
}

const getLeads = (cookie, query = '') =>
  fetch(`${BASE}/me/leads${query}`, { headers: { cookie } });

async function main() {
  if (!DATABASE_URL || !EMAIL || !PASSWORD) throw new Error('env required');

  let api;
  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  const suffix = Date.now().toString(36);
  const prefix = `leads-view-${suffix}`;
  const ownerBEmail = `leads-owner-b-${suffix}@example.test`;
  const ownerBHandle = `lb${suffix}`;
  let ownerBId = null;
  let ownerAId = null;

  try {
    api = await startApi();
    const { rows: ownersA } = await db.query('SELECT id, handle FROM users WHERE email = $1', [EMAIL]);
    const ownerA = ownersA[0];
    ownerAId = ownerA.id;

    const { rows: ownersB } = await db.query(
      `INSERT INTO users (email, password_hash, display_name, handle, timezone)
       VALUES ($1, crypt($2, gen_salt('bf')), 'Lead Owner B', $3, 'Asia/Tokyo')
       RETURNING id`,
      [ownerBEmail, 'owner-b-leads-pass-123', ownerBHandle],
    );
    ownerBId = ownersB[0].id;

    const alphaEmail = `${prefix}-alpha@example.test`;
    const betaEmail = `${prefix}-beta@example.test`;
    const alphaDisplay = `${prefix}-Alpha@Example.Test`;
    const firstSeen = new Date(Date.now() - 3 * 24 * 60 * 60_000).toISOString();
    const betaLastSeen = new Date(Date.now() - 60 * 60_000).toISOString();
    const alphaLastSeen = new Date(Date.now() - 2 * 24 * 60 * 60_000).toISOString();
    await db.query(
      `INSERT INTO leads
         (owner_id, normalized_email, display_email, name, source, first_seen_at, last_seen_at)
       VALUES ($1, $2, $3, 'Alice Alpha', 'booking', $4, $5),
              ($1, $6, $6, NULL, 'booking', $7, $8)`,
      [
        ownerA.id,
        alphaEmail,
        alphaDisplay,
        firstSeen,
        alphaLastSeen,
        betaEmail,
        new Date(Date.now() - 2 * 24 * 60 * 60_000).toISOString(),
        betaLastSeen,
      ],
    );
    // Same normalized email under another owner must remain a separate lead.
    await db.query(
      `INSERT INTO leads (owner_id, normalized_email, display_email, name, source)
       VALUES ($1, $2, 'Owner B Alpha', 'Alice B', 'booking')`,
      [ownerBId, alphaEmail],
    );

    const cookieA = await login(EMAIL, PASSWORD);
    const cookieB = await login(ownerBEmail, 'owner-b-leads-pass-123');

    // AC3: unauthenticated and cross-owner access.
    const anon = await getLeads('');
    check('unauthenticated leads request returns 401', anon.status === 401, `got ${anon.status}`);

    const resA = await getLeads(cookieA);
    const bodyA = await resA.json();
    check('owner can list leads', resA.status === 200, `got ${resA.status}`);
    const leadsA = bodyA.leads ?? [];
    check(
      'list contains only this owner’s two matching leads',
      leadsA.length === 2 &&
        leadsA.every((lead) => [alphaEmail, betaEmail].includes(lead.email.toLowerCase())) &&
        !leadsA.some((lead) => lead.name === 'Alice B'),
      JSON.stringify(leadsA),
    );
    check(
      'leads are ordered by last seen descending',
      leadsA[0]?.email.toLowerCase() === betaEmail &&
        leadsA[1]?.email.toLowerCase() === alphaEmail,
      JSON.stringify(leadsA.map((lead) => lead.email)),
    );
    check(
      'fields include name/email/source/first/last seen with ISO timestamps',
      leadsA.some(
        (lead) =>
          lead.name === 'Alice Alpha' &&
          lead.email === alphaDisplay &&
          lead.source === 'booking' &&
          lead.firstSeenAt === firstSeen &&
          lead.lastSeenAt === alphaLastSeen,
      ) &&
        leadsA.some(
          (lead) =>
            lead.name === null &&
            lead.email === betaEmail &&
            lead.lastSeenAt === betaLastSeen,
        ),
      JSON.stringify(leadsA),
    );
    check(
      'response hides owner and normalized-email internals',
      leadsA.every(
        (lead) =>
          Object.keys(lead).sort().join(',') ===
          'email,firstSeenAt,id,lastSeenAt,name,source',
      ),
      JSON.stringify(leadsA[0]),
    );

    const resB = await getLeads(cookieB);
    const bodyB = await resB.json();
    check(
      'owner B sees only their own lead even with the same normalized email',
      resB.status === 200 &&
        bodyB.leads.length === 1 &&
        bodyB.leads[0].name === 'Alice B' &&
        bodyB.leads[0].email === 'Owner B Alpha',
      JSON.stringify(bodyB.leads),
    );

    // AC3: simple search on name/email, case-insensitive.
    const byName = await getLeads(cookieA, '?q=ALICE%20alpha').then((r) => r.json());
    check(
      'search matches a name case-insensitively',
      byName.leads.length === 1 && byName.leads[0].name === 'Alice Alpha',
      JSON.stringify(byName.leads),
    );
    const byEmail = await getLeads(cookieA, '?q=BETA%40EXAMPLE').then((r) => r.json());
    check(
      'search matches an email case-insensitively',
      byEmail.leads.length === 1 && byEmail.leads[0].email === betaEmail,
      JSON.stringify(byEmail.leads),
    );
    const noMatch = await getLeads(cookieA, '?q=zzz-no-such-lead').then((r) => r.json());
    check('search with no match returns an empty list', noMatch.leads.length === 0);
    const ownerBLookup = await getLeads(cookieA, `?q=${encodeURIComponent('Alice B')}`).then(
      (r) => r.json(),
    );
    check('search cannot reveal another owner’s lead', ownerBLookup.leads.length === 0);

    const repeated = await getLeads(cookieA, '?q=a&q=b');
    check('repeated q parameter returns 400', repeated.status === 400, `got ${repeated.status}`);
    const tooLong = await getLeads(cookieA, `?q=${'x'.repeat(101)}`);
    check('q longer than 100 chars returns 400', tooLong.status === 400, `got ${tooLong.status}`);

    // AC2: anonymous engagement events never create identifiable leads.
    const { rows: before } = await db.query(
      'SELECT count(*)::int AS n FROM leads WHERE owner_id = $1',
      [ownerA.id],
    );
    const event = await fetch(`${BASE}/public/cards/${ownerA.handle}/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'card_save' }),
    });
    check('anonymous card save succeeds', event.status === 204, `got ${event.status}`);
    const { rows: after } = await db.query(
      'SELECT count(*)::int AS n FROM leads WHERE owner_id = $1',
      [ownerA.id],
    );
    const afterList = await getLeads(cookieA).then((r) => r.json());
    check(
      'anonymous events do not appear as or create leads',
      before[0].n === after[0].n &&
        afterList.leads.length === 2 &&
        !afterList.leads.some((lead) => lead.source === 'card_save'),
      JSON.stringify({ before: before[0].n, after: after[0].n, leads: afterList.leads.length }),
    );
  } finally {
    if (ownerAId) {
      await db
        .query('DELETE FROM leads WHERE owner_id = $1 AND normalized_email LIKE $2', [
          ownerAId,
          `${prefix}%`,
        ])
        .catch(() => {});
      await db
        .query(
          `DELETE FROM activity_events
            WHERE owner_id = $1 AND event_type = 'card_save'
              AND created_at > now() - interval '5 minutes'`,
          [ownerAId],
        )
        .catch(() => {});
    }
    if (ownerBId) {
      await db.query('DELETE FROM users WHERE id = $1', [ownerBId]).catch(() => {});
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
