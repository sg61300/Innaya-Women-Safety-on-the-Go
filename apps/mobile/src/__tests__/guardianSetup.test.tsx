// Founder 2026-11-21 guardian entry: "Chooser at first open", "Shorter guardian
// setup" (language, sign-up, name, notifications, terms) and "Add switch in
// Profile" (user -> guardian, missing guardian steps first).
import React from "react";
import { render, fireEvent, act, waitFor } from "@testing-library/react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { ThemeProvider } from "../theme";
import { useSession } from "../store/session";

const mockReplace = jest.fn();
const mockPush = jest.fn();
jest.mock("expo-router", () => ({
  router: { replace: (...a: unknown[]) => mockReplace(...a), push: (...a: unknown[]) => mockPush(...a) },
  useRouter: () => ({ replace: (...a: unknown[]) => mockReplace(...a), push: (...a: unknown[]) => mockPush(...a), navigate: jest.fn(), back: jest.fn() }),
  useLocalSearchParams: () => ({}),
}));

const mockEq = jest.fn().mockResolvedValue({ error: null });
const mockUpdate = jest.fn((..._a: unknown[]) => ({ eq: (...a: unknown[]) => mockEq(...a) }));
jest.mock("../lib/supabase", () => ({
  supabase: {
    auth: { getUser: () => Promise.resolve({ data: { user: { id: "u1" } } }), signOut: jest.fn() },
    from: () => ({ update: (...a: unknown[]) => mockUpdate(...a) }),
  },
}));

const mockLog = jest.fn().mockResolvedValue(undefined);
jest.mock("../lib/events", () => ({ events: { log: (...a: unknown[]) => mockLog(...a) } }));
const mockRegisterPush = jest.fn().mockResolvedValue(undefined);
jest.mock("../services/push", () => ({ registerPush: (...a: unknown[]) => mockRegisterPush(...a) }));
const mockRequestStep = jest.fn();
jest.mock("../lib/permissions", () => ({ requestStep: (...a: unknown[]) => mockRequestStep(...a) }));
const mockGetPerms = jest.fn();
jest.mock("expo-notifications", () => ({ getPermissionsAsync: (...a: unknown[]) => mockGetPerms(...a) }));
jest.mock("expo-secure-store", () => ({ deleteItemAsync: jest.fn() }));
jest.mock("../services/frameQueue", () => ({ frameQueue: { signOut: jest.fn() } }));

import RoleScreen from "../../app/(setup)/role";
import GuardianName from "../../app/(setup)/guardian-name";
import GuardianNotifications from "../../app/(setup)/guardian-notifications";
import ProfileIndex from "../../app/(user)/profile/index";

jest.setTimeout(120_000);

async function mount(el: React.ReactElement) {
  let r!: ReturnType<typeof render>;
  await act(async () => {
    r = render(<ThemeProvider initial="midnight">{el}</ThemeProvider>);
  });
  return r;
}
const press = async (n: unknown) => act(async () => { fireEvent.press(n as never); });

beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
  useSession.setState({ userId: "u1", role: "user", profile: { language: "en" } });
});

describe("chooser", () => {
  test.each([["role-user", "user"], ["role-guardian", "guardian"]])("%s saves the answer on the device and returns to /", async (id, role) => {
    const { getByTestId } = await mount(<RoleScreen />);
    await press(getByTestId(id));
    expect(await AsyncStorage.getItem("vaira.setupRole")).toBe(role);
    expect(mockReplace).toHaveBeenCalledWith("/");
  });
  test("both options are labelled buttons", async () => {
    const { getByTestId } = await mount(<RoleScreen />);
    for (const id of ["role-user", "role-guardian"]) {
      expect(getByTestId(id).props.accessibilityRole).toBe("button");
      expect(getByTestId(id).props.accessibilityLabel).toBeTruthy();
    }
  });
});

