import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { RADII, SPACING, TYPOGRAPHY, useTheme } from "@/theme";

export type ToastTone = "ok" | "warn" | "danger";

export const Toast: React.FC<{ visible: boolean; message: string; tone?: ToastTone }> = ({
  visible,
  message,
  tone = "ok",
}) => {
  const { colors } = useTheme();
  if (!visible) return null;
  const stripe = tone === "danger" ? colors.statusDanger : tone === "warn" ? colors.statusWarn : colors.statusOk;
  return (
    <View style={[styles.toast, { backgroundColor: colors.bgElevated, borderColor: colors.borderSubtle, borderLeftColor: stripe }]}>
      <Text style={[TYPOGRAPHY.body, { color: colors.textPrimary }]}>{message}</Text>
    </View>
  );
};

const styles = StyleSheet.create({
  toast: {
    position: "absolute",
    left: SPACING.lg,
    right: SPACING.lg,
    bottom: 84,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    borderRadius: RADII.button,
    borderWidth: 1,
    borderLeftWidth: 4,
    zIndex: 100,
  },
});
