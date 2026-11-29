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

/**
 * Routes:
 *   /              landing (public)
 *   /login         demo sign-in (redirects to /dashboard when authenticated)
 *   /dashboard     owner shell (redirects to /login when anonymous)
 *   /cards/:handle public card (public)
 */
export default function App() {
  const { status } = useAuth();
  const { path, navigate } = useRoute();

  useEffect(() => {
    if (status === 'loading') return;
    if (path === '/login' && status === 'authenticated') navigate('/dashboard', true);
    else if (path === '/dashboard' && status === 'anonymous') navigate('/login', true);
  }, [status, path, navigate]);

  if (path.startsWith('/cards/')) {
    return <PublicCard handle={decodeURIComponent(path.slice('/cards/'.length))} />;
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
