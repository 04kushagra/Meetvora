import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { getPool } from '../db';
import { FixedWindowRateLimiter, RATE_LIMITED } from '../rate-limit';
import { SlotsService, type Slot } from '../slots/slots.service';
import { dateInZone } from '../slots/timezone';
import { parseStartAt } from './booking-input';
import { hashAccessToken } from './booking-token';

export type RescheduledBooking = {
  reference: string;
  status: 'confirmed';
  startAt: string;
  endAt: string;
  timezone: string;
  durationMinutes: number;
  meetingType: { id: string; title: string };
};

type BookingRow = {
  id: string;
  owner_id: string;
  meeting_type_id: string;
  lead_id: string | null;
  visitor_name: string;
  visitor_email: string;
  visitor_timezone: string;
  start_at: Date;
  end_at: Date;
  status: 'confirmed' | 'cancelled';
  public_reference: string;
  meeting_title: string;
  duration_minutes: number;
  owner_name: string;
  owner_timezone: string;
  owner_handle: string;
  card_id: string | null;
};

const RESCHEDULE_WINDOW_MS = 60 * 60 * 1000;
const RESCHEDULE_LIMIT = 30;
const RESCHEDULE_WINDOW_MINUTES = 10 * 60_000;
const SELECT_ROW = `
  SELECT b.id, b.owner_id, b.meeting_type_id, b.lead_id, b.visitor_name,
         b.visitor_email, b.visitor_timezone, b.start_at, b.end_at, b.status,
         b.public_reference,
         mt.title AS meeting_title, mt.duration_minutes,
         u.display_name AS owner_name, u.timezone AS owner_timezone,
         u.handle AS owner_handle, c.id AS card_id
    FROM bookings b
    JOIN meeting_types mt ON mt.id = b.meeting_type_id
    JOIN users u ON u.id = b.owner_id
    LEFT JOIN cards c ON c.user_id = b.owner_id
   WHERE b.public_reference = $1 AND b.cancel_token_hash = $2`;

function rescheduleClosed(): ConflictException {
  return new ConflictException({
    statusCode: 409,
    error: 'RESCHEDULE_CLOSED',
    message: 'This booking can no longer be rescheduled because it starts in less than an hour.',
  });
}

function bookingNotActive(): ConflictException {
  return new ConflictException({
    statusCode: 409,
    error: 'BOOKING_NOT_ACTIVE',
    message: 'This booking is no longer active.',
  });
}

function slotUnavailable(): ConflictException {
  return new ConflictException({
    statusCode: 409,
    error: 'SLOT_UNAVAILABLE',
    message: 'That time is no longer available. Please choose another slot.',
  });
}

function isExclusionViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { code?: string }).code === '23P01'
  );
}

function formatWhen(timeZone: string, date: Date): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone,
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
    }).format(date);
  } catch {
    return date.toISOString();
  }
}

function toRescheduled(
  row: BookingRow,
  startAt: Date,
  endAt: Date,
): RescheduledBooking {
  return {
    reference: row.public_reference,
    status: 'confirmed',
    startAt: startAt.toISOString(),
    endAt: endAt.toISOString(),
    timezone: row.visitor_timezone,
    durationMinutes: row.duration_minutes,
    meetingType: { id: row.meeting_type_id, title: row.meeting_title },
  };
}

async function recordReschedule(
  client: PoolClient,
  row: BookingRow,
  oldStart: Date,
  newStart: Date,
): Promise<void> {
  await client.query(
    `INSERT INTO activity_events (owner_id, card_id, lead_id, booking_id, event_type)
     VALUES ($1, $2, $3, $4, 'booking_rescheduled')`,
    [row.owner_id, row.card_id, row.lead_id, row.id],
  );

  const ownerOld = formatWhen(row.owner_timezone, oldStart);
  const ownerNew = formatWhen(row.owner_timezone, newStart);
  const eventKey = `booking_rescheduled:${row.id}:${newStart.toISOString()}`;
  await client.query(
    `INSERT INTO notifications (owner_id, type, title, body, event_key)
     VALUES ($1, 'booking_rescheduled', $2, $3, $4)
     ON CONFLICT (event_key) DO NOTHING`,
    [
      row.owner_id,
      'Booking rescheduled',
      `${row.visitor_name} moved ${row.meeting_title} from ${ownerOld} to ${ownerNew}.`,
      eventKey,
    ],
  );

  const visitorOld = formatWhen(row.visitor_timezone, oldStart);
  const visitorNew = formatWhen(row.visitor_timezone, newStart);
  await client.query(
    `INSERT INTO email_logs
       (owner_id, booking_id, recipient_email, template_key, subject, body_text, event_key)
     VALUES ($1, $2, $3, 'booking_rescheduled', $4, $5, $6)
     ON CONFLICT (event_key) DO NOTHING`,
    [
      row.owner_id,
      row.id,
      row.visitor_email,
      `Booking rescheduled: ${row.meeting_title}`,
      `Hi ${row.visitor_name},\n\nYour booking ${row.public_reference} for ${row.meeting_title} has been moved from ${visitorOld} to ${visitorNew}.\n\n— Meetvora`,
      `${eventKey}:visitor`,
    ],
  );
}

