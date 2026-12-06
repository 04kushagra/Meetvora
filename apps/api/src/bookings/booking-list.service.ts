import { BadRequestException, Injectable } from '@nestjs/common';
import { getPool } from '../db';

export type BookingView = 'upcoming' | 'past' | 'cancelled';
export type BookingStatus = 'confirmed' | 'cancelled';

export type OwnerBooking = {
  reference: string;
  visitorName: string;
  visitorEmail: string;
  meetingTitle: string;
  durationMinutes: number;
  startAt: string;
  endAt: string;
  status: BookingStatus;
  cancelledAt: string | null;
};

export type BookingCounts = {
  upcoming: number;
  past: number;
  cancelled: number;
};

export type OwnerBookingList = {
  view: BookingView;
  counts: BookingCounts;
  bookings: OwnerBooking[];
};

type CountRow = {
  upcoming: number;
  past: number;
  cancelled: number;
};

type BookingRow = {
  public_reference: string;
  visitor_name: string;
  visitor_email: string;
  meeting_title: string;
  duration_minutes: number;
  start_at: Date;
  end_at: Date;
  status: BookingStatus;
  cancelled_at: Date | null;
};

const VIEWS: BookingView[] = ['upcoming', 'past', 'cancelled'];

function parseView(value: unknown): BookingView {
  if (value === undefined) return 'upcoming';
  if (typeof value !== 'string' || !VIEWS.includes(value as BookingView)) {
    throw new BadRequestException('view must be one of: upcoming, past, cancelled');
  }
  return value as BookingView;
}

@Injectable()
export class BookingListService {
  /**
   * Owner-scoped booking list (MZ-024). Identity always comes from the
   * session. `upcoming` and `past` contain confirmed bookings split on the
   * start instant; `cancelled` keeps cancelled bookings regardless of date.
   */
  async listOwned(ownerId: string, viewInput: unknown): Promise<OwnerBookingList> {
    const view = parseView(viewInput);
    const where =
      view === 'upcoming'
        ? "b.status = 'confirmed' AND b.start_at >= now()"
        : view === 'past'
          ? "b.status = 'confirmed' AND b.start_at < now()"
          : "b.status = 'cancelled'";
    const order = view === 'upcoming' ? 'ASC' : 'DESC';

    const [{ rows: countRows }, { rows: bookingRows }] = await Promise.all([
      getPool().query<CountRow>(
        `SELECT
           count(*) FILTER (WHERE status = 'confirmed' AND start_at >= now())::int AS upcoming,
           count(*) FILTER (WHERE status = 'confirmed' AND start_at < now())::int AS past,
           count(*) FILTER (WHERE status = 'cancelled')::int AS cancelled
         FROM bookings
         WHERE owner_id = $1`,
        [ownerId],
      ),
      getPool().query<BookingRow>(
        `SELECT b.public_reference, b.visitor_name, b.visitor_email,
                mt.title AS meeting_title, mt.duration_minutes,
                b.start_at, b.end_at, b.status, b.cancelled_at
           FROM bookings b
           JOIN meeting_types mt ON mt.id = b.meeting_type_id
          WHERE b.owner_id = $1 AND ${where}
          ORDER BY b.start_at ${order}, b.id`,
        [ownerId],
      ),
    ]);

    const counts = countRows[0] ?? { upcoming: 0, past: 0, cancelled: 0 };
    return {
      view,
      counts: {
        upcoming: counts.upcoming,
        past: counts.past,
        cancelled: counts.cancelled,
      },
      bookings: bookingRows.map((row) => ({
        reference: row.public_reference,
        visitorName: row.visitor_name,
        visitorEmail: row.visitor_email,
        meetingTitle: row.meeting_title,
        durationMinutes: row.duration_minutes,
        startAt: row.start_at.toISOString(),
        endAt: row.end_at.toISOString(),
        status: row.status,
        cancelledAt: row.cancelled_at ? row.cancelled_at.toISOString() : null,
      })),
    };
  }
}
