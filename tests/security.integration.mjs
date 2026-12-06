// Integration tests for MZ-028 — API input validation, secure defaults and
// rate limits. Spawns its own API (:4100) with captured stdout/stderr, creates
// isolated owners and exercises validation failures, token secrecy, login /
// booking / cancellation rate limits and status transitions.
// Usage: npm run test:security
import { spawn } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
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

async function startApi(logs) {
  const child = spawn('node', ['apps/api/dist/main'], {
    env: { ...process.env, NODE_ENV: 'test', API_PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => (logs.text += d));
  child.stderr.on('data', (d) => (logs.text += d));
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
  throw new Error(`API did not start:\n${logs.text}`);
}

async function login(email, password) {
  const res = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const cookies = setCookiesOf(res);
  const raw = cookies.find((cookie) => cookie.startsWith(`${COOKIE_NAME}=`));
  return {
    res,
    body: await res.json().catch(() => ({})),
    cookies,
    cookie: raw ? raw.split(';')[0] : null,
    token: raw ? decodeURIComponent(raw.split(';')[0].slice(COOKIE_NAME.length + 1)) : null,
  };
}

const patchCard = (cookie, body) =>
  fetch(`${BASE}/me/card`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify(body),
  });

const putLinks = (cookie, links) =>
  fetch(`${BASE}/me/card/links`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify(links),
  });

const getSlots = (handle, params) =>
  fetch(`${BASE}/public/cards/${handle}/slots?${new URLSearchParams(params)}`);

