const WINDOW_MS = 60_000;
const DEFAULT_LIMIT = 30;
export const MAX_RATE_LIMIT_KEYS = 10_000;

interface WindowState {
  count: number;
  resetAt: number;
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfter: number;
}

const windows = new Map<string, WindowState>();

function limitPerMinute(): number {
  const raw = process.env.ATTEST_RATE_LIMIT_PER_MINUTE?.trim();
  if (!raw || !/^[1-9]\d*$/.test(raw)) return DEFAULT_LIMIT;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) ? parsed : DEFAULT_LIMIT;
}

function clientIp(request: Request): string {
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp.slice(0, 200);

  const forwardedIp = request.headers.get("x-forwarded-for")?.split(",", 1)[0]?.trim();
  return forwardedIp ? forwardedIp.slice(0, 200) : "local";
}

function retryAfter(resetAt: number, now: number): number {
  return Math.max(1, Math.ceil((resetAt - now) / 1_000));
}

export function checkRateLimit(request: Request, route: string): RateLimitResult {
  const now = Date.now();
  for (const [key, state] of windows) {
    if (state.resetAt <= now) windows.delete(key);
  }

  const key = `${route}\0${clientIp(request)}`;
  const existing = windows.get(key);
  const limit = limitPerMinute();
  if (existing) {
    if (existing.count >= limit) {
      return { allowed: false, retryAfter: retryAfter(existing.resetAt, now) };
    }
    existing.count += 1;
    return { allowed: true, retryAfter: retryAfter(existing.resetAt, now) };
  }

  if (windows.size >= MAX_RATE_LIMIT_KEYS) {
    let earliestReset = now + WINDOW_MS;
    for (const state of windows.values()) earliestReset = Math.min(earliestReset, state.resetAt);
    return { allowed: false, retryAfter: retryAfter(earliestReset, now) };
  }

  windows.set(key, { count: 1, resetAt: now + WINDOW_MS });
  return { allowed: true, retryAfter: Math.ceil(WINDOW_MS / 1_000) };
}

export function resetRateLimit(): void {
  windows.clear();
}

/** The 429 response for a request over the limit, or null when it may proceed. */
export function rateLimitResponse(request: Request, route: string): Response | null {
  const result = checkRateLimit(request, route);
  if (result.allowed) return null;
  return Response.json(
    { error: "rate limit exceeded" },
    { status: 429, headers: { "Retry-After": String(result.retryAfter) } },
  );
}
