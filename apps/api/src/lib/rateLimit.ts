import { admin } from "./supabaseAdmin";

// Shared, cross-instance fixed-window rate limiter (Task 34). Backed by the
// Supabase rate_limits table + rate_limit_hit() (migration 0040), so every
// serverless instance counts against the same window — unlike the old per-instance
// in-memory Maps that reset on each redeploy. Callers namespace their own key
// (e.g. "metrics:<ipHash>", "waitlist:<ipHash>", "places:<userId>") and pass their
// own limit + window, so one store serves every endpoint.
//
// Fail-OPEN on a store error (SPEC O1, founder 2026-12-07 "Allow (fail-open)"): if
// the Supabase call errors, times out or throws, the request is ALLOWED and a
// single line `[ratelimit] store error <code>` is logged. The code is the Postgres
// error code or the error name only — never the key, an IP or any secret — so a
// transient DB problem degrades the limit, it never takes the endpoint down.

export type RateLimitResult = {
  allowed: boolean;
  count: number | null; // post-increment count, or null when the store errored
  storeError: boolean;
};

export async function rateLimit(
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<RateLimitResult> {
  try {
    const { data, error } = await admin().rpc("rate_limit_hit", {
      p_key: key,
      p_window_seconds: windowSeconds,
    });
    if (error) {
      console.warn("[ratelimit] store error", (error as { code?: string }).code ?? "unknown");
      return { allowed: true, count: null, storeError: true };
    }
    const count = typeof data === "number" ? data : Number(data);
    if (!Number.isFinite(count)) {
      console.warn("[ratelimit] store error", "bad_count");
      return { allowed: true, count: null, storeError: true };
    }
    return { allowed: count <= limit, count, storeError: false };
  } catch (e) {
    console.warn("[ratelimit] store error", e instanceof Error ? e.name : "unknown");
    return { allowed: true, count: null, storeError: true };
  }
}

// Trusted client IP for a rate-limit key. On Vercel x-real-ip is set by the
// platform to the real connecting IP; x-forwarded-for is client-spoofable at its
// leftmost entry (F3), so it is deliberately NOT read here. Absent x-real-ip
// (local/dev) everyone shares the "unknown" bucket — this over-limits rather than
// under-limits, which is the safe direction.
export function clientIp(req: Request): string {
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}
