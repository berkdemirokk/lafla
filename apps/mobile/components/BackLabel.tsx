// iOS-style back label: chevron + text. Pass the same style the old "← label" Text used.

import { StyleSheet, Text, View, type StyleProp, type TextStyle } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { tokens } from "../theme";

export function BackLabel({
  children,
  style,
}: {
  children: string;
  style?: StyleProp<TextStyle>;
}) {
  const color = StyleSheet.flatten(style)?.color ?? tokens.text.secondary;
  return (
    <View style={styles.row}>
      <Ionicons
        name="chevron-back"
        size={22}
        color={color as string}
        accessibilityElementsHidden
        importantForAccessibility="no"
      />
      <Text style={style}>{children}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", marginLeft: -6 },
});
