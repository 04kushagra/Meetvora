import { useAuth, type SessionUser } from './auth';
import LinksManager from './LinksManager';

/** Private landing page. Full dashboard navigation arrives with MZ-023. */
export default function Dashboard({ user }: { user: SessionUser }) {
  const { logout } = useAuth();

  return (
    <section style={{ maxWidth: '36rem', margin: '0 auto' }}>
      <header
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: '1rem',
        }}
      >
        <div style={{ textAlign: 'left' }}>
          <h2 style={{ margin: 0 }}>Hi, {user.displayName}</h2>
          <p style={{ margin: '0.25rem 0 0', color: '#555' }}>
            @{user.handle} · {user.email}
          </p>
        </div>
        <button
          type="button"
          data-testid="logout-button"
          onClick={() => void logout()}
          style={{
            padding: '0.45rem 0.9rem',
            border: '1px solid #ccc',
            borderRadius: '4px',
            background: '#fff',
            cursor: 'pointer',
          }}
        >
          Sign out
        </button>
      </header>
      <p
        data-testid="dashboard-private"
        style={{
          padding: '1rem',
          background: '#f5f7fa',
          borderRadius: '6px',
          textAlign: 'left',
        }}
      >
        You are signed in. Dashboard widgets, card editing and booking lists land in
        later stories (MZ-006 onward).
      </p>
      <LinksManager />
    </section>
  );
}
