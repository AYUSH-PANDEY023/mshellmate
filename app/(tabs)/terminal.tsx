import React, { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { TerminalWebView } from "@/components/TerminalWebView";
import { disconnectSession, resizeShell, sshEmitter, writeShell } from "@/services/sshService";
import { useAppStore } from "@/store/useAppStore";

export default function TerminalScreen() {
  const { sessions, activeSessionId, setActiveSession, removeSession, fontSize, setFontSize, theme } = useAppStore();
  const [streamChunk, setStreamChunk] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!sshEmitter) return;
    const sub = sshEmitter.addListener("ShellMate:Data", (ev: { sessionId: string; data: string }) => {
      setStreamChunk((prev) => ({ ...prev, [ev.sessionId]: ev.data }));
    });
    return () => sub.remove();
  }, []);

  const active = sessions.find((s) => s.sessionId === activeSessionId) ?? null;

  if (!active) {
    return (
      <View style={styles.emptyWrap}>
        <Text style={styles.emptyText}>No active SSH session. Connect to a host from the Hosts tab.</Text>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <View style={styles.tabBar}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          {sessions.map((s) => (
            <View key={s.sessionId} style={[styles.tab, s.sessionId === active.sessionId && styles.tabActive]}>
              <TouchableOpacity onPress={() => setActiveSession(s.sessionId)}>
                <Text style={styles.tabText}>{s.label}</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={async () => { await disconnectSession(s.sessionId); removeSession(s.sessionId); }}>
                <Text style={styles.closeText}> ✕</Text>
              </TouchableOpacity>
            </View>
          ))}
        </ScrollView>
        <TouchableOpacity onPress={() => setFontSize(fontSize - 1)} style={styles.zoomBtn}><Text style={styles.zoomText}>A-</Text></TouchableOpacity>
        <TouchableOpacity onPress={() => setFontSize(fontSize + 1)} style={styles.zoomBtn}><Text style={styles.zoomText}>A+</Text></TouchableOpacity>
      </View>

      {active.error ? <Text style={styles.errBanner}>{active.error}</Text> : null}

      <TerminalWebView
        sessionId={active.sessionId}
        incomingData={streamChunk[active.sessionId] ?? null}
        fontSize={fontSize}
        theme={theme}
        onInput={(d) => writeShell(active.sessionId, d)}
        onResize={(c, r) => resizeShell(active.sessionId, c, r)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#000" },
  emptyWrap: { flex: 1, backgroundColor: "#05070E", justifyContent: "center", alignItems: "center", padding: 24 },
  emptyText: { color: "#94A3B8", textAlign: "center" },
  tabBar: { flexDirection: "row", alignItems: "center", backgroundColor: "#0B1020", paddingHorizontal: 8, paddingVertical: 6 },
  tab: { flexDirection: "row", alignItems: "center", backgroundColor: "#1E293B", paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, marginRight: 6 },
  tabActive: { backgroundColor: "#6D28D9" },
  tabText: { color: "#FFF", fontSize: 12, fontWeight: "700" },
  closeText: { color: "#FCA5A5", fontSize: 12, fontWeight: "700", marginLeft: 4 },
  zoomBtn: { paddingHorizontal: 8, paddingVertical: 4, backgroundColor: "#1E293B", borderRadius: 6, marginLeft: 4 },
  zoomText: { color: "#CBD5E1", fontSize: 11, fontWeight: "700" },
  errBanner: { backgroundColor: "#7F1D1D", color: "#FECACA", padding: 8, fontSize: 12 },
});
