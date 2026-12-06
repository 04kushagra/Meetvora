/**
 * Small in-memory fixed-window rate limiter for the single-process demo API.
 * Counters reset when the window elapses; expired buckets are swept lazily so
 * a burst of unique keys cannot grow the map without bound.
 */
export type RateLimitResult = { allowed: true } | { allowed: false; retryAfterSeconds: number };

export class FixedWindowRateLimiter {
  private readonly buckets = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly maxBuckets = 2_000,
  ) {}

  /** True when the key has already exhausted its allowance in this window. */
  isLimited(key: string): boolean {
    const bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= Date.now()) return false;
    return bucket.count >= this.limit;
  }

  /** Count one attempt; returns false once the window allowance is exhausted. */
  consume(key: string): RateLimitResult {
    const now = Date.now();
    this.sweep(now);
    const bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      this.buckets.set(key, { count: 1, resetAt: now + this.windowMs });
      return { allowed: true };
    }
    if (bucket.count >= this.limit) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
      };
    }
    bucket.count += 1;
    return { allowed: true };
  }

  /** Forget a key (for example after a successful sign-in). */
  reset(key: string): void {
    this.buckets.delete(key);
  }

  private sweep(now: number): void {
    if (this.buckets.size <= this.maxBuckets) return;
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) this.buckets.delete(key);
    }
  }
}

/** 429 payload shared by all limited public endpoints. */
export const RATE_LIMITED = {
  statusCode: 429,
  error: 'RATE_LIMITED',
  message: 'Too many requests. Please wait a moment and try again.',
} as const;
