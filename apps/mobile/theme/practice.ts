import { Platform, StyleSheet } from "react-native";
import { resolveAdaptiveColorForPlatform, tokens } from "./index";

// System type scales with the user's preferred size. Use ink for primary actions,
// lagoon for speech and progress, and Lafla berry for small highlights.
export const practice = {
  stage: "#073D42",
  mint: "#98F1D8",
  onStage: "#FFFFFF",
  lagoon: resolveAdaptiveColorForPlatform(Platform.OS, "#00696E", "#70DAD3"),
  ink: tokens.text.primary,
  paper: tokens.bg.surfaceContainer,
  separator: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: tokens.border.light },
  heading: { fontSize: 23, fontWeight: "600", color: tokens.text.primary },
  title: { fontSize: 17, fontWeight: "600", color: tokens.text.primary },
  body: { fontSize: 17, color: tokens.text.primary },
  note: { fontSize: 14, color: tokens.text.secondary },
  action: {
    flexDirection: "row", justifyContent: "center", alignItems: "center",
    minHeight: 50, paddingHorizontal: 16, paddingVertical: 12,
    gap: 9, borderRadius: 15, backgroundColor: tokens.text.primary,
  },
  actionLabel: { fontSize: 17, fontWeight: "600", color: tokens.text.onPrimary, textAlign: "center", flexShrink: 1 },
} as const;
