import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { radii } from './theme';
import type { CardTheme } from './themes';

type MeetingType = { id: string; title: string; durationMinutes: number };
type Slot = { startAt: string; endAt: string };
type CreatedBooking = {
  reference: string;
  accessToken: string;
  status: 'confirmed';
  startAt: string;
  endAt: string;
  timezone: string;
  durationMinutes: number;
  meetingType: { id: string; title: string };
};
type CancelledBooking = {
  reference: string;
  status: 'cancelled';
  startAt: string;
  endAt: string;
  timezone: string;
  durationMinutes: number;
  cancelledAt: string;
  meetingType: { id: string; title: string };
};
type RescheduledBooking = {
  reference: string;
  status: 'confirmed';
  startAt: string;
  endAt: string;
  timezone: string;
  durationMinutes: number;
  meetingType: { id: string; title: string };
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const COMMON_ZONES = [
  'UTC',
  'Asia/Kolkata',
  'America/New_York',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Berlin',
  'Asia/Dubai',
  'Asia/Singapore',
  'Australia/Sydney',
];

function todayInZone(timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function timeInZone(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso));
}

function dateInZone(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(new Date(iso));
}

function isoDateInZone(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso));
}

/**
 * Public slot picker (MZ-014), booking form (MZ-015), calendar download
 * (MZ-017) and token-protected cancellation (MZ-018). UTC instants from the
 * API are displayed in the visitor's zone.
 */
