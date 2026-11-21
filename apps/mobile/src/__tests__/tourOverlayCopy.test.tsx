import { render } from "@testing-library/react-native";
import { ThemeProvider } from "../theme";
import { TourOverlay } from "../components/tour/TourOverlay";
import { TOUR_STEPS } from "../components/tour/steps";

// Overlay reads safe-area insets; stub them (no SafeAreaProvider in the test).
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  SafeAreaProvider: ({ children }: { children: React.ReactNode }) => children,
}));

// B1: return a sentinel per tour.ui key so the assertions prove the button
// labels are read from i18n, not hard-coded in the overlay.
jest.mock("../i18n", () => ({
  __esModule: true,
  default: {
    on: jest.fn(),
    off: jest.fn(),
    t: (k: string) =>
      (({ "tour.ui.next": "NEXT_I18N", "tour.ui.done": "DONE_I18N", "tour.ui.back": "BACK_I18N", "tour.ui.close": "CLOSE_I18N", "tour.ui.hint": "HINT_I18N" }) as Record<string, string>)[k] ?? k,
  },
}));

// Drive the overlay directly with a fixed tour state — avoids the router/measure
// machinery so the test stays a pure copy assertion.
const mockTour = { active: true, index: 0, rect: null as unknown, next: jest.fn(), prev: jest.fn(), close: jest.fn() };
jest.mock("../components/tour/TourProvider", () => ({ useTour: () => mockTour }));

test("Next label comes from i18n (B1)", async () => {
  mockTour.index = 0;
  const { getByText } = await render(<ThemeProvider initial="midnight"><TourOverlay /></ThemeProvider>);
  getByText("NEXT_I18N");
});

test("Done label comes from i18n on the last step (B1)", async () => {
  mockTour.index = TOUR_STEPS.length - 1; // last step, whatever the step count
  const { getByText } = await render(<ThemeProvider initial="midnight"><TourOverlay /></ThemeProvider>);
  getByText("DONE_I18N");
});

// Guardian intro safety (founder 2026-11-21 spec): its veil lets touches through
// so SOS and the trustee cards under it stay usable; the user tour veil is
// unchanged (no pointerEvents prop, blocks as before).
test("guardian intro veil passes touches through; the user tour veil does not", async () => {
  const { GUARDIAN_TOUR_STEPS } = require("../components/tour/steps");
  const veils = (r: any) => {
    const out: any[] = [];
    const walk = (n: any) => {
      if (!n || typeof n !== "object") return;
      if (Array.isArray(n)) return n.forEach(walk);
      const st = [n.props?.style].flat(Infinity).reduce((a: any, x: any) => ({ ...a, ...(x || {}) }), {});
      if (st.backgroundColor === "rgba(12,10,30,0.6)") out.push(n);
      walk(n.children);
    };
    walk(r.toJSON());
    return out;
  };
  Object.assign(mockTour, { index: 1, rect: null, kind: "guardian", steps: GUARDIAN_TOUR_STEPS });
  const g = await render(<ThemeProvider initial="midnight"><TourOverlay /></ThemeProvider>);
  expect(veils(g).length).toBeGreaterThan(0);
  for (const v of veils(g)) expect(v.props.pointerEvents).toBe("none");
  g.unmount();
  Object.assign(mockTour, { index: 1, rect: null, kind: "user", steps: undefined });
  const u = await render(<ThemeProvider initial="midnight"><TourOverlay /></ThemeProvider>);
  expect(veils(u).length).toBeGreaterThan(0);
  for (const v of veils(u)) expect(v.props.pointerEvents).toBeUndefined();
});
