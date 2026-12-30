import { practice } from "../theme/practice";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useTranslation } from "../lib/i18n";
import { tokens } from "../theme";

const BOTTOM_NAV_HEIGHT = 54;

type TabKey = "today" | "real-life" | "home" | "profile";

interface Tab {
  key: TabKey;
  labelKey: string;
  route: string;
  icon: "today" | "flash" | "albums" | "person-circle";
}

const TABS: ReadonlyArray<Tab> = [
  { key: "today", labelKey: "tabs.today", route: "/today", icon: "today" },
  { key: "real-life", labelKey: "tabs.real_life", route: "/real-life", icon: "flash" },
  { key: "home", labelKey: "tabs.home", route: "/home", icon: "albums" },
  { key: "profile", labelKey: "tabs.profile", route: "/profile", icon: "person-circle" },
];

export function TabBar({ active }: { active: TabKey }) {
  const router = useRouter();
  const { t } = useTranslation();

  return (
    <View style={[styles.nav, { minHeight: BOTTOM_NAV_HEIGHT }]}>
      {TABS.map((tab) => {
        const isActive = tab.key === active;
        const label = t(tab.labelKey);
        return (
          <Pressable
            key={tab.key}
            onPress={() => {
              if (!isActive) router.replace(tab.route as never);
            }}
            style={({ pressed }) => [
              styles.tab,
              pressed && !isActive && styles.tabPressed,
            ]}
            accessibilityRole="tab"
            accessibilityLabel={label}
            accessibilityHint={
              isActive
                ? t("tabs.selected_hint")
                : t("tabs.go_to", { tab: label })
            }
            accessibilityState={{ selected: isActive }}
          >
            <View style={[styles.glyph, isActive && styles.selected]}>
            <Ionicons
              name={isActive ? tab.icon : (`${tab.icon}-outline` as const)}
              size={24}
              color={isActive ? practice.lagoon : tokens.text.tertiary}
              accessibilityElementsHidden
              importantForAccessibility="no"
            />
            </View>
            <Text style={[styles.label, isActive && styles.labelActive]}>
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export const TAB_BAR_HEIGHT = BOTTOM_NAV_HEIGHT;

const styles = StyleSheet.create({
  nav: {
    flexDirection: "row",
    justifyContent: "space-around",
    alignItems: "center",
    paddingHorizontal: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: tokens.border.light,
    backgroundColor: tokens.bg.surfaceContainerLowest,
  },
  tab: {
    flex: 1,
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 6,
  },
  glyph: { width: 48, height: 28, alignItems: "center", justifyContent: "center", borderRadius: 14 },
  selected: { backgroundColor: tokens.brand.tertiarySoft },
  tabPressed: { opacity: 0.7 },
  label: {
    textAlign: "center",
    fontSize: 11,
    fontWeight: tokens.weight.semibold,
    color: tokens.text.tertiary,
    letterSpacing: 0,
    marginTop: 2,
  },
  labelActive: { color: practice.lagoon },
});