export default function BookingSlots({ handle, theme }: { handle: string; theme: CardTheme }) {
  const detected = useMemo(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    [],
  );
  const [timezone, setTimezone] = useState(detected);
  const [date, setDate] = useState(() => todayInZone(detected));
  const [types, setTypes] = useState<MeetingType[]>([]);
  const [typesStatus, setTypesStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [typesRefreshKey, setTypesRefreshKey] = useState(0);
  const [duration, setDuration] = useState<number | null>(null);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Slot | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [slotError, setSlotError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<CreatedBooking | null>(null);
  const [cancelled, setCancelled] = useState<CancelledBooking | null>(null);
  const [cancelStage, setCancelStage] = useState<'idle' | 'confirm'>('idle');
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [rescheduling, setRescheduling] = useState(false);
  const [rescheduleDate, setRescheduleDate] = useState('');
  const [rescheduleSlots, setRescheduleSlots] = useState<Slot[]>([]);
  const [rescheduleStatus, setRescheduleStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>(
    'idle',
  );
  const [rescheduleError, setRescheduleError] = useState<string | null>(null);
  const [rescheduleSubmitting, setRescheduleSubmitting] = useState<string | null>(null);
  const [rescheduleSuccess, setRescheduleSuccess] = useState<string | null>(null);
  const [rescheduleRefreshKey, setRescheduleRefreshKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setTypesStatus('loading');
    setError(null);
    fetch(`/api/v1/public/cards/${encodeURIComponent(handle)}/meeting-types`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('load failed'))))
      .then((data: { types?: MeetingType[] }) => {
        if (cancelled) return;
        const list = data.types ?? [];
        setTypes(list);
        setDuration(list[0]?.durationMinutes ?? null);
        setTypesStatus('ready');
      })
      .catch(() => {
        if (cancelled) return;
        setTypes([]);
        setDuration(null);
        setError('Could not load meeting types.');
        setTypesStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [handle, typesRefreshKey]);

  useEffect(() => {
    if (!duration) return;
    const controller = new AbortController();
    setStatus('loading');
    setError(null);
    const params = new URLSearchParams({
      date,
      duration: String(duration),
      timezone,
    });
    fetch(`/api/v1/public/cards/${encodeURIComponent(handle)}/slots?${params}`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        const data: { slots?: Slot[]; message?: unknown } = await res.json();
        if (!res.ok) {
          throw new Error(typeof data.message === 'string' ? data.message : 'Could not load slots.');
        }
        setSlots(data.slots ?? []);
        setStatus('ready');
      })
      .catch((err: Error) => {
        if (err.name === 'AbortError') return;
        setSlots([]);
        setError(err.message || 'Could not load slots.');
        setStatus('error');
      });
    return () => controller.abort();
  }, [handle, duration, date, timezone, refreshKey]);

  useEffect(() => {
    setSelected(null);
    setFormError(null);
    setSlotError(null);
  }, [duration, date, timezone]);

  useEffect(() => {
    if (!rescheduling || !confirmed || !rescheduleDate) return;
    const controller = new AbortController();
    setRescheduleStatus('loading');
    setRescheduleError(null);
    const params = new URLSearchParams({
      token: confirmed.accessToken,
      date: rescheduleDate,
    });
    fetch(
      `/api/v1/public/bookings/${encodeURIComponent(confirmed.reference)}/reschedule-slots?${params}`,
      { signal: controller.signal },
    )
      .then(async (res) => {
        const data: { slots?: Slot[]; message?: unknown } = await res.json();
        if (!res.ok) {
          throw new Error(
            typeof data.message === 'string'
              ? data.message
              : 'Could not load reschedule slots.',
          );
        }
        setRescheduleSlots(data.slots ?? []);
        setRescheduleStatus('ready');
      })
      .catch((err: Error) => {
        if (err.name === 'AbortError') return;
        setRescheduleSlots([]);
        setRescheduleError(err.message || 'Could not load reschedule slots.');
        setRescheduleStatus('error');
      });
    return () => controller.abort();
  }, [rescheduling, confirmed, rescheduleDate, rescheduleRefreshKey]);

  const selectedType = types.find((type) => type.durationMinutes === duration) ?? null;

  async function submitBooking(event: FormEvent) {
    event.preventDefault();
    if (!selected || !selectedType) return;
    const trimmedName = name.trim();
    const trimmedEmail = email.trim();
    if (!trimmedName) {
      setFormError('Please enter your name.');
      return;
    }
    if (!EMAIL_RE.test(trimmedEmail)) {
      setFormError('Please enter a valid email address.');
      return;
    }
    setSubmitting(true);
    setFormError(null);
    setSlotError(null);
    try {
      const res = await fetch(`/api/v1/public/cards/${encodeURIComponent(handle)}/bookings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: trimmedName,
          email: trimmedEmail,
          note: note.trim() || undefined,
          meetingTypeId: selectedType.id,
          startAt: selected.startAt,
          timezone,
        }),
      });
      const data: {
        booking?: CreatedBooking;
        message?: unknown;
        error?: unknown;
      } = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 409) {
          setSelected(null);
          setSlotError('That time was just taken. Please pick another slot.');
          setRefreshKey((key) => key + 1);
        } else {
          setFormError(
            typeof data.message === 'string' ? data.message : 'Could not create the booking.',
          );
        }
        return;
      }
      if (data.booking) {
        setConfirmed(data.booking);
        setCancelled(null);
        setCancelStage('idle');
        setCancelError(null);
        setRescheduling(false);
        setRescheduleSuccess(null);
        setSelected(null);
        setName('');
        setEmail('');
        setNote('');
      }
    } catch {
      setFormError('Could not create the booking. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  async function cancelBooking() {
    if (!confirmed) return;
    setCancelling(true);
    setCancelError(null);
    try {
      const res = await fetch(
        `/api/v1/public/bookings/${encodeURIComponent(confirmed.reference)}/cancel`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: confirmed.accessToken }),
        },
      );
      const data: {
        booking?: CancelledBooking;
        message?: unknown;
        error?: unknown;
      } = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 409 && data.error === 'CANCELLATION_CLOSED') {
          setCancelError('Cancellations close one hour before the start time.');
        } else if (res.status === 404) {
          setCancelError('This booking link is no longer valid.');
        } else {
          setCancelError(
            typeof data.message === 'string' ? data.message : 'Could not cancel the booking.',
          );
        }
        return;
      }
      if (data.booking) {
        setCancelled(data.booking);
        setConfirmed(null);
        setCancelStage('idle');
        setRescheduling(false);
        setRescheduleSuccess(null);
      }
    } catch {
      setCancelError('Could not cancel the booking. Please try again.');
    } finally {
      setCancelling(false);
    }
  }

  async function rescheduleBooking(slot: Slot) {
    if (!confirmed) return;
    setRescheduleSubmitting(slot.startAt);
    setRescheduleError(null);
    try {
      const res = await fetch(
        `/api/v1/public/bookings/${encodeURIComponent(confirmed.reference)}/reschedule`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: confirmed.accessToken, startAt: slot.startAt }),
        },
      );
      const data: {
        booking?: RescheduledBooking;
        message?: unknown;
        error?: unknown;
      } = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 409 && data.error === 'RESCHEDULE_CLOSED') {
          setRescheduleError('Rescheduling closes one hour before the start time.');
        } else if (res.status === 409) {
          setRescheduleError('That time was just taken. Please pick another slot.');
          setRescheduleRefreshKey((key) => key + 1);
        } else {
          setRescheduleError(
            typeof data.message === 'string'
              ? data.message
              : 'Could not reschedule the booking.',
          );
        }
        return;
      }
      if (data.booking) {
        setConfirmed({
          ...confirmed,
          startAt: data.booking.startAt,
          endAt: data.booking.endAt,
          timezone: data.booking.timezone,
          durationMinutes: data.booking.durationMinutes,
          meetingType: data.booking.meetingType,
        });
        setRescheduling(false);
        setRescheduleSuccess(
          `Booking moved to ${dateInZone(data.booking.startAt, data.booking.timezone)} · ${timeInZone(
            data.booking.startAt,
            data.booking.timezone,
          )} (${data.booking.timezone}).`,
        );
        setRefreshKey((key) => key + 1);
      }
    } catch {
      setRescheduleError('Could not reschedule the booking. Please try again.');
    } finally {
      setRescheduleSubmitting(null);
    }
  }

  const zones = useMemo(() => [detected, ...COMMON_ZONES].filter((z, i, all) => all.indexOf(z) === i), [detected]);

  const cancelControls = (
    <div
      style={{
        marginTop: '0.9rem',
        paddingTop: '0.8rem',
        borderTop: `1px solid ${theme.border}`,
      }}
    >
      {cancelStage === 'idle' ? (
        <button
          type="button"
          data-testid="booking-cancel"
          onClick={() => {
            setCancelError(null);
            setCancelStage('confirm');
          }}
          style={{
            background: 'transparent',
            border: `1px solid ${theme.border}`,
            color: theme.muted,
            borderRadius: radii.sm,
            padding: '0.4rem 0.75rem',
            fontSize: '0.82rem',
            cursor: 'pointer',
          }}
        >
          Cancel booking
        </button>
      ) : (
        <div
          data-testid="booking-cancel-confirm-panel"
          style={{
            background: theme.bg,
            border: `1px solid ${theme.border}`,
            borderRadius: radii.sm,
            padding: '0.7rem 0.8rem',
          }}
        >
          <p style={{ fontSize: '0.86rem', margin: '0 0 0.6rem' }}>
            Cancel this booking? The slot will be released and this booking link will stop working.
          </p>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              data-testid="booking-cancel-confirm"
              disabled={cancelling}
              onClick={() => void cancelBooking()}
              style={{
                background: theme.accent,
                border: `1px solid ${theme.accent}`,
                color: '#fff',
                borderRadius: radii.sm,
                padding: '0.4rem 0.75rem',
                fontSize: '0.82rem',
                fontWeight: 600,
                cursor: cancelling ? 'wait' : 'pointer',
                opacity: cancelling ? 0.7 : 1,
              }}
            >
              {cancelling ? 'Cancelling…' : 'Yes, cancel booking'}
            </button>
            <button
              type="button"
              data-testid="booking-cancel-dismiss"
              disabled={cancelling}
              onClick={() => setCancelStage('idle')}
              style={{
                background: 'transparent',
                border: `1px solid ${theme.border}`,
                color: theme.text,
                borderRadius: radii.sm,
                padding: '0.4rem 0.75rem',
                fontSize: '0.82rem',
                cursor: 'pointer',
              }}
            >
              Keep booking
            </button>
          </div>
        </div>
      )}
      {cancelError && (
        <p
          role="alert"
          data-testid="booking-cancel-error"
          style={{ color: theme.accent, fontSize: '0.82rem', margin: '0.6rem 0 0' }}
        >
          {cancelError}
        </p>
      )}
    </div>
  );

  return (
    <section
      data-testid="booking-panel"
      style={{
        background: theme.surface,
        border: `1px solid ${theme.border}`,
        borderRadius: radii.xl,
        padding: '1.2rem 1.25rem',
        marginTop: '1.1rem',
        textAlign: 'left',
        color: theme.text,
      }}
    >
      {cancelled ? (
        <div data-testid="booking-cancelled">
          <h2 style={{ fontSize: '1.05rem', margin: 0 }}>Booking cancelled</h2>
          <p style={{ color: theme.muted, fontSize: '0.88rem', margin: '0.35rem 0 0.9rem' }}>
            Your {cancelled.durationMinutes}-minute {cancelled.meetingType.title} was cancelled and
            the slot is available again.
          </p>
          <p
            data-testid="booking-cancelled-when"
            style={{ fontSize: '0.95rem', margin: '0 0 0.5rem' }}
          >
            <strong>{dateInZone(cancelled.startAt, cancelled.timezone)}</strong> ·{' '}
            {timeInZone(cancelled.startAt, cancelled.timezone)} ({cancelled.timezone})
          </p>
          <p style={{ fontSize: '0.9rem', margin: '0 0 0.5rem' }}>
            Reference:{' '}
            <strong data-testid="booking-cancelled-reference" style={{ fontFamily: 'monospace' }}>
              {cancelled.reference}
            </strong>
          </p>
          <p style={{ fontSize: '0.9rem', margin: '0 0 1rem' }}>
            Status: <strong data-testid="booking-cancelled-status">{cancelled.status}</strong>
          </p>
          <button
            type="button"
            data-testid="booking-another"
            onClick={() => {
              setCancelled(null);
              setRefreshKey((key) => key + 1);
            }}
            style={{
              background: theme.accent,
              border: `1px solid ${theme.accent}`,
              color: '#fff',
              borderRadius: radii.sm,
              padding: '0.45rem 0.85rem',
              fontSize: '0.88rem',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Book another time
          </button>

        </div>
      ) : confirmed ? (
        <div data-testid="booking-confirm">
          <h2 style={{ fontSize: '1.05rem', margin: 0 }}>You&apos;re booked!</h2>
          <p style={{ color: theme.muted, fontSize: '0.88rem', margin: '0.35rem 0 0.9rem' }}>
            Your {confirmed.durationMinutes}-minute {confirmed.meetingType.title} is confirmed.
          </p>
          <p data-testid="booking-confirm-when" style={{ fontSize: '0.95rem', margin: '0 0 0.5rem' }}>
            <strong>{dateInZone(confirmed.startAt, confirmed.timezone)}</strong> ·{' '}
            {timeInZone(confirmed.startAt, confirmed.timezone)} ({confirmed.timezone})
          </p>
          <p style={{ fontSize: '0.9rem', margin: '0 0 0.5rem' }}>
            Reference:{' '}
            <strong data-testid="booking-reference" style={{ fontFamily: 'monospace' }}>
              {confirmed.reference}
            </strong>
          </p>
          <p style={{ fontSize: '0.9rem', margin: '0 0 1rem' }}>
            Confirmation state: <strong>{confirmed.status}</strong>
          </p>
          <a
            data-testid="booking-ics"
            href={`/api/v1/public/bookings/${encodeURIComponent(confirmed.reference)}/calendar.ics?token=${encodeURIComponent(confirmed.accessToken)}`}
            download={`meetvora-${confirmed.reference}.ics`}
            style={{
              display: 'inline-block',
              background: theme.accent,
              border: `1px solid ${theme.accent}`,
              color: '#fff',
              borderRadius: radii.sm,
              padding: '0.45rem 0.85rem',
              fontSize: '0.88rem',
              fontWeight: 600,
              textDecoration: 'none',
              marginBottom: '0.6rem',
            }}
          >
            Download calendar invite (.ics)
          </a>
          <br />
          <button
            type="button"
            data-testid="booking-another"
            onClick={() => {
              setConfirmed(null);
              setRefreshKey((key) => key + 1);
            }}
            style={{
              background: theme.accent,
              border: `1px solid ${theme.accent}`,
              color: '#fff',
              borderRadius: radii.sm,
              padding: '0.45rem 0.85rem',
              fontSize: '0.88rem',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Book another time
          </button>

          {rescheduleSuccess && (
            <p
              role="status"
              data-testid="booking-reschedule-success"
              style={{ color: theme.muted, fontSize: '0.88rem', margin: '0.7rem 0 0' }}
            >
              {rescheduleSuccess}
            </p>
          )}

          {!rescheduling && (
            <button
              type="button"
              data-testid="booking-reschedule"
              onClick={() => {
                setRescheduling(true);
                setRescheduleDate(isoDateInZone(confirmed.startAt, confirmed.timezone));
                setRescheduleSlots([]);
                setRescheduleStatus('idle');
                setRescheduleError(null);
                setRescheduleSuccess(null);
              }}
              style={{
                marginTop: '0.7rem',
                background: 'transparent',
                border: `1px solid ${theme.border}`,
                color: theme.text,
                borderRadius: radii.sm,
                padding: '0.4rem 0.75rem',
                fontSize: '0.82rem',
                cursor: 'pointer',
              }}
            >
              Reschedule booking
            </button>
          )}

          {rescheduling && (
            <div
              data-testid="booking-reschedule-panel"
              style={{
                marginTop: '0.9rem',
                padding: '0.85rem 0.9rem',
                border: `1px solid ${theme.border}`,
                borderRadius: radii.md,
                background: theme.bg,
              }}
            >
              <h3 style={{ fontSize: '0.95rem', margin: 0 }}>Reschedule booking</h3>
              <p style={{ color: theme.muted, fontSize: '0.84rem', margin: '0.25rem 0 0.7rem' }}>
                Pick another available time. Your booking reference and calendar invite stay the
                same.
              </p>
              <input
                type="date"
                aria-label="Reschedule date"
                data-testid="booking-reschedule-date"
                value={rescheduleDate}
                onChange={(e) => setRescheduleDate(e.target.value)}
                style={{
                  background: theme.surface,
                  color: theme.text,
                  border: `1px solid ${theme.border}`,
                  borderRadius: radii.sm,
                  padding: '0.4rem 0.55rem',
                  colorScheme: theme.dark ? 'dark' : 'light',
                }}
              />

              <div style={{ marginTop: '0.75rem' }}>
                {rescheduleStatus === 'loading' && (
                  <p
                    data-testid="booking-reschedule-loading"
                    style={{ color: theme.muted, fontSize: '0.86rem', margin: 0 }}
                  >
                    Loading slots…
                  </p>
                )}
                {rescheduleStatus === 'ready' && rescheduleSlots.length === 0 && (
                  <p
                    data-testid="booking-reschedule-empty"
                    style={{ color: theme.muted, fontSize: '0.86rem', margin: 0 }}
                  >
                    No other slots on this date — try another day.
                  </p>
                )}
                {rescheduleStatus === 'ready' && rescheduleSlots.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem' }}>
                    {rescheduleSlots.map((slot) => (
                      <button
                        key={slot.startAt}
                        type="button"
                        data-testid="booking-reschedule-slot"
                        data-start={slot.startAt}
                        disabled={rescheduleSubmitting !== null}
                        onClick={() => void rescheduleBooking(slot)}
                        style={{
                          background: theme.surface,
                          border: `1px solid ${theme.border}`,
                          color: theme.text,
                          borderRadius: radii.sm,
                          padding: '0.4rem 0.7rem',
                          fontSize: '0.86rem',
                          cursor: rescheduleSubmitting !== null ? 'wait' : 'pointer',
                          opacity: rescheduleSubmitting !== null ? 0.7 : 1,
                        }}
                      >
                        {rescheduleSubmitting === slot.startAt
                          ? 'Moving…'
                          : timeInZone(slot.startAt, confirmed.timezone)}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {rescheduleError && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.6rem',
                    flexWrap: 'wrap',
                    marginTop: '0.6rem',
                  }}
                >
                  <p
                    role="alert"
                    data-testid="booking-reschedule-error"
                    style={{ color: theme.accent, fontSize: '0.84rem', margin: 0 }}
                  >
                    {rescheduleError}
                  </p>
                  {rescheduleStatus === 'error' && (
                    <button
                      type="button"
                      data-testid="booking-reschedule-retry"
                      onClick={() => setRescheduleRefreshKey((key) => key + 1)}
                      style={{
                        background: 'transparent',
                        border: `1px solid ${theme.border}`,
                        color: theme.text,
                        borderRadius: radii.sm,
                        padding: '0.3rem 0.65rem',
                        fontSize: '0.82rem',
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      Try again
                    </button>
                  )}
                </div>
              )}

              <button
                type="button"
                data-testid="booking-reschedule-close"
                disabled={rescheduleSubmitting !== null}
                onClick={() => {
                  setRescheduling(false);
                  setRescheduleError(null);
                }}
                style={{
                  marginTop: '0.7rem',
                  background: 'transparent',
                  border: `1px solid ${theme.border}`,
                  color: theme.muted,
                  borderRadius: radii.sm,
                  padding: '0.35rem 0.7rem',
                  fontSize: '0.82rem',
                  cursor: rescheduleSubmitting !== null ? 'wait' : 'pointer',
                }}
              >
                Keep current time
              </button>
            </div>
          )}

          {cancelControls}
        </div>
      ) : (
        <>
          <h2 style={{ fontSize: '1.05rem', margin: 0 }}>Book a meeting</h2>
          <p style={{ color: theme.muted, fontSize: '0.86rem', margin: '0.3rem 0 0.9rem' }}>
            Pick a duration, date and timezone. Times are shown in {timezone}.
          </p>

          {types.length > 0 ? (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem' }}>
                {types.map((type) => {
                  const active = type.durationMinutes === duration;
                  return (
                    <button
                      key={type.id}
                      type="button"
                      data-testid={`booking-type-${type.durationMinutes}`}
                      aria-pressed={active}
                      onClick={() => setDuration(type.durationMinutes)}
                      style={{
                        background: active ? theme.accent : theme.bg,
                        border: `1px solid ${active ? theme.accent : theme.border}`,
                        color: active ? '#fff' : theme.text,
                        borderRadius: radii.pill,
                        padding: '0.38rem 0.85rem',
                        fontSize: '0.86rem',
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      {type.durationMinutes} min
                    </button>
                  );
                })}
              </div>

              <div style={{ display: 'flex', gap: '0.55rem', flexWrap: 'wrap', marginTop: '0.8rem' }}>
                <input
                  type="date"
                  aria-label="Meeting date"
                  data-testid="booking-date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  style={{
                    background: theme.bg,
                    color: theme.text,
                    border: `1px solid ${theme.border}`,
                    borderRadius: radii.sm,
                    padding: '0.4rem 0.55rem',
                    colorScheme: theme.dark ? 'dark' : 'light',
                  }}
                />
                <select
                  aria-label="Timezone"
                  data-testid="booking-timezone"
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  style={{
                    background: theme.bg,
                    color: theme.text,
                    border: `1px solid ${theme.border}`,
                    borderRadius: radii.sm,
                    padding: '0.4rem 0.55rem',
                    maxWidth: '100%',
                  }}
                >
                  {zones.map((zone) => (
                    <option key={zone} value={zone}>
                      {zone}
                    </option>
                  ))}
                </select>
              </div>

              <div style={{ marginTop: '0.9rem' }} data-testid="booking-slots">
                {status === 'loading' && (
                  <p data-testid="booking-loading" style={{ color: theme.muted, fontSize: '0.88rem' }}>
                    Loading slots…
                  </p>
                )}
                {status === 'error' && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.7rem', flexWrap: 'wrap' }}>
                    <p
                      role="alert"
                      data-testid="booking-error"
                      style={{ color: theme.accent, fontSize: '0.88rem', margin: 0 }}
                    >
                      {error}
                    </p>
                    <button
                      type="button"
                      data-testid="booking-slots-retry"
                      onClick={() => setRefreshKey((key) => key + 1)}
                      style={{
                        background: 'transparent',
                        border: `1px solid ${theme.border}`,
                        color: theme.text,
                        borderRadius: radii.sm,
                        padding: '0.3rem 0.65rem',
                        fontSize: '0.82rem',
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      Try again
                    </button>
                  </div>
                )}
                {status === 'ready' && slots.length === 0 && (
                  <p data-testid="booking-empty" style={{ color: theme.muted, fontSize: '0.88rem' }}>
                    No slots on this date — try another day.
                  </p>
                )}
                {status === 'ready' && slots.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem' }}>
                    {slots.map((slot) => {
                      const isSelected = selected?.startAt === slot.startAt;
                      return (
                        <button
                          key={slot.startAt}
                          type="button"
                          data-testid="booking-slot"
                          data-start={slot.startAt}
                          aria-pressed={isSelected}
                          title={dateInZone(slot.startAt, timezone)}
                          onClick={() => {
                            setSelected(slot);
                            setFormError(null);
                            setSlotError(null);
                          }}
                          style={{
                            background: isSelected ? theme.accent : theme.bg,
                            border: `1px solid ${isSelected ? theme.accent : theme.border}`,
                            color: isSelected ? '#fff' : theme.text,
                            borderRadius: radii.sm,
                            padding: '0.4rem 0.7rem',
                            fontSize: '0.86rem',
                            cursor: 'pointer',
                          }}
                        >
                          {timeInZone(slot.startAt, timezone)}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {slotError && (
                <p
                  role="alert"
                  data-testid="booking-slot-error"
                  style={{ color: theme.accent, fontSize: '0.88rem', marginTop: '0.8rem' }}
                >
                  {slotError}
                </p>
              )}

              {selected && selectedType && (
                <form
                  data-testid="booking-form"
                  onSubmit={(event) => void submitBooking(event)}
                  style={{
                    marginTop: '1rem',
                    paddingTop: '0.9rem',
                    borderTop: `1px solid ${theme.border}`,
                    display: 'grid',
                    gap: '0.7rem',
                  }}
                >
                  <p style={{ fontSize: '0.9rem', margin: 0 }}>
                    Selected: <strong>{dateInZone(selected.startAt, timezone)}</strong> ·{' '}
                    {timeInZone(selected.startAt, timezone)} ({selectedType.durationMinutes} min)
                  </p>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.6rem' }}>
                    <label style={{ display: 'grid', gap: '0.25rem', fontSize: '0.82rem', color: theme.muted }}>
                      Name
                      <input
                        type="text"
                        required
                        maxLength={120}
                        autoComplete="name"
                        data-testid="booking-name"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        style={{
                          background: theme.bg,
                          color: theme.text,
                          border: `1px solid ${theme.border}`,
                          borderRadius: radii.sm,
                          padding: '0.45rem 0.55rem',
                          fontFamily: 'inherit',
                        }}
                      />
                    </label>
                    <label style={{ display: 'grid', gap: '0.25rem', fontSize: '0.82rem', color: theme.muted }}>
                      Email
                      <input
                        type="email"
                        required
                        maxLength={254}
                        autoComplete="email"
                        data-testid="booking-email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        style={{
                          background: theme.bg,
                          color: theme.text,
                          border: `1px solid ${theme.border}`,
                          borderRadius: radii.sm,
                          padding: '0.45rem 0.55rem',
                          fontFamily: 'inherit',
                        }}
                      />
                    </label>
                  </div>
                  <label style={{ display: 'grid', gap: '0.25rem', fontSize: '0.82rem', color: theme.muted }}>
                    Note (optional)
                    <textarea
                      rows={2}
                      maxLength={1000}
                      data-testid="booking-note"
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      style={{
                        background: theme.bg,
                        color: theme.text,
                        border: `1px solid ${theme.border}`,
                        borderRadius: radii.sm,
                        padding: '0.45rem 0.55rem',
                        fontFamily: 'inherit',
                        resize: 'vertical',
                      }}
                    />
                  </label>
                  <p style={{ color: theme.muted, fontSize: '0.78rem', margin: 0 }}>
                    By booking, you agree to be contacted about this meeting. Your email is shared only
                    with the host.
                  </p>
                  {formError && (
                    <p
                      role="alert"
                      data-testid="booking-form-error"
                      style={{ color: theme.accent, fontSize: '0.88rem', margin: 0 }}
                    >
                      {formError}
                    </p>
                  )}
                  <button
                    type="submit"
                    data-testid="booking-submit"
                    disabled={submitting}
                    style={{
                      justifySelf: 'start',
                      background: theme.accent,
                      border: `1px solid ${theme.accent}`,
                      color: '#fff',
                      borderRadius: radii.sm,
                      padding: '0.5rem 0.95rem',
                      fontSize: '0.9rem',
                      fontWeight: 600,
                      cursor: submitting ? 'wait' : 'pointer',
                      opacity: submitting ? 0.7 : 1,
                    }}
                  >
                    {submitting ? 'Booking…' : 'Confirm booking'}
                  </button>
                </form>
              )}
            </>
          ) : typesStatus === 'loading' ? (
            <p data-testid="booking-types-loading" style={{ color: theme.muted, fontSize: '0.88rem' }}>
              Loading meeting types…
            </p>
          ) : (
            <div style={{ display: 'grid', gap: '0.6rem', justifyItems: 'start' }}>
              <p data-testid="booking-empty" style={{ color: theme.muted, fontSize: '0.88rem', margin: 0 }}>
                {error || 'Booking is not available right now.'}
              </p>
              {typesStatus === 'error' && (
                <button
                  type="button"
                  data-testid="booking-types-retry"
                  onClick={() => setTypesRefreshKey((key) => key + 1)}
                  style={{
                    background: 'transparent',
                    border: `1px solid ${theme.border}`,
                    color: theme.text,
                    borderRadius: radii.sm,
                    padding: '0.3rem 0.65rem',
                    fontSize: '0.82rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Try again
                </button>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
