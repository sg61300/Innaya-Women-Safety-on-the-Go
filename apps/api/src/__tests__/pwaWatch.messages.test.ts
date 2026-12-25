// Task 51, spec section 8: quiet notice and "she is back" (tests 15, 16, 17, 20, 26, 30),
// and the PWA mode of expireSilentAlarm (tests 18, 19 at function level).
jest.mock("@/lib/cancelRetry", () => ({ cancelPhoneStopped: jest.fn().mockResolvedValue(undefined) }));
jest.mock("@/lib/webPush", () => ({ notifyContactsWebPush: jest.fn().mockResolvedValue({ sent: [] }) }));
jest.mock("@/lib/alerts", () => ({ ...jest.requireActual("@/lib/alerts"), sendPush: jest.fn(), sendEmail: jest.fn().mockResolvedValue(undefined) }));
process.env.GUARDIAN_LINK_SECRET = "test-secret";

import { backJobs, pwaMessagesTick, groupPwaRows, quietNoticeText, backText, TWENTY_MIN_ALARM_BODY, type PwaDeps, type PwaMessageJob, type PwaPeriod } from "@/lib/pwaWatch";
import { expireSilentAlarm } from "@/lib/monitoring";
import { cancelPhoneStopped } from "@/lib/cancelRetry";
import { guardianView } from "@/lib/liveGate";

const S = 1000;
const MIN = 60 * S;
const NOW = Date.parse("2026-12-25T04:30:00Z"); // 10:00 India time

// A small database: periods by id with conditional updates, plus guardian rows.
function makeDb(o: { assignments: any[]; contacts: any[]; profiles: any[]; period: any }) {
  const alerts: any[] = [];
  const updates: any[] = [];
  const db: any = {
    alerts, updates, period: o.period,
    from(table: string) {
      const st: any = { table, op: "select", filters: [] as any[] };
      const run = () => {
        if (table === "monitoring_assignments") return { data: o.assignments, error: null };
        if (table === "contacts") { const ids = st.filters.find((f: any) => f[0] === "in")?.[2] ?? []; return { data: o.contacts.filter((c) => ids.includes(c.id)), error: null }; }
        if (table === "profiles") return { data: o.profiles, error: null };
        if (table === "alerts") { alerts.push(...st.values); return { data: null, error: null }; }
        if (table === "pwa_hidden_periods" && st.op === "update") {
          updates.push(st.values);
          const ok = st.filters.every((f: any) => (f[0] === "eq" ? (f[1] === "id" ? String(db.period.id) === String(f[2]) : db.period[f[1]] === f[2]) : f[0] === "is" ? (db.period[f[1]] ?? null) === f[2] : true));
          if (!ok) return { data: [], error: null };
          Object.assign(db.period, st.values);
          return { data: [{ id: db.period.id }], error: null };
        }
        return { data: null, error: null };
      };
      const b: any = {
        select: () => b, update: (v: any) => { st.op = "update"; st.values = v; return b; }, insert: (v: any) => { st.op = "insert"; st.values = v; return b; },
        eq: (c: string, v: any) => { st.filters.push(["eq", c, v]); return b; }, is: (c: string, v: any) => { st.filters.push(["is", c, v]); return b; },
        in: (c: string, v: any) => { st.filters.push(["in", c, v]); return b; },
        then: (res: any, rej: any) => Promise.resolve(run()).then(res, rej),
      };
      return b;
    },
  };
  return db;
}

const guardians = () => ({
  assignments: [
    { contact_id: "c1", response: "accept" }, // app, accepted
    { contact_id: "c2", response: "decline" }, // app, declined
    { contact_id: "c3", response: null }, // email only, no answer
    { contact_id: "c4", response: null }, // browser only
    { contact_id: "c5", response: null }, // no channel at all
  ],
  contacts: [
    { id: "c1", email: null, linked_user_id: "u1" },
    { id: "c2", email: null, linked_user_id: "u2" },
    { id: "c3", email: "mail-c3", linked_user_id: null },
    { id: "c4", email: null, linked_user_id: null },
    { id: "c5", email: null, linked_user_id: null },
    { id: "c6", email: "mail-c6", linked_user_id: "u6" }, // her contact, never asked for this journey
  ],
  profiles: [{ id: "u1", expo_push_token: "T1" }, { id: "u2", expo_push_token: "T2" }, { id: "u6", expo_push_token: "T6" }],
});

