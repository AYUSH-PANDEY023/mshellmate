import "../src/crashCatcher";
import { ThemeProvider } from "@/theme";
import React, { Component, useEffect, useRef, useState } from "react";
import { Alert, AppState, NativeModules, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { useSettingsStore } from "@/store/useSettingsStore";
import { Stack } from "expo-router";
import * as LocalAuthentication from "expo-local-authentication";
import { StatusBar } from "expo-status-bar";

class AppErrorBoundary extends Component<{ children: React.ReactNode }, { err: string | null }> {
  state = { err: null as string | null };
  static getDerivedStateFromError(e: any) { return { err: String(e?.message || e) }; }
  render() {
    if (this.state.err) {
      return (
        <View style={styles.lockScreen}>
          <Text style={styles.title}>⚠️ App Error</Text>
          <ScrollView style={{ maxHeight: 260, marginBottom: 16 }}>
            <Text style={{ color: "#FCA5A5", fontSize: 12 }}>{this.state.err}</Text>
          </ScrollView>
          <TouchableOpacity style={styles.btn} onPress={() => this.setState({ err: null })}>
            <Text style={styles.btnText}>Reload Screen</Text>
          </TouchableOpacity>
        </View>
      );
    }
    return this.props.children;
  }
}

export default function RootLayout() {
  const [unlocked, setUnlocked] = useState(false);
  const bgAtRef = useRef<number>(0);

  const authenticate = async () => {
    try {
      const hasHw = await LocalAuthentication.hasHardwareAsync();
      if (!hasHw) { setUnlocked(true); return; }
      const res = await LocalAuthentication.authenticateAsync({ promptMessage: "Unlock MshellMate" });
      if (res.success) setUnlocked(true);
    } catch {
      setUnlocked(true);
    }
  };

  useEffect(() => {
    void useSettingsStore.getState().hydrate().then(() => {
      if (!useSettingsStore.getState().settings.security.biometricAppLock) {
        setUnlocked(true);
      } else {
        void authenticate();
      }
    });
    const sub = AppState.addEventListener("change", (next) => {
      const sec = useSettingsStore.getState().settings.security;
      if (!sec.biometricAppLock) return;
      if (next === "background" || next === "inactive") {
        bgAtRef.current = Date.now();
      } else if (next === "active" && bgAtRef.current > 0) {
        const elapsed = Date.now() - bgAtRef.current;
        bgAtRef.current = 0;
        if (elapsed >= sec.autoLockSec * 1000) {
          setUnlocked(false);
          void authenticate();
        }
      }
    });
    NativeModules.ShellMateSsh?.getLastCrash?.().then((c: string | null) => {
      if (c) Alert.alert("Last Crash Log", c.slice(0, 1200));
    }).catch(() => {});
    return () => sub.remove();
  }, []);

  if (!unlocked) {
    return (
      <View style={styles.lockScreen}>
        <StatusBar style="light" />
        <Text style={styles.title}>🔐 MshellMate Locked</Text>
        <TouchableOpacity style={styles.btn} onPress={() => void authenticate()}>
          <Text style={styles.btnText}>Unlock with Biometrics / PIN</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <AppErrorBoundary>
      <StatusBar style="light" />
      <ThemeProvider><Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: "#05070E" } }} /></ThemeProvider>
    </AppErrorBoundary>
  );
}

const styles = StyleSheet.create({
  lockScreen: { flex: 1, backgroundColor: "#05070E", justifyContent: "center", alignItems: "center", padding: 24 },
  title: { color: "#F8FAFC", fontSize: 22, fontWeight: "700", marginBottom: 16 },
  btn: { backgroundColor: "#7C3AED", paddingHorizontal: 20, paddingVertical: 12, borderRadius: 10 },
  btnText: { color: "#FFF", fontWeight: "700" },
});
