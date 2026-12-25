// ADR-043 item 5 (concern 1) — safe-word verifier hardening.
// With an active journey ONLY that journey's word verifies (per-journey cache or
// its server hash). The global history, the literal "safe" and any fixed
// internal token are rejected.
jest.useFakeTimers();
const mockPost = jest.fn().mockResolvedValue(undefined);
jest.mock("../../lib/api", () => ({ post: (...a: unknown[]) => mockPost(...a) }));
const mockLog = jest.fn().mockResolvedValue(undefined);
jest.mock("../../lib/events", () => ({ events: { log: (...a: unknown[]) => mockLog(...a), flush: jest.fn().mockResolvedValue(undefined) } }));
jest.mock("../location", () => ({ location: { start: jest.fn(), stop: jest.fn() } }));
jest.mock("../camera", () => ({ camera: { start: jest.fn(), stop: jest.fn() } }));
jest.mock("../siren", () => ({ siren: { speak: jest.fn(), start: jest.fn(), stop: jest.fn() } }));
jest.mock("../frameLoop", () => ({ frameLoop: { pause: jest.fn(), resume: jest.fn() } }));
jest.mock("../feeds", () => ({ feeds: { attach: jest.fn(), detach: jest.fn() } }));
jest.mock("expo-haptics", () => ({ impactAsync: jest.fn(), ImpactFeedbackStyle: { Medium: 1 } }));

const mockGetHistory = jest.fn<Promise<string[]>, [string]>().mockResolvedValue([]);
const mockGetJourneyWord = jest.fn<Promise<string | null>, [string]>().mockResolvedValue(null);
const mockVerifyJourney = jest.fn<Promise<boolean | null>, [string, unknown]>().mockResolvedValue(null);
jest.mock("../secureWords", () => ({
  secureWords: {
    get: (k: string) => mockGetHistory(k),
    getJourneySafeWord: (id: string) => mockGetJourneyWord(id),
    verifyJourneySafeWord: (input: string, j: unknown) => mockVerifyJourney(input, j),
  },
}));

import { createRunner } from "../protocolRunner";
import { useJourney } from "../../store/journey";

const openCheck = () =>
  useJourney.getState().set({
    challenge: { kind: "check", reason: "x", ending: false, deadline: Date.now() + 5000, speakerPrompt: true, typedOnly: false, secondary: false } as never,
  });

beforeEach(() => {
  jest.clearAllMocks();
  mockGetHistory.mockResolvedValue(["oldword"]); // j1's word lives in the global history
  mockGetJourneyWord.mockResolvedValue(null);
  mockVerifyJourney.mockResolvedValue(null);
  useJourney.getState().set({
    journey: { id: "j2", owner_id: "u1" },
    ctx: { state: "AMBER", ending: false, heightened: false, cameraPaused: false, challenge: null, alarmMode: "siren" as const } as never,
    challenge: null,
  });
});

test("old journey word is rejected while journey 2 is active (ONLINE: server says not-this-journey)", async () => {
  mockGetJourneyWord.mockResolvedValue(null); // no cache
  mockVerifyJourney.mockResolvedValue(false); // server: 'oldword' is not j2's hash
  const r = createRunner({ journeyId: "j2" });
  openCheck();
  expect(await r.resolveChallenge("oldword")).toBe(false);
  expect(mockVerifyJourney).toHaveBeenCalledWith("oldword", expect.objectContaining({ id: "j2" }));
});

test("old journey word is rejected while journey 2 is active (OFFLINE: cache only, no server)", async () => {
  mockGetJourneyWord.mockResolvedValue("bluebird"); // j2's cached word
  mockVerifyJourney.mockResolvedValue(null); // offline
  const r = createRunner({ journeyId: "j2" });
  openCheck();
  expect(await r.resolveChallenge("oldword")).toBe(false); // history word does NOT match the cache
  openCheck();
  expect(await r.resolveChallenge("bluebird")).toBe(true); // the real j2 word matches offline
});

test("both cache and server unavailable → false + logs safe_word_unverifiable", async () => {
  mockGetJourneyWord.mockResolvedValue(null);
  mockVerifyJourney.mockResolvedValue(null);
  const r = createRunner({ journeyId: "j2" });
  openCheck();
  expect(await r.resolveChallenge("anything")).toBe(false);
  expect(mockLog).toHaveBeenCalledWith("safe_word_unverifiable", { journeyId: "j2" }, expect.anything());
});

