// Unit tests for MZ-029 — slot boundaries, timezone rollover and booking input
// parsing. Runs against the compiled API (CommonJS) with node:test.
// Usage: npm run test:unit
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { bufferedIntervalsOverlap, intervalsOverlap, slotStartsInWindow } = require(
  '../../apps/api/dist/slots/slot-generation.js',
);
const { addDays, dateInZone, isValidTimeZone, weekdayOf, zonedTimeToUtc } = require(
  '../../apps/api/dist/slots/timezone.js',
);
const { MAX_EMAIL, MAX_NAME, MAX_NOTE, parseEmail, parseName, parseNote, parseStartAt } =
  require('../../apps/api/dist/bookings/booking-input.js');

const MIN = (time) => {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
};

test('slot grid fills a 09:00–17:00 window with 30-minute starts', () => {
  const starts = slotStartsInWindow(MIN('09:00'), MIN('17:00'), 30);
  assert.equal(starts.length, 16);
  assert.equal(starts[0], MIN('09:00'));
  assert.equal(starts.at(-1), MIN('16:30'));
  assert.ok(starts.every((start) => start + 30 <= MIN('17:00')));
});

test('slot grid drops a tail that cannot fit the duration', () => {
  const starts = slotStartsInWindow(MIN('09:00'), MIN('17:00'), 45);
  assert.equal(starts.at(-1), MIN('15:45'));
  assert.ok(starts.every((start) => start + 45 <= MIN('17:00')));
  assert.deepEqual(slotStartsInWindow(MIN('09:00'), MIN('17:00'), 60).at(-1), MIN('16:00'));
});

test('slot grid includes an exact-fit slot and rejects too-short windows', () => {
  assert.deepEqual(slotStartsInWindow(MIN('09:00'), MIN('10:00'), 60), [MIN('09:00')]);
  assert.deepEqual(slotStartsInWindow(MIN('09:00'), MIN('09:59'), 60), []);
  assert.deepEqual(slotStartsInWindow(MIN('09:00'), MIN('17:00'), 0), []);
});

test('booking overlap is half-open so back-to-back slots do not conflict', () => {
  const first = [MIN('09:00'), MIN('09:30')];
  const second = [MIN('09:30'), MIN('10:00')];
  assert.equal(intervalsOverlap(...first, ...second), false);
  assert.equal(intervalsOverlap(...second, ...first), false);
  assert.equal(intervalsOverlap(...first, MIN('09:15'), MIN('09:45')), true);
  assert.equal(intervalsOverlap(...first, MIN('08:45'), MIN('09:15')), true);
  assert.equal(intervalsOverlap(...first, MIN('08:00'), MIN('10:00')), true);
  assert.equal(intervalsOverlap(...first, ...first), true);
});

test('buffers expand confirmed bookings but keep exact boundaries open', () => {
  const at = (time) => MIN(time) * 60_000;
  const busy = [at('10:00'), at('10:30')];
  assert.equal(bufferedIntervalsOverlap(at('10:30'), at('11:00'), ...busy, 0, 0), false);
  assert.equal(bufferedIntervalsOverlap(at('10:30'), at('11:00'), ...busy, 0, 15), true);
  assert.equal(bufferedIntervalsOverlap(at('11:00'), at('11:30'), ...busy, 0, 15), false);
  assert.equal(bufferedIntervalsOverlap(at('09:30'), at('10:00'), ...busy, 15, 0), true);
  assert.equal(bufferedIntervalsOverlap(at('09:00'), at('09:30'), ...busy, 15, 0), false);
  assert.equal(bufferedIntervalsOverlap(at('11:00'), at('11:30'), ...busy, -15, -15), false);
  assert.equal(
    bufferedIntervalsOverlap(at('11:30'), at('12:00'), at('10:00'), at('11:00'), 0, 30),
    false,
  );
});

test('calendar-day arithmetic rolls over months, years and leap days', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2027-01-01', -1), '2026-12-31');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
});

test('weekday lookup is timezone-independent', () => {
  assert.equal(weekdayOf('2026-01-01'), 4); // Thursday
  assert.equal(weekdayOf('2026-03-08'), 0); // Sunday
  assert.equal(weekdayOf('2026-12-31'), 4); // Thursday
});

