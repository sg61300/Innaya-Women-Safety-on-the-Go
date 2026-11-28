import { useEffect, useState } from "react";
import { View } from "react-native";
import { router } from "expo-router";
import { Screen } from "../../src/components/Screen";
import { Text } from "../../src/components/Text";
import { PermissionCard } from "../../src/components/PermissionCard";
import { BellGlyph } from "../../src/components/Glyphs";
import { requestStep } from "../../src/lib/permissions";
import { events } from "../../src/lib/events";
import { registerPush } from "../../src/services/push";
import i18n from "../../src/i18n";

// Guardian setup, notifications step (founder 2026-11-21 "Shorter guardian
// setup"). A guardian is only asked for notifications: requests and alarms
// reach her as notifications. Allow or Not now both go back to "/", where
// decideRoute sends her to the terms (if not yet accepted) or to trustees.
export default function GuardianNotifications() {
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    registerPush();
  }, []);

  async function allow() {
    if (busy) return;
    setBusy(true);
    const result = await requestStep("notifications").catch(() => "denied" as const);
    await events.log("permission", { step: "notifications", result, path: "guardian" });
    // Register again now that permission may be granted, so the push token is saved.
    if (result === "granted") registerPush();
    setBusy(false);
    router.replace("/");
  }

  async function notNow() {
    if (busy) return;
    await events.log("permission", { step: "notifications", result: "denied", path: "guardian" });
    router.replace("/");
  }

  return (
    <Screen
      scroll
      padded
      testID="guardian-notifications-screen"
      header={
        <View style={{ paddingTop: 40, paddingBottom: 24 }}>
          <Text variant="display">{i18n.t("guardianSetup.notificationsTitle")}</Text>
        </View>
      }
    >
      <View style={{ paddingBottom: 16 }}>
        <PermissionCard
          title={i18n.t("perm.notifications.title")}
          reason={i18n.t("guardianSetup.notificationsReason")}
          index={0}
          total={1}
          icon={BellGlyph}
          onAllow={allow}
          onNotNow={notNow}
          busy={busy}
        />
      </View>
    </Screen>
  );
}
