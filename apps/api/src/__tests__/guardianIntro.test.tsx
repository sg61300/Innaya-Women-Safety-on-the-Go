// Founder 2026-11-21 "Both" + "First open, replay button": the guardian web page
// explains itself on the first visit per browser, can show it again, and during
// a live alarm or a vote / end-alarm card the explanation is a closed box below
// the status and those cards, never above them.
import React from "react";
import { signGuardianToken } from "@/lib/token";
import { introMode, IntroView, INTRO_LINES, INTRO_TITLE, INTRO_AGAIN, INTRO_SEEN_KEY } from "@/app/g/[token]/GuardianIntro";

const { renderToStaticMarkup }: { renderToStaticMarkup: (el: React.ReactElement) => string } = require("react-dom/server");

describe("introMode", () => {
  test.each([
    [{ urgent: false, seen: null }, "pending"],
    [{ urgent: false, seen: false }, "open"],
    [{ urgent: false, seen: true }, "link"],
    [{ urgent: true, seen: null }, "collapsed"],
    [{ urgent: true, seen: false }, "collapsed"],
    [{ urgent: true, seen: true }, "collapsed"],
  ])("%j -> %s", (input, mode) => {
    expect(introMode(input)).toBe(mode);
  });
  test("seen key is its own per-browser key", () => {
    expect(INTRO_SEEN_KEY).toBe("innaya.guardianIntroSeen");
  });
});

describe("IntroView", () => {
  const noop = () => {};
  const html = (mode: Parameters<typeof IntroView>[0]["mode"]) => renderToStaticMarkup(<IntroView mode={mode} onDone={noop} onAgain={noop} />);
  test("open: title, every line, and a Got it button", () => {
    const h = html("open");
    expect(h).toContain(INTRO_TITLE);
    for (const l of INTRO_LINES) expect(h).toContain(l.replace(/'/g, "&#x27;"));
    expect(h).toContain("Got it");
    expect(h).toContain('data-mode="open"');
  });
  test("link: only the show-again button", () => {
    const h = html("link");
    expect(h).toContain(INTRO_AGAIN);
    expect(h).not.toContain(INTRO_TITLE);
    expect(h).toContain("<button");
  });
  test("collapsed: a closed <details> (not open), lines inside", () => {
    const h = html("collapsed");
    expect(h).toMatch(/<details[^>]*data-mode="collapsed"/);
    expect(h).not.toMatch(/<details[^>]*\sopen/);
    expect(h).toContain(INTRO_AGAIN);
  });
  test("pending renders nothing (no server/client mismatch)", () => {
    expect(html("pending")).toBe("");
  });
  test("copy has no em dash and claims the 24 h link life", () => {
    expect([INTRO_TITLE, INTRO_AGAIN, ...INTRO_LINES].join(" ")).not.toMatch(/—/);
    expect(INTRO_LINES.join(" ")).toContain("24 hours");
  });
});

// ---- placement on the real page ----
jest.mock("@/app/g/[token]/GuardianStatus", () => ({
  GuardianStatus: () => React.createElement("div", { id: "status" }),
  LinkExpired: () => React.createElement("div", { id: "expired" }),
}));
jest.mock("@/app/g/[token]/GuardianIntro", () => ({
  ...jest.requireActual("@/app/g/[token]/GuardianIntro"),
  GuardianIntro: ({ urgent }: { urgent: boolean }) => React.createElement("div", { id: "intro", "data-urgent": String(urgent) }),
}));
let mockEnd: unknown = null;
jest.mock("@/lib/guardianEnd", () => ({ guardianEndCheck: async () => mockEnd }));

let tables: Record<string, unknown> = {};
const builder = (table: string) => {
  const b: any = {
    select: () => b, eq: () => b, is: () => b, order: () => b, limit: () => b,
    single: async () => ({ data: tables[table] ?? null }),
    maybeSingle: async () => ({ data: tables[table] ?? null }),
    then: (resolve: (v: unknown) => unknown) => resolve({ data: tables[table] ?? null }),
  };
  return b;
};
jest.mock("@/lib/supabaseAdmin", () => ({
  admin: () => ({ from: (t: string) => builder(t), storage: { from: () => ({ createSignedUrl: async () => ({ data: null }) }) } }),
}));

import GuardianPage from "@/app/g/[token]/page";

const render = async (token: string) =>
  renderToStaticMarkup(await GuardianPage({ params: Promise.resolve({ token }), searchParams: Promise.resolve({}) }));
const openReq = { id: "r1", journey_id: "j1", method: "word", media_path: null, asked_contact_ids: ["c1"], verdict: null, resolved_at: null, created_at: new Date().toISOString() };
const setState = (state: string) => { tables.journey_state = [{ state, changed_at: "t" }]; };

describe("page placement", () => {
  beforeEach(() => {
    process.env.GUARDIAN_LINK_SECRET = "secret";
    mockEnd = null;
    tables = {
      journeys: { from_label: "Home", to_label: "Office", owner_id: "o1", status: "active", alarm_mode: "loud", profiles: {} },
      journey_state: [{ state: "SAFE", changed_at: "t" }],
      locations: null, heartbeats: null, events: [], cancel_requests: null,
    };
  });
  const pos = (h: string, s: string) => h.indexOf(s);

  test("calm journey: the explanation (first-visit) sits above the status", async () => {
    const h = await render(signGuardianToken("j1", "c1"));
    expect(h).toContain('data-urgent="false"');
    expect(pos(h, 'id="intro"')).toBeLessThan(pos(h, 'id="status"'));
  });
  test.each(["EMERGENCY", "CRITICAL", "CANCEL_HOLD"])("live alarm (%s): collapsed and below the status", async (st) => {
    setState(st);
    const h = await render(signGuardianToken("j1", "c1"));
    expect(h).toContain('data-urgent="true"');
    expect(h.match(/id="intro"/g)).toHaveLength(1);
    expect(pos(h, 'id="intro"')).toBeGreaterThan(pos(h, 'id="status"'));
  });
  test("vote card present: collapsed and below the vote card and the status", async () => {
    tables.cancel_requests = openReq;
    const h = await render(signGuardianToken("j1", "c1"));
    const card = pos(h, "She is asking you to confirm she is safe");
    expect(card).toBeGreaterThan(-1);
    expect(h).toContain('data-urgent="true"');
    expect(pos(h, 'id="intro"')).toBeGreaterThan(card);
    expect(pos(h, 'id="intro"')).toBeGreaterThan(pos(h, 'id="status"'));
  });
  test("end-alarm card present: collapsed and below it", async () => {
    mockEnd = { ok: true };
    const h = await render(signGuardianToken("j1", "c1"));
    const end = pos(h, 'data-testid="guardian-end"');
    expect(end).toBeGreaterThan(-1);
    expect(h).toContain('data-urgent="true"');
    expect(pos(h, 'id="intro"')).toBeGreaterThan(end);
  });
  test("expired link: no explanation", async () => {
    const h = await render(signGuardianToken("j1", "c1") + "x");
    expect(h).not.toContain('id="intro"');
  });
});
