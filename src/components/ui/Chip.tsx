import React from "react";
import { Pressable, StyleSheet, Text, type ViewStyle } from "react-native";
import { RADII, SPACING, TYPOGRAPHY, useTheme } from "@/theme";

interface ChipProps {
  label: string;
  active?: boolean;
  onPress?: () => void;
  style?: ViewStyle;
}

export const Chip: React.FC<ChipProps> = ({ label, active = false, onPress, style }) => {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      hitSlop={6}
      accessibilityRole="button"
      style={[
        styles.chip,
        {
          backgroundColor: active ? colors.accentPrimary : colors.bgElevated,
          borderColor: active ? colors.accentPrimary : colors.borderSubtle,
        },
        style,
      ]}
    >
      <Text style={[TYPOGRAPHY.label, { color: active ? colors.onAccent : colors.textSecondary }]}>
        {label}
      </Text>
    </Pressable>
  );
};

const styles = StyleSheet.create({
  chip: {
    minHeight: 36,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderRadius: RADII.chip,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
});