@Injectable()
export class BookingRescheduleService {
  private readonly rescheduleLimiter = new FixedWindowRateLimiter(
    RESCHEDULE_LIMIT,
    RESCHEDULE_WINDOW_MINUTES,
  );
  private readonly slotsLimiter = new FixedWindowRateLimiter(60, RESCHEDULE_WINDOW_MINUTES);

  constructor(private readonly slots: SlotsService) {}

  /**
   * Reschedule slots for one booking (MZ-032). The current booking is
   * excluded from conflict checks so moving to an adjacent time is allowed,
   * and the token is required just like cancellation/calendar access.
   */
  async availableSlots(
    reference: string,
    token: unknown,
    date: string | undefined,
    clientKey = 'unknown',
  ): Promise<{
    timezone: string;
    date: string;
    durationMinutes: number;
    slots: Slot[];
  }> {
    const allowance = this.slotsLimiter.consume(`${clientKey}|${reference}`);
    if (!allowance.allowed) {
      throw new HttpException(
        {
          ...RATE_LIMITED,
          message: 'Too many reschedule attempts. Please wait a few minutes and try again.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (typeof token !== 'string' || token.length === 0) {
      throw new NotFoundException('Booking not found');
    }
    const { rows } = await getPool().query<BookingRow>(SELECT_ROW, [
      reference,
      hashAccessToken(token),
    ]);
    const row = rows[0];
    if (!row) throw new NotFoundException('Booking not found');
    if (row.status === 'cancelled') throw bookingNotActive();
    if (row.start_at.getTime() - Date.now() < RESCHEDULE_WINDOW_MS) {
      throw rescheduleClosed();
    }

    const available = await this.slots.getSlots(
      row.owner_handle,
      {
        date,
        duration: String(row.duration_minutes),
        timezone: row.visitor_timezone,
      },
      { excludeBookingId: row.id },
    );
    return {
      timezone: available.timezone,
      date: available.date,
      durationMinutes: available.durationMinutes,
      slots: available.slots.filter(
        (slot) => slot.startAt !== row.start_at.toISOString(),
      ),
    };
  }

  /** Move a confirmed booking to another generated slot (MZ-032). */
  async reschedule(
    reference: string,
    input: unknown,
    clientKey = 'unknown',
  ): Promise<{ booking: RescheduledBooking }> {
    const allowance = this.rescheduleLimiter.consume(`${clientKey}|${reference}`);
    if (!allowance.allowed) {
      throw new HttpException(
        {
          ...RATE_LIMITED,
          message: 'Too many reschedule attempts. Please wait a few minutes and try again.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (typeof input !== 'object' || input === null || Array.isArray(input)) {
      throw new BadRequestException('Request body must be a JSON object');
    }
    const body = input as Record<string, unknown>;
    for (const key of Object.keys(body)) {
      if (!['token', 'startAt'].includes(key)) {
        throw new BadRequestException(`Unknown field: ${key}`);
      }
    }
    const token = body.token;
    if (typeof token !== 'string' || token.length === 0) {
      throw new NotFoundException('Booking not found');
    }
    const newStart = parseStartAt(body.startAt);

    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      const { rows: ownerRows } = await client.query<{ owner_id: string }>(
        'SELECT owner_id FROM bookings WHERE public_reference = $1 AND cancel_token_hash = $2',
        [reference, hashAccessToken(token)],
      );
      if (!ownerRows[0]) throw new NotFoundException('Booking not found');
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
        ownerRows[0].owner_id,
      ]);
      const { rows } = await client.query<BookingRow>(`${SELECT_ROW} FOR UPDATE OF b`, [
        reference,
        hashAccessToken(token),
      ]);
      const row = rows[0];
      if (!row) throw new NotFoundException('Booking not found');
      if (row.status === 'cancelled') throw bookingNotActive();
      if (row.start_at.getTime() - Date.now() < RESCHEDULE_WINDOW_MS) {
        throw rescheduleClosed();
      }

      if (newStart.getTime() === row.start_at.getTime()) {
        await client.query('COMMIT');
        return { booking: toRescheduled(row, row.start_at, row.end_at) };
      }

      const date = dateInZone(newStart, row.visitor_timezone);
      const available = await this.slots.getSlots(
        row.owner_handle,
        {
          date,
          duration: String(row.duration_minutes),
          timezone: row.visitor_timezone,
        },
        { excludeBookingId: row.id, db: client },
      );
      const slot = available.slots.find(
        (candidate) => candidate.startAt === newStart.toISOString(),
      );
      if (!slot) throw slotUnavailable();

      const newEnd = new Date(slot.endAt);
      try {
        await client.query(
          `UPDATE bookings
              SET start_at = $2, end_at = $3,
                  reschedule_count = reschedule_count + 1,
                  rescheduled_at = now()
            WHERE id = $1 AND status = 'confirmed'`,
          [row.id, slot.startAt, slot.endAt],
        );
      } catch (err) {
        if (isExclusionViolation(err)) throw slotUnavailable();
        throw err;
      }

      await recordReschedule(client, row, row.start_at, new Date(slot.startAt));
      await client.query('COMMIT');
      return { booking: toRescheduled(row, new Date(slot.startAt), newEnd) };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }
}
