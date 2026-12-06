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
import { hashAccessToken } from './booking-token';

export type CancelledBooking = {
  reference: string;
  status: 'cancelled';
  startAt: string;
  endAt: string;
  timezone: string;
  durationMinutes: number;
  cancelledAt: string;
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
  cancelled_at: Date | null;
  meeting_title: string;
  duration_minutes: number;
  owner_name: string;
  owner_timezone: string;
  card_id: string | null;
};

const ALLOWED = ['token'];
const CANCELLATION_WINDOW_MS = 60 * 60 * 1000;
/** Cancel attempts per client + public reference, to slow token guessing. */
const CANCEL_LIMIT = 30;
const CANCEL_WINDOW_MS = 10 * 60_000;

function cancellationClosed(): ConflictException {
  return new ConflictException({
    statusCode: 409,
    error: 'CANCELLATION_CLOSED',
    message: 'This booking can no longer be cancelled because it starts in less than an hour.',
  });
}

function formatWhen(row: BookingRow): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: row.owner_timezone,
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
    }).format(row.start_at);
  } catch {
    return row.start_at.toISOString();
  }
}

function toCancelled(row: BookingRow, cancelledAt: Date): CancelledBooking {
  return {
    reference: row.public_reference,
    status: 'cancelled',
    startAt: row.start_at.toISOString(),
    endAt: row.end_at.toISOString(),
    timezone: row.visitor_timezone,
    durationMinutes: row.duration_minutes,
    cancelledAt: cancelledAt.toISOString(),
    meetingType: { id: row.meeting_type_id, title: row.meeting_title },
  };
}

/**
 * Record the cancellation for downstream features (MZ-021 analytics,
 * MZ-026 notifications and MZ-027 simulated email). Event keys make the
 * inserts idempotent if a retry ever reaches this point twice.
 */
async function recordCancellation(client: PoolClient, row: BookingRow): Promise<void> {
  await client.query(
    `INSERT INTO activity_events (owner_id, card_id, lead_id, booking_id, event_type)
     VALUES ($1, $2, $3, $4, 'booking_cancelled')`,
    [row.owner_id, row.card_id, row.lead_id, row.id],
  );

  const when = formatWhen(row);
  const eventKey = `booking_cancelled:${row.id}`;
  await client.query(
    `INSERT INTO notifications (owner_id, type, title, body, event_key)
     VALUES ($1, 'booking_cancelled', $2, $3, $4)
     ON CONFLICT (event_key) DO NOTHING`,
    [
      row.owner_id,
      'Booking cancelled',
      `${row.visitor_name} cancelled ${row.meeting_title} on ${when}.`,
      eventKey,
    ],
  );
  await client.query(
    `INSERT INTO email_logs
       (owner_id, booking_id, recipient_email, template_key, subject, body_text, event_key)
     VALUES ($1, $2, $3, 'booking_cancelled', $4, $5, $6)
     ON CONFLICT (event_key) DO NOTHING`,
    [
      row.owner_id,
      row.id,
      row.visitor_email,
      `Booking cancelled: ${row.meeting_title}`,
      `Hi ${row.visitor_name},\n\nYour booking ${row.public_reference} for ${row.meeting_title} on ${when} has been cancelled.\n\n— Meetvora`,
      `${eventKey}:visitor`,
    ],
  );
}

@Injectable()
export class BookingCancellationService {
  private readonly cancelLimiter = new FixedWindowRateLimiter(CANCEL_LIMIT, CANCEL_WINDOW_MS);

  /**
   * Cancel a booking with its one-time access token (MZ-018). The public
   * reference alone is not sufficient: the SHA-256 hash must match the
   * stored `cancel_token_hash`. Cancellation stays open until one hour
   * before the start; cancelled slots are released because slot generation
   * only blocks confirmed bookings.
   */
  async cancel(
    reference: string,
    input: unknown,
    clientKey = 'unknown',
  ): Promise<{ booking: CancelledBooking }> {
    const allowance = this.cancelLimiter.consume(`${clientKey}|${reference}`);
    if (!allowance.allowed) {
      throw new HttpException(
        {
          ...RATE_LIMITED,
          message: 'Too many cancellation attempts. Please wait a few minutes and try again.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (typeof input !== 'object' || input === null || Array.isArray(input)) {
      throw new BadRequestException('Request body must be a JSON object');
    }
    for (const key of Object.keys(input)) {
      if (!ALLOWED.includes(key)) throw new BadRequestException(`Unknown field: ${key}`);
    }
    const token = (input as { token?: unknown }).token;
    if (typeof token !== 'string' || token.length === 0) {
      throw new NotFoundException('Booking not found');
    }

    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<BookingRow>(
        `SELECT b.id, b.owner_id, b.meeting_type_id, b.lead_id, b.visitor_name,
                b.visitor_email, b.visitor_timezone, b.start_at, b.end_at, b.status,
                b.public_reference, b.cancelled_at,
                mt.title AS meeting_title, mt.duration_minutes,
                u.display_name AS owner_name, u.timezone AS owner_timezone,
                c.id AS card_id
           FROM bookings b
           JOIN meeting_types mt ON mt.id = b.meeting_type_id
           JOIN users u ON u.id = b.owner_id
           LEFT JOIN cards c ON c.user_id = b.owner_id
          WHERE b.public_reference = $1 AND b.cancel_token_hash = $2
          FOR UPDATE OF b`,
        [reference, hashAccessToken(token)],
      );
      const row = rows[0];
      if (!row) throw new NotFoundException('Booking not found');

      if (row.status === 'cancelled') {
        await client.query('COMMIT');
        return { booking: toCancelled(row, row.cancelled_at ?? new Date()) };
      }

      if (row.start_at.getTime() - Date.now() < CANCELLATION_WINDOW_MS) {
        throw cancellationClosed();
      }

      const { rows: updated } = await client.query<{ cancelled_at: Date }>(
        `UPDATE bookings
            SET status = 'cancelled', cancelled_at = now()
          WHERE id = $1 AND status = 'confirmed'
          RETURNING cancelled_at`,
        [row.id],
      );
      if (!updated[0]) throw cancellationClosed();

      await recordCancellation(client, row);
      await client.query('COMMIT');
      return { booking: toCancelled(row, updated[0].cancelled_at) };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }
}
