// Integration tests for MZ-027 — simulated email records.
// Spawns its own API (NODE_ENV=test, :4100), drives real public bookings and a
// cancellation for an isolated owner, verifies confirmation/new-lead/
// cancellation records, dedupe, owner-only list access and simulation status,
// then cleans up. Usage: npm run test:emails
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers';
import pg from 'pg';
import { loadEnv } from '../database/lib.mjs';

loadEnv();

const DATABASE_URL = process.env.DATABASE_URL;
const PORT = 4100;
const BASE = `http://localhost:${PORT}/api/v1`;
const COOKIE_NAME = 'meetvora_session';
const OWNER_TZ = 'Asia/Kolkata';
const DAY_MS = 24 * 60 * 60 * 1000;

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
  const raw = setCookiesOf(res).find((cookie) => cookie.startsWith(`${COOKIE_NAME}=`));
  if (!raw) throw new Error('session cookie missing');
  return raw.split(';')[0];
}

const getEmails = (cookie) =>
  fetch(`${BASE}/me/emails`, { headers: cookie ? { cookie } : {} });

const getSlots = (handle, params) =>
  fetch(`${BASE}/public/cards/${handle}/slots?${new URLSearchParams(params)}`);

const postBooking = (handle, body) =>
  fetch(`${BASE}/public/cards/${handle}/bookings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

const cancelBooking = (reference, token) =>
  fetch(`${BASE}/public/bookings/${reference}/cancel`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  });

function futureDate(days = 14) {
  const date = new Date(Date.now() + days * DAY_MS);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: OWNER_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

async function storedEmails(db, ownerId) {
  const { rows } = await db.query(
    `SELECT id, recipient_email, template_key, subject, body_text,
            delivery_mode, status, event_key, created_at
       FROM email_logs
      WHERE owner_id = $1
      ORDER BY created_at, id`,
    [ownerId],
  );
  return rows;
}

async function main() {
  if (!DATABASE_URL) throw new Error('DATABASE_URL is required');

  let api;
  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  const suffix = Date.now().toString(36);
  const ownerAEmail = `emails-a-${suffix}@example.test`;
  const ownerAHandle = `eml${suffix}`;
  const ownerAPassword = 'emails-owner-a-pass-123';
  const ownerBEmail = `emails-b-${suffix}@example.test`;
  const ownerBHandle = `emn${suffix}`;
  const ownerBPassword = 'emails-owner-b-pass-123';
  const guestDisplay = `Guest-Email-${suffix}@Example.Test`;
  const guestNormalized = guestDisplay.toLowerCase();
  let ownerAId = null;
  let ownerBId = null;

  try {
    api = await startApi();

    const { rows: ownersA } = await db.query(
      `INSERT INTO users (email, password_hash, display_name, handle, timezone)
       VALUES ($1, crypt($2, gen_salt('bf')), 'Email A', $3, $4)
       RETURNING id`,
      [ownerAEmail, ownerAPassword, ownerAHandle, OWNER_TZ],
    );
    ownerAId = ownersA[0].id;
    await db.query('INSERT INTO cards (user_id, is_published) VALUES ($1, TRUE)', [ownerAId]);
    const { rows: typesA } = await db.query(
      "INSERT INTO meeting_types (owner_id, title, duration_minutes) VALUES ($1, 'Discovery Call', 30) RETURNING id",
      [ownerAId],
    );
    const typeAId = typesA[0].id;
    await db.query(
      `INSERT INTO availability_rules (owner_id, weekday, start_local, end_local)
       SELECT $1, generate_series(0, 6), '09:00', '17:00'`,
      [ownerAId],
    );

    const { rows: ownersB } = await db.query(
      `INSERT INTO users (email, password_hash, display_name, handle, timezone)
       VALUES ($1, crypt($2, gen_salt('bf')), 'Email B', $3, 'Asia/Tokyo')
       RETURNING id`,
      [ownerBEmail, ownerBPassword, ownerBHandle],
    );
    ownerBId = ownersB[0].id;
    await db.query('INSERT INTO cards (user_id) VALUES ($1)', [ownerBId]);
    await db.query(
      `INSERT INTO email_logs (owner_id, recipient_email, template_key, subject, body_text, event_key)
       VALUES ($1, $2, 'new_lead', 'Owner B only', 'B record', $3)`,
      [ownerBId, ownerBEmail, `new_lead:b-${suffix}:owner`],
    );

    const slotsRes = await getSlots(ownerAHandle, {
      date: futureDate(),
      duration: '30',
      timezone: OWNER_TZ,
    });
    const slotsBody = await slotsRes.json();
    const slots = slotsBody.slots ?? [];
    check(
      'public slot fixture is available for real bookings',
      slotsRes.status === 200 && slots.length >= 3,
      JSON.stringify(slotsBody),
    );

    const firstBody = {
      name: 'Nina Mailer',
      email: guestDisplay,
      meetingTypeId: typeAId,
      startAt: slots[0].startAt,
      timezone: OWNER_TZ,
    };
    const firstRes = await postBooking(ownerAHandle, firstBody);
    const first = (await firstRes.json()).booking ?? {};
    check('new public booking succeeds', firstRes.status === 201, `got ${firstRes.status}`);

    const cookieA = await login(ownerAEmail, ownerAPassword);
    const cookieB = await login(ownerBEmail, ownerBPassword);

    const anon = await getEmails('');
    check('unauthenticated email list returns 401', anon.status === 401, `got ${anon.status}`);

    const storedFirst = await storedEmails(db, ownerAId);
    const confirmation = storedFirst.find((row) => row.template_key === 'booking_confirmation');
    const leadEmail = storedFirst.find((row) => row.template_key === 'new_lead');
    check(
      'first booking records visitor confirmation and owner new-lead emails',
      storedFirst.length === 2 &&
        confirmation?.recipient_email === guestDisplay &&
        confirmation.subject.includes('Discovery Call') &&
        confirmation.body_text.includes(first.reference) &&
        confirmation.body_text.includes('Nina Mailer') &&
        leadEmail?.recipient_email === ownerAEmail &&
        leadEmail.subject.includes('Nina Mailer') &&
        leadEmail.body_text.includes(guestDisplay),
      JSON.stringify(storedFirst),
    );
    check(
      'email records carry template, timestamp and simulated-only status',
      storedFirst.every(
        (row) =>
          row.delivery_mode === 'simulated' &&
          row.status === 'simulated' &&
          row.template_key.length > 0 &&
          row.subject.length > 0 &&
          row.created_at instanceof Date,
      ),
      JSON.stringify(storedFirst.map((row) => ({ ...row, body_text: undefined }))),
    );
    check(
      'booking email event keys are unique',
      new Set(storedFirst.map((row) => row.event_key)).size === 2,
      JSON.stringify(storedFirst.map((row) => row.event_key)),
    );

    const { rows: bookingMeta } = await db.query(
      'SELECT id, lead_id FROM bookings WHERE public_reference = $1',
      [first.reference],
    );
    check(
      'confirmation and lead email keys point at the booking and lead',
      bookingMeta[0] &&
        storedFirst.some(
          (row) => row.event_key === `booking_confirmed:${bookingMeta[0].id}:visitor`,
        ) &&
        storedFirst.some((row) => row.event_key === `new_lead:${bookingMeta[0].lead_id}:owner`),
      JSON.stringify({ keys: storedFirst.map((row) => row.event_key), meta: bookingMeta[0] }),
    );

    const secondRes = await postBooking(ownerAHandle, {
      ...firstBody,
      email: guestNormalized,
      startAt: slots[1].startAt,
    });
    const second = (await secondRes.json()).booking ?? {};
    check('second public booking succeeds', secondRes.status === 201, `got ${secondRes.status}`);
    const storedSecond = await storedEmails(db, ownerAId);
    check(
      'repeat email adds a confirmation but no duplicate lead email',
      storedSecond.length === 3 &&
        storedSecond.filter((row) => row.template_key === 'booking_confirmation').length === 2 &&
        storedSecond.filter((row) => row.template_key === 'new_lead').length === 1,
      JSON.stringify(storedSecond.map((row) => row.template_key)),
    );

    const retryRes = await postBooking(ownerAHandle, firstBody);
    const afterRetry = await storedEmails(db, ownerAId);
    check(
      'retried booking request adds no email record',
      retryRes.status === 409 && afterRetry.length === 3,
      JSON.stringify({ status: retryRes.status, emails: afterRetry.length }),
    );

    const cancelRes = await cancelBooking(second.reference, second.accessToken);
    check('cancellation succeeds', cancelRes.status === 200, `got ${cancelRes.status}`);
    const afterCancel = await storedEmails(db, ownerAId);
    const cancellation = afterCancel.find((row) => row.template_key === 'booking_cancelled');
    check(
      'cancellation records one simulated visitor email',
      afterCancel.length === 4 &&
        cancellation?.recipient_email === guestNormalized &&
        cancellation.subject.includes('Discovery Call') &&
        cancellation.body_text.includes(second.reference) &&
        cancellation.delivery_mode === 'simulated' &&
        cancellation.status === 'simulated',
      JSON.stringify(afterCancel.map((row) => ({ ...row, body_text: undefined }))),
    );

    const repeatCancelRes = await cancelBooking(second.reference, second.accessToken);
    const afterRepeatCancel = await storedEmails(db, ownerAId);
    check(
      'repeated cancellation adds no duplicate email',
      repeatCancelRes.status === 200 && afterRepeatCancel.length === 4,
      JSON.stringify({ status: repeatCancelRes.status, emails: afterRepeatCancel.length }),
    );

    const listRes = await getEmails(cookieA);
    const list = await listRes.json();
    check('owner email list succeeds', listRes.status === 200, `got ${listRes.status}`);
    check(
      'list returns all four simulated records newest first',
      list.emails?.length === 4 &&
        list.emails[0].templateKey === 'booking_cancelled' &&
        list.emails.filter((email) => email.templateKey === 'booking_confirmation').length === 2 &&
        list.emails.filter((email) => email.templateKey === 'new_lead').length === 1,
      JSON.stringify(list.emails?.map((email) => email.templateKey)),
    );
    check(
      'email rows expose recipient, subject, template, timestamp and simulated status',
      list.emails.every(
        (email) =>
          typeof email.recipientEmail === 'string' &&
          typeof email.subject === 'string' &&
          typeof email.templateKey === 'string' &&
          typeof email.createdAt === 'string' &&
          !Number.isNaN(new Date(email.createdAt).getTime()) &&
          email.deliveryMode === 'simulated' &&
          email.status === 'simulated',
      ),
      JSON.stringify(list.emails?.[0]),
    );
    check(
      'email rows expose only owner-safe fields',
      JSON.stringify(Object.keys(list.emails[0]).sort()) ===
        JSON.stringify([
          'bodyText',
          'bookingReference',
          'createdAt',
          'deliveryMode',
          'id',
          'recipientEmail',
          'status',
          'subject',
          'templateKey',
        ]),
      Object.keys(list.emails[0]).join(','),
    );

    const bRes = await getEmails(cookieB);
    const b = await bRes.json();
    check(
      'owner B sees only their own email record',
      bRes.status === 200 &&
        b.emails?.length === 1 &&
        b.emails[0].subject === 'Owner B only' &&
        b.emails[0].recipientEmail === ownerBEmail,
      JSON.stringify(b),
    );
  } finally {
    if (ownerAId) await db.query('DELETE FROM users WHERE id = $1', [ownerAId]).catch(() => {});
    if (ownerBId) await db.query('DELETE FROM users WHERE id = $1', [ownerBId]).catch(() => {});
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
