// Integration tests for MZ-026 — owner notification feed and read state.
// Spawns its own API (NODE_ENV=test, :4100), creates an isolated bookable owner,
// drives real public bookings/cancellation to prove notification generation and
// dedupe, verifies unread counts and persistent mark-as-read, checks owner
// isolation, then cleans up. Usage: npm run test:notifications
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

const getNotifications = (cookie) =>
  fetch(`${BASE}/me/notifications`, { headers: cookie ? { cookie } : {} });

const markRead = (cookie, id) =>
  fetch(`${BASE}/me/notifications/${id}/read`, {
    method: 'PATCH',
    headers: cookie ? { cookie } : {},
  });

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

async function notificationsFor(db, ownerId) {
  const { rows } = await db.query(
    `SELECT id, type, title, body, event_key, read_at
       FROM notifications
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
  const ownerAEmail = `notify-a-${suffix}@example.test`;
  const ownerAHandle = `ntf${suffix}`;
  const ownerAPassword = 'notify-owner-a-pass-123';
  const ownerBEmail = `notify-b-${suffix}@example.test`;
  const ownerBHandle = `ntg${suffix}`;
  const ownerBPassword = 'notify-owner-b-pass-123';
  const guestEmail = `Guest-New-${suffix}@Example.Test`;
  let ownerAId = null;
  let ownerBId = null;

  try {
    api = await startApi();

    const { rows: ownersA } = await db.query(
      `INSERT INTO users (email, password_hash, display_name, handle, timezone)
       VALUES ($1, crypt($2, gen_salt('bf')), 'Notify A', $3, $4)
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
       VALUES ($1, crypt($2, gen_salt('bf')), 'Notify B', $3, 'Asia/Tokyo')
       RETURNING id`,
      [ownerBEmail, ownerBPassword, ownerBHandle],
    );
    ownerBId = ownersB[0].id;
    await db.query('INSERT INTO cards (user_id) VALUES ($1)', [ownerBId]);
    const { rows: notificationsB } = await db.query(
      `INSERT INTO notifications (owner_id, type, title, body, event_key)
       VALUES ($1, 'new_booking', 'Owner B booking', 'Only B should see this.', $2)
       RETURNING id`,
      [ownerBId, `new_booking:b-${suffix}`],
    );
    const ownerBNotificationId = notificationsB[0].id;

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
      name: 'Nina Newcomer',
      email: guestEmail,
      meetingTypeId: typeAId,
      startAt: slots[0].startAt,
      timezone: OWNER_TZ,
    };
    const firstRes = await postBooking(ownerAHandle, firstBody);
    const first = (await firstRes.json()).booking ?? {};
    check('new public booking succeeds', firstRes.status === 201, `got ${firstRes.status}`);

    const cookieA = await login(ownerAEmail, ownerAPassword);
    const cookieB = await login(ownerBEmail, ownerBPassword);

    const anonGet = await getNotifications('');
    check('unauthenticated feed request returns 401', anonGet.status === 401, `got ${anonGet.status}`);
    const anonPatch = await markRead('', ownerBNotificationId);
    check('unauthenticated mark-read returns 401', anonPatch.status === 401, `got ${anonPatch.status}`);

    const afterFirstRes = await getNotifications(cookieA);
    const afterFirst = await afterFirstRes.json();
    check('owner feed succeeds', afterFirstRes.status === 200, `got ${afterFirstRes.status}`);
    check(
      'first booking creates unread new-booking and new-lead notifications',
      afterFirst.unreadCount === 2 &&
        afterFirst.notifications?.length === 2 &&
        afterFirst.notifications.every((notification) => notification.readAt === null) &&
        new Set(afterFirst.notifications.map((notification) => notification.type)).size === 2 &&
        afterFirst.notifications.some(
          (notification) =>
            notification.type === 'new_booking' &&
            notification.title === 'New booking' &&
            notification.body.includes('Nina Newcomer') &&
            notification.body.includes('Discovery Call'),
        ) &&
        afterFirst.notifications.some(
          (notification) =>
            notification.type === 'new_lead' &&
            notification.title === 'New lead' &&
            notification.body.includes('Nina Newcomer'),
        ),
      JSON.stringify(afterFirst),
    );
    check(
      'feed rows expose dashboard-safe fields',
      JSON.stringify(Object.keys(afterFirst.notifications[0]).sort()) ===
        JSON.stringify(['body', 'createdAt', 'id', 'readAt', 'title', 'type']),
      Object.keys(afterFirst.notifications[0]).join(','),
    );

    const storedFirst = await notificationsFor(db, ownerAId);
    const { rows: linkedRows } = await db.query(
      'SELECT id, lead_id FROM bookings WHERE public_reference = $1',
      [first.reference],
    );
    const firstKeys = new Set(storedFirst.map((row) => row.event_key));
    check(
      'new-booking and new-lead event keys point at this booking and lead',
      storedFirst.length === 2 &&
        linkedRows[0] &&
        firstKeys.has(`new_booking:${linkedRows[0].id}`) &&
        firstKeys.has(`new_lead:${linkedRows[0].lead_id}`) &&
        storedFirst.filter((row) => row.type === 'new_booking').length === 1 &&
        storedFirst.filter((row) => row.type === 'new_lead').length === 1 &&
        storedFirst.every((row) => row.read_at === null),
      JSON.stringify({ rows: storedFirst, linked: linkedRows[0] }),
    );

    // Repeat booking with the same email (different case) must notify the
    // booking but not create another lead/new-lead notification.
    const secondRes = await postBooking(ownerAHandle, {
      ...firstBody,
      email: guestEmail.toUpperCase(),
      startAt: slots[1].startAt,
    });
    const second = (await secondRes.json()).booking ?? {};
    check('second public booking succeeds', secondRes.status === 201, `got ${secondRes.status}`);

    const afterSecondRes = await getNotifications(cookieA);
    const afterSecond = await afterSecondRes.json();
    const storedSecond = await notificationsFor(db, ownerAId);
    check(
      'repeat email adds a booking notification but no duplicate lead notification',
      afterSecond.unreadCount === 3 &&
        afterSecond.notifications?.length === 3 &&
        storedSecond.filter((row) => row.type === 'new_booking').length === 2 &&
        storedSecond.filter((row) => row.type === 'new_lead').length === 1,
      JSON.stringify({ unread: afterSecond.unreadCount, rows: storedSecond.map((row) => row.type) }),
    );

    // A retry of the first request is rejected by slot availability and must
    // not add notifications.
    const retryRes = await postBooking(ownerAHandle, firstBody);
    check('retried booking request is rejected', retryRes.status === 409, `got ${retryRes.status}`);
    const afterRetry = (await (await getNotifications(cookieA)).json()).unreadCount;
    check('retried booking request adds no notification', afterRetry === 3, String(afterRetry));

    const cancelRes = await cancelBooking(second.reference, second.accessToken);
    check('cancellation succeeds', cancelRes.status === 200, `got ${cancelRes.status}`);
    const afterCancelRes = await getNotifications(cookieA);
    const afterCancel = await afterCancelRes.json();
    check(
      'cancellation adds one unread notification and unread count updates',
      afterCancel.unreadCount === 4 &&
        afterCancel.notifications?.length === 4 &&
        afterCancel.notifications.filter((row) => row.type === 'booking_cancelled').length === 1 &&
        afterCancel.notifications[0].type === 'booking_cancelled' &&
        afterCancel.notifications[0].body.includes('Nina Newcomer'),
      JSON.stringify(afterCancel.notifications?.map((row) => row.type)),
    );

    const repeatCancelRes = await cancelBooking(second.reference, second.accessToken);
    const afterRepeatCancel = (await (await getNotifications(cookieA)).json()).unreadCount;
    check(
      'repeated cancellation request keeps the same notification and count',
      repeatCancelRes.status === 200 && afterRepeatCancel === 4,
      JSON.stringify({ status: repeatCancelRes.status, unread: afterRepeatCancel }),
    );

    const bookingNotification = afterCancel.notifications.find(
      (notification) => notification.type === 'new_booking',
    );
    const readRes = await markRead(cookieA, bookingNotification.id);
    const readBody = await readRes.json();
    check(
      'mark-as-read returns the updated notification and unread count',
      readRes.status === 200 &&
        readBody.unreadCount === 3 &&
        readBody.notification?.id === bookingNotification.id &&
        typeof readBody.notification.readAt === 'string',
      JSON.stringify(readBody),
    );
    const readAt = readBody.notification.readAt;
    const secondReadRes = await markRead(cookieA, bookingNotification.id);
    const secondReadBody = await secondReadRes.json();
    check(
      'marking the same notification read is idempotent',
      secondReadRes.status === 200 &&
        secondReadBody.unreadCount === 3 &&
        secondReadBody.notification.readAt === readAt,
      JSON.stringify(secondReadBody),
    );

    const persisted = await getNotifications(cookieA);
    const persistedBody = await persisted.json();
    const persistedRow = persistedBody.notifications.find(
      (notification) => notification.id === bookingNotification.id,
    );
    check(
      'read state persists in the feed',
      persistedBody.unreadCount === 3 &&
        persistedRow?.readAt === readAt &&
        persistedBody.notifications.filter((notification) => notification.readAt === null).length ===
          3,
      JSON.stringify({ unread: persistedBody.unreadCount, row: persistedRow }),
    );

    const bFeedRes = await getNotifications(cookieB);
    const bFeed = await bFeedRes.json();
    check(
      'owner B sees only their own notification',
      bFeedRes.status === 200 &&
        bFeed.unreadCount === 1 &&
        bFeed.notifications?.length === 1 &&
        bFeed.notifications[0].id === ownerBNotificationId,
      JSON.stringify(bFeed),
    );
    const crossOwnerRes = await markRead(cookieB, bookingNotification.id);
    check('owner B cannot mark owner A notification read', crossOwnerRes.status === 404, `got ${crossOwnerRes.status}`);
    const stillUnread = await db.query(
      'SELECT read_at FROM notifications WHERE id = $1',
      [bookingNotification.id],
    );
    check(
      'cross-owner attempt leaves the notification untouched',
      stillUnread.rows[0].read_at?.toISOString() === readAt,
    );

    const unknownRes = await markRead(cookieA, '00000000-0000-4000-8000-000000000000');
    check('unknown notification id returns 404', unknownRes.status === 404, `got ${unknownRes.status}`);
    const invalidRes = await markRead(cookieA, 'not-a-uuid');
    check('invalid notification id returns 404', invalidRes.status === 404, `got ${invalidRes.status}`);
    const foreign = await markRead(cookieA, ownerBNotificationId);
    check('owner A cannot mark owner B notification read', foreign.status === 404, `got ${foreign.status}`);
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
