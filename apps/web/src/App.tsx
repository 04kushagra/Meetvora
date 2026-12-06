import { useEffect } from 'react';
import Dashboard from './Dashboard';
import Landing from './Landing';
import Login from './Login';
import PublicCard from './PublicCard';
import { colors } from './theme';
import { useAuth } from './auth';
import { useRoute } from './router';

function Splash({ message }: { message: string }) {
  return (
    <main
      data-testid="auth-loading"
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: colors.muted,
      }}
    >
      {message}
    </main>
  );
}

function SessionProblem({ onRetry }: { onRetry: () => void }) {
  return (
    <main
      data-testid="auth-error"
      style={{
        minHeight: '100vh',
        display: 'grid',
        placeContent: 'center',
        gap: '0.8rem',
        textAlign: 'center',
        padding: '2rem 1.5rem',
      }}
    >
      <h1 style={{ color: colors.text, fontSize: '1.35rem' }}>Couldn’t check your session</h1>
      <p style={{ color: colors.muted, maxWidth: '26rem' }}>
        The server may be waking up or your connection dropped. Nothing was changed.
      </p>
      <button
        type="button"
        data-testid="auth-retry"
        onClick={onRetry}
        style={{
          justifySelf: 'center',
          border: `1px solid ${colors.borderStrong}`,
          background: colors.surface,
          color: colors.text,
          borderRadius: '0.55rem',
          padding: '0.55rem 1rem',
          fontWeight: 600,
          cursor: 'pointer',
        }}
      >
        Try again
      </button>
    </main>
  );
}

/**
 * Routes:
 *   /              landing (public)
 *   /login         demo sign-in (redirects to /dashboard when authenticated)
 *   /dashboard     owner shell (redirects to /login when anonymous)
 *   /cards/:handle public card (public)
 */
export default function App() {
  const { status, retrySession } = useAuth();
  const { path, navigate } = useRoute();

  useEffect(() => {
    if (status === 'loading' || status === 'error') return;
    if (path === '/login' && status === 'authenticated') navigate('/dashboard', true);
    else if (path === '/dashboard' && status === 'anonymous') navigate('/login', true);
  }, [status, path, navigate]);

  if (path.startsWith('/cards/')) {
    return <PublicCard handle={decodeURIComponent(path.slice('/cards/'.length))} />;
  }

  if (status === 'error' && (path === '/login' || path === '/dashboard')) {
    return <SessionProblem onRetry={() => void retrySession()} />;
  }

  if (path === '/login') {
    if (status === 'loading' || status === 'authenticated') {
      return <Splash message="Checking session…" />;
    }
    return <Login />;
  }

  if (path === '/dashboard') {
    if (status === 'loading' || status === 'anonymous') {
      return <Splash message="Checking session…" />;
    }
    return <Dashboard />;
  }

  // Demo hash alias (/#/priya) and the production-intent root handle (/priya).
  const rootHandle = path.replace(/^\/|\/$/g, '');
  if (rootHandle && !rootHandle.includes('/') && !rootHandle.includes('.')) {
    return <PublicCard handle={decodeURIComponent(rootHandle)} />;
  }

  return <Landing />;
}
