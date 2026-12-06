import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { colors, radii } from './theme';
import { Avatar, Btn, Field, Icon, Panel, TextArea } from './ui';
import { CARD_THEMES, themeByKey } from './themes';
import { cardUrl } from './router';
import { useAuth } from './auth';
import LinksManager from './LinksManager';

type CardForm = {
  displayName: string;
  handle: string;
  company: string;
  headline: string;
  bio: string;
  phone: string;
  website: string;
  location: string;
  themeKey: string;
};

const EMPTY: CardForm = {
  displayName: '',
  handle: '',
  company: '',
  headline: '',
  bio: '',
  phone: '',
  website: '',
  location: '',
  themeKey: 'graphite',
};

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * "My Card" tab: reference editor layout (docs/images) — identity fields,
 * theme swatches (MZ-008), links (MZ-007), live preview and QR (MZ-011).
 */
export default function CardEditor() {
  const { user, refreshUser } = useAuth();
  const [form, setForm] = useState<CardForm>(EMPTY);
  const [baseline, setBaseline] = useState<CardForm>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const canonical = user ? cardUrl(user.handle) : '';

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadFailed(false);
    setError(null);
    fetch('/api/v1/me/card', { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('load failed'))))
      .then((data: { card?: Record<string, unknown> }) => {
        if (cancelled) return;
        const c = data.card ?? {};
        const next: CardForm = {
          displayName: str(c.displayName),
          company: str(c.company),
          headline: str(c.headline),
          bio: str(c.bio),
          phone: str(c.phone),
          website: str(c.website),
          location: str(c.location),
          handle: str(c.handle),
          themeKey: str(c.themeKey) || 'graphite',
        };
        setForm(next);
        setBaseline(next);
      })
      .catch(() => {
        if (cancelled) return;
        setLoadFailed(true);
        setError('Could not load your card.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const set = useCallback(<K extends keyof CardForm>(key: K, value: CardForm[K]) => {
    setSaved(false);
    setForm((f) => ({ ...f, [key]: value }));
  }, []);

  const dirty = JSON.stringify(form) !== JSON.stringify(baseline);

  async function save(event?: FormEvent) {
    event?.preventDefault();
    if (!dirty) return;
    setError(null);
    const res = await fetch('/api/v1/me/card', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(form),
    });
    if (!res.ok) {
      let message = 'Could not save your card.';
      try {
        const data: { message?: unknown } = await res.json();
        if (typeof data?.message === 'string' && data.message) message = data.message;
      } catch {
        // non-JSON body: keep generic message
      }
      setError(message);
      return;
    }
    const data: { card: Record<string, unknown> } = await res.json();
    const c = data.card;
    const next: CardForm = {
      displayName: str(c.displayName),
      handle: str(c.handle),
      company: str(c.company),
      headline: str(c.headline),
      bio: str(c.bio),
      phone: str(c.phone),
      website: str(c.website),
      location: str(c.location),
      themeKey: str(c.themeKey) || 'graphite',
    };
    setForm(next);
    setBaseline(next);
    setSaved(true);
    window.setTimeout(() => setSaved(false), 2200);
    void refreshUser();
  }

  if (loading) {
    return (
      <p data-testid="card-loading" style={{ color: colors.muted, padding: '1rem 0' }}>
        Loading your card…
      </p>
    );
  }

  if (loadFailed) {
    return (
      <Panel data-testid="card-load-error">
        <p role="alert" data-testid="card-error" style={{ color: colors.danger, fontSize: '0.9rem' }}>
          {error}
        </p>
        <Btn
          variant="outline"
          data-testid="card-retry"
          style={{ marginTop: '0.8rem' }}
          onClick={() => setReloadKey((key) => key + 1)}
        >
          Try again
        </Btn>
      </Panel>
    );
  }

  const theme = themeByKey(form.themeKey);
  const previewName = form.displayName || user?.displayName || 'Your name';
  const previewHeadline = form.headline || 'Add your headline';

  return (
    <div style={{ display: 'grid', gap: '1.2rem' }}>
      {error && (
        <p role="alert" data-testid="card-error" style={{ color: colors.danger, fontSize: '0.9rem' }}>
          {error}
        </p>
      )}

      {/* identity + details */}
      <Panel>
        <form id="card-identity" onSubmit={save}>
          <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(15rem, 1fr))',
            gap: '1rem',
          }}
        >
          <Field
            label="Full name"
            data-testid="field-name"
            value={form.displayName}
            onChange={(e) => set('displayName', e.target.value)}
            placeholder="Karan Upadhyay"
          />
          <Field
            label="Public handle"
            data-testid="field-handle"
            value={form.handle}
            onChange={(e) => set('handle', e.target.value)}
            placeholder="priya"
          />
          <Field
            label="Company"
            data-testid="field-company"
            value={form.company}
            onChange={(e) => set('company', e.target.value)}
            placeholder="Meetvora Labs"
          />
        </div>
        <div style={{ marginTop: '1rem' }}>
          <Field
            label="Headline"
            data-testid="field-headline"
            value={form.headline}
            onChange={(e) => set('headline', e.target.value)}
            placeholder="Growth Consultant · D2C & SaaS"
          />
        </div>
        <div style={{ marginTop: '1rem' }}>
          <TextArea
            label="Bio"
            data-testid="field-bio"
            value={form.bio}
            onChange={(e) => set('bio', e.target.value)}
            placeholder="A short line about what you do…"
          />
        </div>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(13rem, 1fr))',
            gap: '1rem',
            marginTop: '1rem',
          }}
        >
          <Field
            label="Phone"
            data-testid="field-phone"
            value={form.phone}
            onChange={(e) => set('phone', e.target.value)}
            placeholder="+91 98200 12345"
          />
          <Field
            label="Website"
            data-testid="field-website"
            value={form.website}
            onChange={(e) => set('website', e.target.value)}
            placeholder="https://…"
          />
          <Field
            label="Location"
            data-testid="field-location"
            value={form.location}
            onChange={(e) => set('location', e.target.value)}
            placeholder="Mumbai, India"
          />
        </div>

        {/* themes (MZ-008): exactly eight, live preview, persisted on save */}
        <div style={{ marginTop: '1.3rem' }}>
          <p
            style={{
              fontSize: '0.85rem',
              fontWeight: 600,
              color: colors.text,
              marginBottom: '0.55rem',
            }}
          >
            Theme
          </p>
          <div
            role="radiogroup"
            aria-label="Card theme"
            data-testid="theme-swatches"
            style={{ display: 'flex', flexWrap: 'wrap', gap: '0.7rem' }}
          >
            {CARD_THEMES.map((t) => {
              const selected = t.key === form.themeKey;
              return (
                <button
                  key={t.key}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-label={`Theme ${t.label}`}
                  data-testid="theme-swatch"
                  data-theme={t.key}
                  data-selected={selected}
                  onClick={() => set('themeKey', t.key)}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: '0.35rem',
                    padding: '0.5rem 0.55rem 0.4rem',
                    minWidth: '4.6rem',
                    borderRadius: radii.md,
                    border: selected
                      ? `2px solid ${colors.primary}`
                      : `1px solid ${colors.borderStrong}`,
                    background: colors.surface,
                    cursor: 'pointer',
                  }}
                >
                  <span
                    aria-hidden="true"
                    style={{
                      width: '2.4rem',
                      height: '1.15rem',
                      borderRadius: radii.pill,
                      background: t.bg,
                      border: `1px solid ${t.border}`,
                    }}
                  />
                  <span style={{ fontSize: '0.78rem', color: colors.text, fontWeight: 500 }}>
                    {t.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        </form>

        {/* links (own form + autosave; kept outside the card form) */}
        <div style={{ marginTop: '1.5rem' }}>
          <LinksManager />
        </div>

        <div
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            marginTop: '1.2rem',
            paddingTop: '1rem',
            borderTop: `1px solid ${colors.border}`,
          }}
        >
          <Btn type="submit" form="card-identity" data-testid="save-card" disabled={!dirty}>
            {saved ? (
              <>
                <Icon name="check" size={16} /> Saved
              </>
            ) : (
              'Save card'
            )}
          </Btn>
        </div>
      </Panel>

      {/* live preview */}
      <Panel data-testid="live-preview">
        <p
          style={{
            fontSize: '0.75rem',
            letterSpacing: '0.08em',
            color: colors.faint,
            fontWeight: 700,
            marginBottom: '0.8rem',
          }}
        >
          LIVE PREVIEW
        </p>
        <div
          data-testid="theme-preview"
          data-theme={form.themeKey}
          style={{
            background: theme.bg,
            color: theme.text,
            borderRadius: radii.lg,
            padding: '1.4rem 1.5rem',
            textAlign: 'left',
            border: `1px solid ${theme.border}`,
          }}
        >
          <div style={{ display: 'flex', gap: '0.9rem', alignItems: 'center' }}>
            <Avatar name={previewName} size={52} bg={theme.accent} />
            <div style={{ minWidth: 0 }}>
              <p style={{ fontWeight: 700, fontSize: '1.1rem' }}>{previewName}</p>
              <p style={{ color: theme.muted, fontSize: '0.9rem' }}>
                {form.headline ? previewHeadline : 'Add your headline'}
              </p>
            </div>
          </div>
          <p
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.55rem',
              color: theme.text,
              fontSize: '0.92rem',
              margin: '1rem 0 0',
            }}
          >
            <span style={{ color: theme.accent, display: 'inline-flex' }}>
              <Icon name="mail" size={16} />
            </span>
            {user?.email ?? ''}
          </p>
        </div>
      </Panel>

      {/* QR (MZ-011): encodes the canonical card URL shown below it */}
      <Panel data-testid="qr-panel">
        <p
          style={{
            fontSize: '0.75rem',
            letterSpacing: '0.08em',
            color: colors.faint,
            fontWeight: 700,
            marginBottom: '0.8rem',
          }}
        >
          QR CODE — PRINT IT, WEAR IT, SCAN IT
        </p>
        <div style={{ display: 'grid', justifyItems: 'center', gap: '0.8rem' }}>
          <div
            data-testid="qr-code"
            data-url={canonical}
            style={{
              background: '#ffffff',
              border: `1px solid ${colors.border}`,
              borderRadius: radii.md,
              padding: '0.7rem',
              lineHeight: 0,
            }}
          >
            {canonical && <QRCodeSVG value={canonical} size={168} marginSize={0} />}
          </div>
          <p
            data-testid="qr-url"
            style={{ color: colors.muted, fontSize: '0.82rem', wordBreak: 'break-all', textAlign: 'center' }}
          >
            {canonical}
          </p>
        </div>
      </Panel>
    </div>
  );
}
