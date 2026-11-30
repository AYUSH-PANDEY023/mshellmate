import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { SPACING, TYPOGRAPHY, useTheme } from "@/theme";
import { Button } from "./Button";

interface EmptyStateProps {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}

export const EmptyState: React.FC<EmptyStateProps> = ({ title, description, actionLabel, onAction }) => {
  const { colors } = useTheme();
  return (
    <View style={styles.wrap}>
      <Text style={[TYPOGRAPHY.titleMd, { color: colors.textPrimary, textAlign: "center" }]}>{title}</Text>
      <Text style={[TYPOGRAPHY.body, { color: colors.textSecondary, textAlign: "center", marginTop: SPACING.sm }]}>
        {description}
      </Text>
      {actionLabel && onAction ? (
        <Button label={actionLabel} onPress={onAction} style={{ marginTop: SPACING.lg }} />
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: { flex: 1, alignItems: "center", justifyContent: "center", padding: SPACING.xl },
});
