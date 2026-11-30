import React from "react";
import { StyleSheet, View, type ViewStyle } from "react-native";
import { useResponsive } from "@/responsive";
import { SPACING } from "@/theme";

interface ResponsiveRowProps {
  children: React.ReactNode;
  gap?: number;
  stackOnCompact?: boolean;
  style?: ViewStyle;
}

export const ResponsiveRow: React.FC<ResponsiveRowProps> = ({
  children,
  gap = SPACING.md,
  stackOnCompact = false,
  style,
}) => {
  const { breakpoint, isLargeFont } = useResponsive();
  const stack = isLargeFont || (stackOnCompact && breakpoint === "compact");
  return (
    <View style={[{ flexDirection: stack ? "column" : "row", flexWrap: "wrap", gap }, style]}>
      {children}
    </View>
  );
};

export const CenteredContainer: React.FC<{ children: React.ReactNode; style?: ViewStyle }> = ({
  children,
  style,
}) => {
  const { maxContentWidth } = useResponsive();
  return <View style={[styles.center, { maxWidth: maxContentWidth }, style]}>{children}</View>;
};

const styles = StyleSheet.create({
  center: { width: "100%", alignSelf: "center" },
});
