// Task 51, spec section 8: the timer with PWA journeys (tests 1-4, 6, 12, 13, 18, 19, 21, 28, 29).
// The route runs as in production; the database, the alarm step and the senders are fakes.
jest.mock("@/lib/journeyState", () => ({ applyEvent: jest.fn().mockResolvedValue({ state: "CRITICAL", actions: [] }) }));
jest.mock("@/lib/monitoring", () => ({
  ALARM_EXPIRY_MS: 15 * 60_000,
  expireSilentAlarm: jest.fn().mockResolvedValue(true),
  maybeBatteryPush: jest.fn().mockResolvedValue(0),
}));
jest.mock("@/lib/cancelRetry", () => ({ cancelRetryTick: jest.fn(async () => { order.push("cancel"); return { resent: 0, cycled: 0 }; }) }));
jest.mock("@/lib/guardianEnd", () => ({ endRotationTick: jest.fn(async () => { order.push("endRotation"); return { alerted: 0 }; }) }));
jest.mock("@/lib/photoRetention", () => ({ photoRetentionTick: jest.fn(async () => { order.push("photos"); return { listed: 0, deleted: 0, failed: 0 }; }) }));
jest.mock("@/lib/events", () => ({ logEvent: jest.fn(async (e: any) => { events.push(e); }) }));
jest.mock("@/lib/alerts", () => ({ ...jest.requireActual("@/lib/alerts"), notifyGuardians: jest.fn(), notifyNearby: jest.fn(), sendPush: jest.fn().mockResolvedValue(true), sendEmail: jest.fn().mockResolvedValue(undefined) }));
jest.mock("@/lib/webPush", () => ({ notifyContactsWebPush: jest.fn().mockResolvedValue({ sent: [], failed: [] }) }));

const order: string[] = [];
const events: any[] = [];
let snapshot: any[] = [];
let pwaResult: any = { data: [] };
let pwaRpcCalls = 0;
const writes: { table: string; op: string; values?: any; filters: any[] }[] = [];

function builder(table: string) {
  const st: { table: string; op: string; values?: any; filters: any[] } = { table, op: "select", filters: [] };
  const result = () => {
    if (st.op !== "select") writes.push(st);
    if (st.op === "insert" && table === "pwa_hidden_periods") return { data: { id: 900 }, error: null };
    if (st.op === "update" && table === "pwa_hidden_periods" && st.filters.some((f) => f[0] === "eq" && /_tries$/.test(f[1]))) return { data: [{ id: 1 }], error: null };
    if (table === "monitoring_assignments") return { data: [], error: null };
    return { data: null, error: null };
  };
  const b: any = {
    select: () => b,
    update: (v: any) => { st.op = "update"; st.values = v; return b; },
    insert: (v: any) => { st.op = "insert"; st.values = v; return b; },
    eq: (c: string, v: any) => { st.filters.push(["eq", c, v]); return b; },
    is: (c: string, v: any) => { st.filters.push(["is", c, v]); return b; },
    in: (c: string, v: any) => { st.filters.push(["in", c, v]); return b; },
    maybeSingle: async () => result(),
    single: async () => result(),
    then: (res: any, rej: any) => Promise.resolve(result()).then(res, rej),
  };
  return b;
}
jest.mock("@/lib/supabaseAdmin", () => ({
  admin: () => ({
    rpc: async (fn: string) => {
      if (fn === "pwa_watch_rows") { pwaRpcCalls++; return typeof pwaResult === "function" ? pwaResult() : pwaResult; }
      order.push("snapshot");
      return { data: snapshot };
    },
    from: (t: string) => builder(t),
  }),
}));

import { GET } from "@/app/api/cron/deadman/route";
import { applyEvent } from "@/lib/journeyState";
import { expireSilentAlarm, maybeBatteryPush } from "@/lib/monitoring";
import { notifyGuardians } from "@/lib/alerts";
import { heartbeatVerdict } from "@vaira/core";
import { TWENTY_MIN_ALARM_BODY } from "@/lib/pwaWatch";

