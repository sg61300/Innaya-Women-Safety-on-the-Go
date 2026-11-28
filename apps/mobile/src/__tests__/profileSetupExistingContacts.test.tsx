// Founder 2026-11-21 "Run full user setup": an existing account (a guardian-only
// account that switched to My Safety) runs the setup profile screen. saveProfile
// deletes every contact of hers whose phone is not in the list it is given, so the
// screen must load her saved contacts first and never save without them.
// The REAL saveProfile runs against an in-memory contacts table here, so the test
// proves no saved contact is deleted, not just what the screen passes along.
import React from "react";
import { render, fireEvent, act } from "@testing-library/react-native";
import { ThemeProvider } from "../theme";

const mockReplace = jest.fn();
jest.mock("expo-router", () => ({ router: { replace: (...a: unknown[]) => mockReplace(...a) } }));
jest.mock("../services/stt", () => ({ stt: { listenOnce: jest.fn() } }));
jest.mock("expo-speech-recognition", () => ({ ExpoSpeechRecognitionModule: { requestPermissionsAsync: jest.fn().mockResolvedValue({ granted: true }) } }));
jest.mock("expo-speech", () => ({ speak: jest.fn() }));
jest.mock("expo-contacts", () => ({ requestPermissionsAsync: jest.fn(), Contact: { presentPicker: jest.fn() } }));
jest.mock("expo-image-picker", () => ({
  requestCameraPermissionsAsync: jest.fn().mockResolvedValue({ granted: false }),
  requestMediaLibraryPermissionsAsync: jest.fn().mockResolvedValue({ granted: false }),
  launchCameraAsync: jest.fn(),
  launchImageLibraryAsync: jest.fn(),
}));

type Row = { owner_id: string; name: string; phone: string; email: string | null; tier: string; position: number };
// In-memory tables. mockDb.contacts holds rows of this account (u1) and of another
// account (u2) so a test can also prove other people's rows are never touched.
const mockDb: { contacts: Row[]; profile: { name: string | null; phone: string | null }; contactsReadFails: boolean } = {
  contacts: [],
  profile: { name: null, phone: null },
  contactsReadFails: false,
};
jest.mock("../lib/supabase", () => {
  const contacts = () => {
    let filters: { col: string; val: unknown }[] = [];
    let notIn: string[] | null = null;
    let mode: "select" | "delete" = "select";
    const run = () => {
      if (mode === "select") {
        if (mockDb.contactsReadFails) return { data: null, error: { message: "network" } };
        return { data: mockDb.contacts.filter((r) => filters.every((f) => (r as never)[f.col] === f.val)), error: null };
      }
      mockDb.contacts = mockDb.contacts.filter((r) => !(filters.every((f) => (r as never)[f.col] === f.val) && (notIn === null || !notIn.includes(r.phone))));
      return { error: null };
    };
    const b: any = {
      select: () => { mode = "select"; filters = []; return b; },
      delete: () => { mode = "delete"; filters = []; notIn = null; return b; },
      eq: (col: string, val: unknown) => { filters.push({ col, val }); return b; },
      not: (_col: string, _op: string, list: string) => { notIn = list.replace(/[()]/g, "").split(","); return b; },
      upsert: async (rows: Row[]) => {
        for (const r of rows) {
          const i = mockDb.contacts.findIndex((x) => x.owner_id === r.owner_id && x.phone === r.phone);
          if (i >= 0) mockDb.contacts[i] = { ...mockDb.contacts[i], ...r };
          else mockDb.contacts.push(r);
        }
        return { error: null };
      },
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej),
    };
    return b;
  };
  const profiles = () => {
    const b: any = {
      select: () => b,
      eq: () => b,
      maybeSingle: async () => ({ data: mockDb.profile, error: null }),
      upsert: async () => ({ error: null }),
      update: () => ({ eq: async () => ({ error: null }) }),
    };
    return b;
  };
  return {
    supabase: {
      auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
      from: (t: string) => (t === "contacts" ? contacts() : profiles()),
      storage: { from: () => ({ upload: jest.fn().mockResolvedValue({ error: null }) }) },
    },
  };
});

