import { useCallback, useEffect, useState } from 'react';

/** Minimal path router (no dependency): /, /login, /dashboard, /cards/:handle. */

function currentPath(): string {
  // Demo alias: /#/priya resolves the same public card as /cards/priya (MZ-010).
  const hash = window.location.hash;
  if (hash.startsWith('#/')) return hash.slice(1) || '/';
  return window.location.pathname || '/';
}

export function navigate(to: string, replace = false): void {
  if (replace) window.history.replaceState(null, '', to);
  else window.history.pushState(null, '', to);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export function useRoute(): { path: string; navigate: (to: string, replace?: boolean) => void } {
  const [path, setPath] = useState(currentPath);
  useEffect(() => {
    const onChange = () => setPath(currentPath());
    window.addEventListener('popstate', onChange);
    window.addEventListener('hashchange', onChange);
    return () => {
      window.removeEventListener('popstate', onChange);
      window.removeEventListener('hashchange', onChange);
    };
  }, []);
  const go = useCallback((to: string, replace = false) => navigate(to, replace), []);
  return { path, navigate: go };
}

/** Canonical public URL for a handle — used by copy, QR and share (MZ-011). */
export function cardUrl(handle: string): string {
  return `${window.location.origin}/cards/${handle}`;
}
