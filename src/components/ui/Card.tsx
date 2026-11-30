import React from "react";
import { StyleSheet, View, type ViewStyle } from "react-native";
import { RADII, SPACING, useTheme } from "@/theme";

interface CardProps {
  children: React.ReactNode;
  stripeColor?: string;
  style?: ViewStyle;
}

export const Card: React.FC<CardProps> = ({ children, stripeColor, style }) => {
  const { colors } = useTheme();
  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.bgSurface, borderColor: colors.borderSubtle },
        stripeColor ? { borderLeftWidth: 4, borderLeftColor: stripeColor } : null,
        style,
      ]}
    >
      {children}
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    borderRadius: RADII.card,
    borderWidth: 1,
    padding: SPACING.lg,
  },
});
