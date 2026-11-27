import { useState, type FormEvent } from 'react';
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
    <section style={{ maxWidth: '22rem', margin: '0 auto', textAlign: 'left' }}>
      <h2>Sign in</h2>
      <p style={{ color: '#555' }}>Manage your card, availability and bookings.</p>
      <form onSubmit={onSubmit} noValidate>
        <label htmlFor="login-email" style={{ display: 'block', marginBottom: '0.25rem' }}>
          Email
        </label>
        <input
          id="login-email"
          data-testid="login-email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          style={{ width: '100%', padding: '0.5rem', marginBottom: '0.75rem' }}
        />
        <label htmlFor="login-password" style={{ display: 'block', marginBottom: '0.25rem' }}>
          Password
        </label>
        <input
          id="login-password"
          data-testid="login-password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          style={{ width: '100%', padding: '0.5rem', marginBottom: '0.75rem' }}
        />
        {error && (
          <p
            role="alert"
            data-testid="login-error"
            style={{ color: '#b00020', marginBottom: '0.75rem' }}
          >
            {error}
          </p>
        )}
        <button
          type="submit"
          data-testid="login-submit"
          disabled={busy}
          style={{
            width: '100%',
            padding: '0.6rem',
            background: '#1a73e8',
            color: '#fff',
            border: 'none',
            borderRadius: '4px',
            cursor: busy ? 'wait' : 'pointer',
          }}
        >
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </section>
  );
}
