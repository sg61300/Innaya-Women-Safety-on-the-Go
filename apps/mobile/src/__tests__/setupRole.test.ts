import AsyncStorage from "@react-native-async-storage/async-storage";
import { roleToWrite, getSetupRole, saveSetupRole, SETUP_ROLE_KEY } from "../lib/setupRole";

// Founder 2026-11-21 "Chooser at first open": the answer is saved on the device
// and written to profiles.role_last_used once the new account exists.
describe("roleToWrite", () => {
  test("new account (no name) + guardian answer → write guardian", () => {
    expect(roleToWrite("guardian", { name: null, role_last_used: "user" })).toBe("guardian");
    expect(roleToWrite("guardian", { role_last_used: null })).toBe("guardian");
  });
  test("new account + user answer → no write (the default is already user)", () => {
    expect(roleToWrite("user", { name: null, role_last_used: "user" })).toBeNull();
    expect(roleToWrite("user", { role_last_used: null })).toBeNull();
  });
  test("new account set to guardian earlier + user answer → write user", () => {
    expect(roleToWrite("user", { name: null, role_last_used: "guardian" })).toBe("user");
  });
  test("an existing account (has a name) keeps its own role", () => {
    expect(roleToWrite("guardian", { name: "Asha", role_last_used: "user" })).toBeNull();
    expect(roleToWrite("user", { name: "Ravi", role_last_used: "guardian" })).toBeNull();
  });
  test("no chooser answer or no profile → no write", () => {
    expect(roleToWrite(null, { name: null })).toBeNull();
    expect(roleToWrite("guardian", null)).toBeNull();
  });
});

describe("device storage", () => {
  beforeEach(() => AsyncStorage.clear());
  test("save then read back; junk values read as unanswered", async () => {
    expect(await getSetupRole()).toBeNull();
    await saveSetupRole("guardian");
    expect(await getSetupRole()).toBe("guardian");
    await AsyncStorage.setItem(SETUP_ROLE_KEY, "admin");
    expect(await getSetupRole()).toBeNull();
  });
});
