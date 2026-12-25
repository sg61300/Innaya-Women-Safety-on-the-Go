// Task 51, spec section 8, tests 22-25 at the route: who may call, the mark, hidden on an
// unmarked journey, order. The rules themselves run in the database function pwa_presence
// (migration 0041); its own test is supabase/tests/0041_pwa_presence.test.sql. Here the
// function is a fake that follows those rules, to prove the route passes the server's
// identity (never the body's), and turns each answer into the right status code.
let mockUser: { id: string } | null = { id: "owner" };
jest.mock("@/lib/auth", () => ({
  requireUser: jest.fn(async () => {
    if (!mockUser) throw new Response("unauthorized", { status: 401 });
    return mockUser;
  }),
}));

type Period = { open: boolean; hiddenAt: number };
const db = { owner: "owner", hasState: false, marked: false, page: null as string | null, counter: -1, periods: [] as Period[], clock: 0 };
const rpcCalls: any[] = [];
let rpcError: any = null;
// Mirrors pwa_presence in 0041 (owner, mark only before the first state row, 409 when not
// marked, first hidden time stays, stale counter ignored).
function fakePresence(a: any): string {
  if (a.p_user_id !== db.owner) return "forbidden";
  if (a.p_kind === "start") {
    if (db.marked) return "unchanged";
    if (db.hasState) return "refused";
    db.marked = true; db.page = a.p_page_id; db.counter = a.p_counter;
    return "ok";
  }
  if (!db.marked) return "not_marked";
  if (db.page === a.p_page_id && a.p_counter <= db.counter) return "stale";
  db.page = a.p_page_id; db.counter = a.p_counter;
  if (a.p_kind === "hidden") {
    if (db.periods.some((p) => p.open)) return "unchanged";
    db.periods.push({ open: true, hiddenAt: db.clock });
    return "ok";
  }
  for (const p of db.periods) p.open = false;
  return "ok";
}
jest.mock("@/lib/supabaseAdmin", () => ({
  admin: () => ({
    rpc: async (fn: string, args: any) => {
      rpcCalls.push([fn, args]);
      if (rpcError) return { data: null, error: rpcError };
      return { data: fakePresence(args), error: null };
    },
  }),
}));

import { POST } from "@/app/api/pwa-presence/route";

const J = "11111111-1111-4111-8111-111111111111";
const send = (body: any) => POST(new Request("http://x/api/pwa-presence", { method: "POST", headers: { authorization: "Bearer t", "content-type": "application/json" }, body: JSON.stringify(body) }));
const msg = (kind: string, counter: number, pageId = "page-aaaa-1") => ({ journeyId: J, kind, pageId, counter });

beforeEach(() => {
  mockUser = { id: "owner" };
  Object.assign(db, { hasState: false, marked: false, page: null, counter: -1, periods: [], clock: 0 });
  rpcCalls.length = 0;
  rpcError = null;
  jest.spyOn(console, "log").mockImplementation(() => {});
  jest.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

test("T22 who may call: no login 401, stranger 403, guardian 403, owner 200; the user id comes from the login, not the body", async () => {
  mockUser = null;
  expect((await send(msg("start", 1))).status).toBe(401);
  expect(rpcCalls).toHaveLength(0); // nothing written
  mockUser = { id: "stranger" };
  expect((await send({ ...msg("start", 1), userId: "owner", p_user_id: "owner" })).status).toBe(403);
  expect(rpcCalls[0][1].p_user_id).toBe("stranger");
  mockUser = { id: "guardian-of-her" };
  expect((await send(msg("start", 1))).status).toBe(403);
  mockUser = { id: "owner" };
  const ok = await send(msg("start", 1));
  expect(ok.status).toBe(200);
  expect(await ok.json()).toEqual({ result: "ok" });
});

test("T23 the mark: before start yes, twice no change, after start refused, on a running app journey refused", async () => {
  expect((await send(msg("start", 1))).status).toBe(200);
  const twice = await send(msg("start", 2));
  expect([twice.status, (await twice.json()).result]).toEqual([200, "unchanged"]);
  Object.assign(db, { marked: false, hasState: true }); // armed / started, or a running app journey
  const refused = await send(msg("start", 3));
  expect([refused.status, (await refused.json()).result]).toEqual([409, "refused"]);
  expect(db.marked).toBe(false);
});

test("T24 hidden on an unmarked journey: 409, nothing written", async () => {
  const r = await send(msg("hidden", 1));
  expect([r.status, (await r.json()).result]).toEqual([409, "not_marked"]);
  expect(db.periods).toHaveLength(0);
  expect((await send(msg("visible", 2))).status).toBe(409);
});

test("T25 order: repeated hidden, late hidden, reload, two at once: first time stays, one open period", async () => {
  await send(msg("start", 1));
  db.clock = 100;
  expect((await send(msg("hidden", 2))).status).toBe(200);
  db.clock = 200;
  const again = await send(msg("hidden", 3)); // hidden again without coming back
  expect((await again.json()).result).toBe("unchanged");
  expect(db.periods).toEqual([{ open: true, hiddenAt: 100 }]);
  const late = await send(msg("hidden", 2)); // a late copy of an older message
  expect((await late.json()).result).toBe("stale");
  await send(msg("visible", 4));
  const reload = await send(msg("hidden", 1, "page-bbbb-2")); // a reload starts a new page and counter
  expect((await reload.json()).result).toBe("ok");
  // Two at once (the database serialises them on the mark row; one opens, the other changes nothing).
  await send(msg("visible", 2, "page-bbbb-2"));
  const [a, b] = await Promise.all([send(msg("hidden", 3, "page-bbbb-2")), send(msg("hidden", 4, "page-bbbb-2"))]);
  expect([(await a.json()).result, (await b.json()).result].sort()).toEqual(["ok", "unchanged"]);
  expect(db.periods.filter((p) => p.open)).toHaveLength(1);
});

test("bad input is refused before the database: 400", async () => {
  for (const body of [{}, { ...msg("start", 1), journeyId: "not-a-uuid" }, { ...msg("away", 1) }, { ...msg("hidden", -1) }, { ...msg("hidden", 1), pageId: "short" }]) {
    expect((await send(body)).status).toBe(400);
  }
  const raw = await POST(new Request("http://x/api/pwa-presence", { method: "POST", headers: { authorization: "Bearer t" }, body: "{not json" }));
  expect(raw.status).toBe(400);
  expect(rpcCalls).toHaveLength(0);
});

test("database error or an unknown answer: 500, logged; the page's silence then follows the 30 s rule", async () => {
  rpcError = { message: "connection lost" };
  expect((await send(msg("hidden", 1))).status).toBe(500);
  expect(console.error).toHaveBeenCalledWith("[pwa-presence] failed", expect.objectContaining({ kind: "hidden" }));
});

test("page reports something wrong: passed to the database as p_page_wrong", async () => {
  await send({ ...msg("hidden", 1), pageWrong: true });
  expect(rpcCalls[0][1]).toEqual({ p_journey_id: J, p_user_id: "owner", p_kind: "hidden", p_page_id: "page-aaaa-1", p_counter: 1, p_page_wrong: true });
});
