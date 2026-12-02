import crypto from 'node:crypto';

/** Constant-time check for an `Authorization: Bearer <secret>` header against an expected secret. */
export function safeBearerMatch(authHeader: string | null | undefined, secret: string): boolean {
  if (!secret || !authHeader || !authHeader.startsWith('Bearer ')) return false;
  const presented = authHeader.slice(7);
  const a = Buffer.from(presented, 'utf8');
  const b = Buffer.from(secret, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/** Basic RFC-style email sanity check before hitting Supabase Admin lookups. */
export function isValidEmail(raw: string): boolean {
  const s = raw.trim();
  if (!s || s.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s);
}

/** Best-effort client IP extraction behind Vercel / reverse proxies. */
export function clientIpFromRequest(req: Request): string {
  const xff = req.headers.get('x-forwarded-for');
  if (xff) {
    const first = xff.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = req.headers.get('x-real-ip')?.trim();
  return realIp || 'unknown';
}

/** Lightweight bounded sliding-window in-memory rate limiter for serverless endpoints. */
export function createRateLimiter({ windowMs, max, maxKeys = 2000 }: { windowMs: number; max: number; maxKeys?: number }) {
  const hits = new Map<string, number[]>();

  const prune = (key: string, cutoff: number): number[] => {
    const list = hits.get(key);
    if (!list) return [];
    const active = list.filter(t => t > cutoff);
    if (active.length === 0) hits.delete(key);
    else hits.set(key, active);
    return active;
  };

  return {
    allow(key: string, now = Date.now()): boolean {
      const normalized = key.trim();
      if (!normalized || max <= 0) return false;
      const cutoff = now - windowMs;
      const active = prune(normalized, cutoff);
      if (active.length >= max) return false;
      active.push(now);
      hits.set(normalized, active);

      if (hits.size > maxKeys) {
        for (const k of hits.keys()) {
          prune(k, cutoff);
          if (hits.size <= maxKeys) break;
        }
        while (hits.size > maxKeys) {
          const oldest = hits.keys().next().value;
          if (oldest === undefined) break;
          hits.delete(oldest);
        }
      }
      return true;
    },
  };
}
