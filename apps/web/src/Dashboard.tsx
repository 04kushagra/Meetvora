import { useCallback, useEffect, useState, type KeyboardEvent, type ReactNode } from 'react';
import { colors, radii, shadow } from './theme';
import { Avatar, Btn, EmptyState, Icon, Panel, SectionTitle } from './ui';
import { cardUrl } from './router';
import { copyText } from './clipboard';
import AvailabilityEditor from './AvailabilityEditor';
import BookingRulesEditor from './BookingRulesEditor';
import MeetingTypesEditor from './MeetingTypesEditor';
import { useAuth } from './auth';
import CardEditor from './CardEditor';

type TabKey =
  | 'overview'
  | 'my-card'
  | 'availability'
  | 'meeting-types'
  | 'bookings'
  | 'leads'
  | 'analytics'
  | 'notifications'
  | 'emails';

const TABS: { key: TabKey; label: string }[] = [
  { key: 'overview', label: 'Overview' },
  { key: 'my-card', label: 'My Card' },
  { key: 'availability', label: 'Availability' },
  { key: 'meeting-types', label: 'Meeting Types' },
  { key: 'bookings', label: 'Bookings' },
  { key: 'leads', label: 'Leads' },
  { key: 'analytics', label: 'Analytics' },
  { key: 'notifications', label: 'Notifications' },
  { key: 'emails', label: 'Emails' },
];

function LogoMark() {
  return (
    <span
      aria-hidden="true"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: 32,
        height: 32,
        borderRadius: radii.sm,
        background: colors.primary,
        color: '#fff',
        fontWeight: 800,
        fontSize: 16,
      }}
    >
      M
    </span>
  );
}

/* -------------------------------------------------- placeholder tab panels */
/* Data-backed versions arrive with their stories (MZ-012…MZ-027); these
   mirror the reference layouts with honest empty states. */

function AvailabilityPanel() {
  return (
    <div style={{ display: 'grid', gap: '1.1rem' }}>
      <AvailabilityEditor />
      <BookingRulesEditor />
    </div>
  );
}

function MeetingTypesPanel() {
  return <MeetingTypesEditor />;
}

type OwnerBooking = {
  reference: string;
  visitorName: string;
  visitorEmail: string;
  meetingTitle: string;
  durationMinutes: number;
  startAt: string;
  endAt: string;
  status: 'confirmed' | 'cancelled';
  cancelledAt: string | null;
};

type BookingView = 'upcoming' | 'past' | 'cancelled';

type BookingCounts = { upcoming: number; past: number; cancelled: number };

type BookingListData = {
  view: BookingView;
  counts: BookingCounts;
  bookings: OwnerBooking[];
};

const BOOKING_VIEWS: { key: BookingView; label: string }[] = [
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'past', label: 'Past' },
  { key: 'cancelled', label: 'Cancelled' },
];

const BOOKING_EMPTY: Record<BookingView, string> = {
  upcoming: 'No upcoming meetings. Share your card link to fill your calendar.',
  past: 'No past meetings yet.',
  cancelled: 'No cancelled bookings.',
};

function bookingDateParts(iso: string, timezone: string): { month: string; day: string } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    month: 'short',
    day: 'numeric',
  }).formatToParts(new Date(iso));
  return {
    month: parts.find((part) => part.type === 'month')?.value ?? '',
    day: parts.find((part) => part.type === 'day')?.value ?? '',
  };
}

function bookingWhen(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso));
}

