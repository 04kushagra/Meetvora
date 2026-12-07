import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import { getPool } from '../db';
import { FixedWindowRateLimiter, RATE_LIMITED } from '../rate-limit';
import { SlotsService } from '../slots/slots.service';
import { bufferedIntervalsOverlap } from '../slots/slot-generation';
import { dateInZone, isValidTimeZone } from '../slots/timezone';
import { parseEmail, parseName, parseNote, parseStartAt } from './booking-input';
import { hashAccessToken, newAccessToken } from './booking-token';

export type CreatedBooking = {
  reference: string;
  accessToken: string;
  status: 'confirmed';
  startAt: string;
  endAt: string;
  timezone: string;
  durationMinutes: number;
  meetingType: { id: string; title: string };
};

type OwnerRow = {
  card_id: string;
  user_id: string;
  timezone: string;
  buffer_before_minutes: number;
  buffer_after_minutes: number;
  owner_email: string;
  owner_display_name: string;
};
type TypeRow = { id: string; title: string; duration_minutes: number };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED = ['name', 'email', 'meetingTypeId', 'startAt', 'timezone', 'note'];
/** Public booking attempts per client + card, enough for real retries. */
const BOOKING_LIMIT = 30;
const BOOKING_WINDOW_MS = 10 * 60_000;

function slotUnavailable(): ConflictException {
  return new ConflictException({
    statusCode: 409,
    error: 'SLOT_UNAVAILABLE',
    message: 'That time is no longer available. Please choose another slot.',
  });
}

function newReference(): string {
  return `MV-${randomBytes(8).toString('hex').toUpperCase()}`;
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

function isExclusionViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { code?: string }).code === '23P01'
  );
}

@Injectable()
export class BookingsService {
  private readonly bookingLimiter = new FixedWindowRateLimiter(BOOKING_LIMIT, BOOKING_WINDOW_MS);

  constructor(private readonly slots: SlotsService) {}

