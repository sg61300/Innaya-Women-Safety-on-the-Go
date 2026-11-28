// Pure routing decision for the root index screen. Kept side-effect free so it
// can be unit-tested without a navigator or Supabase. Order matches Task 16,
// with the language gate added in Task 16b (ADR-018).
export type RouteProfile = {
  name?: string | null;
  age?: number | null;
  terms_version?: string | null;
  consent_c7_answered_at?: string | null;
  role_last_used?: string | null;
  language?: string | null;
  tester_terms_accepted_at?: string | null;
} | null;

export function decideRoute(
  hasSession: boolean,
  storedLang: string | null,
  profile: RouteProfile,
  termsVersion: string,
  hasDeviceWords: boolean,
  // The first-open chooser answer saved on this device ("user" | "guardian"),
  // or null when the person has not answered it yet (founder 2026-11-21
  // "Chooser at first open"). Only read before sign-up.
  setupRole: string | null = null
): string {
  // New install with no chosen language picks one before signing up, then
  // answers the chooser (stay safe / guardian) before login or sign-up.
  if (!hasSession) {
    if (!storedLang) return "/(setup)/language";
    if (!setupRole) return "/(setup)/role";
    return "/(auth)/login";
  }
  if (!profile?.language) return "/(setup)/language";
  // Founder 2026-11-21 "Shorter guardian setup": a guardian gives a name, allows
  // notifications and accepts the terms, then reaches trustees. She skips the
  // training consent, the other permissions and the safety words.
  const guardian = profile.role_last_used === "guardian";
  if (!profile?.name) return guardian ? "/(setup)/guardian-name" : "/(setup)/permissions";
  if (profile.terms_version !== termsVersion) return "/(setup)/consent";
  // Guardians are checked before the device-words gate: a returning guardian on
  // a fresh device (no local emergency words) must reach trustees, not be trapped
  // at safety-words. Safety words are mandatory for the user path, so a
  // non-guardian is gated on the device-local flag before reaching home.
  if (guardian) return "/(guardian)/trustees";
  // Founder 2026-11-21 "Run full user setup": the user path needs the full
  // user setup (permissions, then the profile with her guardians). profiles.age
  // is written only by the setup profile save (saveProfile; required by
  // profileSchema since the first version), so a null age means that setup was
  // never done, e.g. a guardian-only account (guardian setup writes only the
  // name) that tapped "Switch to My Safety". Users who finished setup have an
  // age and are not affected.
  if (profile.age == null) return "/(setup)/permissions";
  if (!profile.consent_c7_answered_at) return "/(setup)/training-consent";
  // ADR-043 rule 10: the emergency password is retired, so device safety words
  // are the only remaining user-path gate before home.
  if (!hasDeviceWords) return "/(setup)/safety-words";
  return "/(user)/home";
}
