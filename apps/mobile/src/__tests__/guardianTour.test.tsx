// Guardian intro (founder 2026-11-21 "Both", "Replace it", "First open, replay
// button"): its own steps and seen key, auto-start once on the guardian side,
// replay from Help, never on the user side, never over a safety action.
// Node built-ins via require (the RN tsconfig has no node types), as tourOverlayPlacement does.
const { readFileSync } = require("fs");
const path = require("path");
declare const __dirname: string;
import { useEffect, useRef } from "react";
import { Pressable } from "react-native";
import { render, fireEvent, act } from "@testing-library/react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { TourProvider, useTour } from "../components/tour/TourProvider";
import { TOUR_STEPS, GUARDIAN_TOUR_STEPS, TOURS } from "../components/tour/steps";
import { canAutoStartGuardianTour, shouldDismissGuardianTour } from "../lib/guardianTour";
import en from "../i18n/en.json";
import hi from "../i18n/hi.json";
import kn from "../i18n/kn.json";

const mockNavigate = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn(), navigate: mockNavigate, replace: jest.fn() }) }));

const get = (o: unknown, k: string) => k.split(".").reduce((x: any, p) => x?.[p], o);

describe("steps", () => {
  test("the user tour is unchanged: 11 steps, same order, seen key vaira.tourSeen", () => {
    expect(TOUR_STEPS.map((s) => s.id)).toEqual(["ring", "quickActions", "journeyCard", "tourButton", "sos", "regionsMap", "regionCards", "route", "cityGps", "safeWord", "simulate"]);
    expect(TOURS.user.steps).toBe(TOUR_STEPS);
    expect(TOURS.user.seenKey).toBe("vaira.tourSeen");
  });
  test("the guardian intro has its own steps on guardian routes and a separate seen key", () => {
    expect(TOURS.guardian.steps).toBe(GUARDIAN_TOUR_STEPS);
    expect(TOURS.guardian.seenKey).toBe("vaira.guardianTourSeen");
    expect(TOURS.guardian.seenKey).not.toBe(TOURS.user.seenKey);
    expect(GUARDIAN_TOUR_STEPS.map((s) => s.id)).toEqual(["gTrustees", "gRequest", "gLive", "gSos", "gLoud", "gHelp"]);
    for (const s of GUARDIAN_TOUR_STEPS) expect(s.route.startsWith("/(guardian)/")).toBe(true);
    const userIds = new Set(TOUR_STEPS.map((s) => s.id));
    for (const s of GUARDIAN_TOUR_STEPS) expect(userIds.has(s.id)).toBe(false);
  });
  test("every guardian step has copy in en, hi and kn (no raw key), with no em dash", () => {
    for (const s of GUARDIAN_TOUR_STEPS)
      for (const k of [s.tagKey, s.titleKey, s.bodyKey])
        for (const lang of [en, hi, kn]) {
          expect(get(lang, k)).toEqual(expect.any(String));
          expect(get(lang, k)).not.toMatch(/—/);
        }
  });
  test("every guardian step target is registered by a <TourTarget> on a guardian screen", () => {
    const root = path.join(__dirname, "../..");
    const src = ["app/(guardian)/trustees.tsx", "app/(guardian)/profile.tsx", "src/components/FooterNav.tsx"].map((f) => readFileSync(path.join(root, f), "utf8")).join("\n");
    for (const s of GUARDIAN_TOUR_STEPS) {
      if (s.targetId === "none") continue;
      expect(src).toMatch(new RegExp(`<TourTarget[^>]*\\sid="${s.targetId}"`));
    }
  });
  test("the old 'You're a guardian' explainer is gone (replaced by the intro)", () => {
    const trustees = readFileSync(path.join(__dirname, "../../app/(guardian)/trustees.tsx"), "utf8");
    expect(trustees).not.toMatch(/explainerSeen|trustees-explainer/);
    expect(get(en, "guardian.trustees.explainerTitle")).toBeUndefined();
  });
});

