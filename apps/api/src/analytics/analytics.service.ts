import { BadRequestException, Injectable } from '@nestjs/common';
import { getPool } from '../db';

export type AnalyticsWindow = 7 | 30;

export type AnalyticsSummary = {
  windowDays: AnalyticsWindow;
  since: string;
  timezone: string;
  totals: {
    cardViews: number;
    cardSaves: number;
    linkClicks: number;
    bookings: number;
    cancellations: number;
  };
  conversion: {
    cardViews: number;
    bookings: number;
    /** Bookings per card view as a percentage; null when there are no views. */
    percent: number | null;
  };
};

type TotalsRow = {
  card_views: number;
  card_saves: number;
  link_clicks: number;
  bookings: number;
  cancellations: number;
};

const WINDOWS = new Set(['7', '30']);
const DAY_MS = 24 * 60 * 60 * 1000;

function parseWindow(value: unknown): AnalyticsWindow {
  if (value === undefined) return 7;
  if (typeof value !== 'string' || !WINDOWS.has(value)) {
    throw new BadRequestException('window must be 7 or 30');
  }
  return Number(value) as AnalyticsWindow;
}

function percent(bookings: number, views: number): number | null {
  if (views === 0) return null;
  return Math.round((bookings / views) * 1000) / 10;
}

@Injectable()
export class AnalyticsService {
  /**
   * Owner-scoped rolling-window aggregates (MZ-022). Counts come only from
   * activity_events whose owner_id is the authenticated session owner.
   */
  async summary(ownerId: string, timezone: string, window: unknown): Promise<AnalyticsSummary> {
    const windowDays = parseWindow(window);
    const since = new Date(Date.now() - windowDays * DAY_MS);

    const { rows } = await getPool().query<TotalsRow>(
      `SELECT
         count(*) FILTER (WHERE event_type = 'card_view')::int AS card_views,
         count(*) FILTER (WHERE event_type = 'card_save')::int AS card_saves,
         count(*) FILTER (WHERE event_type = 'link_click')::int AS link_clicks,
         count(*) FILTER (WHERE event_type = 'booking_created')::int AS bookings,
         count(*) FILTER (WHERE event_type = 'booking_cancelled')::int AS cancellations
       FROM activity_events
      WHERE owner_id = $1 AND created_at >= $2`,
      [ownerId, since],
    );
    const totals = rows[0] ?? {
      card_views: 0,
      card_saves: 0,
      link_clicks: 0,
      bookings: 0,
      cancellations: 0,
    };

    return {
      windowDays,
      since: since.toISOString(),
      timezone,
      totals: {
        cardViews: totals.card_views,
        cardSaves: totals.card_saves,
        linkClicks: totals.link_clicks,
        bookings: totals.bookings,
        cancellations: totals.cancellations,
      },
      conversion: {
        cardViews: totals.card_views,
        bookings: totals.bookings,
        percent: percent(totals.bookings, totals.card_views),
      },
    };
  }
}