const period = (o: Partial<PwaPeriod> = {}): PwaPeriod => ({
  id: "7", hiddenAt: NOW - 5 * MIN, calm: true, visibleAt: null, closedBy: null, noticeClaimedAt: null, noticeTries: 0, noticeSentAt: null, noticeReached: [],
  backClaimedAt: null, backTries: 0, backSentAt: null, backReached: [], alarmDuring: false, ...o,
});
const dbPeriod = (p: PwaPeriod) => ({ id: p.id, notice_tries: p.noticeTries, notice_sent_at: null, back_tries: p.backTries, back_sent_at: null });

function deps(db: any, over: Partial<PwaDeps> = {}): PwaDeps & { sendPush: jest.Mock; sendEmail: jest.Mock; notifyContactsWebPush: jest.Mock; logEvent: jest.Mock } {
  return {
    db, applyEvent: jest.fn(), expireSilentAlarm: jest.fn(), maybeBatteryPush: jest.fn(),
    sendPush: jest.fn().mockResolvedValue(true), sendEmail: jest.fn().mockResolvedValue(undefined),
    notifyContactsWebPush: jest.fn(async (_j: string, ids: string[]) => ({ sent: ids.filter((i) => i === "c4"), failed: [] })),
    logEvent: jest.fn().mockResolvedValue(undefined), twentyDeps: () => undefined, appBaseUrl: () => "https://app.test",
    ...over,
  } as any;
}
const notice = (p: PwaPeriod, name = "Asha"): PwaMessageJob => ({ kind: "notice", journeyId: "j1", name, state: "SAFE", period: p, at: p.hiddenAt });

