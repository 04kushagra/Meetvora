import { createHash, randomBytes } from 'crypto';

/** Booking-management secret; only its SHA-256 hash is stored (MZ-017/MZ-018). */
export function newAccessToken(): string {
  return randomBytes(24).toString('base64url');
}

export function hashAccessToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
