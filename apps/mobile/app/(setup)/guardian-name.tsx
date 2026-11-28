import { useState } from "react";
import { View } from "react-native";
import { router } from "expo-router";
import { Screen } from "../../src/components/Screen";
import { Text } from "../../src/components/Text";
import { Card } from "../../src/components/Card";
import { Field } from "../../src/components/Field";
import { Button3D } from "../../src/components/Button3D";
import { supabase } from "../../src/lib/supabase";
import { useSession } from "../../src/store/session";
import { useTheme } from "../../src/theme";
import i18n from "../../src/i18n";

// Guardian setup, name step (founder 2026-11-21 "Shorter guardian setup":
// language, sign-up, name, notifications, terms). Only the name is asked; the
// full safety profile (age, contacts, self-defence) belongs to the user path.
export default function GuardianName() {
  const { p } = useTheme();
  const { userId, profile, set } = useSession();
  const [name, setName] = useState(profile?.name ?? "");
  const [err, setErr] = useState<string | null>(null);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    if (busy) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setErr(i18n.t("guardianSetup.nameRequired"));
      return;
    }
    setErr(null);
    setSaveErr(null);
    setBusy(true);
    try {
      const uid = userId ?? (await supabase.auth.getUser()).data.user?.id;
      if (!uid) throw new Error("no-session");
      const { error } = await supabase.from("profiles").update({ name: trimmed }).eq("id", uid);
      if (error) throw error;
      set({ profile: { ...(profile ?? {}), name: trimmed } });
      router.replace("/(setup)/guardian-notifications");
    } catch (e) {
      setSaveErr(i18n.t("guardianSetup.saveError"));
      console.warn("[guardian-name] save failed", (e as Error)?.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen
      scroll
      padded
      testID="guardian-name-screen"
      header={
        <View style={{ paddingTop: 24, paddingBottom: 8 }}>
          <Text variant="title">{i18n.t("guardianSetup.nameTitle")}</Text>
          <Text variant="body" color="muted" style={{ marginTop: 4 }}>{i18n.t("guardianSetup.nameSub")}</Text>
        </View>
      }
    >
      <Card style={{ marginBottom: 16 }}>
        <Field
          label={i18n.t("profile.name")}
          value={name}
          onChangeText={(v) => { setName(v); if (err) setErr(null); }}
          placeholder={i18n.t("profile.namePlaceholder")}
          autoCapitalize="words"
          error={err ?? undefined}
          testID="guardian-name-input"
        />
      </Card>
      {saveErr ? (
        <Text variant="caption" color={p.stateDanger} style={{ marginBottom: 8 }} testID="guardian-name-save-error">{saveErr}</Text>
      ) : null}
      <Button3D testID="guardian-name-save" full label={i18n.t("guardianSetup.continue")} onPress={save} loading={busy} />
    </Screen>
  );
}
