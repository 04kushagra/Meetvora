// Integration tests for MZ-021 — card, link and booking analytics events.
// Spawns its own API (NODE_ENV=test, :4100), exercises the public event API,
// the server-owned booking_created event, ownership/validation rules and the
// rate limiter, then cleans every fixture. Usage: npm run test:events
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers';
import pg from 'pg';
import { loadEnv } from '../database/lib.mjs';

loadEnv();

const DATABASE_URL = process.env.DATABASE_URL;
const EMAIL = process.env.DEMO_EMAIL;
const PASSWORD = process.env.DEMO_PASSWORD;
const PORT = 4100;
const BASE = `http://localhost:${PORT}/api/v1`;
const OWNER_TZ = 'Asia/Kolkata';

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

function addDays(date, days) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function weekday(date) {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}
function futureWeekday(ahead = 20) {
  let date = addDays(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: OWNER_TZ,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date()),
    ahead,
  );
  while (weekday(date) === 0 || weekday(date) === 6) date = addDays(date, 1);
  return date;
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

const getSlots = (handle, params) =>
  fetch(`${BASE}/public/cards/${handle}/slots?${new URLSearchParams(params)}`);

const postEvent = (handle, body) =>
  fetch(`${BASE}/public/cards/${handle}/events`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

const postBooking = (handle, body) =>
  fetch(`${BASE}/public/cards/${handle}/bookings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

async function eventCount(db, cardId, type) {
  const { rows } = await db.query(
    'SELECT count(*)::int AS n FROM activity_events WHERE card_id = $1 AND event_type = $2',
    [cardId, type],
  );
  return rows[0].n;
}

async function main() {
  if (!DATABASE_URL || !EMAIL || !PASSWORD) throw new Error('env required');

  let api;
  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  const testStart = new Date();
  const suffix = Date.now().toString(36);
  const prefix = `events-test-${suffix}`;
  const ownerBEmail = `events-owner-b-${suffix}@example.test`;
  const ownerBHandle = `evb${suffix}`;
  const ownerBPassword = 'events-owner-b-pass-123';
  let ownerBId = null;
  let demoBookingId = null;

  try {
    api = await startApi();
    const { rows: owners } = await db.query(
      'SELECT id, handle FROM users WHERE email = $1',
      [EMAIL],
    );
    const owner = owners[0];
    const { rows: cards } = await db.query(
      'SELECT id FROM cards WHERE user_id = $1',
      [owner.id],
    );
    const card = cards[0];
    const { rows: links } = await db.query(
      'SELECT id FROM card_links WHERE card_id = $1 ORDER BY position, id LIMIT 1',
      [card.id],
    );
    check('fixture card has a link to click', links.length === 1, JSON.stringify(links));
    const link = links[0];

    const { rows: ownersB } = await db.query(
      `INSERT INTO users (email, password_hash, display_name, handle, timezone)
       VALUES ($1, crypt($2, gen_salt('bf')), 'Events Owner B', $3, 'Asia/Tokyo')
       RETURNING id`,
      [ownerBEmail, ownerBPassword, ownerBHandle],
    );
    ownerBId = ownersB[0].id;
    const { rows: cardsB } = await db.query(
      'INSERT INTO cards (user_id) VALUES ($1) RETURNING id',
      [ownerBId],
    );
    const { rows: linksB } = await db.query(
      "INSERT INTO card_links (card_id, label, url) VALUES ($1, 'B link', 'https://example.test/b') RETURNING id",
      [cardsB[0].id],
    );
    const foreignLinkId = linksB[0].id;

    const { rows: leadsBefore } = await db.query(
      'SELECT count(*)::int AS n FROM leads WHERE owner_id = $1',
      [owner.id],
    );
    const viewsBefore = await eventCount(db, card.id, 'card_view');

    // AC1/AC2: card_view carries owner/card but no lead/link; anonymous.
    const view = await postEvent(owner.handle, { type: 'card_view' });
    check('card_view accepted with 204', view.status === 204, `got ${view.status}`);
    const { rows: viewRows } = await db.query(
      `SELECT owner_id, card_id, lead_id, booking_id, link_id, event_type, created_at
         FROM activity_events
        WHERE card_id = $1 AND event_type = 'card_view'
        ORDER BY created_at DESC LIMIT 1`,
      [card.id],
    );
    check(
      'card_view is persisted with owner/card and no identifiable links',
      viewRows.length === 1 &&
        viewRows[0].owner_id === owner.id &&
        viewRows[0].card_id === card.id &&
        viewRows[0].lead_id === null &&
        viewRows[0].booking_id === null &&
        viewRows[0].link_id === null &&
        viewRows[0].created_at instanceof Date,
      JSON.stringify(viewRows[0]),
    );
    check(
      'card_view increments only the card_view count',
      (await eventCount(db, card.id, 'card_view')) === viewsBefore + 1,
    );

    // AC1/AC2: link_click references the clicked link.
    const click = await postEvent(owner.handle, { type: 'link_click', linkId: link.id });
    check('link_click accepted with 204', click.status === 204, `got ${click.status}`);
    const { rows: clickRows } = await db.query(
      `SELECT owner_id, card_id, link_id, event_type
         FROM activity_events
        WHERE card_id = $1 AND event_type = 'link_click'
        ORDER BY created_at DESC LIMIT 1`,
      [card.id],
    );
    check(
      'link_click stores the owner/card and the clicked link id',
      clickRows.length === 1 &&
        clickRows[0].owner_id === owner.id &&
        clickRows[0].card_id === card.id &&
        clickRows[0].link_id === link.id &&
        clickRows[0].event_type === 'link_click',
      JSON.stringify(clickRows[0]),
    );

    // Ownership/validation negatives: nothing may be written.
    const clickCount = await eventCount(db, card.id, 'link_click');
    const foreignLink = await postEvent(owner.handle, {
      type: 'link_click',
      linkId: foreignLinkId,
    });
    check(
      'link id from another card is rejected with 400',
      foreignLink.status === 400,
      `got ${foreignLink.status}`,
    );
    const missingLink = await postEvent(owner.handle, { type: 'link_click' });
    check('link_click without linkId is rejected with 400', missingLink.status === 400);
    const badLink = await postEvent(owner.handle, {
      type: 'link_click',
      linkId: 'not-a-uuid',
    });
    check('link_click with a malformed linkId is rejected with 400', badLink.status === 400);
    const viewWithLink = await postEvent(owner.handle, { type: 'card_view', linkId: link.id });
    check('linkId with card_view is rejected with 400', viewWithLink.status === 400);
    const saveWithLink = await postEvent(owner.handle, { type: 'card_save', linkId: link.id });
    check('linkId with card_save is rejected with 400', saveWithLink.status === 400);
    const serverEvent = await postEvent(owner.handle, { type: 'booking_created' });
    check('public booking_created is rejected with 400', serverEvent.status === 400);
    const cancelEvent = await postEvent(owner.handle, { type: 'booking_cancelled' });
    check('public booking_cancelled is rejected with 400', cancelEvent.status === 400);
    const extraField = await postEvent(owner.handle, { type: 'card_view', ownerId: owner.id });
    check('unknown event field is rejected with 400', extraField.status === 400);
    const unknownHandle = await postEvent('zz-no-such-events-handle', { type: 'card_view' });
    check('unknown handle returns 404', unknownHandle.status === 404);
    check(
      'rejected events did not change click or view counts',
      (await eventCount(db, card.id, 'link_click')) === clickCount &&
        (await eventCount(db, card.id, 'card_view')) === viewsBefore + 1,
    );

    // AC2/AC3: booking creation writes booking_created server-side with the
    // owner/card/lead/booking references, in the booking transaction.
    const { rows: types } = await db.query(
      `SELECT id FROM meeting_types
        WHERE owner_id = $1 AND duration_minutes = 30 AND is_active`,
      [owner.id],
    );
    const date = futureWeekday();
    const slots = (
      await getSlots(owner.handle, { date, duration: '30', timezone: OWNER_TZ }).then((r) =>
        r.json(),
      )
    ).slots;
    check('fixture has an open slot for the booking event', slots.length > 0);
    const visitorEmail = `${prefix}@example.test`;
    const bookingRes = await postBooking(owner.handle, {
      name: 'Event Visitor',
      email: visitorEmail,
      meetingTypeId: types[0].id,
      startAt: slots[0].startAt,
      timezone: OWNER_TZ,
    });
    const bookingBody = await bookingRes.json();
    check('booking creation succeeds', bookingRes.status === 201, `got ${bookingRes.status}`);
    const { rows: bookingRows } = await db.query(
      `SELECT b.id AS booking_id, b.lead_id, l.owner_id
         FROM bookings b JOIN leads l ON l.id = b.lead_id
        WHERE b.public_reference = $1`,
      [bookingBody.booking.reference],
    );
    demoBookingId = bookingRows[0]?.booking_id ?? null;
    const { rows: bookingEvents } = await db.query(
      `SELECT owner_id, card_id, lead_id, booking_id, event_type, created_at
         FROM activity_events
        WHERE booking_id = $1 AND event_type = 'booking_created'`,
      [demoBookingId],
    );
    check(
      'booking creation records one server-owned booking_created event',
      bookingRows.length === 1 &&
        bookingEvents.length === 1 &&
        bookingEvents[0].owner_id === owner.id &&
        bookingEvents[0].card_id === card.id &&
        bookingEvents[0].lead_id === bookingRows[0].lead_id &&
        bookingEvents[0].booking_id === demoBookingId &&
        bookingEvents[0].created_at instanceof Date,
      JSON.stringify(bookingEvents),
    );

    // AC3: anonymous events never create contact leads.
    const { rows: leadsAfter } = await db.query(
      'SELECT count(*)::int AS n FROM leads WHERE owner_id = $1',
      [owner.id],
    );
    check(
      'anonymous events do not create contact leads',
      leadsAfter[0].n === leadsBefore[0].n + 1, // +1 is the booking's identified lead
      JSON.stringify({ before: leadsBefore[0].n, after: leadsAfter[0].n }),
    );

    // AC3: public events are rate limited per client + handle.
    let allowed = 0;
    let limited = null;
    for (let i = 0; i < 125; i++) {
      const res = await postEvent(ownerBHandle, { type: 'card_view' });
      if (res.status === 204) {
        allowed += 1;
      } else {
        limited = { status: res.status, body: await res.json() };
        break;
      }
    }
    check(
      'public event flood is rate limited after the allowance',
      allowed === 120 &&
        limited?.status === 429 &&
        limited?.body?.error === 'RATE_LIMITED',
      JSON.stringify({ allowed, limited }),
    );
    check(
      'rate-limited flood persisted only the allowed events',
      (await eventCount(db, cardsB[0].id, 'card_view')) === 120,
    );
    const stillLimited = await postEvent(ownerBHandle, { type: 'card_view' });
    check(
      'rate limit remains enforced for the rest of the window',
      stillLimited.status === 429,
      `got ${stillLimited.status}`,
    );
    const otherEventAfterLimit = await postEvent(ownerBHandle, { type: 'card_save' });
    check(
      'rate limit also covers other public event types for the handle',
      otherEventAfterLimit.status === 429,
      `got ${otherEventAfterLimit.status}`,
    );
  } finally {
    await db
      .query(
        `DELETE FROM email_logs
          WHERE booking_id IN (
            SELECT id FROM bookings WHERE visitor_email LIKE $1 OR id = $2::uuid
          )`,
        [`${prefix}%`, demoBookingId],
      )
      .catch(() => {});
    await db
      .query(
        `DELETE FROM notifications n
          USING bookings b
          WHERE (b.visitor_email LIKE $1 OR b.id = $2::uuid)
            AND (n.event_key = 'new_booking:' || b.id::text
              OR n.event_key = 'new_lead:' || b.lead_id::text)`,
        [`${prefix}%`, demoBookingId],
      )
      .catch(() => {});
    if (demoBookingId) {
      await db
        .query('DELETE FROM activity_events WHERE booking_id = $1', [demoBookingId])
        .catch(() => {});
    }
    await db.query('DELETE FROM bookings WHERE visitor_email LIKE $1', [`${prefix}%`]).catch(() => {});
    await db.query('DELETE FROM leads WHERE normalized_email LIKE $1', [`${prefix}%`]).catch(() => {});
    // Demo-card events created by this run (view/click assertions).
    await db
      .query(
        `DELETE FROM activity_events
          WHERE event_type IN ('card_view','link_click')
            AND created_at >= $1
            AND card_id IN (SELECT id FROM cards WHERE user_id = (SELECT id FROM users WHERE email = $2))`,
        [testStart, EMAIL],
      )
      .catch(() => {});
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
