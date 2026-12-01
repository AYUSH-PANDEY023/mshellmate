import React, { useEffect, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { TerminalWebView } from "@/components/TerminalWebView";
import { disconnectSession, resizeShell, sshEmitter, writeShell } from "@/services/sshService";
import { stopKeepAliveService } from "@/services/opsManagerService";
import { listSnippets, saveSnippet } from "@/services/database";
import { useAppStore } from "@/store/useAppStore";
import { Button, Sheet } from "@/components/ui";
import { useTheme } from "@/theme";

export default function TerminalScreen() {
  const { colors } = useTheme();
  const { sessions, activeSessionId, snippets, setActiveSession, removeSession, setSnippets, fontSize, setFontSize, theme } = useAppStore();
  const [streamChunk, setStreamChunk] = useState<Record<string, string>>({});
  const [snipOpen, setSnipOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newCmd, setNewCmd] = useState("");

  useEffect(() => {
    void listSnippets().then(setSnippets);
    if (!sshEmitter) return;
    const sub = sshEmitter.addListener("ShellMate:Data", (ev: { sessionId: string; data: string }) => {
      setStreamChunk((prev) => ({ ...prev, [ev.sessionId]: ev.data }));
    });
    return () => sub.remove();
  }, []);

  const active = sessions.find((s) => s.sessionId === activeSessionId) ?? null;

  if (!active) {
    return (
      <View style={[styles.emptyWrap, { backgroundColor: colors.bgCanvas }]}>
        <Text style={styles.emptyText}>No active SSH session. Connect to a host from the Hosts tab.</Text>
      </View>
    );
  }

  return (
    <View style={[styles.root, { backgroundColor: colors.bgCanvas }]}>
      <View style={[styles.tabBar, { backgroundColor: colors.bgSurface, borderBottomColor: colors.borderSubtle }]}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          {sessions.map((s) => (
            <View key={s.sessionId} style={[styles.tab, { backgroundColor: s.sessionId === active.sessionId ? colors.accentPrimary : colors.bgElevated }]}>
              <TouchableOpacity onPress={() => setActiveSession(s.sessionId)}>
                <Text style={styles.tabText}>{s.label}</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={async () => { await disconnectSession(s.sessionId); removeSession(s.sessionId); if (sessions.length <= 1) stopKeepAliveService(); }}>
                <Text style={styles.closeText}> ✕</Text>
              </TouchableOpacity>
            </View>
          ))}
        </ScrollView>
        <TouchableOpacity onPress={() => setSnipOpen(true)} style={[styles.zoomBtn, { backgroundColor: colors.bgElevated }]}>
          <Text style={styles.zoomText}>Snippets</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => setFontSize(fontSize - 1)} style={[styles.zoomBtn, { backgroundColor: colors.bgElevated }]}><Text style={styles.zoomText}>A-</Text></TouchableOpacity>
        <TouchableOpacity onPress={() => setFontSize(fontSize + 1)} style={[styles.zoomBtn, { backgroundColor: colors.bgElevated }]}><Text style={styles.zoomText}>A+</Text></TouchableOpacity>
      </View>

      {active.error ? <Text style={styles.errBanner}>{active.error}</Text> : null}

      {active.status === "connecting" ? (
        <View style={styles.emptyWrap}>
          <ActivityIndicator size="large" color={colors.accentPrimary} />
          <Text style={[styles.emptyText, { marginTop: 12 }]}>Connecting to {active.label}...</Text>
        </View>
      ) : (
        <TerminalWebView
          sessionId={active.sessionId}
          incomingData={streamChunk[active.sessionId] ?? null}
          fontSize={fontSize}
          theme={theme}
          onInput={(d) => writeShell(active.sessionId, d)}
          onResize={(c, r) => resizeShell(active.sessionId, c, r)}
        />
      )}

      <Sheet visible={snipOpen} title="Command Snippets" onClose={() => setSnipOpen(false)}>
        <TextInput placeholder="Snippet title (e.g. Restart Bot)" placeholderTextColor={colors.textSecondary} value={newTitle} onChangeText={setNewTitle} style={[styles.inp, { backgroundColor: colors.bgElevated, color: colors.textPrimary, borderColor: colors.borderSubtle }]} />
        <TextInput placeholder="Command (e.g. pm2 restart seraphine)" placeholderTextColor={colors.textSecondary} value={newCmd} onChangeText={setNewCmd} style={[styles.inp, { backgroundColor: colors.bgElevated, color: colors.textPrimary, borderColor: colors.borderSubtle }]} autoCapitalize="none" />
        <Button label="Save Snippet" onPress={async () => {
          if (!newTitle.trim() || !newCmd.trim()) return;
          await saveSnippet({ id: `sn_${Date.now()}`, title: newTitle.trim(), command: newCmd.trim(), category: "Custom" });
          setNewTitle(""); setNewCmd("");
          setSnippets(await listSnippets());
        }} style={{ marginBottom: 12 }} />
        {snippets.map((sn) => (
          <TouchableOpacity key={sn.id} style={[styles.snipCard, { backgroundColor: colors.bgElevated, borderColor: colors.borderSubtle }]} onPress={() => {
            writeShell(active.sessionId, sn.command + "\n");
            setSnipOpen(false);
          }}>
            <Text style={{ color: colors.textPrimary, fontWeight: "700", fontSize: 13 }}>{sn.title}</Text>
            <Text style={{ color: colors.textSecondary, fontFamily: "monospace", fontSize: 11, marginTop: 2 }}>{sn.command}</Text>
          </TouchableOpacity>
        ))}
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  emptyWrap: { flex: 1, justifyContent: "center", alignItems: "center", padding: 24 },
  emptyText: { color: "#8A8F98", textAlign: "center" },
  tabBar: { flexDirection: "row", alignItems: "center", paddingHorizontal: 8, paddingVertical: 6, borderBottomWidth: 1 },
  tab: { flexDirection: "row", alignItems: "center", paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, marginRight: 6 },
  tabText: { color: "#FFF", fontSize: 12, fontWeight: "700" },
  closeText: { color: "#FCA5A5", fontSize: 12, fontWeight: "700", marginLeft: 4 },
  zoomBtn: { paddingHorizontal: 8, paddingVertical: 6, borderRadius: 6, marginLeft: 4 },
  zoomText: { color: "#E2E8F0", fontSize: 11, fontWeight: "700" },
  errBanner: { backgroundColor: "#7F1D1D", color: "#FECACA", padding: 8, fontSize: 12 },
  inp: { borderWidth: 1, borderRadius: 10, padding: 10, marginBottom: 8 },
  snipCard: { borderWidth: 1, borderRadius: 10, padding: 10, marginBottom: 8 },
});
