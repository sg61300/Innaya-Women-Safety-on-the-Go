// Task 51, spec section 8: the 5 and 20 minute rule as a pure decision (tests 5-14, 29).
// pwaDecide gets the clock and the rows; nothing is sent here.
import { pwaDecide, readPwa, groupPwaRows, PWA_ALARM_MS, PWA_NOTICE_MS, type PwaView } from "@/lib/pwaWatch";

const S = 1000;
const MIN = 60 * S;
const T0 = Date.parse("2026-12-25T10:00:00Z");
const view = (o: Partial<PwaView>): PwaView => ({
  state: "SAFE", lastHeartbeatAt: T0, lastVisibleAt: null, monitoringStartedAt: T0 - 10 * MIN, stateChangedAt: T0 - 10 * MIN, alarmEndedAt: null, open: null, ...o,
});
const hidden = (calm = true) => ({ open: { hiddenAt: T0, calm } });

test("T5 hidden, calm, by the clock: 4:59 nothing, 5:00 notice, 19:59 no alarm, 20:00 alarm", () => {
  const v = view(hidden());
  expect(pwaDecide(v, T0 + 4 * MIN + 59 * S)).toEqual({ alarm: null, noticeDue: false, base: T0 });
  expect(pwaDecide(v, T0 + 5 * MIN)).toEqual({ alarm: null, noticeDue: true, base: T0 });
  expect(pwaDecide(v, T0 + 19 * MIN + 59 * S)).toEqual({ alarm: null, noticeDue: true, base: T0 });
  expect(pwaDecide(v, T0 + 20 * MIN)).toEqual({ alarm: "twenty", noticeDue: false, base: T0 });
  expect(PWA_NOTICE_MS).toBe(5 * MIN);
  expect(PWA_ALARM_MS).toBe(20 * MIN);
});

test("T6 low battery holds nothing back: hidden 20 min and silent 31 s both alarm (the view has no battery input)", () => {
  expect(pwaDecide(view(hidden()), T0 + 20 * MIN).alarm).toBe("twenty");
  expect(pwaDecide(view({}), T0 + 31 * S).alarm).toBe("gap");
});

test("T7 no hidden message, SAFE: silent 30 s no alarm, 31 s alarm", () => {
  expect(pwaDecide(view({}), T0 + 30 * S).alarm).toBeNull();
  expect(pwaDecide(view({}), T0 + 31 * S).alarm).toBe("gap");
});

test("T8 already wrong when hidden: AMBER 30 s, LATE_CHECK 30 s, EMERGENCY 15 s, open challenge 30 s, page says wrong 30 s", () => {
  // The stored `calm` is false for all of these (the database decides it, see 0041 test).
  for (const [state, limit] of [["AMBER", 30], ["LATE_CHECK", 30], ["EMERGENCY", 15], ["SAFE", 30], ["SAFE", 30]] as const) {
    const v = view({ state, ...hidden(false) });
    expect([state, pwaDecide(v, T0 + limit * S).alarm]).toEqual([state, null]);
    expect([state, pwaDecide(v, T0 + (limit + 1) * S).alarm]).toEqual([state, "gap"]);
  }
});

test("T9 silence where the app has no limit: late check, after a cancelled alarm with a new sign of life, no sign of life since start", () => {
  expect(pwaDecide(view({ state: "LATE_CHECK" }), T0 + 31 * S).alarm).toBe("gap");
  // Alarm ended at T0 - 5 min, heartbeat at T0 after it, then silence.
  expect(pwaDecide(view({ state: "RESOLVED_MONITORING", alarmEndedAt: T0 - 5 * MIN }), T0 + 31 * S).alarm).toBe("gap");
  // Never a heartbeat: counted from the start of monitoring.
  const none = view({ lastHeartbeatAt: null, monitoringStartedAt: T0 });
  expect(pwaDecide(none, T0 + 30 * S).alarm).toBeNull();
  expect(pwaDecide(none, T0 + 31 * S).alarm).toBe("gap");
});

test("T10 change while hidden: AMBER, LATE_CHECK, EMERGENCY keep the 20 min alarm; SOS (CRITICAL) at once, no second; no notice in EMERGENCY", () => {
  for (const state of ["AMBER", "LATE_CHECK", "EMERGENCY"]) {
    const v = view({ state, ...hidden(true) });
    expect(pwaDecide(v, T0 + 6 * MIN).alarm).toBeNull();
    expect(pwaDecide(v, T0 + 19 * MIN + 59 * S).alarm).toBeNull();
    expect(pwaDecide(v, T0 + 20 * MIN).alarm).toBe("twenty");
  }
  expect(pwaDecide(view({ state: "AMBER", ...hidden() }), T0 + 6 * MIN).noticeDue).toBe(true);
  expect(pwaDecide(view({ state: "EMERGENCY", ...hidden() }), T0 + 6 * MIN).noticeDue).toBe(false);
  // CRITICAL is already the full alarm: nothing more at 20 min, no notice.
  expect(pwaDecide(view({ state: "CRITICAL", ...hidden() }), T0 + 20 * MIN)).toEqual({ alarm: null, noticeDue: false, base: null });
  expect(pwaDecide(view({ state: "CANCEL_HOLD", ...hidden() }), T0 + 6 * MIN)).toEqual({ alarm: null, noticeDue: false, base: null });
});

