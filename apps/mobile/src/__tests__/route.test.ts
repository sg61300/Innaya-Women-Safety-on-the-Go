import { decideRoute } from "../lib/route";

const T = "terms-v1";

test("new install, no stored language → language picker", () => {
  expect(decideRoute(false, null, null, T, false)).toBe("/(setup)/language");
});
test("no session, language chosen, chooser not answered → chooser", () => {
  expect(decideRoute(false, "en", null, T, false)).toBe("/(setup)/role");
  expect(decideRoute(false, "en", null, T, false, null)).toBe("/(setup)/role");
});
test("no session but language and chooser answered → login (either answer)", () => {
  expect(decideRoute(false, "en", null, T, false, "user")).toBe("/(auth)/login");
  expect(decideRoute(false, "en", null, T, false, "guardian")).toBe("/(auth)/login");
});
test("new install: language comes before the chooser", () => {
  expect(decideRoute(false, null, null, T, false, null)).toBe("/(setup)/language");
});
test("session but profile language unset → language picker", () => {
  expect(decideRoute(true, "en", { name: "A", age: 30 }, T, false)).toBe("/(setup)/language");
});
test("session, language set, no name → permissions", () => {
  expect(decideRoute(true, "en", { language: "en" }, T, false)).toBe("/(setup)/permissions");
});
test("a fully-consented user with no device words routes to safety-words", () => {
  // Terms + training consent done, then the device lost its emergency words
  // (reinstall / new device). A non-guardian must be sent back to set them.
  expect(
    decideRoute(
      true,
      "en",
      { language: "en", name: "A", age: 30, terms_version: T, consent_c7_answered_at: "2026-01-01T00:00:00Z" },
      T,
      false
    )
  ).toBe("/(setup)/safety-words");
});
test("a guardian with no device words routes to trustees, not safety-words", () => {
  // A returning guardian on a fresh device has no local emergency words; the
  // words gate must not trap her — guardians go straight to trustees.
  expect(
    decideRoute(
      true,
      "en",
      { language: "en", name: "A", age: 30, terms_version: T, consent_c7_answered_at: "2026-01-01T00:00:00Z", role_last_used: "guardian" },
      T,
      false
    )
  ).toBe("/(guardian)/trustees");
});
test("named but terms version stale → consent", () => {
  expect(decideRoute(true, "en", { language: "en", name: "A", age: 30, terms_version: "old" }, T, true)).toBe(
    "/(setup)/consent"
  );
});
test("terms accepted but C7 training consent unanswered → training-consent", () => {
  expect(decideRoute(true, "en", { language: "en", name: "A", age: 30, terms_version: T }, T, true)).toBe(
    "/(setup)/training-consent"
  );
});
test("guardian role → trustees", () => {
  expect(
    decideRoute(true, "en", { language: "en", name: "A", age: 30, terms_version: T, consent_c7_answered_at: "2026-01-01T00:00:00Z", role_last_used: "guardian" }, T, true)
  ).toBe("/(guardian)/trustees");
});
test("user role with device words → home", () => {
  expect(
    decideRoute(true, "en", { language: "en", name: "A", age: 30, terms_version: T, consent_c7_answered_at: "2026-01-01T00:00:00Z", role_last_used: "user" }, T, true)
  ).toBe("/(user)/home");
});

// ADR-043 rule 10: the emergency-password gate is retired — a user with device
// words reaches home directly; without device words she is sent to safety-words.
test("user role without device words → safety-words", () => {
  expect(
    decideRoute(true, "en", { language: "en", name: "A", age: 30, terms_version: T, consent_c7_answered_at: "2026-01-01T00:00:00Z", role_last_used: "user" }, T, false)
  ).toBe("/(setup)/safety-words");
});

// The consent gate sits AFTER name/terms, so stale consent still lands on consent.
test("stale consent still wins over later gates", () => {
  expect(
    decideRoute(true, "en", { language: "en", name: "A", age: 30, terms_version: "old", role_last_used: "user" }, T, true)
  ).toBe("/(setup)/consent");
});

