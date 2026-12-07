import { useCallback, useEffect, useState } from 'react';
import { colors, radii } from './theme';
import { Btn, Panel, SectionTitle } from './ui';

type BookingRules = {
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  minNoticeMinutes: number;
  maxHorizonDays: number;
};

const DEFAULTS: BookingRules = {
  bufferBeforeMinutes: 0,
  bufferAfterMinutes: 0,
  minNoticeMinutes: 0,
  maxHorizonDays: 0,
};

const LIMITS: Record<keyof BookingRules, { min: number; max: number; step: number }> = {
  bufferBeforeMinutes: { min: 0, max: 240, step: 5 },
  bufferAfterMinutes: { min: 0, max: 240, step: 5 },
  minNoticeMinutes: { min: 0, max: 43200, step: 15 },
  maxHorizonDays: { min: 0, max: 365, step: 1 },
};

const FIELDS: { key: keyof BookingRules; label: string; hint: string }[] = [
  {
    key: 'bufferBeforeMinutes',
    label: 'Buffer before',
    hint: 'Minutes kept free before each meeting.',
  },
  {
    key: 'bufferAfterMinutes',
    label: 'Buffer after',
    hint: 'Minutes kept free after each meeting.',
  },
  {
    key: 'minNoticeMinutes',
    label: 'Minimum notice',
    hint: 'How soon before a slot visitors can book.',
  },
  {
    key: 'maxHorizonDays',
    label: 'Booking horizon',
    hint: 'Days ahead visitors can book. 0 = no limit.',
  },
];

function toRules(value: Partial<BookingRules> | null): BookingRules {
  return {
    bufferBeforeMinutes: value?.bufferBeforeMinutes ?? DEFAULTS.bufferBeforeMinutes,
    bufferAfterMinutes: value?.bufferAfterMinutes ?? DEFAULTS.bufferAfterMinutes,
    minNoticeMinutes: value?.minNoticeMinutes ?? DEFAULTS.minNoticeMinutes,
    maxHorizonDays: value?.maxHorizonDays ?? DEFAULTS.maxHorizonDays,
  };
}

/** Owner-level buffers, minimum notice and booking horizon (MZ-031). */
export default function BookingRulesEditor() {
  const [rules, setRules] = useState<BookingRules>(DEFAULTS);
  const [baseline, setBaseline] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const apply = useCallback((next: BookingRules) => {
    setRules(next);
    setBaseline(JSON.stringify(next));
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadFailed(false);
    setError(null);
    fetch('/api/v1/me/booking-rules', { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('load failed'))))
      .then((data: Partial<BookingRules>) => {
        if (!cancelled) apply(toRules(data));
      })
      .catch(() => {
        if (cancelled) return;
        setLoadFailed(true);
        setError('Could not load your booking rules.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [apply, reloadKey]);

  const dirty = baseline !== '' && JSON.stringify(rules) !== baseline;

  function update(key: keyof BookingRules, raw: string) {
    setSaved(false);
    setRules((current) => ({ ...current, [key]: Number(raw) }));
  }

  async function save() {
    for (const { key, label } of FIELDS) {
      const { min, max } = LIMITS[key];
      const value = rules[key];
      if (!Number.isInteger(value) || value < min || value > max) {
        setError(`${label} must be a whole number between ${min} and ${max}.`);
        return;
      }
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/v1/me/booking-rules', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(rules),
      });
      if (!res.ok) {
        let apiMessage = 'Could not save booking rules.';
        try {
          const data: { message?: unknown } = await res.json();
          if (typeof data?.message === 'string' && data.message) apiMessage = data.message;
        } catch {
          // non-JSON body: keep generic message
        }
        setError(apiMessage);
        return;
      }
      const data: Partial<BookingRules> = await res.json();
      apply(toRules(data));
      setSaved(true);
      window.setTimeout(() => setSaved(false), 2200);
    } catch {
      setError('Could not save booking rules.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Panel data-testid="booking-rules-panel">
      <SectionTitle icon="clock">Booking rules</SectionTitle>
      <p style={{ color: colors.muted, fontSize: '0.9rem', margin: '0.4rem 0 1rem' }}>
        Protect focus time between meetings and control how far ahead visitors can book. Buffers
        apply to every confirmed booking.
      </p>

      {loading ? (
        <p style={{ color: colors.muted }} data-testid="booking-rules-loading">
          Loading booking rules…
        </p>
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(15rem, 1fr))',
            gap: '0.8rem',
          }}
        >
          {FIELDS.map(({ key, label, hint }) => {
            const limit = LIMITS[key];
            return (
              <label
                key={key}
                style={{
                  display: 'grid',
                  gap: '0.3rem',
                  padding: '0.7rem 0.8rem',
                  border: `1px solid ${colors.border}`,
                  borderRadius: radii.md,
                  background: colors.surface,
                  fontSize: '0.86rem',
                  color: colors.muted,
                }}
              >
                <span style={{ fontWeight: 600, color: colors.text }}>{label}</span>
                <input
                  type="number"
                  min={limit.min}
                  max={limit.max}
                  step={limit.step}
                  data-testid={`booking-rules-${key}`}
                  value={rules[key]}
                  onChange={(e) => update(key, e.target.value)}
                  style={{
                    padding: '0.4rem 0.55rem',
                    border: `1px solid ${colors.borderStrong}`,
                    borderRadius: radii.sm,
                    background: colors.surface,
                    color: colors.text,
                  }}
                />
                <span style={{ fontSize: '0.78rem', color: colors.faint }}>{hint}</span>
              </label>
            );
          })}
        </div>
      )}

      {error && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem', flexWrap: 'wrap', marginTop: '0.8rem' }}>
          <p
            role="alert"
            data-testid="booking-rules-error"
            style={{ color: colors.danger, fontSize: '0.88rem', margin: 0 }}
          >
            {error}
          </p>
          {loadFailed && (
            <Btn
              variant="outline"
              size="sm"
              data-testid="booking-rules-retry"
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
        <span
          role="status"
          aria-live="polite"
          data-testid="booking-rules-feedback"
          style={{ color: colors.success, fontSize: '0.88rem' }}
        >
          {saved ? 'Saved' : ''}
        </span>
        <Btn
          type="button"
          data-testid="save-booking-rules"
          disabled={!dirty || saving || loading}
          onClick={() => void save()}
        >
          {saving ? 'Saving…' : 'Save rules'}
        </Btn>
      </div>
    </Panel>
  );
}
