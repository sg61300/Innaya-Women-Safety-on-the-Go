import { useCallback, useEffect, useRef, useState } from "react";
import { View, Linking, RefreshControl, ScrollView } from "react-native";
import { useRouter, usePathname } from "expo-router";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Phone, MessageCircle, HelpCircle } from "lucide-react-native";
import { Screen } from "../../src/components/Screen";
import { Text } from "../../src/components/Text";
import { Card } from "../../src/components/Card";
import { Button3D } from "../../src/components/Button3D";
import { IconButton } from "../../src/components/IconButton";
import { StatusChip } from "../../src/components/StatusChip";
import { useTheme } from "../../src/theme";
import { guardian, type Trustee } from "../../src/services/guardian";
import { supabase } from "../../src/lib/supabase";
import { links } from "../../src/lib/links";
import i18n from "../../src/i18n";
import { TourTarget, useTour } from "../../src/components/tour/TourProvider";
import { TOURS } from "../../src/components/tour/steps";
import { useGuardianUi } from "../../src/store/guardianUi";
import { canAutoStartGuardianTour } from "../../src/lib/guardianTour";

// Founder 2026-11-21 "Replace it": the one-time "You're a guardian" card is gone;
// the guardian intro (auto-starts on first open, replay from the Help button)
// replaces it.
const AUTO_START_DELAY_MS = 600;

export default function TrusteesScreen() {
  const { p } = useTheme();
  const router = useRouter();
  const [rows, setRows] = useState<Trustee[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const tour = useTour();
  const tourRef = useRef(tour);
  tourRef.current = tour;
  const pathname = usePathname();
  const pathRef = useRef(pathname);
  pathRef.current = pathname;

  const load = useCallback(async (): Promise<Trustee[] | null> => {
    const { data } = await supabase.auth.getUser();
    const uid = data?.user?.id;
    if (!uid) return null;
    try {
      const list = await guardian.trustees(uid);
      setRows(list);
      return list;
    } catch {
      /* offline / RLS — leave the last list in place */
      return null;
    }
  }, []);

  // Guardian intro, first open only: after the first list load and a short
  // settle, start it when it was never seen and nothing safety-related is on
  // screen (see canAutoStartGuardianTour). Checked again when the timer fires.
  useEffect(() => {
    let cancelled = false;
    let id: ReturnType<typeof setTimeout> | null = null;
    (async () => {
      const list = await load();
      const seen = !!(await AsyncStorage.getItem(TOURS.guardian.seenKey).catch(() => "1"));
      if (cancelled || seen) return;
      id = setTimeout(() => {
        const ok = canAutoStartGuardianTour({
          seen: false,
          requestOpen: useGuardianUi.getState().requestOpen,
          pathname: pathRef.current,
          trusteeStates: (list ?? []).map((t) => t.journey?.state ?? null),
        });
        console.log("[trustees] guardian intro auto-start", ok);
        if (ok && !cancelled && !tourRef.current.active) tourRef.current.start("guardian");
      }, AUTO_START_DELAY_MS);
    })();
    return () => {
      cancelled = true;
      if (id) clearTimeout(id);
    };
  }, [load]);

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  return (
    <Screen padded topInset={false} testID="trustees-screen">
      <ScrollView
        contentContainerStyle={{ paddingBottom: 120, gap: 14, paddingTop: 8 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={p.brand} />}
      >
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <Text variant="title" color="primary" style={{ flex: 1 }}>
            {i18n.t("guardian.trustees.title")}
          </Text>
          {/* Replay the guardian intro (founder 2026-11-21 "replay button"). */}
          <TourTarget id="guardianHelp">
            <IconButton icon={HelpCircle} label={i18n.t("guardian.help")} testID="guardian-help" onPress={() => tour.start("guardian")} />
          </TourTarget>
        </View>

        <TourTarget id="guardianList" style={{ gap: 14 }}>
        {rows.length === 0 ? (
          <Text variant="body" color="muted" testID="trustees-empty">
            {i18n.t("guardian.trustees.empty")}
          </Text>
        ) : (
          rows.map((t) => (
            <Card
              key={t.contactId}
              testID={`trustee-${t.contactId}`}
              onPress={t.journey ? () => router.navigate({ pathname: "/(guardian)/monitor/[journeyId]", params: { journeyId: t.journey!.id, name: t.name } }) : undefined}
              style={{ gap: 10 }}
            >
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                <Text variant="bodyStrong" color="primary">
                  {t.name}
                </Text>
                <StatusChip state={(t.journey?.state ?? "idle") as any} />
              </View>
              {t.journey ? (
                <Text variant="caption" color="muted">
                  {t.journey.from} → {t.journey.to}
                </Text>
              ) : (
                <Text variant="caption" color="faint">
                  {i18n.t("guardian.trustees.notTravelling")}
                </Text>
              )}
            </Card>
          ))
        )}
        </TourTarget>
      </ScrollView>
    </Screen>
  );
}
