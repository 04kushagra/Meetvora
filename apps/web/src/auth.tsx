import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

export type SessionUser = {
  id: string;
  email: string;
  displayName: string;
  handle: string;
  timezone: string;
};

type Status = 'loading' | 'authenticated' | 'anonymous' | 'error';

type AuthContextValue = {
  status: Status;
  user: SessionUser | null;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  /** Re-read the session user (e.g. after the display name is edited). */
  refreshUser: () => Promise<void>;
  /** Retry the initial session check after a transient failure. */
  retrySession: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

const GENERIC_ERROR = 'Unable to sign in right now. Please try again.';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const [user, setUser] = useState<SessionUser | null>(null);

  // Restore the session on load: cookie decides, not the client. A transient
  // network/server failure gets its own recoverable state instead of being
  // mistaken for a signed-out visitor.
  const retrySession = useCallback(async () => {
    setStatus('loading');
    try {
      const res = await fetch('/api/v1/auth/me', { credentials: 'include' });
      if (res.status === 401) {
        setUser(null);
        setStatus('anonymous');
        return;
      }
      if (!res.ok) throw new Error(`session check failed: ${res.status}`);
      const data: { user?: SessionUser } = await res.json();
      setUser(data.user ?? null);
      setStatus(data.user ? 'authenticated' : 'anonymous');
    } catch {
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    void retrySession();
  }, [retrySession]);

  const login = useCallback(async (email: string, password: string) => {
    const res = await fetch('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ email, password }),
    });
    if (!res.ok) {
      let message = GENERIC_ERROR;
      try {
        const data: { message?: unknown } = await res.json();
        if (typeof data?.message === 'string' && data.message) message = data.message;
      } catch {
        // Non-JSON error body: keep the generic message.
      }
      throw new Error(message);
    }
    const data: { user: SessionUser } = await res.json();
    setUser(data.user);
    setStatus('authenticated');
  }, []);

  const logout = useCallback(async () => {
    await fetch('/api/v1/auth/logout', { method: 'POST', credentials: 'include' }).catch(
      () => undefined,
    );
    setUser(null);
    setStatus('anonymous');
  }, []);

  const refreshUser = useCallback(async () => {
    try {
      const res = await fetch('/api/v1/auth/me', { credentials: 'include' });
      const data: { user?: SessionUser } | null = res.ok ? await res.json() : null;
      if (data?.user) {
        setUser(data.user);
        setStatus('authenticated');
      }
    } catch {
      // keep the current session view on transient errors
    }
  }, []);

  const value = useMemo(
    () => ({ status, user, login, logout, refreshUser, retrySession }),
    [status, user, login, logout, refreshUser, retrySession],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
