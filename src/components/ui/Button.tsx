import React from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, type ViewStyle } from "react-native";
import { RADII, SPACING, TOUCH_TARGET_MIN, TYPOGRAPHY, useTheme } from "@/theme";

export type ButtonVariant = "primary" | "secondary" | "danger" | "ghost";

interface ButtonProps {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  disabled?: boolean;
  loading?: boolean;
  style?: ViewStyle;
}

export const Button: React.FC<ButtonProps> = ({
  label,
  onPress,
  variant = "primary",
  disabled = false,
  loading = false,
  style,
}) => {
  const { colors } = useTheme();
  const bg =
    variant === "primary"
      ? colors.accentPrimary
      : variant === "danger"
      ? colors.statusDanger
      : variant === "secondary"
      ? colors.bgElevated
      : "transparent";
  const fg = variant === "primary" || variant === "danger" ? colors.onAccent : colors.textPrimary;
  const border = variant === "secondary" ? colors.borderSubtle : "transparent";

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [
        styles.base,
        { backgroundColor: bg, borderColor: border, opacity: disabled ? 0.5 : pressed ? 0.84 : 1 },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={fg} />
      ) : (
        <Text style={[TYPOGRAPHY.label, { color: fg, textAlign: "center" }]}>{label}</Text>
      )}
    </Pressable>
  );
};

const styles = StyleSheet.create({
  base: {
    minHeight: TOUCH_TARGET_MIN,
    minWidth: TOUCH_TARGET_MIN,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    borderRadius: RADII.button,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
});