const postBooking = (handle, body) =>
  fetch(`${BASE}/public/cards/${handle}/bookings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

const postEvent = (handle, body) =>
  fetch(`${BASE}/public/cards/${handle}/events`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

const cancelBooking = (reference, body) =>
  fetch(`${BASE}/public/bookings/${reference}/cancel`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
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

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function sessionHash(value) {
  return createHmac('sha256', process.env.SESSION_SECRET).update(value).digest('base64url');
}

async function main() {
  if (!DATABASE_URL) throw new Error('DATABASE_URL is required');
  if (!process.env.SESSION_SECRET) throw new Error('SESSION_SECRET is required');

  const logs = { text: '' };
  let api;
  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  const suffix = Date.now().toString(36);
  const ownerEmail = `security-${suffix}@example.test`;
  const ownerHandle = `sec${suffix}`;
  const ownerPassword = 'security-owner-pass-123';
  const limitedEmail = `security-limited-${suffix}@example.test`;
  const limitedHandle = `sel${suffix}`;
  const limitedPassword = 'security-limited-pass-123';
  let ownerId = null;
  let limitedId = null;

  try {
    api = await startApi(logs);

    const { rows: owners } = await db.query(
      `INSERT INTO users (email, password_hash, display_name, handle, timezone)
       VALUES ($1, crypt($2, gen_salt('bf')), 'Security Owner', $3, $4)
       RETURNING id`,
      [ownerEmail, ownerPassword, ownerHandle, OWNER_TZ],
    );
    ownerId = owners[0].id;
    await db.query('INSERT INTO cards (user_id, is_published) VALUES ($1, TRUE)', [ownerId]);
    const { rows: types } = await db.query(
      "INSERT INTO meeting_types (owner_id, title, duration_minutes) VALUES ($1, 'Discovery Call', 30) RETURNING id",
      [ownerId],
    );
    const typeId = types[0].id;
    await db.query(
      `INSERT INTO availability_rules (owner_id, weekday, start_local, end_local)
       SELECT $1, generate_series(0, 6), '09:00', '17:00'`,
      [ownerId],
    );

    const { rows: limited } = await db.query(
      `INSERT INTO users (email, password_hash, display_name, handle, timezone)
       VALUES ($1, crypt($2, gen_salt('bf')), 'Rate Limited', $3, 'Asia/Tokyo')
       RETURNING id`,
      [limitedEmail, limitedPassword, limitedHandle],
    );
    limitedId = limited[0].id;
    await db.query('INSERT INTO cards (user_id) VALUES ($1)', [limitedId]);

    const session = await login(ownerEmail, ownerPassword);
    check('owner can sign in for the validation sweep', session.res.status === 200);
    check(
      'session cookie is HttpOnly and SameSite',
      session.cookies.some(
        (cookie) => cookie.includes('HttpOnly') && cookie.includes('SameSite=Lax'),
      ),
      JSON.stringify(session.cookies),
    );

    const slotsRes = await getSlots(ownerHandle, {
      date: futureDate(),
      duration: '30',
      timezone: OWNER_TZ,
    });
    const slots = (await slotsRes.json()).slots ?? [];
    check('fixture exposes bookable slots', slotsRes.status === 200 && slots.length > 0);

    const email = `guest-${suffix}@example.test`;
    const validBooking = {
      name: 'Security Guest',
      email,
      meetingTypeId: typeId,
      startAt: slots[0].startAt,
      timezone: OWNER_TZ,
    };
    const bookingRes = await postBooking(ownerHandle, validBooking);
    const booking = (await bookingRes.json()).booking ?? {};
    check('valid public booking succeeds', bookingRes.status === 201, `got ${bookingRes.status}`);

    // --- input validation -------------------------------------------------
    const invalidSlots = await Promise.all([
      getSlots(ownerHandle, { date: futureDate(), duration: '61', timezone: OWNER_TZ }),
      getSlots(ownerHandle, { date: '2026-02-30', duration: '30', timezone: OWNER_TZ }),
      getSlots(ownerHandle, {
        date: futureDate(),
        duration: '30',
        timezone: 'Mars/Olympus',
      }),
    ]);
    check(
      'slots reject unsupported durations, impossible dates and bad IANA zones',
      invalidSlots.every((res) => res.status === 400),
      JSON.stringify(invalidSlots.map((res) => res.status)),
    );

    const invalidBookings = await Promise.all([
      postBooking(ownerHandle, { ...validBooking, email: 'not-an-email' }),
      postBooking(ownerHandle, { ...validBooking, timezone: 'Not/AZone' }),
      postBooking(ownerHandle, { ...validBooking, startAt: '2026-02-30T10:00:00Z' }),
      postBooking(ownerHandle, { ...validBooking, meetingTypeId: 'not-a-uuid' }),
      postBooking(ownerHandle, { ...validBooking, extra: 'nope' }),
      postBooking(ownerHandle, { ...validBooking, name: '' }),
      postBooking(ownerHandle, { ...validBooking, startAt: slots[0].startAt }),
    ]);
    check(
      'public booking rejects bad email, zone, instant, id, extra fields and names',
      invalidBookings.slice(0, 5).every((res) => res.status === 400),
      JSON.stringify(invalidBookings.slice(0, 5).map((res) => res.status)),
    );
    check(
      'blank names and slot collisions are rejected without creating a booking',
      invalidBookings[5].status === 400 && invalidBookings[6].status === 409,
      JSON.stringify(invalidBookings.slice(5).map((res) => res.status)),
    );

    const invalidViews = await Promise.all([
      fetch(`${BASE}/me/bookings?view=soon`, { headers: { cookie: session.cookie } }),
      fetch(`${BASE}/me/analytics?window=365`, { headers: { cookie: session.cookie } }),
    ]);
    check(
      'owner lists reject unknown booking views and analytics windows',
      invalidViews.every((res) => res.status === 400),
      JSON.stringify(invalidViews.map((res) => res.status)),
    );

    const invalidEvents = await Promise.all([
      postEvent(ownerHandle, { type: 'booking_created' }),
      postEvent(ownerHandle, { type: 'link_click' }),
      postEvent(ownerHandle, { type: 'card_view', linkId: typeId }),
      postEvent(ownerHandle, { type: 'card_view', extra: true }),
    ]);
    const missingCard = await postEvent('no-such-handle', { type: 'card_view' });
    check(
      'public events reject server-owned types, bad link references, extra fields and unknown cards',
      invalidEvents.every((res) => res.status === 400) && missingCard.status === 404,
      JSON.stringify([...invalidEvents.map((res) => res.status), missingCard.status]),
    );

    const invalidHandles = await Promise.all([
      patchCard(session.cookie, { handle: '-bad-handle' }),
      patchCard(session.cookie, { handle: 'a'.repeat(31) }),
      patchCard(session.cookie, { handle: 'admin' }),
    ]);
    check(
      'handle validation rejects bad formats, overlong values and reserved names',
      invalidHandles.every((res) => res.status === 400),
      JSON.stringify(invalidHandles.map((res) => res.status)),
    );

    const badWebsite = await patchCard(session.cookie, {
      website: 'javascript:alert(document.cookie)',
    });
    const badLink = await putLinks(session.cookie, [
      { label: 'FTP', url: 'ftp://example.test/file' },
    ]);
    const goodLink = await putLinks(session.cookie, [
      { label: 'Email', url: 'mailto:hello@example.test' },
      { label: 'Site', url: 'https://example.test' },
    ]);
    check(
      'card URLs only allow http(s) and links only http(s)/mailto/tel',
      badWebsite.status === 400 && badLink.status === 400 && goodLink.status === 200,
      JSON.stringify({ website: badWebsite.status, bad: badLink.status, good: goodLink.status }),
    );

    const badAvailability = await fetch(`${BASE}/me/availability`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', cookie: session.cookie },
      body: JSON.stringify({ rules: [{ weekday: 1, start: '17:00', end: '09:00', isActive: true }] }),
    });
    const badTypes = await fetch(`${BASE}/me/meeting-types`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', cookie: session.cookie },
      body: JSON.stringify({
        types: [
          { durationMinutes: 30, title: 'A', isActive: true },
          { durationMinutes: 45, title: 'B', isActive: true },
          { durationMinutes: 90, title: 'C', isActive: true },
        ],
      }),
    });
    check(
      'availability time ranges and meeting-type durations are validated',
      badAvailability.status === 400 && badTypes.status === 400,
      JSON.stringify({ availability: badAvailability.status, types: badTypes.status }),
    );

    // --- status transitions ----------------------------------------------
    const cancelOne = await cancelBooking(booking.reference, { token: booking.accessToken });
    const cancelled = (await cancelOne.json()).booking ?? {};
    const repeatCancel = await cancelBooking(booking.reference, { token: booking.accessToken });
    const repeatCancelled = (await repeatCancel.json()).booking ?? {};
    const { rows: storedBooking } = await db.query(
      'SELECT status, cancelled_at FROM bookings WHERE public_reference = $1',
      [booking.reference],
    );
    check(
      'cancellation moves confirmed to cancelled exactly once',
      cancelOne.status === 200 &&
        cancelled.status === 'cancelled' &&
        storedBooking[0].status === 'cancelled' &&
        storedBooking[0].cancelled_at instanceof Date,
      JSON.stringify({ status: cancelOne.status, stored: storedBooking[0] }),
    );
    check(
      'repeating cancellation is idempotent and keeps the original timestamp',
      repeatCancel.status === 200 &&
        repeatCancelled.status === 'cancelled' &&
        repeatCancelled.cancelledAt === cancelled.cancelledAt,
      JSON.stringify({ first: cancelled.cancelledAt, second: repeatCancelled.cancelledAt }),
    );
    const wrongToken = await cancelBooking(booking.reference, { token: 'wrong-token' });
    check('wrong cancellation tokens return 404, not a status change', wrongToken.status === 404);

    // --- token secrecy ----------------------------------------------------
    const { rows: storedSession } = await db.query(
      'SELECT token_hash FROM sessions WHERE user_id = $1',
      [ownerId],
    );
    check(
      'session tokens are stored only as a server-side HMAC',
      storedSession.length >= 1 &&
        storedSession.every((row) => row.token_hash !== session.token) &&
        storedSession.some((row) => row.token_hash === sessionHash(session.token)),
    );
    const { rows: storedCancel } = await db.query(
      'SELECT cancel_token_hash FROM bookings WHERE public_reference = $1',
      [booking.reference],
    );
    check(
      'cancellation tokens are stored only as SHA-256 hashes',
      storedCancel[0].cancel_token_hash !== booking.accessToken &&
        storedCancel[0].cancel_token_hash === sha256(booking.accessToken),
    );
    const { rows: analyticsRows } = await db.query(
      'SELECT event_type, link_id, anonymous_session_key, booking_id FROM activity_events WHERE owner_id = $1',
      [ownerId],
    );
    const { rows: emailRows } = await db.query(
      'SELECT subject, body_text, event_key FROM email_logs WHERE owner_id = $1',
      [ownerId],
    );
    const { rows: notificationRows } = await db.query(
      'SELECT title, body, event_key FROM notifications WHERE owner_id = $1',
      [ownerId],
    );
    const storedText = JSON.stringify([analyticsRows, emailRows, notificationRows]);
    check(
      'tokens never reach analytics, notifications or email-log records',
      !storedText.includes(session.token) &&
        !storedText.includes(booking.accessToken) &&
        !storedText.includes(sha256(booking.accessToken)) &&
        !storedText.includes(sessionHash(session.token)),
    );
    check(
      'tokens never reach API logs',
      !logs.text.includes(session.token) &&
        !logs.text.includes(booking.accessToken) &&
        !logs.text.includes(sha256(booking.accessToken)),
      logs.text.slice(0, 400),
    );

    // --- rate limits ------------------------------------------------------
    let eventLimited = null;
    let eventAllowed = 0;
    for (let i = 0; i < 130; i++) {
      const res = await postEvent(ownerHandle, { type: 'card_view' });
      if (res.status === 429) {
        eventLimited = await res.json();
        break;
      }
      if (res.status === 204) eventAllowed += 1;
    }
    check(
      'public analytics events are rate limited per client and card',
      eventLimited?.error === 'RATE_LIMITED' && eventAllowed >= 100 && eventAllowed <= 120,
      JSON.stringify({ allowed: eventAllowed, limited: eventLimited }),
    );

    // Booking attempts already consumed 1 real + 6 rejected requests above.
    let bookingLimited = null;
    let bookingAllowed = 0;
    for (let i = 0; i < 30; i++) {
      const res = await postBooking(ownerHandle, { ...validBooking, email: 'nope' });
      if (res.status === 429) {
        bookingLimited = await res.json();
        break;
      }
      bookingAllowed += 1;
    }
    check(
      'public booking is rate limited per client and card',
      bookingLimited?.error === 'RATE_LIMITED' && bookingAllowed <= 24,
      JSON.stringify({ allowedAfterBooking: bookingAllowed, limited: bookingLimited }),
    );

    let cancelLimited = null;
    let cancelAllowed = 0;
    for (let i = 0; i < 32; i++) {
      const res = await cancelBooking('MV-0000000000000000', { token: 'guess' });
      if (res.status === 429) {
        cancelLimited = await res.json();
        break;
      }
      cancelAllowed += 1;
    }
    check(
      'cancellation attempts are rate limited per client and reference',
      cancelLimited?.error === 'RATE_LIMITED' && cancelAllowed <= 30,
      JSON.stringify({ allowed: cancelAllowed, limited: cancelLimited }),
    );

    let attempts = 0;
    let lastFailure = null;
    for (let i = 0; i < 10; i++) {
      const res = await login(limitedEmail, 'wrong-password');
      if (res.res.status === 401) {
        attempts += 1;
        lastFailure = res.body;
      }
    }
    const eleventh = await login(limitedEmail, 'wrong-password');
    const correctAfterLimit = await login(limitedEmail, limitedPassword);
    check(
      'failed sign-ins are limited and share the generic message',
      attempts === 10 && lastFailure?.message === 'Invalid email or password',
      JSON.stringify({ attempts, lastFailure }),
    );
    check(
      'login returns 429 with RATE_LIMITED after ten failures',
      eleventh.res.status === 429 && eleventh.body.error === 'RATE_LIMITED',
      JSON.stringify({ status: eleventh.res.status, body: eleventh.body }),
    );
    check(
      'the limit also blocks a correct password until the window resets',
      correctAfterLimit.res.status === 429,
      `got ${correctAfterLimit.res.status}`,
    );
    const otherAccount = await login(ownerEmail, ownerPassword);
    check(
      'login limits are scoped to the client + account, not global',
      otherAccount.res.status === 200,
      `got ${otherAccount.res.status}`,
    );
  } finally {
    if (ownerId) await db.query('DELETE FROM users WHERE id = $1', [ownerId]).catch(() => {});
    if (limitedId) await db.query('DELETE FROM users WHERE id = $1', [limitedId]).catch(() => {});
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
