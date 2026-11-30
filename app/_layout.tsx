import React, { useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { Stack } from "expo-router";
import * as LocalAuthentication from "expo-local-authentication";
import { StatusBar } from "expo-status-bar";

export default function RootLayout() {
  const [unlocked, setUnlocked] = useState(false);

  const authenticate = async () => {
    try {
      const hasHw = await LocalAuthentication.hasHardwareAsync();
      if (!hasHw) { setUnlocked(true); return; }
      const res = await LocalAuthentication.authenticateAsync({ promptMessage: "Unlock ShellMate" });
      if (res.success) setUnlocked(true);
    } catch {
      setUnlocked(true);
    }
  };

  useEffect(() => { void authenticate(); }, []);

  if (!unlocked) {
    return (
      <View style={styles.lockScreen}>
        <StatusBar style="light" />
        <Text style={styles.title}>🔐 ShellMate Locked</Text>
        <TouchableOpacity style={styles.btn} onPress={() => void authenticate()}>
          <Text style={styles.btnText}>Unlock with Biometrics / PIN</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <>
      <StatusBar style="light" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: "#05070E" } }} />
    </>
  );
}

const styles = StyleSheet.create({
  lockScreen: { flex: 1, backgroundColor: "#05070E", justifyContent: "center", alignItems: "center", padding: 24 },
  title: { color: "#F8FAFC", fontSize: 22, fontWeight: "700", marginBottom: 16 },
  btn: { backgroundColor: "#7C3AED", paddingHorizontal: 20, paddingVertical: 12, borderRadius: 10 },
  btnText: { color: "#FFF", fontWeight: "700" },
});