beforeEach(() => {
  jest.spyOn(console, "warn").mockImplementation(() => {});
  jest.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

test("T20 recipients: every guardian asked, by each channel they have; not the contact who was not asked; a log line for no channel", async () => {
  const p = period();
  const db = makeDb({ ...guardians(), period: dbPeriod(p) });
  const d = deps(db);
  await pwaMessagesTick([notice(p)], [], NOW, d);
  const { title, body } = quietNoticeText("Asha", p.hiddenAt);
  // App: the accepted guardian's tap opens the monitor screen (journeyId + state); the declined one's only opens the app.
  expect(d.sendPush).toHaveBeenCalledWith(["T1"], title, body, { journeyId: "j1", state: "SAFE", kind: "pwa_page_quiet" });
  expect(d.sendPush).toHaveBeenCalledWith(["T2"], title, body, { kind: "pwa_page_quiet" });
  expect(d.sendPush).toHaveBeenCalledTimes(2);
  // Email with her own status link; browser push for all asked (webPush itself skips app holders).
  expect(d.sendEmail).toHaveBeenCalledTimes(1);
  expect(d.sendEmail.mock.calls[0][0]).toEqual(["mail-c3"]);
  expect(d.sendEmail.mock.calls[0][2]).toContain("https://app.test/g/");
  expect(d.notifyContactsWebPush).toHaveBeenCalledWith("j1", ["c1", "c2", "c3", "c4", "c5"], title, body);
  expect(console.warn).toHaveBeenCalledWith("[deadman:pwa] pwa_notice_unreachable", { journeyId: "j1", contactId: "c5", kind: "notice" });
  const recipients = db.alerts.map((a: any) => a.recipient);
  expect(recipients).not.toContain("c6");
  expect(new Set(recipients)).toEqual(new Set(["c1", "c2", "c3", "c4"]));
  expect(db.period.notice_sent_at).toBe(new Date(NOW).toISOString());
  expect(db.period.notice_reached).toEqual(["c1", "c2", "c3", "c4"]);
});

test("T15 notice once: two ticks at the same moment, then ten more: one notice", async () => {
  const p = period();
  const db = makeDb({ ...guardians(), period: dbPeriod(p) });
  const d = deps(db);
  // Both ticks read the same unclaimed row; only one wins the conditional claim.
  await Promise.all([pwaMessagesTick([notice(p)], [], NOW, d), pwaMessagesTick([notice(p)], [], NOW, d)]);
  for (let i = 1; i <= 10; i++) {
    const rows = groupPwaRows([{ journey_id: "j1", journey_status: "monitoring", marked_at: "x", period_id: 7, hidden_at: new Date(p.hiddenAt).toISOString(), calm: true, notice_sent_at: db.period.notice_sent_at, notice_tries: db.period.notice_tries }]);
    const again = rows.get("j1")!.open!;
    // The timer only queues a notice that is still claimable; and a stale job cannot claim either.
    await pwaMessagesTick([notice(again)], [], NOW + i * 30 * S, d);
    await pwaMessagesTick([notice(p)], [], NOW + i * 30 * S, d);
  }
  expect(d.sendPush.mock.calls.filter((c: any[]) => c[0][0] === "T1")).toHaveLength(1);
  expect(d.sendEmail).toHaveBeenCalledTimes(1);
});

test("T16 one of three fails, run cut off: next try after 2 min, only to the missed one, at most 3 tries", async () => {
  const g = guardians();
  g.assignments = g.assignments.slice(0, 3);
  const p = period();
  const db = makeDb({ ...g, period: dbPeriod(p) });
  const d = deps(db, { sendEmail: jest.fn().mockRejectedValue(new Error("smtp down")) as any });
  await pwaMessagesTick([notice(p)], [], NOW, d);
  expect(db.period.notice_sent_at).toBeNull();
  expect(db.period.notice_reached).toEqual(["c1", "c2"]);
  expect(db.period.notice_tries).toBe(1);
  // The timer would not queue it before 2 min (claimable check); after 2 min: only c3.
  const next = (tries: number, at: number) => groupPwaRows([{ journey_id: "j1", journey_status: "monitoring", marked_at: "x", period_id: 7, hidden_at: new Date(p.hiddenAt).toISOString(), calm: true, notice_tries: tries, notice_claimed_at: new Date(at).toISOString(), notice_reached: db.period.notice_reached }]).get("j1")!.open!;
  d.sendPush.mockClear();
  await pwaMessagesTick([notice(next(1, NOW))], [], NOW + 2 * MIN, d);
  expect(d.sendPush).not.toHaveBeenCalled(); // c1, c2 not again
  expect(d.sendEmail).toHaveBeenCalledTimes(2);
  expect(d.notifyContactsWebPush).toHaveBeenLastCalledWith("j1", ["c3"], expect.any(String), expect.any(String));
  await pwaMessagesTick([notice(next(2, NOW + 2 * MIN))], [], NOW + 4 * MIN, d);
  expect(db.period.notice_tries).toBe(3);
  await pwaMessagesTick([notice(next(3, NOW + 4 * MIN))], [], NOW + 6 * MIN, d);
  expect(d.sendEmail).toHaveBeenCalledTimes(3); // no 4th try
  expect(d.logEvent).toHaveBeenCalledWith(expect.objectContaining({ type: "alert_failed", payload: { fanout: "pwa_notice", notTold: ["c3"] } }));
});

test("T17 she is back: after a sent notice one message; without a notice none; during an alarm none; journey already ended one", () => {
  const base = { journeyId: "j1", status: "monitoring", name: "Asha", lastVisibleAt: null, monitoringStartedAt: null, alarmEndedAt: null, curState: "SAFE", curStateAt: NOW - 1 * MIN, open: null };
  const sent = { noticeSentAt: NOW - 3 * MIN, noticeReached: ["c1", "c3"] };
  const back = period({ ...sent, visibleAt: NOW - 1 * MIN, closedBy: "visible" });
  expect(backJobs({ ...base, closed: [back] }, NOW).jobs).toHaveLength(1);
  expect(backJobs({ ...base, closed: [period({ visibleAt: NOW - 1 * MIN, closedBy: "visible" })] }, NOW).jobs).toHaveLength(0);
  const during = backJobs({ ...base, curState: "CRITICAL", closed: [back] }, NOW);
  expect(during.jobs).toHaveLength(0);
  expect(during.notNeeded).toHaveLength(1);
  expect(backJobs({ ...base, closed: [{ ...back, alarmDuring: true }] }, NOW).jobs).toHaveLength(0);
  const ended = backJobs({ ...base, status: "done", curState: "RESOLVED", open: period(sent), closed: [] }, NOW);
  expect(ended.jobs).toHaveLength(1);
  expect(ended.jobs[0].at).toBe(NOW - 1 * MIN);
  expect(backJobs({ ...base, closed: [{ ...back, closedBy: "alarm_end" }] }, NOW).jobs).toHaveLength(0);
});

test("T17b 'she is back' goes to exactly those who were sent the notice", async () => {
  const p = period({ noticeSentAt: NOW - 3 * MIN, noticeReached: ["c1", "c3"], visibleAt: NOW - 1 * MIN, closedBy: "visible" });
  const db = makeDb({ ...guardians(), period: dbPeriod(p) });
  const d = deps(db);
  await pwaMessagesTick([{ kind: "back", journeyId: "j1", name: "Asha", state: "SAFE", period: p, at: NOW - 1 * MIN }], [], NOW, d);
  const { title, body } = backText("Asha", NOW - 1 * MIN);
  expect(d.sendPush).toHaveBeenCalledWith(["T1"], title, body, expect.objectContaining({ kind: "pwa_page_back" }));
  expect(d.sendPush).toHaveBeenCalledTimes(1); // c2 was not sent the notice
  expect(d.sendEmail.mock.calls.map((c: any[]) => c[0][0])).toEqual(["mail-c3"]);
  expect(db.period.back_sent_at).toBe(new Date(NOW).toISOString());
});

test("T26 the quiet notice opens no images: no state change, and the guardian page shows no image in a calm state", async () => {
  const p = period();
  const db = makeDb({ ...guardians(), period: dbPeriod(p) });
  const d = deps(db);
  await pwaMessagesTick([notice(p)], [], NOW, d);
  expect(d.applyEvent).not.toHaveBeenCalled();
  for (const s of ["SAFE", "AMBER", "LATE_CHECK", "RESOLVED_MONITORING"] as const) expect(guardianView(s, "monitoring").showFrames).toBe(false);
});

test("T30 texts: notice, back, 20 min alarm; India time; a name with special characters is safe in email", async () => {
  const hiddenAt = Date.parse("2026-12-25T04:30:00Z");
  expect(quietNoticeText("Asha", hiddenAt)).toEqual({
    title: "Asha's page has gone quiet",
    body: "Her INNAYA web page has not been on screen since 10:00. This can be a call or a locked phone. If she does not come back, a full alarm goes out at 10:20. You can call her now.",
  });
  expect(backText("Asha", Date.parse("2026-12-25T04:37:00Z"))).toEqual({ title: "Asha is back", body: "Her INNAYA web page is on screen again since 10:07." });
  expect(TWENTY_MIN_ALARM_BODY).toBe("No response from her for 20 minutes. You see her last known location. Please act now.");
  const p = period();
  const db = makeDb({ ...guardians(), period: dbPeriod(p) });
  const d = deps(db);
  await pwaMessagesTick([notice(p, `<b>"A&a'</b>`)], [], NOW, d);
  // The name is only in the title: the email subject and the push title are plain text; the
  // email HTML carries the escaped body and the link only.
  const [, subject, html] = d.sendEmail.mock.calls[0] as [string[], string, string];
  expect(subject).toBe(`<b>"A&a'</b>'s page has gone quiet`);
  expect(html).not.toContain("<b>");
  expect(html.startsWith("<p>Her INNAYA web page has not been on screen since")).toBe(true);
  // The 30 s alarm keeps today's text: journeyState COPY is not edited (guard: git diff of journeyState.ts is empty).
});

test("message budget: once the tick's time is used up, the rest waits for the next tick", async () => {
  const p = period();
  const db = makeDb({ ...guardians(), period: dbPeriod(p) });
  const d = deps(db);
  const r = await pwaMessagesTick([notice(p), notice({ ...p, id: "8" })], [], NOW, d, -1);
  expect(r).toEqual({ notices: 0, backs: 0, deferred: 2 });
  expect(d.sendPush).not.toHaveBeenCalled();
});

// ---- tests 18 and 19 at function level: expireSilentAlarm with { neverArchive: true } ----
function queueDb(queue: { data: any }[]) {
  let i = 0;
  const updates: any[] = [];
  const next = () => Promise.resolve(queue[i++] ?? { data: null });
  const b: any = { _updates: updates, from: () => b, select: () => b, update: (v: any) => { updates.push(v); return b; }, insert: () => b, eq: () => b, in: () => b, is: () => b, limit: () => b, order: () => b, single: () => next(), maybeSingle: () => next(), then: (res: any, rej: any) => next().then(res, rej) };
  return b;
}
const fanDeps = (db: any) => ({ db, sendPush: jest.fn().mockResolvedValue(undefined), logEvent: jest.fn().mockResolvedValue(undefined) });

test("T18 PWA alarm silent 16 min: guardians told once that the alarm stays on; the status is never set to expired", async () => {
  const db = queueDb([
    { data: { owner_id: "o1", profiles: { name: "Asha Rao" } } },
    { data: null }, // no cancel request
    { data: { expo_push_token: "OWNER" } },
    { data: [{ id: "c1", email: null, linked_user_id: "u1" }] },
    { data: [{ id: "u1", expo_push_token: "GUARD" }] },
    { data: [] }, // no earlier run
  ]);
  const d = fanDeps(db);
  expect(await expireSilentAlarm("j1", NOW - 16 * MIN, NOW, d, { neverArchive: true })).toBe(false);
  expect(db._updates).not.toContainEqual({ status: "expired" });
  expect(d.sendPush).toHaveBeenCalledTimes(1); // guardians only; no "Your alarm expired" to her
  expect(d.sendPush.mock.calls[0][2]).toContain("The alarm stays on");
  expect(d.logEvent).toHaveBeenCalledWith(expect.objectContaining({ type: "alarm_silent_all_told" }));
  // 24 h later, same silence, everyone told already: nothing more.
  const db2 = queueDb([
    { data: { owner_id: "o1", profiles: { name: "Asha Rao" } } }, { data: null }, { data: { expo_push_token: "OWNER" } },
    { data: [{ id: "c1", email: null, linked_user_id: "u1" }] }, { data: [{ id: "u1", expo_push_token: "GUARD" }] },
    { data: [{ payload: { reached: ["c1"], owner: false }, ts: new Date(NOW - 23 * 60 * MIN).toISOString() }] },
  ]);
  const d2 = fanDeps(db2);
  expect(await expireSilentAlarm("j1", NOW - 24 * 60 * MIN, NOW, d2, { neverArchive: true })).toBe(false);
  expect(d2.sendPush).not.toHaveBeenCalled();
  expect(db2._updates).not.toContainEqual({ status: "expired" });
});

test("T19 PWA alarm with an open cancel request: the cancel process goes on as today", async () => {
  const db = queueDb([{ data: { owner_id: "o1", profiles: { name: "Asha" } } }, { data: { id: "r1", resolved_at: null, verdict: null } }]);
  const d = fanDeps(db);
  expect(await expireSilentAlarm("j1", NOW - 16 * MIN, NOW, d, { neverArchive: true })).toBe(false);
  expect(cancelPhoneStopped).toHaveBeenCalledWith("j1", NOW);
  expect(d.sendPush).not.toHaveBeenCalled();
});
