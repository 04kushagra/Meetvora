import { useState, type FormEvent } from 'react';
import { colors, radii, shadow } from './theme';
import { Btn, Field, Icon } from './ui';
import { navigate } from './router';
import { useAuth } from './auth';

export default function Login() {
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await login(email.trim(), password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in right now.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main
      data-testid="login-page"
      style={{
        minHeight: '100vh',
        background: colors.cream,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '2rem 1.25rem',
      }}
    >
      <section
        style={{
          width: '100%',
          maxWidth: '24rem',
          background: colors.surface,
          border: `1px solid ${colors.border}`,
          borderRadius: radii.xl,
          boxShadow: shadow.pop,
          padding: '2rem 1.75rem',
          textAlign: 'left',
        }}
      >
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '0.55rem',
            fontWeight: 700,
            color: colors.text,
            marginBottom: '1.2rem',
          }}
        >
          <span
            aria-hidden="true"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 30,
              height: 30,
              borderRadius: radii.sm,
              background: colors.primary,
              color: '#fff',
              fontWeight: 800,
              fontSize: 15,
            }}
          >
            M
          </span>
          Meetvora
        </span>
        <h2 style={{ fontSize: '1.45rem', color: colors.text }}>Sign in</h2>
        <p style={{ color: colors.muted, fontSize: '0.93rem', margin: '0.4rem 0 1.3rem' }}>
          Manage your card, availability and bookings.
        </p>
        <form onSubmit={onSubmit} noValidate>
          <div style={{ marginBottom: '0.9rem' }}>
            <Field
              label="Email"
              id="login-email"
              data-testid="login-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div style={{ marginBottom: '1rem' }}>
            <Field
              label="Password"
              id="login-password"
              data-testid="login-password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          {error && (
            <p
              role="alert"
              data-testid="login-error"
              style={{
                color: colors.danger,
                background: '#fdecea',
                border: '1px solid #f6c8c3',
                borderRadius: radii.sm,
                padding: '0.55rem 0.7rem',
                fontSize: '0.88rem',
                marginBottom: '0.9rem',
              }}
            >
              {error}
            </p>
          )}
          <Btn
            type="submit"
            data-testid="login-submit"
            disabled={busy}
            style={{ width: '100%', padding: '0.7rem', cursor: busy ? 'wait' : 'pointer' }}
          >
            {busy ? 'Signing in…' : 'Sign in'}
          </Btn>
        </form>
        <p style={{ marginTop: '1.1rem', fontSize: '0.85rem', color: colors.muted }}>
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              navigate('/');
            }}
            style={{ color: colors.primary, textDecoration: 'none', display: 'inline-flex', gap: '0.3rem', alignItems: 'center' }}
          >
            <Icon name="chevronRight" size={14} style={{ transform: 'rotate(180deg)' }} /> Back to
            home
          </a>
        </p>
      </section>
    </main>
  );
}
