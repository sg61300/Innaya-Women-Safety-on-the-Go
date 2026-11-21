import { View, Pressable } from "react-native";
import { useRouter } from "expo-router";
import { ChevronRight, Shield, Users } from "lucide-react-native";
import i18n from "../../src/i18n";
import { useTheme } from "../../src/theme";
import { Screen } from "../../src/components/Screen";
import { Text } from "../../src/components/Text";
import { Card } from "../../src/components/Card";
import { BrandLockup } from "../../src/components/BrandLockup";
import { saveSetupRole, type SetupRole } from "../../src/lib/setupRole";

// First-open chooser (founder 2026-11-21 "Chooser at first open"): right after
// the language screen and before sign-up, the person says whether she wants to
// stay safe or is a guardian. The answer is saved on the device; app/index.tsx
// writes it to the new account after sign-up and routes the matching setup.
export default function RoleScreen() {
  const router = useRouter();
  const { p } = useTheme();

  async function choose(role: SetupRole) {
    try {
      await saveSetupRole(role);
    } catch (e) {
      console.warn("[role] save failed", (e as Error)?.message);
    }
    console.log("[role] chosen", role);
    // Back through "/" so decideRoute picks the next step (login / sign-up).
    router.replace("/");
  }

  const options: { role: SetupRole; icon: typeof Shield; title: string; body: string }[] = [
    { role: "user", icon: Shield, title: i18n.t("setupRole.userTitle"), body: i18n.t("setupRole.userBody") },
    { role: "guardian", icon: Users, title: i18n.t("setupRole.guardianTitle"), body: i18n.t("setupRole.guardianBody") },
  ];

  return (
    <Screen
      scroll
      padded
      testID="role-screen"
      header={
        <View style={{ paddingTop: 24, paddingBottom: 8 }}>
          <BrandLockup />
        </View>
      }
    >
      <Text variant="title" color="primary" style={{ marginTop: 8 }}>{i18n.t("setupRole.title")}</Text>
      <Text variant="body" color="muted" style={{ marginTop: 4, marginBottom: 16 }}>{i18n.t("setupRole.sub")}</Text>

      <View style={{ gap: 12 }}>
        {options.map((o) => {
          const Icon = o.icon;
          return (
            <Pressable
              key={o.role}
              testID={`role-${o.role}`}
              accessibilityRole="button"
              accessibilityLabel={o.title}
              accessibilityHint={o.body}
              onPress={() => choose(o.role)}
            >
              <Card variant="raised" style={{ minHeight: 88, flexDirection: "row", alignItems: "center", gap: 12 }}>
                <Icon size={26} color={p.brand} strokeWidth={2} />
                <View style={{ flex: 1 }}>
                  <Text variant="title" color="primary">{o.title}</Text>
                  <Text variant="body" color="muted" style={{ marginTop: 2 }}>{o.body}</Text>
                </View>
                <ChevronRight size={22} color={p.textMuted} strokeWidth={2} />
              </Card>
            </Pressable>
          );
        })}
      </View>
    </Screen>
  );
}