describe("auto-start rule", () => {
  const base = { seen: false, requestOpen: false, pathname: "/trustees", trusteeStates: [] as (string | null)[] };
  test("first open on trustees with nothing urgent → start", () => {
    expect(canAutoStartGuardianTour(base)).toBe(true);
    expect(canAutoStartGuardianTour({ ...base, trusteeStates: [null, "IDLE", "SAFE", "ARMED", "RESOLVED"] })).toBe(true);
  });
  test("already seen → no start", () => {
    expect(canAutoStartGuardianTour({ ...base, seen: true })).toBe(false);
  });
  test("request sheet open → no start", () => {
    expect(canAutoStartGuardianTour({ ...base, requestOpen: true })).toBe(false);
  });
  test("not on trustees (a push opened monitor / sos / confirm-safe, or user side) → no start", () => {
    for (const p of ["/monitor/j1", "/sos", "/confirm-safe", "/profile", "/home"]) expect(canAutoStartGuardianTour({ ...base, pathname: p })).toBe(false);
  });
  test.each(["AMBER", "LATE_CHECK", "EMERGENCY", "CRITICAL", "CANCEL_HOLD", "RESOLVED_MONITORING", "SOMETHING_NEW"])("a trustee in %s → no start", (st) => {
    expect(canAutoStartGuardianTour({ ...base, trusteeStates: ["SAFE", st] })).toBe(false);
  });
  test("dismiss rule: leaving the intro screens or the sheet opening hides it", () => {
    expect(shouldDismissGuardianTour({ pathname: "/trustees", requestOpen: false })).toBe(false);
    expect(shouldDismissGuardianTour({ pathname: "/profile", requestOpen: false })).toBe(false);
    expect(shouldDismissGuardianTour({ pathname: "/trustees", requestOpen: true })).toBe(true);
    for (const p of ["/monitor/j1", "/sos", "/confirm-safe"]) expect(shouldDismissGuardianTour({ pathname: p, requestOpen: false })).toBe(true);
  });
});

describe("provider", () => {
  // Every target resolves at once (keeps measure() synchronous).
  function Harness() {
    const t = useTour();
    const ref = useRef({ measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => cb(0, 0, 10, 10) });
    useEffect(() => {
      [...TOUR_STEPS, ...GUARDIAN_TOUR_STEPS].forEach((s) => t.registerTarget(s.targetId, ref as never));
    }, [t.registerTarget]);
    return (
      <>
        <Pressable testID="user" onPress={() => t.start()} />
        <Pressable testID="guardian" onPress={() => t.start("guardian")} />
        <Pressable testID="close" onPress={t.close} />
        <Pressable testID="dismiss" onPress={t.dismiss} />
        <Pressable testID={`state-${t.active ? "on" : "off"}-${t.kind}-${t.steps.length}`} />
      </>
    );
  }
  beforeEach(async () => {
    jest.clearAllMocks();
    await AsyncStorage.clear();
  });
  test("start('guardian') runs the guardian steps from trustees; close marks only the guardian key", async () => {
    const r = await render(<TourProvider><Harness /></TourProvider>);
    await act(async () => { fireEvent.press(r.getByTestId("guardian")); });
    expect(mockNavigate).toHaveBeenCalledWith("/(guardian)/trustees");
    r.getByTestId(`state-on-guardian-${GUARDIAN_TOUR_STEPS.length}`);
    await act(async () => { fireEvent.press(r.getByTestId("close")); });
    expect(await AsyncStorage.getItem("vaira.guardianTourSeen")).toBe("1");
    expect(await AsyncStorage.getItem("vaira.tourSeen")).toBeNull();
  });
  test("the user tour still starts with start() and marks only vaira.tourSeen", async () => {
    const r = await render(<TourProvider><Harness /></TourProvider>);
    await act(async () => { fireEvent.press(r.getByTestId("user")); });
    expect(mockNavigate).toHaveBeenCalledWith(TOUR_STEPS[0].route);
    r.getByTestId("state-on-user-11");
    await act(async () => { fireEvent.press(r.getByTestId("close")); });
    expect(await AsyncStorage.getItem("vaira.tourSeen")).toBe("1");
    expect(await AsyncStorage.getItem("vaira.guardianTourSeen")).toBeNull();
  });
  test("dismiss hides the intro without marking it seen (it can start again later)", async () => {
    const r = await render(<TourProvider><Harness /></TourProvider>);
    await act(async () => { fireEvent.press(r.getByTestId("guardian")); });
    await act(async () => { fireEvent.press(r.getByTestId("dismiss")); });
    r.getByTestId(`state-off-guardian-${GUARDIAN_TOUR_STEPS.length}`);
    expect(await AsyncStorage.getItem("vaira.guardianTourSeen")).toBeNull();
  });
});
