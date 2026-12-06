import { Injectable } from '@nestjs/common';
import { getPool } from '../db';

export type OverviewBooking = {
  reference: string;
  visitorName: string;
  visitorEmail: string;
  meetingTitle: string;
  startAt: string;
  endAt: string;
};

export type Overview = {
  metrics: {
    upcomingBookings: number;
    leads: number;
    cardViews7d: number;
  };
  nextBookings: OverviewBooking[];
};

type MetricsRow = {
  upcoming_bookings: number;
  leads: number;
  card_views_7d: number;
};

type BookingRow = {
  public_reference: string;
  visitor_name: string;
  visitor_email: string;
  meeting_title: string;
  start_at: Date;
  end_at: Date;
};

@Injectable()
export class OverviewService {
  /**
   * Dashboard overview for one owner (MZ-023). Identity is always the
   * authenticated owner id; the next-booking list is confirmed and future.
   */
  async get(ownerId: string): Promise<Overview> {
    const pool = getPool();
    const [{ rows: metricRows }, { rows: bookingRows }] = await Promise.all([
      pool.query<MetricsRow>(
        `SELECT
           (SELECT count(*)::int FROM bookings
             WHERE owner_id = $1 AND status = 'confirmed' AND start_at >= now())
             AS upcoming_bookings,
           (SELECT count(*)::int FROM leads WHERE owner_id = $1) AS leads,
           (SELECT count(*)::int FROM activity_events
             WHERE owner_id = $1 AND event_type = 'card_view'
               AND created_at >= now() - interval '7 days') AS card_views_7d`,
        [ownerId],
      ),
      pool.query<BookingRow>(
        `SELECT b.public_reference, b.visitor_name, b.visitor_email,
                mt.title AS meeting_title, b.start_at, b.end_at
           FROM bookings b
           JOIN meeting_types mt ON mt.id = b.meeting_type_id
          WHERE b.owner_id = $1 AND b.status = 'confirmed' AND b.start_at >= now()
          ORDER BY b.start_at, b.id
          LIMIT 3`,
        [ownerId],
      ),
    ]);

    const metrics = metricRows[0] ?? {
      upcoming_bookings: 0,
      leads: 0,
      card_views_7d: 0,
    };
    return {
      metrics: {
        upcomingBookings: metrics.upcoming_bookings,
        leads: metrics.leads,
        cardViews7d: metrics.card_views_7d,
      },
      nextBookings: bookingRows.map((row) => ({
        reference: row.public_reference,
        visitorName: row.visitor_name,
        visitorEmail: row.visitor_email,
        meetingTitle: row.meeting_title,
        startAt: row.start_at.toISOString(),
        endAt: row.end_at.toISOString(),
      })),
    };
  }
}
