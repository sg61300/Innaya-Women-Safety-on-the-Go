// Shared Supabase-backed rate limiter (src/lib/rateLimit.ts). The admin() client
// is mocked so admin().rpc("rate_limit_hit", …) returns a configurable
// {data,error}; the DB's atomicity is a property of migration 0040's single
// INSERT ... ON CONFLICT statement and is asserted there in SQL, not here. These
// cases pin the JS decision boundary (count <= limit) and the fail-open behaviour.
const mockRpc = jest.fn();
jest.mock("@/lib/supabaseAdmin", () => ({
  admin: () => ({ rpc: (...a: unknown[]) => mockRpc(...a) }),
}));

import { rateLimit, clientIp } from "@/lib/rateLimit";

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

describe("rateLimit decision boundary", () => {
  it("allows while the post-increment count is at or below the limit", async () => {
    mockRpc.mockResolvedValue({ data: 1, error: null });
    expect(await rateLimit("k", 20, 3600)).toEqual({ allowed: true, count: 1, storeError: false });
    mockRpc.mockResolvedValue({ data: 20, error: null });
    expect((await rateLimit("k", 20, 3600)).allowed).toBe(true); // 20 <= 20
  });

  it("blocks once the count crosses the limit", async () => {
    mockRpc.mockResolvedValue({ data: 21, error: null });
    expect(await rateLimit("k", 20, 3600)).toEqual({ allowed: false, count: 21, storeError: false });
  });

  it("passes the namespaced key and window to the rpc", async () => {
    mockRpc.mockResolvedValue({ data: 1, error: null });
    await rateLimit("places:user-7", 30, 60);
    expect(mockRpc).toHaveBeenCalledWith("rate_limit_hit", { p_key: "places:user-7", p_window_seconds: 60 });
  });

  it("window rollover: a fresh window starts counting at 1 again (allowed)", async () => {
    mockRpc.mockResolvedValue({ data: 30, error: null });
    expect((await rateLimit("k", 30, 60)).allowed).toBe(true);
    mockRpc.mockResolvedValue({ data: 31, error: null });
    expect((await rateLimit("k", 30, 60)).allowed).toBe(false);
    // next window: the DB returns 1 for the new bucket
    mockRpc.mockResolvedValue({ data: 1, error: null });
    expect((await rateLimit("k", 30, 60)).allowed).toBe(true);
  });

  it("two concurrent calls at limit-1 let exactly one through (distinct counts)", async () => {
    // The DB serialises the two ON CONFLICT updates and returns distinct counts; at
    // limit-1 (29 recorded, limit 30) the two racers get 30 and 31.
    mockRpc.mockResolvedValueOnce({ data: 30, error: null }).mockResolvedValueOnce({ data: 31, error: null });
    const [a, b] = await Promise.all([rateLimit("k", 30, 60), rateLimit("k", 30, 60)]);
    expect([a.allowed, b.allowed].filter(Boolean)).toHaveLength(1);
  });
});

describe("fail-open on store error (SPEC O1)", () => {
  it("allows and logs a code-only line when the rpc returns an error", async () => {
    mockRpc.mockResolvedValue({ data: null, error: { code: "57014" } }); // statement timeout
    const r = await rateLimit("metrics:abc", 20, 3600);
    expect(r).toEqual({ allowed: true, count: null, storeError: true });
    expect(console.warn).toHaveBeenCalledWith("[ratelimit] store error", "57014");
    // the log line carries no key / IP / secret, only the module tag + code
    const logged = (console.warn as jest.Mock).mock.calls[0].join(" ");
    expect(logged).not.toContain("metrics:abc");
  });

  it("allows and logs when the rpc throws (network/timeout)", async () => {
    mockRpc.mockRejectedValue(new Error("ECONNRESET"));
    const r = await rateLimit("k", 20, 3600);
    expect(r.allowed).toBe(true);
    expect(r.storeError).toBe(true);
    expect(console.warn).toHaveBeenCalledWith("[ratelimit] store error", "Error");
  });

  it("allows when the rpc returns a non-numeric count", async () => {
    mockRpc.mockResolvedValue({ data: "oops", error: null });
    const r = await rateLimit("k", 20, 3600);
    expect(r.allowed).toBe(true);
    expect(r.storeError).toBe(true);
  });
});

describe("clientIp (trusted IP, F3)", () => {
  const req = (headers: Record<string, string>) => new Request("http://x/", { headers });
  it("uses x-real-ip (set by Vercel), ignoring a spoofed x-forwarded-for", () => {
    expect(clientIp(req({ "x-real-ip": "9.9.9.9", "x-forwarded-for": "1.2.3.4, 5.6.7.8" }))).toBe("9.9.9.9");
  });
  it("falls back to 'unknown' when x-real-ip is absent (never trusts x-forwarded-for)", () => {
    expect(clientIp(req({ "x-forwarded-for": "1.2.3.4" }))).toBe("unknown");
  });
});
