import Dashboard from './Dashboard';
import Login from './Login';
import { useAuth } from './auth';

export default function App() {
  const { status, user } = useAuth();

  return (
    <main style={{ fontFamily: 'system-ui', padding: '3rem 1.5rem', textAlign: 'center' }}>
      <h1>Meetvora</h1>
      <p>Digital card + timezone-aware scheduling</p>
      {status === 'loading' && <p data-testid="auth-loading">Checking session…</p>}
      {status === 'anonymous' && <Login />}
      {status === 'authenticated' && user && <Dashboard user={user} />}
    </main>
  );
}