describe("guardian name step", () => {
  test("an empty or blank name is refused without saving", async () => {
    const { getByTestId, getByText } = await mount(<GuardianName />);
    await act(async () => { fireEvent.changeText(getByTestId("guardian-name-input"), "   "); });
    await press(getByTestId("guardian-name-save"));
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
    getByText("Please enter your name.");
  });
  test("a name is trimmed, saved to the profile, and leads to the notifications step", async () => {
    const { getByTestId } = await mount(<GuardianName />);
    await act(async () => { fireEvent.changeText(getByTestId("guardian-name-input"), "  Ravi Kumar "); });
    await press(getByTestId("guardian-name-save"));
    expect(mockUpdate).toHaveBeenCalledWith({ name: "Ravi Kumar" });
    expect(mockEq).toHaveBeenCalledWith("id", "u1");
    expect(mockReplace).toHaveBeenCalledWith("/(setup)/guardian-notifications");
    expect(useSession.getState().profile.name).toBe("Ravi Kumar");
  });
  test("a failed save shows an error and stays", async () => {
    mockEq.mockResolvedValueOnce({ error: { message: "offline" } });
    const { getByTestId } = await mount(<GuardianName />);
    await act(async () => { fireEvent.changeText(getByTestId("guardian-name-input"), "Ravi"); });
    await press(getByTestId("guardian-name-save"));
    getByTestId("guardian-name-save-error");
    expect(mockReplace).not.toHaveBeenCalled();
  });
});

describe("guardian notifications step", () => {
  test("screen title differs from the card title and a single step shows no progress dot", async () => {
    const { getAllByText, getByText, queryByText, queryByTestId } = await mount(<GuardianNotifications />);
    // Founder 2026-11-22 "Change screen title": screen title is its own line,
    // the card title (perm.notifications.title) alone reads "Notifications".
    getByText("Get her requests and alarms");
    expect(getAllByText("Notifications")).toHaveLength(1);
    expect(queryByText("A few permissions")).toBeNull();
    expect(queryByTestId("perm-progress")).toBeNull();
  });
  test("Allow asks only for notifications, then returns to / (terms or trustees next)", async () => {
    mockRequestStep.mockResolvedValue("granted");
    const { getByTestId } = await mount(<GuardianNotifications />);
    await press(getByTestId("perm-allow"));
    expect(mockRequestStep).toHaveBeenCalledTimes(1);
    expect(mockRequestStep).toHaveBeenCalledWith("notifications");
    expect(mockLog).toHaveBeenCalledWith("permission", { step: "notifications", result: "granted", path: "guardian" });
    expect(mockReplace).toHaveBeenCalledWith("/");
  });
  test("Not now does not ask and still returns to /", async () => {
    const { getByTestId } = await mount(<GuardianNotifications />);
    await press(getByTestId("perm-later"));
    expect(mockRequestStep).not.toHaveBeenCalled();
    expect(mockReplace).toHaveBeenCalledWith("/");
  });
  test("a permission error is treated as denied, never a dead end", async () => {
    mockRequestStep.mockRejectedValue(new Error("boom"));
    const { getByTestId } = await mount(<GuardianNotifications />);
    await press(getByTestId("perm-allow"));
    expect(mockLog).toHaveBeenCalledWith("permission", { step: "notifications", result: "denied", path: "guardian" });
    expect(mockReplace).toHaveBeenCalledWith("/");
  });
});

describe("user Profile: Switch to Guardian", () => {
  test("writes role guardian and goes to / when notifications are allowed", async () => {
    mockGetPerms.mockResolvedValue({ granted: true });
    const { getByTestId } = await mount(<ProfileIndex />);
    await press(getByTestId("profile-switch-guardian"));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/"));
    expect(mockUpdate).toHaveBeenCalledWith({ role_last_used: "guardian" });
    expect(mockEq).toHaveBeenCalledWith("id", "u1");
    expect(useSession.getState().role).toBe("guardian");
  });
  test("asks the missing guardian step (notifications) first when not allowed", async () => {
    mockGetPerms.mockResolvedValue({ granted: false });
    const { getByTestId } = await mount(<ProfileIndex />);
    await press(getByTestId("profile-switch-guardian"));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/(setup)/guardian-notifications"));
  });
  test("a failed role write does not switch", async () => {
    mockEq.mockResolvedValueOnce({ error: { message: "offline" } });
    mockGetPerms.mockResolvedValue({ granted: true });
    const { getByTestId } = await mount(<ProfileIndex />);
    await press(getByTestId("profile-switch-guardian"));
    expect(mockReplace).not.toHaveBeenCalled();
    expect(useSession.getState().role).toBe("user");
  });
});
