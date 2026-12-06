import { useCallback, useEffect, useState } from 'react';
import { colors, radii } from './theme';
import { Btn, Icon, Panel, SectionTitle } from './ui';

type Window = { start: string; end: string };
type DayState = { weekday: number; enabled: boolean; windows: Window[] };

type ApiRule = { weekday: number; start: string; end: string; isActive: boolean };

const WEEK = [
  { weekday: 1, label: 'Monday' },
  { weekday: 2, label: 'Tuesday' },
  { weekday: 3, label: 'Wednesday' },
  { weekday: 4, label: 'Thursday' },
  { weekday: 5, label: 'Friday' },
  { weekday: 6, label: 'Saturday' },
  { weekday: 0, label: 'Sunday' },
];
const DEFAULT_WINDOW: Window = { start: '09:00', end: '17:00' };
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const MAX_WINDOWS_PER_DAY = 3;

function minutes(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

function toDays(rules: ApiRule[]): DayState[] {
  return WEEK.map(({ weekday }) => {
    const own = rules.filter((r) => r.weekday === weekday);
    return {
      weekday,
      enabled: own.some((r) => r.isActive),
      windows:
        own.length > 0
          ? own.map((r) => ({ start: r.start, end: r.end }))
          : [{ ...DEFAULT_WINDOW }],
    };
  });
}

function toPayload(days: DayState[]): ApiRule[] {
  return days.flatMap((day) =>
    day.windows.map((w) => ({
      weekday: day.weekday,
      start: w.start,
      end: w.end,
      isActive: day.enabled,
    })),
  );
}

/** Client-side mirror of the API validation, with a friendlier message. */
function validate(days: DayState[]): string | null {
  for (const day of days) {
    if (!day.enabled) continue;
    if (day.windows.length === 0) return 'Add at least one window for each enabled day.';
    for (const w of day.windows) {
      if (!TIME_RE.test(w.start) || !TIME_RE.test(w.end)) return 'Use HH:MM times for every window.';
      if (minutes(w.start) >= minutes(w.end)) return 'Each window must end after it starts.';
    }
    for (let i = 0; i < day.windows.length; i++) {
      for (let j = i + 1; j < day.windows.length; j++) {
        const a = day.windows[i];
        const b = day.windows[j];
        if (minutes(a.start) < minutes(b.end) && minutes(b.start) < minutes(a.end)) {
          return 'Windows on the same day must not overlap.';
        }
      }
    }
  }
  return null;
}

export default function AvailabilityEditor() {
  const [days, setDays] = useState<DayState[]>([]);
  const [baseline, setBaseline] = useState('');
  const [timezone, setTimezone] = useState('Asia/Kolkata');
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const apply = useCallback((rules: ApiRule[]) => {
    const next = toDays(rules);
    setDays(next);
    setBaseline(JSON.stringify(next));
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadFailed(false);
    setError(null);
    fetch('/api/v1/me/availability', { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('load failed'))))
      .then((data: { timezone?: string; rules?: ApiRule[] }) => {
        if (cancelled) return;
        if (data.timezone) setTimezone(data.timezone);
        apply(data.rules ?? []);
      })
      .catch(() => {
        if (cancelled) return;
        setLoadFailed(true);
        setError('Could not load your availability.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [apply, reloadKey]);

  const dirty = days.length > 0 && JSON.stringify(days) !== baseline;

  function updateDay(weekday: number, change: (day: DayState) => DayState) {
    setSaved(false);
    setDays((current) => current.map((d) => (d.weekday === weekday ? change(d) : d)));
  }

  function setWindow(weekday: number, index: number, field: keyof Window, value: string) {
    updateDay(weekday, (day) => ({
      ...day,
      windows: day.windows.map((w, i) => (i === index ? { ...w, [field]: value } : w)),
    }));
  }

  function addWindow(weekday: number) {
    updateDay(weekday, (day) => ({
      ...day,
      windows: [...day.windows, { ...DEFAULT_WINDOW }],
    }));
  }

  function removeWindow(weekday: number, index: number) {
    updateDay(weekday, (day) => ({
      ...day,
      windows: day.windows.filter((_, i) => i !== index),
    }));
  }

  async function save() {
    const message = validate(days);
    if (message) {
      setError(message);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/v1/me/availability', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ rules: toPayload(days) }),
      });
      if (!res.ok) {
        let apiMessage = 'Could not save availability.';
        try {
          const data: { message?: unknown } = await res.json();
          if (typeof data?.message === 'string' && data.message) apiMessage = data.message;
        } catch {
          // non-JSON body: keep generic message
        }
        setError(apiMessage);
        return;
      }
      const data: { timezone?: string; rules?: ApiRule[] } = await res.json();
      if (data.timezone) setTimezone(data.timezone);
      apply(data.rules ?? []);
      setSaved(true);
      window.setTimeout(() => setSaved(false), 2200);
    } catch {
      setError('Could not save availability.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Panel data-testid="availability-panel">
      <SectionTitle icon="clock">Weekly hours</SectionTitle>
      <p style={{ color: colors.muted, fontSize: '0.9rem', margin: '0.4rem 0 1rem' }}>
        Times are host-local in <strong data-testid="availability-timezone">{timezone}</strong>. Visitors see
        slots converted to their own timezone automatically.
      </p>

      {loading ? (
        <p style={{ color: colors.muted }} data-testid="availability-loading">
          Loading availability…
        </p>
      ) : (
        <div style={{ display: 'grid', gap: '0.55rem' }}>
          {days.map((day) => {
            const label = WEEK.find((w) => w.weekday === day.weekday)!.label;
            return (
              <div
                key={day.weekday}
                data-testid={`day-row-${day.weekday}`}
                style={{
                  display: 'grid',
                  gridTemplateColumns: '9rem 1fr',
                  gap: '0.8rem',
                  alignItems: 'start',
                  padding: '0.65rem 0.8rem',
                  border: `1px solid ${day.enabled ? colors.borderStrong : colors.border}`,
                  borderRadius: radii.md,
                  background: day.enabled ? colors.surface : colors.subtle,
                }}
              >
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.55rem',
                    fontWeight: 600,
                    fontSize: '0.9rem',
                    color: day.enabled ? colors.text : colors.muted,
                    paddingTop: '0.3rem',
                  }}
                >
                  <input
                    type="checkbox"
                    data-testid={`day-toggle-${day.weekday}`}
                    checked={day.enabled}
                    onChange={(e) => updateDay(day.weekday, (d) => ({ ...d, enabled: e.target.checked }))}
                  />
                  {label}
                </label>

                {day.enabled ? (
                  <div style={{ display: 'grid', gap: '0.45rem' }}>
                    {day.windows.map((w, i) => (
                      <div
                        key={i}
                        style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}
                      >
                        <input
                          type="time"
                          aria-label={`${label} start time`}
                          data-testid={`day-start-${day.weekday}-${i}`}
                          value={w.start}
                          onChange={(e) => setWindow(day.weekday, i, 'start', e.target.value)}
                          style={{
                            padding: '0.35rem 0.5rem',
                            border: `1px solid ${colors.borderStrong}`,
                            borderRadius: radii.sm,
                            background: colors.surface,
                          }}
                        />
                        <span style={{ color: colors.muted }}>to</span>
                        <input
                          type="time"
                          aria-label={`${label} end time`}
                          data-testid={`day-end-${day.weekday}-${i}`}
                          value={w.end}
                          onChange={(e) => setWindow(day.weekday, i, 'end', e.target.value)}
                          style={{
                            padding: '0.35rem 0.5rem',
                            border: `1px solid ${colors.borderStrong}`,
                            borderRadius: radii.sm,
                            background: colors.surface,
                          }}
                        />
                        {day.windows.length > 1 && (
                          <button
                            type="button"
                            aria-label={`Remove ${label} window ${i + 1}`}
                            data-testid={`remove-window-${day.weekday}-${i}`}
                            onClick={() => removeWindow(day.weekday, i)}
                            style={{
                              border: `1px solid ${colors.border}`,
                              background: colors.surface,
                              color: colors.muted,
                              borderRadius: radii.sm,
                              cursor: 'pointer',
                              padding: '0.3rem 0.5rem',
                            }}
                          >
                            <Icon name="calendarX" size={14} />
                          </button>
                        )}
                        {i === day.windows.length - 1 && day.windows.length < MAX_WINDOWS_PER_DAY && (
                          <Btn
                            type="button"
                            variant="outline"
                            size="sm"
                            data-testid={`add-window-${day.weekday}`}
                            onClick={() => addWindow(day.weekday)}
                          >
                            <Icon name="plus" size={13} /> Split
                          </Btn>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p style={{ color: colors.faint, fontSize: '0.9rem', margin: '0.35rem 0 0' }}>
                    Unavailable
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      {error && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem', flexWrap: 'wrap', marginTop: '0.8rem' }}>
          <p role="alert" data-testid="availability-error" style={{ color: colors.danger, fontSize: '0.88rem', margin: 0 }}>
            {error}
          </p>
          {loadFailed && (
            <Btn
              variant="outline"
              size="sm"
              data-testid="availability-retry"
              onClick={() => setReloadKey((key) => key + 1)}
            >
              Try again
            </Btn>
          )}
        </div>
      )}

      <div
        style={{
          display: 'flex',
          justifyContent: 'flex-end',
          alignItems: 'center',
          gap: '0.8rem',
          marginTop: '1rem',
          paddingTop: '0.9rem',
          borderTop: `1px solid ${colors.border}`,
        }}
      >
        <span role="status" aria-live="polite" data-testid="availability-feedback" style={{ color: colors.success, fontSize: '0.88rem' }}>
          {saved ? 'Saved' : ''}
        </span>
        <Btn
          type="button"
          data-testid="save-availability"
          disabled={!dirty || saving || loading}
          onClick={() => void save()}
        >
          {saving ? 'Saving…' : 'Save hours'}
        </Btn>
      </div>
    </Panel>
  );
}
