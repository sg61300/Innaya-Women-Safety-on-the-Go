// Products waitlist route: validation, rate limit, duplicate, happy path, plus the
// product_registered metrics record. The supabase admin() insert is mocked as a
// chainable builder; rateLimit (shared store, F3) is mocked so tests control
// allow/block without the DB; clientIp stays real so the limiter key derives from
// the trusted x-real-ip, never a spoofable x-forwarded-for.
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

const mockSendConfirm = jest.fn().mockResolvedValue(undefined);
jest.mock("@/lib/waitlistEmail", () => ({ sendCampaignConfirmation: (to: string) => mockSendConfirm(to) }));

const mockRateLimit = jest.fn();
jest.mock("@/lib/rateLimit", () => ({
  ...jest.requireActual("@/lib/rateLimit"),
  rateLimit: (...a: unknown[]) => mockRateLimit(...a),
}));

import { POST } from "@/app/api/waitlist/route";

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("http://x/api/waitlist", {
    method: "POST",
    headers: { "content-type": "application/json", "x-real-ip": "10.0.0.1", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

const valid = { name: "Asha Rao", email: "asha@example.com", product: "pendant", tier: "standard", consent: true };

beforeEach(() => {
  jest.clearAllMocks();
  delete process.env.MIXPANEL_TOKEN;
  mockInsert.mockResolvedValue({ data: { id: "hw-1" }, error: null });
  mockRateLimit.mockResolvedValue({ allowed: true, count: 1, storeError: false });
});

const drain = () => new Promise((r) => setImmediate(r));
afterEach(async () => { await drain(); });

describe("validation", () => {
  it("rejects short name with a field error", async () => {
    const r = await POST(post({ ...valid, name: "A" }));
    expect(r.status).toBe(400);
    const b = await r.json();
    expect(b.ok).toBe(false);
    expect(b.errors.name).toBeDefined();
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it("requires email or phone", async () => {
    const { email, ...noContact } = valid;
    const r = await POST(post(noContact));
    expect(r.status).toBe(400);
    expect((await r.json()).errors.email).toBeDefined();
  });

  it("rejects unknown product and tier", async () => {
    const r = await POST(post({ ...valid, product: "watch", tier: "gold" }));
    expect(r.status).toBe(400);
    const b = await r.json();
    expect(b.errors.product).toBeDefined();
    expect(b.errors.tier).toBeDefined();
  });

  it("rejects consent !== true", async () => {
    const r = await POST(post({ ...valid, consent: false }));
    expect(r.status).toBe(400);
    expect((await r.json()).errors.consent).toBeDefined();
  });

  it("rejects a non-Indian phone", async () => {
    const { email, ...p } = valid;
    const r = await POST(post({ ...p, phone: "+1 415 555 0100" }));
    expect(r.status).toBe(400);
    expect((await r.json()).errors.phone).toBeDefined();
  });

  it("rejects a 10-digit number with a leading 0 (0XXXXXXXXXX)", async () => {
    const { email, ...p } = valid;
    const r = await POST(post({ ...p, phone: "09812345678" }));
    expect(r.status).toBe(400);
    expect((await r.json()).errors.phone).toBeDefined();
  });
});

describe("body-size cap (F5)", () => {
  it("rejects a body over 8 KB with 413 and no DB call", async () => {
    const big = JSON.stringify({ ...valid, city: "x".repeat(9 * 1024) });
    const r = await POST(post(big));
    expect(r.status).toBe(413);
    expect(mockInsert).not.toHaveBeenCalled();
  });
});

describe("happy path", () => {
  it("inserts and returns ok:true, normalising email/phone", async () => {
    const { email, ...p } = valid;
    const r = await POST(post({ ...p, email: "ASHA@Example.com", phone: "9812345678", city: "Pune", source: "ig" }));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
    const row = mockInsert.mock.calls[0][0];
    expect(row.email).toBe("asha@example.com");
    expect(row.phone).toBe("+919812345678");
    expect(row.ip_hash).toMatch(/^[a-f0-9]{64}$/);
  });

  it("accepts a phone-only signup with +91 prefix", async () => {
    const { email, ...p } = valid;
    const r = await POST(post({ ...p, phone: "+919812345678" }));
    expect(r.status).toBe(200);
    expect(mockInsert.mock.calls[0][0].phone).toBe("+919812345678");
  });
});

describe("product_registered + waitlist_form_submitted metrics", () => {
  it("on a fresh insert writes both events, each carrying product slug + tier", async () => {
    const r = await POST(post({ ...valid, product: "brooch", tier: "luxury", source: "products:brooch", user_id: "11111111-1111-1111-1111-111111111111" }));
    expect(r.status).toBe(200);
    const hw = mockInsert.mock.calls[0][0];
    expect(hw.user_id).toBe("11111111-1111-1111-1111-111111111111");
    expect(hw.source).toBe("products:brooch");
    await drain();
    const reg = mockInsert.mock.calls[1][0];
    expect(reg.type).toBe("product_registered");
    expect(reg.user_id).toBe("11111111-1111-1111-1111-111111111111");
    expect(reg.payload).toMatchObject({ product: "brooch", tier: "luxury", source: "products:brooch" });
    const form = mockInsert.mock.calls[2][0];
    expect(form.type).toBe("waitlist_form_submitted");
    expect(form.payload).toMatchObject({ product: "brooch", tier: "luxury" });
  });

  it("carries the anonymous visitor_id when the submitter is not signed in", async () => {
    const r = await POST(post({ ...valid, visitor_id: "v-xyz" }));
    expect(r.status).toBe(200);
    await drain();
    const form = mockInsert.mock.calls.find((c) => c[0].type === "waitlist_form_submitted")?.[0];
    expect(form).toBeDefined();
    expect(form.user_id).toBeNull();
    expect(form.payload).toMatchObject({ product: "pendant", tier: "standard", visitor_id: "v-xyz" });
  });

  it("on a duplicate writes waitlist_form_submitted but NOT product_registered", async () => {
    mockInsert.mockResolvedValue({ data: null, error: { code: "23505" } });
    const r = await POST(post({ ...valid, product: "bangle", tier: "haute" }));
    expect(await r.json()).toEqual({ ok: true, duplicate: true });
    await drain();
    const types = mockInsert.mock.calls.map((c) => c[0].type);
    expect(types).toContain("waitlist_form_submitted");
    expect(types).not.toContain("product_registered");
    const form = mockInsert.mock.calls.find((c) => c[0].type === "waitlist_form_submitted")?.[0];
    expect(form.payload).toMatchObject({ product: "bangle", tier: "haute" });
  });
});

describe("duplicate", () => {
  it("returns 200 {ok,duplicate} on unique violation (23505)", async () => {
    mockInsert.mockResolvedValue({ error: { code: "23505" } });
    const r = await POST(post(valid));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, duplicate: true });
  });
});

describe("rate limit (shared store, F3)", () => {
  it("returns 429 when the shared limiter blocks, with no DB call", async () => {
    mockRateLimit.mockResolvedValue({ allowed: false, count: 6, storeError: false });
    const r = await POST(post({ ...valid, email: "u6@example.com" }));
    expect(r.status).toBe(429);
    expect((await r.json()).error).toBe("rate_limited");
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it("keys on the trusted x-real-ip (5/hr), ignoring a spoofed leftmost x-forwarded-for", async () => {
    await POST(post(valid, { "x-real-ip": "9.9.9.9", "x-forwarded-for": "1.1.1.1, 2.2.2.2" }));
    expect(mockRateLimit).toHaveBeenCalledWith(`waitlist:${sha256("9.9.9.9")}`, 5, 3600);
  });

  it("fails open: a store error still lets the submit through", async () => {
    mockRateLimit.mockResolvedValue({ allowed: true, count: null, storeError: true });
    const r = await POST(post(valid));
    expect(r.status).toBe(200);
  });
});

describe("campaign source", () => {
  const camp = (over: Record<string, unknown> = {}) => ({ email: "asha@example.com", consent: true, source: "campaign", ...over });

  it("accepts an email-only signup, defaults name/product/tier and returns ok:true", async () => {
    const r = await POST(post(camp({ city: "Delhi" })));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
    const row = mockInsert.mock.calls[0][0];
    expect(row.email).toBe("asha@example.com");
    expect(row.name).toBe("asha");
    expect(row.product).toBe("kit");
    expect(row.tier).toBe("standard");
    expect(row.city).toBe("Delhi");
  });

  it("requires email server-side (no phone substitute for campaign)", async () => {
    const r = await POST(post({ consent: true, source: "campaign", phone: "9812345678" }));
    expect(r.status).toBe(400);
    expect((await r.json()).errors.email).toBeDefined();
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it("does NOT record product_registered, but DOES send the confirmation email", async () => {
    const r = await POST(post(camp({ visitor_id: "v-1" })));
    expect(r.status).toBe(200);
    await drain();
    const types = mockInsert.mock.calls.map((c) => c[0].type);
    expect(types).not.toContain("product_registered");
    expect(types).toContain("waitlist_form_submitted");
    const form = mockInsert.mock.calls.find((c) => c[0].type === "waitlist_form_submitted")?.[0];
    expect(form.payload).toMatchObject({ product: "kit", tier: "standard", source: "campaign" });
    expect(mockSendConfirm).toHaveBeenCalledWith("asha@example.com");
  });

  it("on a duplicate returns the friendly flag and sends NO confirmation email", async () => {
    mockInsert.mockResolvedValue({ data: null, error: { code: "23505" } });
    const r = await POST(post(camp()));
    expect(await r.json()).toEqual({ ok: true, duplicate: true });
    await drain();
    expect(mockSendConfirm).not.toHaveBeenCalled();
  });
});
