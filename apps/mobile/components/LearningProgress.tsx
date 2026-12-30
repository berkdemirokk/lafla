import { practice } from "../theme/practice";
import { StyleSheet, Text, View } from "react-native";
import { tokens } from "../theme";

/** Visible and accessible progress; value represents completed work, not a forecast. */
export function LearningProgress({ label, detail, current, total }: {
  label: string; detail: string; current: number; total: number;
}) {
  const max = Math.max(1, total);
  const now = Math.max(0, Math.min(max, current));
  return (
    <View style={styles.progress} accessible accessibilityRole="progressbar"
      accessibilityLabel={label} accessibilityValue={{ min: 0, max, now, text: detail }}>
      <View style={styles.row} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        <Text style={styles.label}>{label}</Text>
        <Text style={styles.detail}>{detail}</Text>
      </View>
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${(now / max) * 100}%` }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  progress: { gap: 8, alignSelf: "stretch" },
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", gap: 6 },
  label: { fontSize: 14, fontWeight: tokens.weight.semibold, color: tokens.text.primary, flexShrink: 1 },
  detail: { fontSize: 13, fontWeight: tokens.weight.semibold, color: tokens.text.secondary, flexShrink: 1 },
  track: { height: 4, backgroundColor: tokens.bg.surfaceContainerHighest, borderRadius: 3, overflow: "hidden" },
  fill: { height: "100%", backgroundColor: practice.lagoon, borderRadius: 3 },
});
