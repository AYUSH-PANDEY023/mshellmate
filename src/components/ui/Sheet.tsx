import React from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { RADII, SPACING, TYPOGRAPHY, useTheme } from "@/theme";

interface SheetProps {
  visible: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}

export const Sheet: React.FC<SheetProps> = ({ visible, title, onClose, children }) => {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={styles.backdrop}>
        <Pressable style={styles.dismissArea} onPress={onClose} />
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: colors.bgSurface,
              borderColor: colors.borderSubtle,
              paddingBottom: Math.max(SPACING.lg, insets.bottom + SPACING.md),
            },
          ]}
        >
          <View style={[styles.handle, { backgroundColor: colors.borderSubtle }]} />
          <Text style={[TYPOGRAPHY.titleMd, { color: colors.textPrimary, marginBottom: SPACING.md }]}>{title}</Text>
          <ScrollView showsVerticalScrollIndicator={false}>{children}</ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.65)", justifyContent: "flex-end" },
  dismissArea: { flex: 1 },
  sheet: {
    maxHeight: "85%",
    borderTopLeftRadius: RADII.sheet,
    borderTopRightRadius: RADII.sheet,
    borderTopWidth: 1,
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.md,
  },
  handle: { width: 36, height: 4, borderRadius: 2, alignSelf: "center", marginBottom: SPACING.md },
});