test('dateInZone rolls the local date forward when UTC is still yesterday', () => {
  assert.equal(dateInZone(new Date('2026-03-08T23:30:00Z'), 'Asia/Kolkata'), '2026-03-09');
  assert.equal(dateInZone(new Date('2026-03-08T18:29:00Z'), 'America/Los_Angeles'), '2026-03-08');
  assert.equal(dateInZone(new Date('2026-03-08T23:30:00Z'), 'UTC'), '2026-03-08');
});

test('zonedTimeToUtc applies standard and daylight offsets', () => {
  assert.equal(
    zonedTimeToUtc('2026-01-15', '09:00', 'America/New_York').toISOString(),
    '2026-01-15T14:00:00.000Z',
  );
  assert.equal(
    zonedTimeToUtc('2026-03-08', '09:00', 'America/New_York').toISOString(),
    '2026-03-08T13:00:00.000Z',
  );
  assert.equal(
    zonedTimeToUtc('2026-03-09', '00:00', 'Asia/Kolkata').toISOString(),
    '2026-03-08T18:30:00.000Z',
  );
  assert.equal(
    zonedTimeToUtc('2026-01-15', '09:00', 'Pacific/Auckland').toISOString(),
    '2026-01-14T20:00:00.000Z',
  );
});

test('zonedTimeToUtc resolves the spring-forward gap to the first valid instant', () => {
  assert.equal(
    zonedTimeToUtc('2026-03-08', '02:30', 'America/New_York').toISOString(),
    '2026-03-08T07:30:00.000Z',
  );
  assert.equal(
    dateInZone(zonedTimeToUtc('2026-11-01', '09:00', 'America/New_York'), 'America/New_York'),
    '2026-11-01',
  );
});

test('IANA timezone validation accepts real zones and rejects unknown names', () => {
  assert.equal(isValidTimeZone('UTC'), true);
  assert.equal(isValidTimeZone('Asia/Kolkata'), true);
  assert.equal(isValidTimeZone('America/New_York'), true);
  assert.equal(isValidTimeZone('Mars/Olympus'), false);
  assert.equal(isValidTimeZone(''), false);
});

test('email parsing trims the display form and normalizes for lead matching', () => {
  assert.deepEqual(parseEmail('  Visitor.Name+Tag@Example.COM '), {
    display: 'Visitor.Name+Tag@Example.COM',
    normalized: 'visitor.name+tag@example.com',
  });
  assert.equal(
    parseEmail('Guest@Example.Test').normalized,
    parseEmail('guest@example.test').normalized,
  );
});

test('email validation rejects missing, malformed and overlong addresses', () => {
  for (const value of [undefined, null, 42, '', '   ', 'not-an-email', 'a@b', 'a b@example.test']) {
    assert.throws(() => parseEmail(value), /email/);
  }
  assert.equal(parseEmail(`${'a'.repeat(MAX_EMAIL - 12)}@example.com`).normalized.length, MAX_EMAIL);
  assert.throws(() => parseEmail(`${'a'.repeat(MAX_EMAIL - 11)}@example.com`), /email/);
});

test('name and note parsing trims input and enforces bounds', () => {
  assert.equal(parseName('  Priya  '), 'Priya');
  assert.throws(() => parseName('   '), /name/);
  assert.throws(() => parseName('x'.repeat(MAX_NAME + 1)), /name/);
  assert.equal(parseNote(undefined), null);
  assert.equal(parseNote(null), null);
  assert.equal(parseNote('   '), null);
  assert.equal(parseNote('  hello  '), 'hello');
  assert.throws(() => parseNote(5), /note/);
  assert.throws(() => parseNote('x'.repeat(MAX_NOTE + 1)), /note/);
});

test('startAt validation accepts canonical UTC instants only', () => {
  assert.equal(
    parseStartAt('2026-03-08T13:00:00Z').toISOString(),
    '2026-03-08T13:00:00.000Z',
  );
  assert.equal(
    parseStartAt('2026-03-08T13:00:00.123Z').toISOString(),
    '2026-03-08T13:00:00.123Z',
  );
  for (const value of [
    undefined,
    '2026-03-08',
    '2026-03-08T13:00:00+05:30',
    '2026-03-08T13:00:00',
    '2026-02-30T10:00:00Z',
    'not-a-date',
  ]) {
    assert.throws(() => parseStartAt(value), /startAt/);
  }
});
