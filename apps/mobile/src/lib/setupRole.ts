import AsyncStorage from "@react-native-async-storage/async-storage";

// First-open chooser answer (founder 2026-11-21 "Chooser at first open"): the
// person says whether she wants to stay safe or is a guardian. Saved on this
// device before sign-up, then written to profiles.role_last_used once the new
// account exists.
export type SetupRole = "user" | "guardian";
export const SETUP_ROLE_KEY = "vaira.setupRole";

export async function getSetupRole(): Promise<SetupRole | null> {
  try {
    const v = await AsyncStorage.getItem(SETUP_ROLE_KEY);
    return v === "user" || v === "guardian" ? v : null;
  } catch {
    return null;
  }
}

export async function saveSetupRole(role: SetupRole): Promise<void> {
  await AsyncStorage.setItem(SETUP_ROLE_KEY, role);
}

// Which role to write to the account, or null for no write. Pure, so it is
// unit-tested. The chooser answer is written only while the account is still
// new (no name yet): an existing account keeps its own role, so a returning
// person who taps the other option on a fresh device is not switched silently.
// No write when the account already has that role (the default is "user").
export function roleToWrite(
  setupRole: SetupRole | null,
  profile: { name?: string | null; role_last_used?: string | null } | null
): SetupRole | null {
  if (!setupRole || !profile) return null;
  if (profile.name) return null;
  if ((profile.role_last_used ?? "user") === setupRole) return null;
  return setupRole;
}
