// F10 ("Proxy Mixpanel only"): the client-side Mixpanel mirror has been removed.
// analytics.track is now a safe no-op kept only so its call site in events.ts keeps
// compiling. These tests pin that it (a) never touches the mixpanel-react-native
// SDK, (b) never reads EXPO_PUBLIC_MIXPANEL_TOKEN, and (c) never throws.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const fs = require("fs");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const path = require("path");
declare const __dirname: string; // provided by jest's CommonJS runtime; no @types/node in this project

function load(token?: string): { analytics: { track: (t: string, p: unknown, u: string | null) => void }; sdkCtor: jest.Mock } {
  jest.resetModules();
  if (token === undefined) delete process.env.EXPO_PUBLIC_MIXPANEL_TOKEN;
  else process.env.EXPO_PUBLIC_MIXPANEL_TOKEN = token;

  const sdkCtor = jest.fn();
  jest.doMock("mixpanel-react-native", () => ({
    Mixpanel: class {
      constructor(...a: unknown[]) {
        sdkCtor(...a);
      }
      init() {}
      track() {}
      identify() {}
    },
  }));

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { analytics } = require("../analytics");
  return { analytics, sdkCtor };
}

afterEach(() => {
  jest.resetModules();
  delete process.env.EXPO_PUBLIC_MIXPANEL_TOKEN;
});

test("track is a no-op and never constructs the Mixpanel SDK, even with a token set", () => {
  const { analytics, sdkCtor } = load("tok-should-be-ignored");
  for (const t of ["signup_completed", "journey_completed", "products_opened", "frame", "random_event"]) {
    expect(analytics.track(t, { a: 1 }, "user-1")).toBeUndefined();
  }
  analytics.track("golive_started", undefined, null);
  analytics.track("classes_opened", "not-an-object", "u");
  expect(sdkCtor).not.toHaveBeenCalled();
});

test("works with no token too (never throws)", () => {
  const { analytics, sdkCtor } = load(undefined);
  expect(() => analytics.track("tool_clicked", { name: "spray" }, "u")).not.toThrow();
  expect(sdkCtor).not.toHaveBeenCalled();
});

test("the source no longer imports the Mixpanel SDK or reads its token (prose comments aside)", () => {
  const src = fs.readFileSync(path.join(__dirname, "../analytics.ts"), "utf8");
  // strip comments so a doc comment that merely names them does not count
  const code = src.replace(/\/\/[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
  expect(code).not.toMatch(/require\(\s*["'`]mixpanel-react-native/);
  expect(code).not.toMatch(/from\s+["'`]mixpanel-react-native/);
  expect(code).not.toMatch(/process\.env\.EXPO_PUBLIC_MIXPANEL_TOKEN/);
});
