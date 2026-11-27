import { config, sessionTtlSeconds } from '../config';
import { SESSION_COOKIE_NAME } from './auth.service';

/** Read the session token from a raw Cookie header (no cookie-parser dependency). */
export function readSessionCookie(cookieHeader: string | undefined): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === SESSION_COOKIE_NAME) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

function attributes(maxAge: number): string[] {
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ];
  if (config.nodeEnv === 'production') attrs.push('Secure');
  return attrs;
}

/** Set the session cookie for a freshly issued token. */
export function sessionCookie(token: string): string {
  const attrs = attributes(sessionTtlSeconds);
  attrs[0] = `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`;
  return attrs.join('; ');
}

/** Expire the session cookie (logout). */
export function clearSessionCookie(): string {
  return attributes(0).join('; ');
}