  /**
   * Create a public booking (MZ-015). The requested instant is revalidated
   * against the live slot list (owner window, duration, past slots and
   * confirmed bookings) before the row is inserted. The DB-level
   * `no_confirmed_booking_overlap` exclusion constraint remains the final
   * guard: concurrent overlaps raise 23P01 and are mapped to 409 below.
   */
  async create(
    handle: string,
    input: unknown,
    clientKey = 'unknown',
  ): Promise<{ booking: CreatedBooking }> {
    const allowance = this.bookingLimiter.consume(`${clientKey}|${handle.toLowerCase()}`);
    if (!allowance.allowed) {
      throw new HttpException(
        {
          ...RATE_LIMITED,
          message: 'Too many booking attempts. Please wait a few minutes and try again.',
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
    const body = input as Record<string, unknown>;
    const name = parseName(body.name);
    const email = parseEmail(body.email);
    const note = parseNote(body.note);
    const timezone = body.timezone;
    if (typeof timezone !== 'string' || !isValidTimeZone(timezone)) {
      throw new BadRequestException('timezone must be a valid IANA zone');
    }
    const meetingTypeId = body.meetingTypeId;
    if (typeof meetingTypeId !== 'string' || !UUID_RE.test(meetingTypeId)) {
      throw new BadRequestException('meetingTypeId must be a UUID');
    }
    const startAt = parseStartAt(body.startAt);

    const { rows: owners } = await getPool().query<OwnerRow>(
      `SELECT c.id AS card_id, c.user_id, u.timezone,
              u.buffer_before_minutes, u.buffer_after_minutes,
              u.email AS owner_email, u.display_name AS owner_display_name
         FROM cards c JOIN users u ON u.id = c.user_id
        WHERE u.handle = $1 AND c.is_published`,
      [handle],
    );
    if (!owners[0]) throw new NotFoundException('Card not found');
    const owner = owners[0];

    const { rows: types } = await getPool().query<TypeRow>(
      `SELECT id, title, duration_minutes
         FROM meeting_types
        WHERE id = $1 AND owner_id = $2 AND is_active`,
      [meetingTypeId, owner.user_id],
    );
    if (!types[0]) throw new BadRequestException('That meeting type is not available');
    const type = types[0];

    const date = dateInZone(startAt, timezone);
    const available = await this.slots.getSlots(handle, {
      date,
      duration: String(type.duration_minutes),
      timezone,
    });
    const slot = available.slots.find((candidate) => candidate.startAt === startAt.toISOString());
    if (!slot) throw slotUnavailable();

    const reference = newReference();
    const accessToken = newAccessToken();
    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      // Serialize booking creation per owner so buffers are checked against
      // every confirmed booking, including ones committed concurrently. The
      // exclusion constraint still protects the exact interval as a backstop.
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
        owner.user_id,
      ]);
      const slotStart = new Date(slot.startAt);
      const slotEnd = new Date(slot.endAt);
      const { rows: conflicts } = await client.query<{ start_at: Date; end_at: Date }>(
        `SELECT start_at, end_at FROM bookings
          WHERE owner_id = $1 AND status = 'confirmed'
            AND start_at < $3 AND end_at > $2`,
        [
          owner.user_id,
          new Date(slotStart.getTime() - owner.buffer_after_minutes * 60_000),
          new Date(slotEnd.getTime() + owner.buffer_before_minutes * 60_000),
        ],
      );
      if (
        conflicts.some((b) =>
          bufferedIntervalsOverlap(
            slotStart.getTime(),
            slotEnd.getTime(),
            b.start_at.getTime(),
            b.end_at.getTime(),
            owner.buffer_before_minutes,
            owner.buffer_after_minutes,
          ),
        )
      ) {
        throw slotUnavailable();
      }
      // MZ-019: one owner-scoped lead per normalized email; repeat bookings
      // refresh the display email/name and last-seen timestamp. MZ-026 only
      // emits a new-lead notification when the row is first created.
      let leadId: string;
      let isNewLead = false;
      const { rows: insertedLeads } = await client.query<{ id: string }>(
        `INSERT INTO leads (owner_id, normalized_email, display_email, name, source)
         VALUES ($1, $2, $3, $4, 'booking')
         ON CONFLICT (owner_id, normalized_email) DO NOTHING
         RETURNING id`,
        [owner.user_id, email.normalized, email.display, name],
      );
      if (insertedLeads[0]) {
        leadId = insertedLeads[0].id;
        isNewLead = true;
      } else {
        const { rows: updatedLeads } = await client.query<{ id: string }>(
          `UPDATE leads
              SET display_email = $3,
                  name = $4,
                  last_seen_at = now()
            WHERE owner_id = $1 AND normalized_email = $2
            RETURNING id`,
          [owner.user_id, email.normalized, email.display, name],
        );
        leadId = updatedLeads[0].id;
      }
      const { rows: bookings } = await client.query<{ id: string }>(
        `INSERT INTO bookings
           (owner_id, meeting_type_id, lead_id, visitor_name, visitor_email, visitor_timezone,
            note, start_at, end_at, status, public_reference, cancel_token_hash)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'confirmed', $10, $11)
         RETURNING id`,
        [
          owner.user_id,
          type.id,
          leadId,
          name,
          email.normalized,
          timezone,
          note,
          slot.startAt,
          slot.endAt,
          reference,
          hashAccessToken(accessToken),
        ],
      );
      const bookingId = bookings[0].id;
      // MZ-021: booking_created is server-owned analytics, linked to the
      // owner card, lead and booking in the same transaction.
      await client.query(
        `INSERT INTO activity_events (owner_id, card_id, lead_id, booking_id, event_type)
         VALUES ($1, $2, $3, $4, 'booking_created')`,
        [owner.user_id, owner.card_id, leadId, bookingId],
      );
      // MZ-026: owner notifications share the booking transaction. The
      // event_key unique constraint makes a retry idempotent.
      const when = formatWhen(owner.timezone, new Date(slot.startAt));
      const visitorWhen = formatWhen(timezone, new Date(slot.startAt));
      await client.query(
        `INSERT INTO notifications (owner_id, type, title, body, event_key)
         VALUES ($1, 'new_booking', 'New booking', $2, $3)
         ON CONFLICT (event_key) DO NOTHING`,
        [
          owner.user_id,
          `${name} booked ${type.title} for ${when}.`,
          `new_booking:${bookingId}`,
        ],
      );
      if (isNewLead) {
        await client.query(
          `INSERT INTO notifications (owner_id, type, title, body, event_key)
           VALUES ($1, 'new_lead', 'New lead', $2, $3)
           ON CONFLICT (event_key) DO NOTHING`,
          [
            owner.user_id,
            `${name} (${email.display}) is now a lead.`,
            `new_lead:${leadId}`,
          ],
        );
      }
      // MZ-027: durable simulated email records only — no SMTP/network send.
      // The visitor confirmation is always recorded; the owner lead alert is
      // recorded only when this is the first booking for the email.
      await client.query(
        `INSERT INTO email_logs
           (owner_id, booking_id, recipient_email, template_key, subject, body_text, event_key)
         VALUES ($1, $2, $3, 'booking_confirmation', $4, $5, $6)
         ON CONFLICT (event_key) DO NOTHING`,
        [
          owner.user_id,
          bookingId,
          email.display,
          `Booking confirmed: ${type.title}`,
          `Hi ${name},\n\nYour booking ${reference} for ${type.title} is confirmed for ${visitorWhen}.\n\n— Meetvora`,
          `booking_confirmed:${bookingId}:visitor`,
        ],
      );
      if (isNewLead) {
        await client.query(
          `INSERT INTO email_logs
             (owner_id, booking_id, recipient_email, template_key, subject, body_text, event_key)
           VALUES ($1, $2, $3, 'new_lead', $4, $5, $6)
           ON CONFLICT (event_key) DO NOTHING`,
          [
            owner.user_id,
            bookingId,
            owner.owner_email,
            `New lead: ${name}`,
            `Hi ${owner.owner_display_name},\n\n${name} (${email.display}) is now a lead after booking ${type.title} for ${when}.\n\n— Meetvora`,
            `new_lead:${leadId}:owner`,
          ],
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      if (isExclusionViolation(err)) throw slotUnavailable();
      throw err;
    } finally {
      client.release();
    }

    return {
      booking: {
        reference,
        accessToken,
        status: 'confirmed',
        startAt: slot.startAt,
        endAt: slot.endAt,
        timezone,
        durationMinutes: type.duration_minutes,
        meetingType: { id: type.id, title: type.title },
      },
    };
  }
}