// ---- Founder 2026-11-21 "Shorter guardian setup": language, sign-up, name,
// notifications, terms, then trustees. No training consent, no safety words.
const G = { language: "en", role_last_used: "guardian" };
test("new guardian with no name → guardian name step (not the user permissions)", () => {
  expect(decideRoute(true, "en", { ...G }, T, false, "guardian")).toBe("/(setup)/guardian-name");
});
test("guardian named but terms not accepted → consent", () => {
  expect(decideRoute(true, "en", { ...G, name: "Ravi" }, T, false)).toBe("/(setup)/consent");
  expect(decideRoute(true, "en", { ...G, name: "Ravi", terms_version: "old" }, T, false)).toBe("/(setup)/consent");
});
test("guardian with terms but no training consent → trustees (training consent skipped)", () => {
  expect(decideRoute(true, "en", { ...G, name: "Ravi", terms_version: T }, T, false)).toBe("/(guardian)/trustees");
});
test("returning guardian on a fresh device (no words, no chooser answer) → trustees", () => {
  expect(decideRoute(true, "en", { ...G, name: "Ravi", terms_version: T, consent_c7_answered_at: "2026-01-01T00:00:00Z" }, T, false, null)).toBe("/(guardian)/trustees");
});
test("the user path keeps every gate: no name → permissions, no C7 → training-consent, no words → safety-words", () => {
  const U = { language: "en", role_last_used: "user" };
  expect(decideRoute(true, "en", { ...U }, T, false, "user")).toBe("/(setup)/permissions");
  expect(decideRoute(true, "en", { ...U, name: "A", age: 30, terms_version: T }, T, false)).toBe("/(setup)/training-consent");
  expect(decideRoute(true, "en", { ...U, name: "A", age: 30, terms_version: T, consent_c7_answered_at: "x" }, T, false)).toBe("/(setup)/safety-words");
  expect(decideRoute(true, "en", { ...U, name: "A", age: 30, terms_version: T, consent_c7_answered_at: "x" }, T, true)).toBe("/(user)/home");
});
test("a guardian who switches to My Safety (role user, no C7, no words) is gated, never sent home", () => {
  // After the full user setup (age written by the setup profile save) the
  // remaining user gates still apply.
  const switched = { language: "en", name: "Ravi", age: 30, terms_version: T, role_last_used: "user" };
  expect(decideRoute(true, "en", switched, T, false)).toBe("/(setup)/training-consent");
  expect(decideRoute(true, "en", { ...switched, consent_c7_answered_at: "x" }, T, false)).toBe("/(setup)/safety-words");
});

// ---- Founder 2026-11-21 "Run full user setup": a guardian-only account (guardian
// setup writes only the name, never the age) that switches to My Safety goes
// through the full user setup (permissions, then the profile with her guardians).
test("guardian-only account switching to My Safety → user setup (permissions), never home or training-consent", () => {
  const guardianOnly = { language: "en", name: "Ravi", terms_version: T, role_last_used: "user" };
  expect(decideRoute(true, "en", guardianOnly, T, false)).toBe("/(setup)/permissions");
  expect(decideRoute(true, "en", guardianOnly, T, true)).toBe("/(setup)/permissions");
  expect(decideRoute(true, "en", { ...guardianOnly, consent_c7_answered_at: "x" }, T, true)).toBe("/(setup)/permissions");
  expect(decideRoute(true, "en", { ...guardianOnly, age: null }, T, true)).toBe("/(setup)/permissions");
});
test("a user whose setup is complete is unchanged (straight home, setup not re-run)", () => {
  const done = { language: "en", name: "A", age: 30, terms_version: T, consent_c7_answered_at: "x", role_last_used: "user" };
  expect(decideRoute(true, "en", done, T, true)).toBe("/(user)/home");
  expect(decideRoute(true, "en", { ...done, role_last_used: null }, T, true)).toBe("/(user)/home");
});
test("a complete user missing device safety words is unchanged → safety-words", () => {
  const done = { language: "en", name: "A", age: 30, terms_version: T, consent_c7_answered_at: "x", role_last_used: "user" };
  expect(decideRoute(true, "en", done, T, false)).toBe("/(setup)/safety-words");
});
test("returning guardian-only account on a fresh device is unchanged → trustees (no user setup)", () => {
  const g = { language: "en", name: "Ravi", terms_version: T, role_last_used: "guardian" };
  expect(decideRoute(true, "en", g, T, false, null)).toBe("/(guardian)/trustees");
});
test("stale terms still come before the user setup for a guardian-only account", () => {
  const g = { language: "en", name: "Ravi", terms_version: "old", role_last_used: "user" };
  expect(decideRoute(true, "en", g, T, false)).toBe("/(setup)/consent");
});
test("a user who switches to Guardian goes straight to trustees when name + terms are done", () => {
  const sw = { language: "en", name: "A", age: 30, terms_version: T, consent_c7_answered_at: "x", role_last_used: "guardian" };
  expect(decideRoute(true, "en", sw, T, false)).toBe("/(guardian)/trustees");
});
test("the chooser answer is ignored once signed in: the account role decides", () => {
  const U = { language: "en", name: "A", age: 30, terms_version: T, consent_c7_answered_at: "x", role_last_used: "user" };
  expect(decideRoute(true, "en", U, T, true, "guardian")).toBe("/(user)/home");
});
