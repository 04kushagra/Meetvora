import { useEffect, useMemo, useState } from 'react';
import { radii } from './theme';
import type { CardTheme } from './themes';

type MeetingType = { id: string; title: string; durationMinutes: number };
type Slot = { startAt: string; endAt: string };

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

/**
 * Public slot picker (MZ-014): meeting type + visitor date/timezone,
 * with UTC instants from the API formatted in the visitor's zone.
 * Booking submission itself arrives with MZ-015.
 */
export default function BookingSlots({ handle, theme }: { handle: string; theme: CardTheme }) {
  const detected = useMemo(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    [],
  );
  const [timezone, setTimezone] = useState(detected);
  const [date, setDate] = useState(() => todayInZone(detected));
  const [types, setTypes] = useState<MeetingType[]>([]);
  const [duration, setDuration] = useState<number | null>(null);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch(`/api/v1/public/cards/${encodeURIComponent(handle)}/meeting-types`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('load failed'))))
      .then((data: { types?: MeetingType[] }) => {
        const list = data.types ?? [];
        setTypes(list);
        setDuration(list[0]?.durationMinutes ?? null);
      })
      .catch(() => setError('Could not load meeting types.'));
  }, [handle]);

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
  }, [handle, duration, date, timezone]);

  const zones = useMemo(() => [detected, ...COMMON_ZONES].filter((z, i, all) => all.indexOf(z) === i), [detected]);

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
              <p style={{ color: theme.muted, fontSize: '0.88rem' }}>Loading slots…</p>
            )}
            {status === 'error' && (
              <p role="alert" data-testid="booking-error" style={{ color: theme.accent, fontSize: '0.88rem' }}>
                {error}
              </p>
            )}
            {status === 'ready' && slots.length === 0 && (
              <p data-testid="booking-empty" style={{ color: theme.muted, fontSize: '0.88rem' }}>
                No slots on this date — try another day.
              </p>
            )}
            {status === 'ready' && slots.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem' }}>
                {slots.map((slot) => (
                  <button
                    key={slot.startAt}
                    type="button"
                    data-testid="booking-slot"
                    data-start={slot.startAt}
                    title={dateInZone(slot.startAt, timezone)}
                    style={{
                      background: theme.bg,
                      border: `1px solid ${theme.border}`,
                      color: theme.text,
                      borderRadius: radii.sm,
                      padding: '0.4rem 0.7rem',
                      fontSize: '0.86rem',
                      cursor: 'pointer',
                    }}
                  >
                    {timeInZone(slot.startAt, timezone)}
                  </button>
                ))}
              </div>
            )}
          </div>
        </>
      ) : (
        <p data-testid="booking-empty" style={{ color: theme.muted, fontSize: '0.88rem' }}>
          {error || 'Booking is not available right now.'}
        </p>
      )}
    </section>
  );
}
