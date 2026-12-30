import { useEffect, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { shouldGatePaywall } from "../lib/free-tier";
import { trackEvent } from "../lib/analytics";
import { replaceRoute } from "../lib/routes";
import { useTranslation } from "../lib/i18n";
import { tokens } from "../theme";
import { AsyncScreenState } from "./AsyncScreenState";
import { ThemedStatusBar } from "./ThemedStatusBar";
import { BackLabel } from "./BackLabel";

/** Mount the exercise only after the existing quota check completes.
 * Neither an automatic speaker nor a tap can begin a gated lesson early.
 * Intro lessons bypass this component, retaining the first-value policy.
 */
export function ScenarioAccess({ scenarioId, children }: { scenarioId: string; children: ReactNode }) {
  const router = useRouter();
  const { t } = useTranslation();
  const [attempt, setAttempt] = useState(0);
  const [access, setAccess] = useState<"loading" | "ready" | "error">("loading");
  useEffect(() => {
    let cancelled = false;
    setAccess("loading");
    void shouldGatePaywall().then((gated) => {
      if (cancelled) return;
      if (gated) {
        void trackEvent("paywall_triggered_by_free_quota", { scenario_id: scenarioId }).catch(() => {});
        replaceRoute(router, "/paywall?from=quota");
      } else setAccess("ready");
    }).catch(() => { if (!cancelled) setAccess("error"); });
    return () => { cancelled = true; };
  }, [scenarioId, router, attempt]);

  if (access === "ready") return <>{children}</>;
  return (
    <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
      <ThemedStatusBar />
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} style={styles.exit} accessibilityRole="button" accessibilityLabel={t("common.back")}>
          <BackLabel style={styles.back}>{t("common.back")}</BackLabel>
        </Pressable>
      </View>
      <AsyncScreenState status={access} onRetry={() => setAttempt((n) => n + 1)} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: tokens.bg.app },
  header: { paddingHorizontal: 20, paddingTop: 8, alignItems: "flex-start" },
  exit: { minWidth: 44, minHeight: 44, justifyContent: "center" },
  back: { color: tokens.text.secondary, fontSize: 14, fontWeight: tokens.weight.semibold },
});
