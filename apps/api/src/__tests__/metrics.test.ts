// /api/metrics: allowlisted site events -> events row + Mixpanel (fire-and-forget),
// now behind the shared per-IP limiter (20/hour, F2) and an 8 KB body cap (F5).
// admin() insert is mocked as a chainable builder; rateLimit is mocked so each test
// controls allow/block without the DB. clientIp stays real so key derivation (from
// the trusted x-real-ip, not x-forwarded-for) is exercised.
import { createHash } from "crypto";

const mockInsert = jest.fn();
jest.mock("@/lib/supabaseAdmin", () => ({
  admin: () => ({
    from: () => ({
      insert: (v: any) => {
        const result = Promise.resolve(mockInsert(v));
        const builder: any = {
          select: () => builder,
          single: () => result,
          then: (res: any, rej: any) => result.then(res, rej),
        };
        return builder;
      },
    }),
  }),
}));

const mockRateLimit = jest.fn();
jest.mock("@/lib/rateLimit", () => ({
  ...jest.requireActual("@/lib/rateLimit"),
  rateLimit: (...a: unknown[]) => mockRateLimit(...a),
}));

import { POST } from "@/app/api/metrics/route";

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("http://x/api/metrics", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

const drain = () => new Promise((r) => setImmediate(r));

beforeEach(() => {
  jest.clearAllMocks();
  delete process.env.MIXPANEL_TOKEN;
  mockInsert.mockResolvedValue({ data: { id: 7 }, error: null });
  mockRateLimit.mockResolvedValue({ allowed: true, count: 1, storeError: false });
});

it("records products_opened with the visitor id in the payload", async () => {
  const r = await POST(post({ type: "products_opened", visitor_id: "v-abc" }));
  expect(r.status).toBe(200);
  const row = mockInsert.mock.calls[0][0];
  expect(row.type).toBe("products_opened");
  expect(row.user_id).toBeNull();
  expect(row.payload).toMatchObject({ visitor_id: "v-abc" });
  await drain();
});

it("rejects a type that is not on the allowlist", async () => {
  const r = await POST(post({ type: "hacked_event" }));
  expect(r.status).toBe(400);
  expect(mockInsert).not.toHaveBeenCalled();
});

it("rejects invalid json", async () => {
  const r = await POST(post("{oops"));
  expect(r.status).toBe(400);
  expect(mockInsert).not.toHaveBeenCalled();
});

it("blocks over the per-IP limit: 429, no row, no Mixpanel", async () => {
  mockRateLimit.mockResolvedValue({ allowed: false, count: 21, storeError: false });
  const r = await POST(post({ type: "products_opened", visitor_id: "v" }));
  expect(r.status).toBe(429);
  expect((await r.json()).error).toBe("rate_limited");
  expect(mockInsert).not.toHaveBeenCalled();
});

it("keys the limiter on the trusted x-real-ip, not a spoofed x-forwarded-for", async () => {
  await POST(post({ type: "products_opened" }, { "x-real-ip": "9.9.9.9", "x-forwarded-for": "1.1.1.1, 2.2.2.2" }));
  expect(mockRateLimit).toHaveBeenCalledWith(`metrics:${sha256("9.9.9.9")}`, 20, 3600);
});

it("caps the body at 8 KB: a 9 KB body is 413 with no row", async () => {
  const big = JSON.stringify({ type: "products_opened", props: { blob: "x".repeat(9 * 1024) } });
  const r = await POST(post(big));
  expect(r.status).toBe(413);
  expect(mockInsert).not.toHaveBeenCalled();
});

it("fails open: when the limiter store errors, the request is still served", async () => {
  mockRateLimit.mockResolvedValue({ allowed: true, count: null, storeError: true });
  const r = await POST(post({ type: "products_opened" }));
  expect(r.status).toBe(200);
  await drain();
});