const S = 1000;
const MIN = 60 * S;
const NOW = Date.parse("2026-12-25T10:00:00Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const call = () => GET(new Request("http://x/api/cron/deadman", { headers: { authorization: "Bearer s" } }));
const mark = (journey_id: string, o: any = {}) => ({
  journey_id, journey_status: "monitoring", owner_name: "Asha Rao", marked_at: ago(60 * MIN), last_visible_at: null,
  monitoring_started_at: ago(30 * MIN), alarm_ended_at: null, cur_state: "SAFE", cur_state_at: ago(30 * MIN),
  period_id: null, hidden_at: null, calm: null, visible_at: null, closed_by: null,
  notice_claimed_at: null, notice_tries: 0, notice_sent_at: null, notice_reached: [], back_claimed_at: null, back_tries: 0, back_sent_at: null, back_reached: [], alarm_during: false,
  ...o,
});
const hiddenRow = (journey_id: string, hiddenAgo: number, o: any = {}) => mark(journey_id, { period_id: 7, hidden_at: ago(hiddenAgo), calm: true, ...o });
const snap = (journey_id: string, o: any = {}) => ({ journey_id, state: "SAFE", last_heartbeat_at: ago(10 * S), battery_low: false, battery: 0.8, last_frame_at: null, state_changed_at: ago(30 * MIN), ...o });
const calls = () => (applyEvent as jest.Mock).mock.calls.map((c) => [c[0], c[1].type, c[2]]);

beforeEach(() => {
  jest.spyOn(Date, "now").mockReturnValue(NOW);
  process.env.CRON_SECRET = "s";
  order.length = 0; events.length = 0; writes.length = 0; pwaRpcCalls = 0;
  pwaResult = { data: [] };
  jest.clearAllMocks();
  jest.spyOn(console, "log").mockImplementation(() => {});
  jest.spyOn(console, "warn").mockImplementation(() => {});
  jest.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { jest.restoreAllMocks(); delete process.env.CRON_SECRET; });

// ---- test 1: the app loop as it was on origin/main a21185f, copied, to compare calls ----
async function referenceTick(rows: any[], now: number, log: any[]) {
  const EXPIRE = new Set(["EMERGENCY", "CRITICAL"]);
  for (const r of rows) {
    if (!r.state) continue;
    const hbAt = r.last_heartbeat_at ? new Date(r.last_heartbeat_at).getTime() : null;
    if (r.last_frame_at !== undefined && r.state_changed_at !== undefined && EXPIRE.has(r.state)) {
      const frAt = r.last_frame_at ? new Date(r.last_frame_at).getTime() : null;
      const stAt = new Date(r.state_changed_at).getTime();
      const lastSignal = Math.max(hbAt ?? 0, frAt ?? 0, stAt);
      if (now - lastSignal >= 15 * 60_000) { log.push(["expireSilentAlarm", r.journey_id, lastSignal || null, now]); continue; }
    }
    if (r.battery != null) log.push(["maybeBatteryPush", r.journey_id, Math.round(r.battery * 100), r.state]);
    if (!r.last_heartbeat_at) continue;
    const v = heartbeatVerdict({ lastHeartbeatAt: hbAt!, now, state: r.state, batteryLow: r.battery_low });
    if (v === "CRITICAL") log.push(["applyEvent", r.journey_id, { type: "HEARTBEAT_GAP" }, "server_deadman"]);
    else if (v === "AMBER" && r.state === "SAFE") log.push(["applyEvent", r.journey_id, { type: "SENSOR_LOST", sensor: "gps", batteryLow: true }, "server_deadman"]);
  }
}

test("T1 app journeys in every state, fresh and silent, with and without low battery: same calls, same order, same values", async () => {
  const states = [null, "IDLE", "ARMED", "SAFE", "AMBER", "EMERGENCY", "CRITICAL", "CANCEL_HOLD", "LATE_CHECK", "RESOLVED_MONITORING", "RESOLVED"];
  const rows: any[] = [];
  let n = 0;
  for (const state of states)
    for (const silent of [5 * S, 45 * S, 20 * MIN, null])
      for (const low of [false, true])
        rows.push({ journey_id: `a${n++}`, state, last_heartbeat_at: silent == null ? null : ago(silent), battery_low: low, battery: low ? 0.08 : (n % 3 ? 0.5 : null), last_frame_at: null, state_changed_at: ago(25 * MIN) });
  rows.push({ journey_id: "old-snapshot", state: "CRITICAL", last_heartbeat_at: ago(20 * MIN), battery_low: false, battery: 0.5 }); // 0024 columns absent
  snapshot = rows;
  const expected: any[] = [];
  await referenceTick(rows, NOW, expected);
  const got: any[] = [];
  (applyEvent as jest.Mock).mockImplementation(async (...a: any[]) => { got.push(["applyEvent", ...a]); return {}; });
  (expireSilentAlarm as jest.Mock).mockImplementation(async (...a: any[]) => { got.push(["expireSilentAlarm", ...a]); return true; });
  (maybeBatteryPush as jest.Mock).mockImplementation(async (...a: any[]) => { got.push(["maybeBatteryPush", ...a]); return 0; });
  const res = await call();
  expect(got).toEqual(expected);
  expect(expected.length).toBeGreaterThan(40);
  // expireSilentAlarm gets exactly today's three values (no fourth or fifth argument).
  for (const c of (expireSilentAlarm as jest.Mock).mock.calls) expect(c).toHaveLength(3);
  expect(order).toEqual(["snapshot", "cancel", "endRotation", "photos"]);
  const body = await res.json();
  expect(body).toMatchObject({ checked: rows.length, cancel: expect.anything(), endRotation: expect.anything(), photos: expect.anything() });
  expect(body.pwa).toMatchObject({ read: "ok", marked: 0 });
});

test("T2 mixed tick: an app and a PWA journey both silent 45 s, the PWA one hidden: app alarms, PWA does not", async () => {
  snapshot = [snap("app1", { last_heartbeat_at: ago(45 * S) }), snap("pwa1", { last_heartbeat_at: ago(45 * S) })];
  pwaResult = { data: [hiddenRow("pwa1", 50 * S)] };
  await call();
  expect(calls()).toEqual([["app1", "HEARTBEAT_GAP", "server_deadman"]]);
});

test("T3 mark tables missing: every journey follows today's rule", async () => {
  snapshot = [snap("j1", { last_heartbeat_at: ago(45 * S) }), snap("j2", { state: "LATE_CHECK", last_heartbeat_at: ago(45 * S) })];
  pwaResult = { data: null, error: { code: "PGRST202", message: "Could not find the function public.pwa_watch_rows without parameters" } };
  const res = await call();
  expect(calls()).toEqual([["j1", "HEARTBEAT_GAP", "server_deadman"]]); // LATE_CHECK: no limit today
  expect(pwaRpcCalls).toBe(1); // no retry for a missing function
  expect((await res.json()).pwa.read).toBe("missing");
});

test("T4 read of the marks fails (error twice): today's rule for all, nothing archived in that tick", async () => {
  snapshot = [
    snap("pwa-hidden", { last_heartbeat_at: ago(45 * S) }),
    snap("app-crit", { state: "CRITICAL", last_heartbeat_at: ago(20 * MIN), state_changed_at: ago(25 * MIN), last_frame_at: null }),
  ];
  pwaResult = { data: null, error: { code: "", message: "TypeError: fetch failed" } };
  const res = await call();
  expect(pwaRpcCalls).toBe(2); // one retry
  expect(calls()).toEqual([["pwa-hidden", "HEARTBEAT_GAP", "server_deadman"]]); // alarms by today's rule
  expect(expireSilentAlarm).not.toHaveBeenCalled(); // nothing archived
  expect((await res.json()).pwa.read).toBe("failed");
  // The next tick that reads fine archives the app alarm as today.
  pwaResult = { data: [] };
  await call();
  expect(expireSilentAlarm).toHaveBeenCalledWith("app-crit", expect.any(Number), NOW);
});

test("T6 low battery on a PWA journey: hidden 20 min and silent 31 s without a message both give the full alarm", async () => {
  snapshot = [snap("p1", { battery_low: true, battery: 0.05, last_heartbeat_at: ago(21 * MIN) }), snap("p2", { battery_low: true, battery: 0.05, last_heartbeat_at: ago(31 * S) })];
  pwaResult = { data: [hiddenRow("p1", 20 * MIN), mark("p2")] };
  await call();
  expect(calls()).toEqual([["p1", "HEARTBEAT_GAP", "server_deadman"], ["p2", "HEARTBEAT_GAP", "server_deadman"]]);
  expect(maybeBatteryPush).toHaveBeenCalledWith("p1", 5, "SAFE"); // battery notice as today
});

test("T12 + T13 heartbeat 3 s after hidden keeps the period; one 11 s after closes it and the 30 s rule is back", async () => {
  snapshot = [snap("p1", { last_heartbeat_at: ago(5 * MIN - 3 * S) })];
  pwaResult = { data: [hiddenRow("p1", 5 * MIN)] };
  await call();
  expect(calls()).toEqual([]);
  expect(writes.some((w) => w.op === "update" && w.values?.closed_by === "heartbeat")).toBe(false);
  // Heartbeat 11 s after hidden, now 45 s after that heartbeat: back, then silent 45 s -> 30 s rule.
  writes.length = 0;
  snapshot = [snap("p1", { last_heartbeat_at: ago(45 * S) })];
  pwaResult = { data: [hiddenRow("p1", 45 * S + 11 * S)] };
  await call();
  const close = writes.find((w) => w.op === "update" && w.values?.closed_by === "heartbeat");
  expect(close?.values.visible_at).toBe(ago(45 * S));
  expect(close?.filters).toContainEqual(["is", "visible_at", null]);
  expect(calls()).toEqual([["p1", "HEARTBEAT_GAP", "server_deadman"]]);
});

test("20 min alarm carries the 20 min text; the 30 s alarm keeps today's sender", async () => {
  snapshot = [snap("p1", { last_heartbeat_at: ago(20 * MIN) })];
  pwaResult = { data: [hiddenRow("p1", 20 * MIN)] };
  await call();
  const [, , , deps] = (applyEvent as jest.Mock).mock.calls[0];
  await deps.notifyGuardians("p1", "CRITICAL", "Urgent: she needs help", "No response from her. Location and feed are live. Please act now.");
  expect(notifyGuardians).toHaveBeenCalledWith("p1", "CRITICAL", "Urgent: she needs help", TWENTY_MIN_ALARM_BODY);
  expect(events).toContainEqual(expect.objectContaining({ journeyId: "p1", type: "pwa_alarm", payload: expect.objectContaining({ rule: "20min_hidden" }) }));
  (applyEvent as jest.Mock).mockClear();
  snapshot = [snap("p2", { last_heartbeat_at: ago(31 * S) })];
  pwaResult = { data: [mark("p2")] };
  await call();
  expect((applyEvent as jest.Mock).mock.calls[0]).toEqual(["p2", { type: "HEARTBEAT_GAP" }, "server_deadman", undefined]);
});

test("T18 a PWA alarm silent 16 min and 24 h is never archived: the 'alarm stays on' mode", async () => {
  for (const silent of [16 * MIN, 24 * 60 * MIN]) {
    (expireSilentAlarm as jest.Mock).mockClear();
    snapshot = [snap("p1", { state: "CRITICAL", last_heartbeat_at: ago(silent), state_changed_at: ago(silent), last_frame_at: null })];
    pwaResult = { data: [hiddenRow("p1", silent + 20 * MIN, { cur_state: "CRITICAL" })] };
    const res = await call();
    expect(expireSilentAlarm).toHaveBeenCalledWith("p1", NOW - silent, NOW, undefined, { neverArchive: true });
    expect((await res.json()).expired).toBe(0);
  }
  expect(calls()).toEqual([]);
});

test("T21 one PWA journey fails: the other two and the rest of the tick run", async () => {
  snapshot = [snap("p1", { last_heartbeat_at: ago(45 * S) }), snap("p2", { last_heartbeat_at: ago(45 * S) }), snap("p3", { last_heartbeat_at: ago(45 * S) })];
  pwaResult = { data: [mark("p1"), mark("p2"), mark("p3")] };
  (applyEvent as jest.Mock).mockImplementation(async (j: string) => { if (j === "p2") throw new Error("boom"); return {}; });
  const res = await call();
  expect(calls().map((c) => c[0])).toEqual(["p1", "p2", "p3"]);
  expect(order).toEqual(["snapshot", "cancel", "endRotation", "photos"]);
  expect(res.status).toBe(200);
  expect((await res.json()).pwa.escalated).toBe(2);
});

test("T28 nobody was asked: log line at 5 min; full alarm at 20 min goes the normal way (every contact)", async () => {
  snapshot = [snap("p1", { last_heartbeat_at: ago(5 * MIN) })];
  pwaResult = { data: [hiddenRow("p1", 5 * MIN)] };
  await call();
  expect(console.warn).toHaveBeenCalledWith("[deadman:pwa] pwa_notice_nobody_asked", { journeyId: "p1" });
  expect(events).toContainEqual(expect.objectContaining({ type: "pwa_notice_nobody_asked" }));
  const sent = writes.find((w) => w.op === "update" && w.values?.notice_sent_at);
  expect(sent?.values.notice_reached).toEqual([]);
  snapshot = [snap("p1", { last_heartbeat_at: ago(20 * MIN) })];
  pwaResult = { data: [hiddenRow("p1", 20 * MIN, { notice_sent_at: ago(15 * MIN), notice_tries: 1 })] };
  await call();
  expect(calls()).toEqual([["p1", "HEARTBEAT_GAP", "server_deadman"]]); // CRITICAL fan-out = every contact (journeyState COPY)
});

test("T29 alarm ended while hidden: the old period closes as 'alarm_end' and a calm one starts at the end", async () => {
  snapshot = [snap("p1", { state: "RESOLVED_MONITORING", last_heartbeat_at: ago(40 * MIN) })];
  pwaResult = { data: [hiddenRow("p1", 40 * MIN, { calm: false, cur_state: "RESOLVED_MONITORING", alarm_ended_at: ago(2 * MIN) })] };
  await call();
  expect(writes.find((w) => w.values?.closed_by === "alarm_end")?.values.visible_at).toBe(ago(2 * MIN));
  expect(writes.find((w) => w.op === "insert")?.values).toEqual({ journey_id: "p1", hidden_at: ago(2 * MIN), calm: true });
  expect(calls()).toEqual([]); // no alarm seconds after "Safe"
});

test("degraded case: rows of an unexpected shape are not marks (today's rule)", async () => {
  snapshot = [snap("j1", { last_heartbeat_at: ago(45 * S) })];
  pwaResult = { data: [{ journey_id: "j1" }] };
  await call();
  expect(calls()).toEqual([["j1", "HEARTBEAT_GAP", "server_deadman"]]);
});