test('typed "safe" is rejected under an active journey', async () => {
  mockGetJourneyWord.mockResolvedValue("bluebird");
  mockVerifyJourney.mockResolvedValue(false);
  const r = createRunner({ journeyId: "j2" });
  openCheck();
  expect(await r.resolveChallenge("safe")).toBe(false);
  openCheck();
  expect(await r.resolveChallenge("SAFE")).toBe(false);
});

const TOKEN = "__ui_safe__";
const openEmergency = () =>
  useJourney.getState().set({
    challenge: null,
    ctx: { state: "EMERGENCY", ending: false, heightened: false, cameraPaused: false, challenge: null, alarmMode: "siren" as const } as never,
  });

test("fixed internal token is refused with an active journey: check, emergency word field, cancel/simulation verifier", async () => {
  mockGetJourneyWord.mockResolvedValue("bluebird");
  mockVerifyJourney.mockResolvedValue(false);
  const r = createRunner({ journeyId: "j2" });
  openCheck();
  expect(await r.resolveChallenge(TOKEN)).toBe(false); // "Are you safe?" check
  expect(useJourney.getState().challenge).not.toBeNull(); // check stays open
  openEmergency();
  expect(await r.resolveChallenge(TOKEN, false)).toBe(false); // emergency screen word field
  expect(await r.verifySafeWord(TOKEN)).toBe(false); // cancel flow + simulation exit
  expect(mockPost).not.toHaveBeenCalledWith("/api/journey-state", expect.objectContaining({ event: expect.objectContaining({ type: "CHALLENGE_PASSED" }) }));
  expect(await r.verifySafeWord("bluebird")).toBe(true); // the real word still verifies
});

test("fixed internal token is refused without an active journey: check, emergency word field, verifier", async () => {
  useJourney.getState().set({ journey: null });
  mockGetHistory.mockResolvedValue(["campfire"]);
  const r = createRunner({});
  openCheck();
  expect(await r.resolveChallenge(TOKEN)).toBe(false);
  expect(useJourney.getState().challenge).not.toBeNull();
  openEmergency();
  expect(await r.resolveChallenge(TOKEN, false)).toBe(false);
  expect(await r.verifySafeWord(TOKEN)).toBe(false);
  expect(mockPost).not.toHaveBeenCalledWith("/api/journey-state", expect.objectContaining({ event: expect.objectContaining({ type: "CHALLENGE_PASSED" }) }));
  expect(await r.verifySafeWord("campfire")).toBe(true);
});

test("no active journey: the global history verifies and literal safe is rejected", async () => {
  useJourney.getState().set({ journey: null });
  mockGetHistory.mockResolvedValue(["campfire"]);
  const r = createRunner({});
  openCheck();
  expect(await r.resolveChallenge("campfire")).toBe(true);
  openCheck();
  expect(await r.resolveChallenge("safe")).toBe(false);
});

// Guard: no fixed token may come back into app code. Scans every source file
// under apps/mobile/src and apps/mobile/app, skipping __tests__ folders (the
// tests above hold the literal to prove it is refused).
// eslint-disable-next-line @typescript-eslint/no-var-requires
const fs = require("fs");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const path = require("path");
declare const __dirname: string; // provided by jest's CommonJS runtime; no @types/node in this project

test("no app source file outside __tests__ contains the fixed token", () => {
  const mobileRoot = path.join(__dirname, "..", "..", "..");
  const scanned: string[] = [];
  const hits: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "__tests__" && entry.name !== "node_modules") walk(full);
      } else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) {
        scanned.push(full);
        if (fs.readFileSync(full, "utf8").includes(TOKEN)) hits.push(path.relative(mobileRoot, full));
      }
    }
  };
  walk(path.join(mobileRoot, "src"));
  walk(path.join(mobileRoot, "app"));
  expect(scanned.some((f) => f.endsWith(path.join("services", "protocolRunner.ts")))).toBe(true); // the verifier itself was scanned
  expect(scanned.some((f) => f.startsWith(path.join(mobileRoot, "app")))).toBe(true); // the app/ routes were scanned
  expect(hits).toEqual([]);
});