test("T11 hidden while the arrival question is open counts as calm: 5 and 20 min", () => {
  // The arrival question is SAFE with ending = true; the database stores calm = true (0041 test).
  const v = view(hidden(true));
  expect(pwaDecide(v, T0 + 5 * MIN).noticeDue).toBe(true);
  expect(pwaDecide(v, T0 + 20 * MIN).alarm).toBe("twenty");
});

test("T12 a heartbeat 3 s after hidden, then silence: no alarm after 30 s, notice at 5 min", () => {
  const v = view({ lastHeartbeatAt: T0 + 3 * S, ...hidden() });
  expect(pwaDecide(v, T0 + 3 * S + 31 * S).alarm).toBeNull();
  expect(pwaDecide(v, T0 + 5 * MIN).noticeDue).toBe(true);
});

test("T14 return with an old heartbeat: visible at 8 min, heartbeat 8 min old: no alarm on the next tick", () => {
  const v = view({ lastHeartbeatAt: T0, lastVisibleAt: T0 + 8 * MIN, open: null });
  expect(pwaDecide(v, T0 + 8 * MIN + 30 * S).alarm).toBeNull();
  expect(pwaDecide(v, T0 + 8 * MIN + 31 * S).alarm).toBe("gap");
});

test("T29 after an ended alarm: ended while hidden counts 5/20 from the end; ended while silent raises nothing; a new sign of life then 30 s", () => {
  const end = T0 + 25 * MIN;
  // R8: hidden at T0 (even not calm), alarm ended at T0+25: notice at end+5, alarm at end+20.
  const r8 = view({ state: "RESOLVED_MONITORING", alarmEndedAt: end, open: { hiddenAt: T0, calm: false } });
  expect(pwaDecide(r8, end + 1 * S)).toEqual({ alarm: null, noticeDue: false, base: end });
  expect(pwaDecide(r8, end + 5 * MIN).noticeDue).toBe(true);
  expect(pwaDecide(r8, end + 20 * MIN).alarm).toBe("twenty");
  // R9: silent since T0, no hidden message, alarm ended at T0+25: no new alarm, ever, from this silence.
  const r9 = view({ state: "RESOLVED_MONITORING", alarmEndedAt: end, lastHeartbeatAt: T0 });
  expect(pwaDecide(r9, end + 31 * S).alarm).toBeNull();
  expect(pwaDecide(r9, end + 24 * 60 * MIN).alarm).toBeNull();
  // Her next sign of life brings the 30 s rule back.
  const back = { ...r9, lastHeartbeatAt: end + 2 * MIN };
  expect(pwaDecide(back, end + 2 * MIN + 30 * S).alarm).toBeNull();
  expect(pwaDecide(back, end + 2 * MIN + 31 * S).alarm).toBe("gap");
});

test("not armed or started, or RESOLVED: nothing", () => {
  for (const state of [null, "IDLE", "ARMED", "RESOLVED"]) expect(pwaDecide(view({ state, lastHeartbeatAt: null }), T0 + 60 * MIN).alarm).toBeNull();
});

test("T4 (unit) readPwa: time-out and database error are retried once, then 'failed'; a missing function is 'missing'", async () => {
  let calls = 0;
  const hang = { rpc: () => { calls++; return new Promise(() => {}); } };
  expect(await readPwa(hang, 30)).toEqual({ kind: "failed", error: "timeout after 30 ms" });
  expect(calls).toBe(2);
  calls = 0;
  const err = { rpc: async () => { calls++; return { data: null, error: { code: "", message: "TypeError: fetch failed" } }; } };
  expect((await readPwa(err, 30)).kind).toBe("failed");
  expect(calls).toBe(2);
  const missing = { rpc: async () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function public.pwa_watch_rows" } }) };
  expect(await readPwa(missing, 30)).toEqual({ kind: "missing" });
});

test("rows without the mark time are never marks (louder, never quieter)", () => {
  const m = groupPwaRows([{ journey_id: "j1", state: "SAFE", last_heartbeat_at: null }, null, 3, { journey_id: "j2", marked_at: "2026-12-25T10:00:00Z", journey_status: "monitoring" }]);
  expect([...m.keys()]).toEqual(["j2"]);
});
