import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { getPool } from '../db';
import { SlotsService } from '../slots/slots.service';
import { dateInZone, isValidTimeZone } from '../slots/timezone';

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

type OwnerRow = { user_id: string; timezone: string };
type TypeRow = { id: string; title: string; duration_minutes: number };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ALLOWED = ['name', 'email', 'meetingTypeId', 'startAt', 'timezone', 'note'];
const MAX_NAME = 120;
const MAX_EMAIL = 254;
const MAX_NOTE = 1000;

function slotUnavailable(): ConflictException {
  return new ConflictException({
    statusCode: 409,
    error: 'SLOT_UNAVAILABLE',
    message: 'That time is no longer available. Please choose another slot.',
  });
}

function parseStartAt(value: unknown): Date {
  if (typeof value !== 'string' || !UTC_RE.test(value)) {
    throw new BadRequestException('startAt must be an ISO UTC instant');
  }
  const date = new Date(value);
  // Reject rolled-over calendar dates such as 2026-02-30.
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 19) !== value.slice(0, 19)) {
    throw new BadRequestException('startAt must be a real UTC instant');
  }
  return date;
}

function parseEmail(value: unknown): string {
  if (typeof value !== 'string') throw new BadRequestException('email is required');
  const email = value.trim().toLowerCase();
  if (email.length === 0 || email.length > MAX_EMAIL || !EMAIL_RE.test(email)) {
    throw new BadRequestException('email must be a valid address');
  }
  return email;
}

function parseName(value: unknown): string {
  if (typeof value !== 'string') throw new BadRequestException('name is required');
  const name = value.trim();
  if (name.length === 0 || name.length > MAX_NAME) {
    throw new BadRequestException(`name must be 1–${MAX_NAME} characters`);
  }
  return name;
}

function parseNote(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new BadRequestException('note must be a string');
  const note = value.trim();
  if (note.length > MAX_NOTE) throw new BadRequestException(`note must be at most ${MAX_NOTE} characters`);
  return note.length > 0 ? note : null;
}

function newReference(): string {
  return `MV-${randomBytes(8).toString('hex').toUpperCase()}`;
}

/** Booking-management secret; only its SHA-256 hash is stored (MZ-017/MZ-018). */
function newAccessToken(): string {
  return randomBytes(24).toString('base64url');
}

function hashAccessToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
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
  constructor(private readonly slots: SlotsService) {}

  /**
   * Create a public booking (MZ-015). The requested instant is revalidated
   * against the live slot list (owner window, duration, past slots and
   * confirmed bookings) before the row is inserted. The DB-level
   * `no_confirmed_booking_overlap` exclusion constraint remains the final
   * guard: concurrent overlaps raise 23P01 and are mapped to 409 below.
   */
  async create(handle: string, input: unknown): Promise<{ booking: CreatedBooking }> {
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
      `SELECT c.user_id, u.timezone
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
      await client.query(
        `INSERT INTO bookings
           (owner_id, meeting_type_id, visitor_name, visitor_email, visitor_timezone,
            note, start_at, end_at, status, public_reference, cancel_token_hash)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'confirmed', $9, $10)`,
        [
          owner.user_id,
          type.id,
          name,
          email,
          timezone,
          note,
          slot.startAt,
          slot.endAt,
          reference,
          hashAccessToken(accessToken),
        ],
      );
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