function BookingsPanel({ timezone }: { timezone: string }) {
  const [view, setView] = useState<BookingView>('upcoming');
  const [data, setData] = useState<BookingListData | null>(null);
  const [counts, setCounts] = useState<BookingCounts>({ upcoming: 0, past: 0, cancelled: 0 });
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    setError(null);
    setData(null);
    fetch(`/api/v1/me/bookings?view=${view}`)
      .then(async (res) => {
        const body: { message?: unknown } & Partial<BookingListData> = await res
          .json()
          .catch(() => ({}));
        if (!res.ok) {
          throw new Error(
            typeof body.message === 'string' ? body.message : 'Could not load your bookings.',
          );
        }
        return body as BookingListData;
      })
      .then((list) => {
        if (cancelled) return;
        setData(list);
        setCounts(list.counts);
        setStatus('ready');
      })
      .catch((err: Error) => {
        if (cancelled) return;
        setError(err.message || 'Could not load your bookings.');
        setStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [view, reloadKey]);

  return (
    <div data-testid="bookings-panel" style={{ display: 'grid', gap: '1rem' }}>
      <div>
        <h2 style={{ fontSize: '1.25rem', color: colors.text }}>Bookings</h2>
        <p style={{ color: colors.muted, fontSize: '0.9rem', marginTop: '0.25rem' }}>
          Confirmed and cancelled meetings · times shown in {timezone}
        </p>
      </div>

      <div role="group" aria-label="Booking views" style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
        {BOOKING_VIEWS.map((item) => {
          const active = view === item.key;
          return (
            <button
              key={item.key}
              type="button"
              data-testid={`bookings-view-${item.key}`}
              aria-pressed={active}
              onClick={() => setView(item.key)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.4rem',
                borderRadius: radii.pill,
                padding: '0.4rem 0.95rem',
                fontSize: '0.88rem',
                fontWeight: 600,
                background: active ? colors.primary : colors.surface,
                color: active ? colors.onPrimary : colors.muted,
                border: `1px solid ${active ? colors.primary : colors.borderStrong}`,
                cursor: 'pointer',
              }}
            >
              {item.label}{' '}
              <span data-testid={`bookings-count-${item.key}`}>{counts[item.key]}</span>
            </button>
          );
        })}
      </div>

      {status === 'loading' && (
        <p data-testid="bookings-loading" style={{ color: colors.muted, fontSize: '0.9rem' }}>
          Loading bookings…
        </p>
      )}
      {status === 'error' && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem', flexWrap: 'wrap' }}>
          <p role="alert" data-testid="bookings-error" style={{ color: colors.danger, fontSize: '0.92rem' }}>
            {error}
          </p>
          <Btn
            variant="outline"
            size="sm"
            data-testid="bookings-retry"
            onClick={() => setReloadKey((key) => key + 1)}
          >
            Retry
          </Btn>
        </div>
      )}

      {status === 'ready' && data && data.bookings.length === 0 && (
        <div data-testid="bookings-empty">
          <EmptyState icon="calendarX" message={BOOKING_EMPTY[view]} />
        </div>
      )}
      {status === 'ready' && data && data.bookings.length > 0 && (
        <Panel style={{ display: 'grid', gap: '0.65rem' }}>
          {data.bookings.map((booking) => {
            const date = bookingDateParts(booking.startAt, timezone);
            const isCancelled = booking.status === 'cancelled';
            return (
              <div
                key={booking.reference}
                data-testid="booking-row"
                data-reference={booking.reference}
                data-status={booking.status}
                style={{
                  display: 'grid',
                  gridTemplateColumns: '3.5rem minmax(0, 1fr)',
                  gap: '0.9rem',
                  alignItems: 'start',
                  border: `1px solid ${colors.border}`,
                  borderRadius: radii.lg,
                  padding: '0.75rem 0.9rem',
                }}
              >
                <div
                  aria-hidden="true"
                  style={{
                    textAlign: 'center',
                    background: isCancelled ? colors.subtle : colors.primarySoft,
                    color: isCancelled ? colors.muted : colors.primary,
                    borderRadius: radii.md,
                    padding: '0.35rem 0.2rem',
                    lineHeight: 1.1,
                  }}
                >
                  <div style={{ fontSize: '0.7rem', fontWeight: 700, textTransform: 'uppercase' }}>
                    {date.month}
                  </div>
                  <div style={{ fontSize: '1.15rem', fontWeight: 800 }}>{date.day}</div>
                </div>
                <div style={{ minWidth: 0, display: 'grid', gap: '0.2rem' }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '0.6rem',
                      flexWrap: 'wrap',
                    }}
                  >
                    <p
                      data-testid="booking-visitor"
                      style={{
                        color: colors.text,
                        fontWeight: 700,
                        fontSize: '0.94rem',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {booking.visitorName}
                    </p>
                    <span
                      data-testid="booking-status"
                      style={{
                        border: `1px solid ${isCancelled ? colors.danger : colors.success}`,
                        color: isCancelled ? colors.danger : colors.success,
                        borderRadius: radii.pill,
                        padding: '0.1rem 0.55rem',
                        fontSize: '0.75rem',
                        fontWeight: 700,
                        textTransform: 'capitalize',
                      }}
                    >
                      {booking.status}
                    </span>
                  </div>
                  <p
                    data-testid="booking-type"
                    style={{
                      color: colors.muted,
                      fontSize: '0.85rem',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {booking.meetingTitle} · {booking.durationMinutes} min · {booking.visitorEmail}
                  </p>
                  <p data-testid="booking-when" style={{ color: colors.muted, fontSize: '0.85rem' }}>
                    {bookingWhen(booking.startAt, timezone)}
                  </p>
                  {isCancelled && booking.cancelledAt && (
                    <p
                      data-testid="booking-cancelled-at"
                      style={{ color: colors.danger, fontSize: '0.8rem' }}
                    >
                      Cancelled {bookingWhen(booking.cancelledAt, timezone)}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </Panel>
      )}
    </div>
  );
}

type Lead = {
  id: string;
  name: string | null;
  email: string;
  source: string;
  firstSeenAt: string;
  lastSeenAt: string;
};

function leadDate(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(new Date(iso));
}

function leadDateTime(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso));
}

function LeadsPanel({ timezone }: { timezone: string }) {
  const [leads, setLeads] = useState<Lead[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    setError(null);
    fetch('/api/v1/me/leads')
      .then(async (res) => {
        const data: { leads?: Lead[]; message?: unknown } = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(
            typeof data.message === 'string' ? data.message : 'Could not load leads.',
          );
        }
        return data.leads ?? [];
      })
      .then((list) => {
        if (cancelled) return;
        setLeads(list);
        setStatus('ready');
      })
      .catch((err: Error) => {
        if (cancelled) return;
        setLeads([]);
        setError(err.message || 'Could not load leads.');
        setStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const needle = query.trim().toLowerCase();
  const filtered = needle
    ? leads.filter(
        (lead) =>
          (lead.name ?? '').toLowerCase().includes(needle) ||
          lead.email.toLowerCase().includes(needle) ||
          lead.source.toLowerCase().includes(needle),
      )
    : leads;

  return (
    <div data-testid="leads-panel" style={{ display: 'grid', gap: '1rem' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '1rem',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ position: 'relative', flex: '1 1 18rem', maxWidth: '24rem' }}>
          <span
            style={{
              position: 'absolute',
              left: '0.7rem',
              top: '50%',
              transform: 'translateY(-50%)',
              color: colors.faint,
              display: 'inline-flex',
            }}
          >
            <Icon name="search" size={16} />
          </span>
          <input
            aria-label="Search leads"
            data-testid="leads-search"
            placeholder="Search name, email, source…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            style={{
              width: '100%',
              padding: '0.55rem 0.7rem 0.55rem 2.2rem',
              border: `1px solid ${colors.borderStrong}`,
              borderRadius: radii.md,
              background: colors.surface,
            }}
          />
        </div>
        <span data-testid="leads-count" style={{ color: colors.muted, fontSize: '0.9rem' }}>
          {filtered.length} of {leads.length} leads
        </span>
      </div>

      {status === 'loading' && (
        <p data-testid="leads-loading" style={{ color: colors.muted, fontSize: '0.92rem' }}>
          Loading leads…
        </p>
      )}
      {status === 'error' && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem', flexWrap: 'wrap' }}>
          <p role="alert" data-testid="leads-error" style={{ color: colors.danger, fontSize: '0.92rem' }}>
            {error}
          </p>
          <Btn
            variant="outline"
            size="sm"
            data-testid="leads-retry"
            onClick={() => setReloadKey((key) => key + 1)}
          >
            Retry
          </Btn>
        </div>
      )}
      {status === 'ready' && leads.length === 0 && (
        <div data-testid="leads-empty">
          <EmptyState
            icon="users"
            message="No leads yet. Every visitor who books or connects from your card shows up here."
          />
        </div>
      )}
      {status === 'ready' && leads.length > 0 && filtered.length === 0 && (
        <div data-testid="leads-empty">
          <EmptyState icon="users" message="No leads match your search." />
        </div>
      )}
      {status === 'ready' && filtered.length > 0 && (
        <div data-testid="leads-list" style={{ display: 'grid', gap: '0.55rem' }}>
          <div
            className="hide-mobile"
            style={{
              display: 'grid',
              gridTemplateColumns: 'minmax(0, 2.2fr) minmax(0, 0.7fr) minmax(0, 1fr) minmax(0, 1.3fr)',
              gap: '1rem',
              padding: '0 1.1rem',
              color: colors.muted,
              fontSize: '0.76rem',
              fontWeight: 700,
              letterSpacing: '0.04em',
              textTransform: 'uppercase',
            }}
          >
            <span>Contact</span>
            <span>Source</span>
            <span>First seen</span>
            <span>Last seen</span>
          </div>
          {filtered.map((lead) => (
            <div
              key={lead.id}
              data-testid="lead-row"
              data-email={lead.email}
              style={{
                display: 'grid',
                gridTemplateColumns: 'minmax(0, 2.2fr) minmax(0, 0.7fr) minmax(0, 1fr) minmax(0, 1.3fr)',
                gap: '1rem',
                alignItems: 'center',
                background: colors.surface,
                border: `1px solid ${colors.border}`,
                borderRadius: radii.lg,
                padding: '0.8rem 1.1rem',
                boxShadow: shadow.card,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.7rem', minWidth: 0 }}>
                <Avatar name={lead.name ?? lead.email} size={38} />
                <div style={{ minWidth: 0 }}>
                  <p
                    data-testid="lead-name"
                    style={{
                      color: colors.text,
                      fontSize: '0.92rem',
                      fontWeight: 700,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {lead.name ?? 'Unnamed contact'}
                  </p>
                  <p
                    data-testid="lead-email"
                    style={{
                      color: colors.muted,
                      fontSize: '0.83rem',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {lead.email}
                  </p>
                </div>
              </div>
              <span
                data-testid="lead-source"
                style={{
                  justifySelf: 'start',
                  background: colors.primarySoft,
                  color: colors.primary,
                  borderRadius: radii.pill,
                  padding: '0.22rem 0.6rem',
                  fontSize: '0.78rem',
                  fontWeight: 700,
                }}
              >
                {lead.source === 'booking' ? 'Booking' : lead.source}
              </span>
              <span data-testid="lead-first-seen" style={{ color: colors.muted, fontSize: '0.85rem' }}>
                {leadDate(lead.firstSeenAt, timezone)}
              </span>
              <span data-testid="lead-last-seen" style={{ color: colors.muted, fontSize: '0.85rem' }}>
                {leadDateTime(lead.lastSeenAt, timezone)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

type AnalyticsData = {
  windowDays: 7 | 30;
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
    percent: number | null;
  };
};

function AnalyticsPanel({ timezone }: { timezone: string }) {
  const [windowDays, setWindowDays] = useState<7 | 30>(7);
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    setError(null);
    setData(null);
    fetch(`/api/v1/me/analytics?window=${windowDays}`)
      .then(async (res) => {
        const body: { message?: unknown } & Partial<AnalyticsData> = await res
          .json()
          .catch(() => ({}));
        if (!res.ok) {
          throw new Error(
            typeof body.message === 'string' ? body.message : 'Could not load analytics.',
          );
        }
        return body as AnalyticsData;
      })
      .then((summary) => {
        if (cancelled) return;
        setData(summary);
        setStatus('ready');
      })
      .catch((err: Error) => {
        if (cancelled) return;
        setError(err.message || 'Could not load analytics.');
        setStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [windowDays, reloadKey]);

  const totals = data?.totals;
  const stats: {
    key: string;
    icon: 'eye' | 'idCard' | 'link' | 'calendar' | 'calendarX' | 'chart';
    label: string;
    value: string;
    hint?: string;
  }[] = [
    {
      key: 'card-views',
      icon: 'eye',
      label: 'Card views',
      value: totals ? String(totals.cardViews) : '…',
    },
    {
      key: 'card-saves',
      icon: 'idCard',
      label: 'Contact saves',
      value: totals ? String(totals.cardSaves) : '…',
    },
    {
      key: 'link-clicks',
      icon: 'link',
      label: 'Link clicks',
      value: totals ? String(totals.linkClicks) : '…',
    },
    {
      key: 'bookings',
      icon: 'calendar',
      label: 'Bookings',
      value: totals ? String(totals.bookings) : '…',
    },
    {
      key: 'cancellations',
      icon: 'calendarX',
      label: 'Cancellations',
      value: totals ? String(totals.cancellations) : '…',
    },
    {
      key: 'conversion',
      icon: 'chart',
      label: 'View → booked',
      value:
        data && data.conversion.percent !== null ? `${data.conversion.percent}%` : '—',
      hint: 'Bookings ÷ card views',
    },
  ];
  const breakdown = totals
    ? [
        { label: 'Card views', value: totals.cardViews, color: colors.primary },
        { label: 'Contact saves', value: totals.cardSaves, color: colors.success },
        { label: 'Link clicks', value: totals.linkClicks, color: '#2f6fdb' },
        { label: 'Bookings', value: totals.bookings, color: colors.text },
        { label: 'Cancellations', value: totals.cancellations, color: colors.danger },
      ]
    : [];
  const maxEvent = Math.max(1, ...breakdown.map((item) => item.value));
  const totalEvents = breakdown.reduce((sum, item) => sum + item.value, 0);

  return (
    <div data-testid="analytics-panel" style={{ display: 'grid', gap: '1.2rem' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '1rem',
          flexWrap: 'wrap',
        }}
      >
        <span data-testid="analytics-window-label" style={{ color: colors.muted, fontSize: '0.9rem' }}>
          Last {windowDays} days
          {data ? ` · since ${leadDate(data.since, timezone)}` : ''} · times bucketed in {timezone}
        </span>
        <span style={{ display: 'inline-flex', gap: '0.4rem' }}>
          {([7, 30] as const).map((days) => {
            const active = windowDays === days;
            return (
              <button
                key={days}
                type="button"
                data-testid={`analytics-window-${days}`}
                aria-pressed={active}
                onClick={() => setWindowDays(days)}
                style={{
                  background: active ? colors.primary : colors.surface,
                  color: active ? '#fff' : colors.muted,
                  border: `1px solid ${active ? colors.primary : colors.borderStrong}`,
                  borderRadius: radii.pill,
                  padding: '0.25rem 0.8rem',
                  fontSize: '0.82rem',
                  fontWeight: active ? 700 : 500,
                  cursor: 'pointer',
                }}
              >
                {days}d
              </button>
            );
          })}
        </span>
      </div>

      {status === 'loading' && (
        <p data-testid="analytics-loading" style={{ color: colors.muted, fontSize: '0.9rem' }}>
          Loading analytics…
        </p>
      )}
      {status === 'error' && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem', flexWrap: 'wrap' }}>
          <p role="alert" data-testid="analytics-error" style={{ color: colors.danger, fontSize: '0.92rem' }}>
            {error}
          </p>
          <Btn
            variant="outline"
            size="sm"
            data-testid="analytics-retry"
            onClick={() => setReloadKey((key) => key + 1)}
          >
            Retry
          </Btn>
        </div>
      )}

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(11rem, 1fr))',
          gap: '1rem',
        }}
      >
        {stats.map((s) => (
          <Panel key={s.key} style={{ padding: '1rem 1.1rem' }}>
            <p
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.45rem',
                color: colors.muted,
                fontSize: '0.85rem',
                marginBottom: '0.4rem',
              }}
            >
              <span style={{ color: colors.primary, display: 'inline-flex' }}>
                <Icon name={s.icon} size={15} />
              </span>
              {s.label}
            </p>
            <p
              data-testid={`analytics-${s.key}`}
              title={s.hint}
              style={{ fontSize: '1.9rem', fontWeight: 800, color: colors.text }}
            >
              {s.value}
            </p>
            {s.hint && (
              <p style={{ color: colors.faint, fontSize: '0.76rem', marginTop: '0.15rem' }}>
                {s.hint}
              </p>
            )}
          </Panel>
        ))}
      </div>

      <Panel data-testid="analytics-breakdown">
        <SectionTitle icon="chart">Traffic &amp; conversions</SectionTitle>
        {status === 'ready' && totalEvents === 0 && (
          <div style={{ marginTop: '1rem' }}>
            <EmptyState
              icon="chart"
              message={`No card activity in the last ${windowDays} days yet. Share your card link to start the funnel.`}
            />
          </div>
        )}
        {status === 'ready' && totalEvents > 0 && (
          <div style={{ display: 'grid', gap: '0.75rem', marginTop: '1rem' }}>
            {breakdown.map((item) => (
              <div
                key={item.label}
                data-testid={`analytics-bar-${item.label.toLowerCase().replace(/\s+/g, '-')}`}
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'minmax(7rem, 9rem) minmax(0, 1fr) 2.5rem',
                  gap: '0.8rem',
                  alignItems: 'center',
                }}
              >
                <span style={{ color: colors.muted, fontSize: '0.86rem' }}>{item.label}</span>
                <span
                  aria-hidden="true"
                  style={{
                    height: 10,
                    borderRadius: radii.pill,
                    background: colors.tabBar,
                    overflow: 'hidden',
                  }}
                >
                  <span
                    style={{
                      display: 'block',
                      height: '100%',
                      width: `${Math.round((item.value / maxEvent) * 100)}%`,
                      background: item.color,
                      borderRadius: radii.pill,
                    }}
                  />
                </span>
                <span style={{ color: colors.text, fontSize: '0.86rem', fontWeight: 700, textAlign: 'right' }}>
                  {item.value}
                </span>
              </div>
            ))}
            <p style={{ color: colors.faint, fontSize: '0.78rem' }}>
              View → booked = booking_created events ÷ card_view events in the selected window.
            </p>
          </div>
        )}
      </Panel>
    </div>
  );
}

type NotificationType = 'new_booking' | 'booking_cancelled' | 'booking_rescheduled' | 'new_lead';

type OwnerNotification = {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  readAt: string | null;
  createdAt: string;
};

type NotificationList = {
  unreadCount: number;
  notifications: OwnerNotification[];
};

const NOTIFICATION_ICONS: Record<NotificationType, 'calendar' | 'calendarX' | 'refresh' | 'users'> = {
  new_booking: 'calendar',
  booking_cancelled: 'calendarX',
  booking_rescheduled: 'refresh',
  new_lead: 'users',
};

function notificationWhen(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso));
}

function NotificationsPanel({
  timezone,
  onUnreadChange,
}: {
  timezone: string;
  onUnreadChange: (count: number) => void;
}) {
  const [data, setData] = useState<NotificationList | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [marking, setMarking] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    setError(null);
    fetch('/api/v1/me/notifications')
      .then(async (res) => {
        const body: { message?: unknown } & Partial<NotificationList> = await res
          .json()
          .catch(() => ({}));
        if (!res.ok) {
          throw new Error(
            typeof body.message === 'string' ? body.message : 'Could not load your notifications.',
          );
        }
        return body as NotificationList;
      })
      .then((list) => {
        if (cancelled) return;
        setData(list);
        onUnreadChange(list.unreadCount);
        setStatus('ready');
      })
      .catch((err: Error) => {
        if (cancelled) return;
        setError(err.message || 'Could not load your notifications.');
        setStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey, onUnreadChange]);

  async function markRead(notification: OwnerNotification) {
    setMarking(notification.id);
    setActionError(null);
    try {
      const res = await fetch(`/api/v1/me/notifications/${notification.id}/read`, {
        method: 'PATCH',
      });
      const body: {
        message?: unknown;
        unreadCount?: number;
        notification?: OwnerNotification;
      } = await res.json().catch(() => ({}));
      if (!res.ok || !body.notification || typeof body.unreadCount !== 'number') {
        throw new Error(
          typeof body.message === 'string' ? body.message : 'Could not mark the notification read.',
        );
      }
      const read = body.notification;
      const unreadCount = body.unreadCount;
      setData((current) =>
        current
          ? {
              unreadCount,
              notifications: current.notifications.map((item) =>
                item.id === read.id ? read : item,
              ),
            }
          : current,
      );
      onUnreadChange(unreadCount);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Could not mark the notification read.',
      );
    } finally {
      setMarking(null);
    }
  }

  return (
    <div data-testid="notifications-panel" style={{ display: 'grid', gap: '1rem' }}>
      <div>
        <h2 style={{ fontSize: '1.25rem', color: colors.text }}>Notifications</h2>
        <p style={{ color: colors.muted, fontSize: '0.9rem', marginTop: '0.25rem' }}>
          Bookings, cancellations and new leads · times shown in {timezone}
        </p>
      </div>

      {status === 'loading' && (
        <p data-testid="notifications-loading" style={{ color: colors.muted, fontSize: '0.9rem' }}>
          Loading notifications…
        </p>
      )}
      {status === 'error' && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem', flexWrap: 'wrap' }}>
          <p role="alert" data-testid="notifications-error" style={{ color: colors.danger, fontSize: '0.92rem' }}>
            {error}
          </p>
          <Btn
            variant="outline"
            size="sm"
            data-testid="notifications-retry"
            onClick={() => setReloadKey((key) => key + 1)}
          >
            Retry
          </Btn>
        </div>
      )}
      {actionError && (
        <p role="alert" data-testid="notifications-action-error" style={{ color: colors.danger, fontSize: '0.88rem' }}>
          {actionError}
        </p>
      )}

      {status === 'ready' && data && data.notifications.length === 0 && (
        <div data-testid="notifications-empty">
          <EmptyState
            icon="bell"
            message="No notifications yet. New bookings, cancellations and leads will appear here."
          />
        </div>
      )}
      {status === 'ready' && data && data.notifications.length > 0 && (
        <Panel style={{ display: 'grid', gap: '0.65rem' }}>
          {data.notifications.map((notification) => {
            const unread = notification.readAt === null;
            return (
              <div
                key={notification.id}
                data-testid="notification-row"
                data-id={notification.id}
                data-type={notification.type}
                data-read={unread ? 'false' : 'true'}
                style={{
                  display: 'grid',
                  gridTemplateColumns: '2.2rem minmax(0, 1fr) auto',
                  gap: '0.8rem',
                  alignItems: 'start',
                  border: `1px solid ${colors.border}`,
                  borderRadius: radii.lg,
                  padding: '0.75rem 0.9rem',
                  background: unread ? colors.primarySoft : colors.surface,
                }}
              >
                <span
                  aria-hidden="true"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: '2.2rem',
                    height: '2.2rem',
                    borderRadius: radii.md,
                    background: unread ? colors.surface : colors.tabBar,
                    color: unread ? colors.primary : colors.muted,
                  }}
                >
                  <Icon name={NOTIFICATION_ICONS[notification.type]} size={18} />
                </span>
                <div style={{ minWidth: 0, display: 'grid', gap: '0.2rem' }}>
                  <p
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.45rem',
                      color: colors.text,
                      fontWeight: 700,
                      fontSize: '0.94rem',
                    }}
                  >
                    {notification.title}
                    {unread && (
                      <span
                        data-testid="notification-unread-dot"
                        aria-label="Unread"
                        style={{
                          width: '0.5rem',
                          height: '0.5rem',
                          borderRadius: radii.pill,
                          background: colors.primary,
                          display: 'inline-block',
                        }}
                      />
                    )}
                  </p>
                  <p style={{ color: colors.muted, fontSize: '0.86rem' }}>{notification.body}</p>
                  <p style={{ color: colors.faint, fontSize: '0.78rem' }}>
                    {notificationWhen(notification.createdAt, timezone)}
                  </p>
                </div>
                <div>
                  {unread ? (
                    <Btn
                      variant="outline"
                      size="sm"
                      data-testid="notification-mark-read"
                      disabled={marking === notification.id}
                      onClick={() => void markRead(notification)}
                    >
                      {marking === notification.id ? 'Marking…' : 'Mark read'}
                    </Btn>
                  ) : (
                    <span
                      data-testid="notification-read-label"
                      style={{ color: colors.faint, fontSize: '0.78rem', fontWeight: 600 }}
                    >
                      Read
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </Panel>
      )}
    </div>
  );
}

type OverviewData = {
  metrics: {
    upcomingBookings: number;
    leads: number;
    cardViews7d: number;
  };
  nextBookings: {
    reference: string;
    visitorName: string;
    visitorEmail: string;
    meetingTitle: string;
    startAt: string;
    endAt: string;
  }[];
};

function overviewDate(iso: string, timezone: string): { month: string; day: string } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    month: 'short',
    day: 'numeric',
  }).formatToParts(new Date(iso));
  return {
    month: parts.find((part) => part.type === 'month')?.value ?? '',
    day: parts.find((part) => part.type === 'day')?.value ?? '',
  };
}

function overviewTime(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso));
}

function OverviewPanel({
  timezone,
  displayName,
  onNavigate,
}: {
  timezone: string;
  displayName: string;
  onNavigate: (tab: TabKey) => void;
}) {
  const [data, setData] = useState<OverviewData | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    setError(null);
    fetch('/api/v1/me/overview')
      .then(async (res) => {
        const body: { message?: unknown } & Partial<OverviewData> = await res
          .json()
          .catch(() => ({}));
        if (!res.ok) {
          throw new Error(
            typeof body.message === 'string' ? body.message : 'Could not load your overview.',
          );
        }
        return body as OverviewData;
      })
      .then((summary) => {
        if (cancelled) return;
        setData(summary);
        setStatus('ready');
      })
      .catch((err: Error) => {
        if (cancelled) return;
        setError(err.message || 'Could not load your overview.');
        setStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const metrics = data?.metrics;
  const stats: { key: string; icon: 'calendar' | 'users' | 'eye'; label: string; value: string }[] = [
    {
      key: 'upcoming',
      icon: 'calendar',
      label: 'Upcoming bookings',
      value: metrics ? String(metrics.upcomingBookings) : '…',
    },
    { key: 'leads', icon: 'users', label: 'Captured leads', value: metrics ? String(metrics.leads) : '…' },
    {
      key: 'views',
      icon: 'eye',
      label: 'Card views · last 7 days',
      value: metrics ? String(metrics.cardViews7d) : '…',
    },
  ];

  return (
    <div data-testid="overview-panel" style={{ display: 'grid', gap: '1.2rem' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-end',
          justifyContent: 'space-between',
          gap: '1rem',
          flexWrap: 'wrap',
        }}
      >
        <div>
          <h2 style={{ fontSize: '1.35rem', color: colors.text }}>
            Welcome back{displayName ? `, ${displayName}` : ''}
          </h2>
          <p style={{ color: colors.muted, fontSize: '0.92rem', marginTop: '0.25rem' }}>
            Your card, meetings and leads at a glance · times shown in {timezone}
          </p>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <Btn variant="outline" size="sm" onClick={() => onNavigate('my-card')}>
            Edit card
          </Btn>
          <Btn variant="outline" size="sm" onClick={() => onNavigate('availability')}>
            Availability
          </Btn>
          <Btn variant="outline" size="sm" onClick={() => onNavigate('bookings')}>
            All bookings
          </Btn>
        </div>
      </div>

      {status === 'loading' && (
        <p data-testid="overview-loading" style={{ color: colors.muted, fontSize: '0.9rem' }}>
          Loading your overview…
        </p>
      )}
      {status === 'error' && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem', flexWrap: 'wrap' }}>
          <p role="alert" data-testid="overview-error" style={{ color: colors.danger, fontSize: '0.92rem' }}>
            {error}
          </p>
          <Btn
            variant="outline"
            size="sm"
            data-testid="overview-retry"
            onClick={() => setReloadKey((key) => key + 1)}
          >
            Retry
          </Btn>
        </div>
      )}

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(12rem, 1fr))',
          gap: '1rem',
        }}
      >
        {stats.map((stat) => (
          <Panel key={stat.key} style={{ padding: '1rem 1.1rem' }}>
            <p
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.45rem',
                color: colors.muted,
                fontSize: '0.85rem',
                marginBottom: '0.4rem',
              }}
            >
              <span style={{ color: colors.primary, display: 'inline-flex' }}>
                <Icon name={stat.icon} size={15} />
              </span>
              {stat.label}
            </p>
            <p
              data-testid={`overview-metric-${stat.key}`}
              style={{ fontSize: '1.9rem', fontWeight: 800, color: colors.text }}
            >
              {stat.value}
            </p>
          </Panel>
        ))}
      </div>

      <Panel>
        <SectionTitle icon="calendar">Next confirmed bookings</SectionTitle>
        {status === 'ready' && data && data.nextBookings.length === 0 && (
          <div data-testid="overview-empty" style={{ marginTop: '1rem' }}>
            <EmptyState
              icon="calendar"
              message="No upcoming meetings. Share your card link to fill your calendar."
            />
          </div>
        )}
        {status === 'ready' && data && data.nextBookings.length > 0 && (
          <div style={{ display: 'grid', gap: '0.65rem', marginTop: '1rem' }}>
            {data.nextBookings.map((booking) => {
              const date = overviewDate(booking.startAt, timezone);
              return (
                <div
                  key={booking.reference}
                  data-testid="overview-next-booking"
                  data-reference={booking.reference}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '3.5rem minmax(0, 1fr) auto',
                    gap: '0.9rem',
                    alignItems: 'center',
                    border: `1px solid ${colors.border}`,
                    borderRadius: radii.lg,
                    padding: '0.75rem 0.9rem',
                  }}
                >
                  <div
                    aria-hidden="true"
                    style={{
                      textAlign: 'center',
                      background: colors.primarySoft,
                      color: colors.primary,
                      borderRadius: radii.md,
                      padding: '0.35rem 0.2rem',
                      lineHeight: 1.1,
                    }}
                  >
                    <div style={{ fontSize: '0.7rem', fontWeight: 700, textTransform: 'uppercase' }}>
                      {date.month}
                    </div>
                    <div style={{ fontSize: '1.15rem', fontWeight: 800 }}>{date.day}</div>
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <p
                      style={{
                        color: colors.text,
                        fontWeight: 700,
                        fontSize: '0.94rem',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {booking.visitorName}
                    </p>
                    <p
                      style={{
                        color: colors.muted,
                        fontSize: '0.85rem',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {booking.meetingTitle} · {booking.visitorEmail}
                    </p>
                  </div>
                  <span style={{ color: colors.muted, fontSize: '0.86rem', fontWeight: 600 }}>
                    {overviewTime(booking.startAt, timezone)}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </Panel>
    </div>
  );
}

type SimulatedEmail = {
  id: string;
  recipientEmail: string;
  subject: string;
  templateKey: string;
  bodyText: string;
  deliveryMode: 'simulated';
  status: 'simulated';
  bookingReference: string | null;
  createdAt: string;
};

const EMAIL_TEMPLATE_LABELS: Record<string, string> = {
  booking_confirmation: 'Booking confirmation',
  booking_cancelled: 'Booking cancellation',
  booking_rescheduled: 'Booking reschedule',
  new_lead: 'New lead alert',
};

function EmailsPanel({ timezone }: { timezone: string }) {
  const [emails, setEmails] = useState<SimulatedEmail[] | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    setError(null);
    fetch('/api/v1/me/emails')
      .then(async (res) => {
        const body: { message?: unknown; emails?: SimulatedEmail[] } = await res
          .json()
          .catch(() => ({}));
        if (!res.ok) {
          throw new Error(
            typeof body.message === 'string' ? body.message : 'Could not load your emails.',
          );
        }
        return body.emails ?? [];
      })
      .then((list) => {
        if (cancelled) return;
        setEmails(list);
        setStatus('ready');
      })
      .catch((err: Error) => {
        if (cancelled) return;
        setError(err.message || 'Could not load your emails.');
        setStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  return (
    <div data-testid="emails-panel" style={{ display: 'grid', gap: '1rem' }}>
      <div>
        <h2 style={{ fontSize: '1.25rem', color: colors.text }}>Emails</h2>
        <p style={{ color: colors.muted, fontSize: '0.9rem', marginTop: '0.25rem' }}>
          Simulated records of booking confirmations, cancellations and lead alerts · times shown
          in {timezone}
        </p>
      </div>

      <div
        data-testid="emails-simulated-banner"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '0.6rem',
          flexWrap: 'wrap',
          background: colors.primarySoft,
          border: `1px solid ${colors.border}`,
          borderRadius: radii.md,
          padding: '0.6rem 0.8rem',
          color: colors.text,
          fontSize: '0.88rem',
        }}
      >
        <span style={{ color: colors.primary, display: 'inline-flex' }}>
          <Icon name="mail" size={17} />
        </span>
        <strong>Simulated — not delivered</strong>
        <span style={{ color: colors.muted }}>
          Demo records only. No SMTP provider is connected.
        </span>
      </div>

      {status === 'loading' && (
        <p data-testid="emails-loading" style={{ color: colors.muted, fontSize: '0.9rem' }}>
          Loading email records…
        </p>
      )}
      {status === 'error' && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem', flexWrap: 'wrap' }}>
          <p role="alert" data-testid="emails-error" style={{ color: colors.danger, fontSize: '0.92rem' }}>
            {error}
          </p>
          <Btn
            variant="outline"
            size="sm"
            data-testid="emails-retry"
            onClick={() => setReloadKey((key) => key + 1)}
          >
            Retry
          </Btn>
        </div>
      )}

      {status === 'ready' && emails && emails.length === 0 && (
        <div data-testid="emails-empty">
          <EmptyState
            icon="mail"
            message="No simulated emails yet. Booking confirmations, cancellations and new-lead alerts will appear here."
          />
        </div>
      )}
      {status === 'ready' && emails && emails.length > 0 && (
        <Panel style={{ display: 'grid', gap: '0.65rem' }}>
          {emails.map((email) => (
            <div
              key={email.id}
              data-testid="email-row"
              data-id={email.id}
              data-template={email.templateKey}
              style={{
                display: 'grid',
                gridTemplateColumns: '2.2rem minmax(0, 1fr)',
                gap: '0.8rem',
                alignItems: 'start',
                border: `1px solid ${colors.border}`,
                borderRadius: radii.lg,
                padding: '0.75rem 0.9rem',
              }}
            >
              <span
                aria-hidden="true"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: '2.2rem',
                  height: '2.2rem',
                  borderRadius: radii.md,
                  background: colors.tabBar,
                  color: colors.primary,
                }}
              >
                <Icon name="mail" size={18} />
              </span>
              <div style={{ minWidth: 0, display: 'grid', gap: '0.2rem' }}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '0.6rem',
                    flexWrap: 'wrap',
                  }}
                >
                  <p
                    data-testid="email-subject"
                    style={{ color: colors.text, fontWeight: 700, fontSize: '0.94rem' }}
                  >
                    {email.subject}
                  </p>
                  <span
                    data-testid="email-simulated-badge"
                    style={{
                      border: `1px solid ${colors.primary}`,
                      color: colors.primary,
                      borderRadius: radii.pill,
                      padding: '0.1rem 0.55rem',
                      fontSize: '0.75rem',
                      fontWeight: 700,
                    }}
                  >
                    Simulated — not delivered
                  </span>
                </div>
                <p data-testid="email-recipient" style={{ color: colors.muted, fontSize: '0.85rem' }}>
                  To: {email.recipientEmail}
                </p>
                <p data-testid="email-meta" style={{ color: colors.faint, fontSize: '0.78rem' }}>
                  <span data-testid="email-template">
                    {EMAIL_TEMPLATE_LABELS[email.templateKey] ?? email.templateKey}
                  </span>
                  {email.bookingReference ? ` · ${email.bookingReference}` : ''} ·{' '}
                  <span data-testid="email-created-at">
                    {bookingWhen(email.createdAt, timezone)}
                  </span>
                </p>
                <details style={{ marginTop: '0.2rem' }}>
                  <summary
                    style={{
                      color: colors.muted,
                      fontSize: '0.8rem',
                      cursor: 'pointer',
                      width: 'fit-content',
                    }}
                  >
                    Preview body
                  </summary>
                  <p
                    data-testid="email-body"
                    style={{
                      color: colors.muted,
                      fontSize: '0.82rem',
                      whiteSpace: 'pre-wrap',
                      marginTop: '0.4rem',
                    }}
                  >
                    {email.bodyText}
                  </p>
                </details>
              </div>
            </div>
          ))}
        </Panel>
      )}
    </div>
  );
}

/* --------------------------------------------------------------- dashboard */

export default function Dashboard() {
  const { user, logout } = useAuth();
  const [tab, setTab] = useState<TabKey>('overview');
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'error'>('idle');
  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/v1/me/notifications')
      .then(async (res) => (res.ok ? ((await res.json()) as { unreadCount?: number }) : null))
      .then((body) => {
        if (!cancelled && body && typeof body.unreadCount === 'number') {
          setUnreadCount(body.unreadCount);
        }
      })
      .catch(() => {
        /* the bell stays at zero until the feed can be reached */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const canonical = user ? cardUrl(user.handle) : '';

  const copyLink = useCallback(async () => {
    const ok = await copyText(canonical);
    setCopyState(ok ? 'copied' : 'error');
    window.setTimeout(() => setCopyState('idle'), 2000);
  }, [canonical]);

  const openCard = useCallback(() => {
    window.open(canonical, '_blank', 'noopener');
  }, [canonical]);

  const timezone = user?.timezone ?? 'Asia/Calcutta';

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next: number | null = null;
    if (event.key === 'ArrowRight') next = (index + 1) % TABS.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + TABS.length) % TABS.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = TABS.length - 1;
    if (next === null) return;
    event.preventDefault();
    setTab(TABS[next].key);
    const buttons =
      event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    buttons?.[next]?.focus();
  };

  function renderTab(): ReactNode {
    switch (tab) {
      case 'overview':
        return (
          <OverviewPanel
            timezone={timezone}
            displayName={user?.displayName ?? ''}
            onNavigate={setTab}
          />
        );
      case 'my-card':
        return <CardEditor />;
      case 'availability':
        return <AvailabilityPanel />;
      case 'meeting-types':
        return <MeetingTypesPanel />;
      case 'bookings':
        return <BookingsPanel timezone={timezone} />;
      case 'leads':
        return <LeadsPanel timezone={timezone} />;
      case 'analytics':
        return <AnalyticsPanel timezone={timezone} />;
      case 'notifications':
        return <NotificationsPanel timezone={timezone} onUnreadChange={setUnreadCount} />;
      case 'emails':
        return <EmailsPanel timezone={timezone} />;
    }
  }

  return (
    <div data-testid="dashboard-private" style={{ minHeight: '100vh', background: colors.subtle }}>
      {/* header */}
      <header
        style={{
          background: colors.surface,
          borderBottom: `1px solid ${colors.border}`,
          padding: '0.7rem 1.25rem',
          display: 'flex',
          alignItems: 'center',
          gap: '1rem',
          position: 'sticky',
          top: 0,
          zIndex: 10,
        }}
      >
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '0.55rem',
            fontWeight: 700,
            fontSize: '1.02rem',
            color: colors.text,
          }}
        >
          <LogoMark />
          <span className="hide-mobile">Meetvora</span>
        </span>

        {/* canonical URL pill */}
        <span
          className="hide-mobile"
          data-testid="card-url"
          title={canonical}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '0.5rem',
            marginLeft: 'auto',
            marginRight: 'auto',
            background: colors.subtle,
            border: `1px solid ${colors.border}`,
            borderRadius: radii.md,
            padding: '0.35rem 0.7rem',
            color: colors.muted,
            fontSize: '0.82rem',
            maxWidth: '22rem',
            overflow: 'hidden',
            whiteSpace: 'nowrap',
            textOverflow: 'ellipsis',
          }}
        >
          {canonical}
        </span>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginLeft: 'auto' }}>
          <Btn
            variant="outline"
            size="sm"
            data-testid="copy-link"
            disabled={!canonical}
            onClick={() => void copyLink()}
          >
            <Icon name={copyState === 'copied' ? 'check' : 'copy'} size={15} />
            <span className="hide-mobile" role="status" aria-live="polite" data-testid="copy-feedback">
              {copyState === 'copied' ? 'Copied!' : copyState === 'error' ? 'Copy failed' : 'Copy link'}
            </span>
          </Btn>
          <Btn variant="outline" size="sm" data-testid="view-card" onClick={openCard}>
            <Icon name="external" size={15} />
            <span className="hide-mobile">View card</span>
          </Btn>
          <button
            type="button"
            data-testid="notifications-bell"
            aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
            title="Open notifications"
            onClick={() => setTab('notifications')}
            style={{
              border: 'none',
              background: 'transparent',
              color: colors.muted,
              padding: '0.35rem',
              cursor: 'pointer',
              display: 'inline-flex',
              position: 'relative',
            }}
          >
            <Icon name="bell" size={19} />
            {unreadCount > 0 && (
              <span
                data-testid="notifications-badge"
                style={{
                  position: 'absolute',
                  top: '-2px',
                  right: '-4px',
                  minWidth: '1.05rem',
                  height: '1.05rem',
                  padding: '0 0.25rem',
                  borderRadius: radii.pill,
                  background: colors.primary,
                  color: colors.onPrimary,
                  border: `2px solid ${colors.surface}`,
                  fontSize: '0.65rem',
                  fontWeight: 800,
                  lineHeight: 1,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {unreadCount > 99 ? '99+' : unreadCount}
              </span>
            )}
          </button>
          <button
            type="button"
            data-testid="logout-button"
            aria-label="Sign out"
            onClick={() => void logout()}
            style={{
              border: 'none',
              background: 'transparent',
              color: colors.muted,
              padding: '0.35rem',
              cursor: 'pointer',
              display: 'inline-flex',
            }}
          >
            <Icon name="logout" size={19} />
          </button>
        </div>
      </header>

      {/* tabs */}
      <nav
        aria-label="Dashboard"
        style={{
          background: colors.tabBar,
          borderBottom: `1px solid ${colors.border}`,
          padding: '0.5rem 1.25rem',
        }}
      >
        <div
          role="tablist"
          aria-label="Dashboard sections"
          aria-orientation="horizontal"
          className="tab-scroll"
          style={{
            display: 'flex',
            gap: '0.3rem',
            maxWidth: '64rem',
            margin: '0 auto',
          }}
        >
          {TABS.map((t, index) => {
            const active = t.key === tab;
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                id={`tab-${t.key}`}
                aria-selected={active}
                aria-controls={`panel-${t.key}`}
                data-testid={`tab-${t.key}`}
                tabIndex={active ? 0 : -1}
                onKeyDown={(event) => onTabKeyDown(event, index)}
                onClick={() => setTab(t.key)}
                style={{
                  flex: '1 0 auto',
                  padding: '0.55rem 1rem',
                  borderRadius: radii.md,
                  border: active ? `1px solid ${colors.borderStrong}` : '1px solid transparent',
                  background: active ? colors.surface : 'transparent',
                  boxShadow: active ? shadow.card : 'none',
                  color: active ? colors.text : colors.muted,
                  fontWeight: active ? 700 : 500,
                  fontSize: '0.92rem',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                {t.label}
              </button>
            );
          })}
        </div>
      </nav>

      {/* content */}
      <main
        role="tabpanel"
        id={`panel-${tab}`}
        aria-labelledby={`tab-${tab}`}
        data-testid={`panel-${tab}`}
        style={{ maxWidth: '64rem', margin: '0 auto', padding: '1.5rem 1.25rem 3rem' }}
      >
        {renderTab()}
      </main>
    </div>
  );
}
