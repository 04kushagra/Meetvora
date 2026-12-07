import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { getPool } from '../db';
import { intervalsOverlap, slotStartsInWindow } from './slot-generation';
import { addDays, isValidTimeZone, timeMinutes, weekdayOf, zonedTimeToUtc } from './timezone';

export type Slot = { startAt: string; endAt: string };

type OwnerRow = { user_id: string; timezone: string };
type RuleRow = { weekday: number; start_local: string; end_local: string };
type BookingRow = { start_at: Date; end_at: Date };

const DURATIONS = new Set([30, 45, 60]);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseDate(value: string | undefined): string {
  if (!value || !DATE_RE.test(value)) throw new BadRequestException('date must be YYYY-MM-DD');
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new BadRequestException('date must be a real calendar date');
  }
  return value;
}

@Injectable()
export class SlotsService {
  /**
   * Generate timezone-correct slots for a published card (MZ-014):
   * weekly owner windows + selected duration − confirmed bookings.
   * `date` is the visitor's local calendar date; instants are returned in UTC.
   */
  async getSlots(
    handle: string,
    query: { date?: string; duration?: string; timezone?: string },
  ): Promise<{
    timezone: string;
    ownerTimezone: string;
    date: string;
    durationMinutes: number;
    slots: Slot[];
  }> {
    const date = parseDate(query.date);
    const duration = Number(query.duration);
    if (!DURATIONS.has(duration)) {
      throw new BadRequestException('duration must be 30, 45 or 60');
    }
    const timezone = query.timezone ?? 'UTC';
    if (!isValidTimeZone(timezone)) throw new BadRequestException('timezone must be a valid IANA zone');

    const pool = getPool();
    const { rows: owners } = await pool.query<OwnerRow>(
      `SELECT c.user_id, u.timezone
         FROM cards c JOIN users u ON u.id = c.user_id
        WHERE u.handle = $1 AND c.is_published`,
      [handle],
    );
    if (!owners[0]) throw new NotFoundException('Card not found');
    const owner = owners[0];

    const { rows: types } = await pool.query<{ id: string }>(
      `SELECT id FROM meeting_types
        WHERE owner_id = $1 AND duration_minutes = $2 AND is_active
        LIMIT 1`,
      [owner.user_id, duration],
    );
    if (!types[0]) throw new BadRequestException('That meeting duration is not available');

    const rangeStart = zonedTimeToUtc(date, '00:00', timezone);
    const rangeEnd = zonedTimeToUtc(addDays(date, 1), '00:00', timezone);

    // Visitor offsets are within ±14h, so owner-local dates date±1 cover the range.
    const ownerDates = [-1, 0, 1].map((delta) => addDays(date, delta));
    const weekdays = [...new Set(ownerDates.map(weekdayOf))];
    const { rows: rules } = await pool.query<RuleRow>(
      `SELECT weekday, start_local, end_local
         FROM availability_rules
        WHERE owner_id = $1 AND is_active AND weekday = ANY($2::int[])
        ORDER BY weekday, start_local`,
      [owner.user_id, weekdays],
    );

    const { rows: bookings } = await pool.query<BookingRow>(
      `SELECT start_at, end_at FROM bookings
        WHERE owner_id = $1 AND status = 'confirmed'
          AND start_at < $3 AND end_at > $2`,
      [owner.user_id, rangeStart, rangeEnd],
    );

    const now = Date.now();
    const slots: Slot[] = [];
    const seen = new Set<string>();
    for (const ownerDate of ownerDates) {
      const weekday = weekdayOf(ownerDate);
      for (const rule of rules.filter((r) => r.weekday === weekday)) {
        const windowStart = timeMinutes(rule.start_local.slice(0, 5));
        const windowEnd = timeMinutes(rule.end_local.slice(0, 5));
        for (const start of slotStartsInWindow(windowStart, windowEnd, duration)) {
          const localStart = `${String(Math.floor(start / 60)).padStart(2, '0')}:${String(
            start % 60,
          ).padStart(2, '0')}`;
          const startAt = zonedTimeToUtc(ownerDate, localStart, owner.timezone);
          const endAt = new Date(startAt.getTime() + duration * 60_000);
          if (startAt < rangeStart || startAt >= rangeEnd) continue;
          if (startAt.getTime() <= now) continue;
          const key = startAt.toISOString();
          if (seen.has(key)) continue;
          if (
            bookings.some((b) =>
              intervalsOverlap(
                startAt.getTime(),
                endAt.getTime(),
                b.start_at.getTime(),
                b.end_at.getTime(),
              ),
            )
          ) {
            continue;
          }
          seen.add(key);
          slots.push({ startAt: key, endAt: endAt.toISOString() });
        }
      }
    }
    slots.sort((a, b) => a.startAt.localeCompare(b.startAt));
    return {
      timezone,
      ownerTimezone: owner.timezone,
      date,
      durationMinutes: duration,
      slots,
    };
  }
}
