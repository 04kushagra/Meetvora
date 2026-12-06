import { useCallback, useEffect, useState } from 'react';
import { colors, radii } from './theme';
import { Btn, Icon, Panel, SectionTitle } from './ui';

type MeetingType = {
  id: string;
  title: string;
  durationMinutes: number;
  isActive: boolean;
};

/** Owner meeting-type toggles for the fixed 30/45/60 durations (MZ-013). */
export default function MeetingTypesEditor() {
  const [types, setTypes] = useState<MeetingType[]>([]);
  const [baseline, setBaseline] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const apply = useCallback((next: MeetingType[]) => {
    setTypes(next);
    setBaseline(JSON.stringify(next));
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadFailed(false);
    setError(null);
    fetch('/api/v1/me/meeting-types', { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('load failed'))))
      .then((data: { types?: MeetingType[] }) => {
        if (!cancelled) apply(data.types ?? []);
      })
      .catch(() => {
        if (cancelled) return;
        setLoadFailed(true);
        setError('Could not load your meeting types.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [apply, reloadKey]);

  const dirty = types.length > 0 && JSON.stringify(types) !== baseline;

  function toggle(id: string, isActive: boolean) {
    setSaved(false);
    setTypes((current) => current.map((t) => (t.id === id ? { ...t, isActive } : t)));
  }

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/v1/me/meeting-types', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          types: types.map(({ id, title, durationMinutes, isActive }) => ({
            id,
            title,
            durationMinutes,
            isActive,
          })),
        }),
      });
      if (!res.ok) {
        let apiMessage = 'Could not save meeting types.';
        try {
          const data: { message?: unknown } = await res.json();
          if (typeof data?.message === 'string' && data.message) apiMessage = data.message;
        } catch {
          // non-JSON body: keep generic message
        }
        setError(apiMessage);
        return;
      }
      const data: { types?: MeetingType[] } = await res.json();
      apply(data.types ?? []);
      setSaved(true);
      window.setTimeout(() => setSaved(false), 2200);
    } catch {
      setError('Could not save meeting types.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Panel data-testid="meeting-types-panel">
      <SectionTitle icon="calendar">Meeting types</SectionTitle>
      <p style={{ color: colors.muted, fontSize: '0.9rem', margin: '0.4rem 0 1rem' }}>
        What visitors can book from your card. Only active types appear in the public booking flow.
      </p>

      {loading ? (
        <p style={{ color: colors.muted }} data-testid="meeting-types-loading">
          Loading meeting types…
        </p>
      ) : (
        <div style={{ display: 'grid', gap: '0.55rem' }}>
          {types.map((type) => (
            <label
              key={type.id}
              data-testid={`meeting-type-row-${type.durationMinutes}`}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.8rem',
                padding: '0.7rem 0.85rem',
                border: `1px solid ${type.isActive ? colors.borderStrong : colors.border}`,
                borderRadius: radii.md,
                background: type.isActive ? colors.surface : colors.subtle,
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                data-testid={`meeting-type-toggle-${type.durationMinutes}`}
                checked={type.isActive}
                onChange={(e) => toggle(type.id, e.target.checked)}
              />
              <span
                style={{
                  background: type.isActive ? colors.primarySoft : colors.subtle,
                  color: type.isActive ? colors.primary : colors.muted,
                  borderRadius: radii.pill,
                  padding: '0.2rem 0.65rem',
                  fontSize: '0.8rem',
                  fontWeight: 700,
                  minWidth: '3.4rem',
                  textAlign: 'center',
                }}
              >
                {type.durationMinutes} min
              </span>
              <span style={{ fontSize: '0.92rem', color: type.isActive ? colors.text : colors.muted }}>
                {type.title}
              </span>
              <span
                style={{
                  marginLeft: 'auto',
                  fontSize: '0.8rem',
                  fontWeight: 600,
                  color: type.isActive ? colors.success : colors.faint,
                }}
              >
                {type.isActive ? 'Active' : 'Off'}
              </span>
            </label>
          ))}
        </div>
      )}

      {error && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem', flexWrap: 'wrap', marginTop: '0.8rem' }}>
          <p
            role="alert"
            data-testid="meeting-types-error"
            style={{ color: colors.danger, fontSize: '0.88rem', margin: 0 }}
          >
            {error}
          </p>
          {loadFailed && (
            <Btn
              variant="outline"
              size="sm"
              data-testid="meeting-types-retry"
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
          data-testid="meeting-types-feedback"
          style={{ color: colors.success, fontSize: '0.88rem' }}
        >
          {saved ? 'Saved' : ''}
        </span>
        <Btn
          type="button"
          data-testid="save-meeting-types"
          disabled={!dirty || saving || loading}
          onClick={() => void save()}
        >
          {saving ? 'Saving…' : 'Save types'}
          <Icon name="check" size={15} />
        </Btn>
      </div>
    </Panel>
  );
}
