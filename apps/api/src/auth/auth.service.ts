import { createHmac, randomBytes } from 'node:crypto';
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { config, sessionTtlSeconds } from '../config';
import { getPool } from '../db';
import { FixedWindowRateLimiter, RATE_LIMITED } from '../rate-limit';

export interface SessionUser {
  id: string;
  email: string;
  displayName: string;
  handle: string;
  timezone: string;
}

/** Cookie shared by api + web (kept local until the shared package is wired into builds). */
export const SESSION_COOKIE_NAME = 'meetvora_session';

/**
 * Valid bcrypt hash of an unrelated value. Used when the email is unknown so
 * login timing does not reveal whether an account exists.
 */
const DUMMY_HASH =
  '$2a$06$cAyUgkEb/2PVvYOhulYG6.XpVmvcndv/rJ9loDxnlRjm6vmCeA99i';

const MAX_EMAIL_LENGTH = 254;
const MAX_PASSWORD_LENGTH = 200;
/** Failed sign-in budget per client + account. Successful sign-ins reset it. */
const LOGIN_LIMIT = 10;
const LOGIN_WINDOW_MS = 15 * 60_000;

interface UserRow {
  id: string;
  email: string;
  display_name: string;
  handle: string;
  timezone: string;
  password_hash: string;
}

@Injectable()
export class AuthService {
  private readonly loginLimiter = new FixedWindowRateLimiter(LOGIN_LIMIT, LOGIN_WINDOW_MS);

  /** Hash a session token exactly as it is stored in sessions.token_hash (HMAC-SHA256). */
  hashToken(token: string): string {
    return createHmac('sha256', config.sessionSecret).update(token).digest('base64url');
  }

  /**
   * Verify credentials and create a server-side session.
   * Always returns the same generic error for unknown email or bad password.
   * Repeated failures for one client/account are rate limited.
   */
  async login(
    email: unknown,
    password: unknown,
    clientKey = 'unknown',
  ): Promise<{ user: SessionUser; token: string }> {
    if (
      typeof email !== 'string' ||
      typeof password !== 'string' ||
      email.trim() === '' ||
      password === '' ||
      email.length > MAX_EMAIL_LENGTH ||
      password.length > MAX_PASSWORD_LENGTH
    ) {
      throw new BadRequestException('Email and password are required');
    }

    const limitKey = `${clientKey}|${email.trim().toLowerCase()}`;
    if (this.loginLimiter.isLimited(limitKey)) throw loginRateLimited();

    const pool = getPool();
    const { rows } = await pool.query<UserRow>(
      `SELECT id, email, display_name, handle, timezone, password_hash
         FROM users
        WHERE email = $1`,
      [email],
    );
    const row = rows[0];

    // Constant-shape verification: always run crypt(), even for unknown emails.
    const { rows: check } = await pool.query<{ ok: boolean }>(
      'SELECT crypt($1, $2) = $2 AS ok',
      [password, row?.password_hash ?? DUMMY_HASH],
    );
    if (!row || !check[0]?.ok) {
      this.loginLimiter.consume(limitKey);
      throw new UnauthorizedException('Invalid email or password');
    }
    this.loginLimiter.reset(limitKey);

    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + sessionTtlSeconds * 1000);
    await pool.query(
      'INSERT INTO sessions (user_id, token_hash, expires_at) VALUES ($1, $2, $3)',
      [row.id, this.hashToken(token), expiresAt],
    );

    return { user: toSessionUser(row), token };
  }

  /** Resolve a raw token to its owner, or null when missing/expired/revoked. */
  async validateSession(token: string | null): Promise<SessionUser | null> {
    if (!token) return null;
    const { rows } = await getPool().query<UserRow>(
      `SELECT u.id, u.email, u.display_name, u.handle, u.timezone
         FROM sessions s
         JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = $1
          AND s.revoked_at IS NULL
          AND s.expires_at > now()`,
      [this.hashToken(token)],
    );
    return rows[0] ? toSessionUser(rows[0]) : null;
  }

  /** Revoke the session behind a raw token (logout). Idempotent. */
  async revokeSession(token: string | null): Promise<void> {
    if (!token) return;
    await getPool().query(
      `UPDATE sessions
          SET revoked_at = now()
        WHERE token_hash = $1
          AND revoked_at IS NULL`,
      [this.hashToken(token)],
    );
  }
}

function toSessionUser(row: UserRow): SessionUser {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    handle: row.handle,
    timezone: row.timezone,
  };
}

function loginRateLimited(): HttpException {
  return new HttpException(
    {
      ...RATE_LIMITED,
      message: 'Too many sign-in attempts. Please wait 15 minutes and try again.',
    },
    HttpStatus.TOO_MANY_REQUESTS,
  );
}