import AsyncStorage from "@react-native-async-storage/async-storage";
import Profile from "../../app/(setup)/profile";

const renderIn = () => render(<ThemeProvider initial="midnight"><Profile /></ThemeProvider>);
const type = (get: (id: string) => unknown, id: string, text: string) => act(async () => { fireEvent.changeText(get(id) as never, text); });
const press = (get: (id: string) => unknown, id: string) => act(async () => { fireEvent.press(get(id) as never); });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

const SAVED: Row[] = [
  { owner_id: "u1", name: "Amma", phone: "9876500001", email: null, tier: "primary", position: 0 },
  { owner_id: "u1", name: "Didi", phone: "9876500002", email: ["didi", "example.com"].join("@"), tier: "buffer", position: 0 },
  { owner_id: "u2", name: "Other person's guardian", phone: "9876500009", email: null, tier: "primary", position: 0 },
];

beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
  mockDb.contacts = SAVED.map((r) => ({ ...r }));
  mockDb.profile = { name: "Ravi", phone: null };
  mockDb.contactsReadFails = false;
});

test("saved contacts and name are loaded into the form", async () => {
  const { getByTestId } = await renderIn();
  await settle();
  expect(getByTestId("profile-name").props.value).toBe("Ravi");
  expect(getByTestId("contact-phone-0").props.value).toBe("9876500001");
  expect(getByTestId("contact-phone-1").props.value).toBe("9876500002");
});

test("finishing the setup keeps every saved contact (none deleted) and adds the new one", async () => {
  const { getByTestId } = await renderIn();
  await settle();
  await type(getByTestId, "profile-age", "34");
  await press(getByTestId, "profile-occupation-Student");
  await press(getByTestId, "contact-add-manual");
  await type(getByTestId, "contact-name-2", "Papa");
  await type(getByTestId, "contact-phone-2", "9876500003");
  await press(getByTestId, "profile-save");
  const mine = mockDb.contacts.filter((r) => r.owner_id === "u1").map((r) => r.phone).sort();
  expect(mine).toEqual(["9876500001", "9876500002", "9876500003"]);
  // Another account's rows are never touched.
  expect(mockDb.contacts.some((r) => r.owner_id === "u2" && r.phone === "9876500009")).toBe(true);
  expect(mockReplace).toHaveBeenCalledWith("/(setup)/safety-words");
});

test("if her saved contacts cannot be read, Save is refused and nothing is deleted", async () => {
  mockDb.contactsReadFails = true;
  const { getByTestId, findByText } = await renderIn();
  await settle();
  await type(getByTestId, "profile-name", "Ravi");
  await type(getByTestId, "profile-age", "34");
  await press(getByTestId, "profile-occupation-Student");
  await press(getByTestId, "contact-add-manual");
  await type(getByTestId, "contact-name-0", "Papa");
  await type(getByTestId, "contact-phone-0", "9876500003");
  await press(getByTestId, "profile-save");
  await findByText("We could not save your profile. Please try again.");
  expect(mockDb.contacts.filter((r) => r.owner_id === "u1").map((r) => r.phone).sort()).toEqual(["9876500001", "9876500002"]);
  expect(mockReplace).not.toHaveBeenCalled();
});

test("a draft typed before the load finishes still gets the saved contacts added (not replaced)", async () => {
  await AsyncStorage.setItem("vaira.profile.draft", JSON.stringify({ name: "Ravi K", contacts: [{ name: "Papa", phone: "9876500003", email: "", tier: "primary" }] }));
  const { getByTestId } = await renderIn();
  await settle();
  expect(getByTestId("profile-name").props.value).toBe("Ravi K");
  const phones = [0, 1, 2].map((i) => getByTestId(`contact-phone-${i}`).props.value).sort();
  expect(phones).toEqual(["9876500001", "9876500002", "9876500003"]);
});

test("a brand-new account with no saved contacts behaves as before (empty form)", async () => {
  mockDb.contacts = [];
  mockDb.profile = { name: null, phone: null };
  const { getByTestId, queryByTestId } = await renderIn();
  await settle();
  expect(getByTestId("profile-name").props.value).toBe("");
  expect(queryByTestId("contact-phone-0")).toBeNull();
});
