// Places proxy: injects the server Maps key, requires a signed-in user, and rate
// limits per user via the shared Supabase store (Task 34; was a per-instance Map).
// requireUser and rateLimit are mocked so auth and limit outcomes are controlled
// without a network/DB call.
const mockRequireUser = jest.fn();
jest.mock("@/lib/auth", () => ({ requireUser: (...a: unknown[]) => mockRequireUser(...a) }));

const mockRateLimit = jest.fn();
jest.mock("@/lib/rateLimit", () => ({ rateLimit: (...a: unknown[]) => mockRateLimit(...a) }));

import { GET as autocomplete } from "@/app/api/places/autocomplete/route";

const req = (qs: string) =>
  new Request(`http://x/api/places/autocomplete?${qs}`, { headers: { authorization: "Bearer t" } });

beforeEach(() => {
  jest.clearAllMocks();
  mockRequireUser.mockResolvedValue({ id: "u1" });
  mockRateLimit.mockResolvedValue({ allowed: true, count: 1, storeError: false });
});
afterEach(() => jest.restoreAllMocks());

test("injects the server key, forwards input, and ignores a client-supplied key", async () => {
  process.env.GOOGLE_MAPS_API_KEY = "server-secret";
  const fetchMock = jest
    .spyOn(global, "fetch")
    .mockResolvedValue(new Response('{"predictions":[]}', { status: 200 }));
  const res = await autocomplete(req("input=connaught&key=CLIENT_TRIES_TO_INJECT"));
  expect(res.status).toBe(200);
  const called = new URL((fetchMock.mock.calls[0][0] as URL).toString());
  expect(called.origin + called.pathname).toBe("https://maps.googleapis.com/maps/api/place/autocomplete/json");
  expect(called.searchParams.get("input")).toBe("connaught");
  expect(called.searchParams.get("key")).toBe("server-secret");
  // limiter keyed per user, 30 req / 60 s
  expect(mockRateLimit).toHaveBeenCalledWith("places:u1", 30, 60);
});

test("an unsigned request is rejected 401 before any limit or fetch", async () => {
  mockRequireUser.mockRejectedValue(new Response("unauthorized", { status: 401 }));
  const fetchMock = jest.spyOn(global, "fetch");
  const res = await autocomplete(req("input=x"));
  expect(res.status).toBe(401);
  expect(mockRateLimit).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
});

test("the 31st call in 60 s (limiter blocks) returns 429 and never calls Google", async () => {
  process.env.GOOGLE_MAPS_API_KEY = "server-secret";
  mockRateLimit.mockResolvedValue({ allowed: false, count: 31, storeError: false });
  const fetchMock = jest.spyOn(global, "fetch");
  const res = await autocomplete(req("input=x"));
  expect(res.status).toBe(429);
  expect(fetchMock).not.toHaveBeenCalled();
});

test("returns 503 when the server key is not configured", async () => {
  delete process.env.GOOGLE_MAPS_API_KEY;
  const res = await autocomplete(req("input=x&_u=nokey"));
  expect(res.status).toBe(503);
});
