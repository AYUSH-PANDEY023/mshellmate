import React, { useEffect, useState } from "react";
import { ActivityIndicator, Alert, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { useNavigation, useRouter } from "expo-router";
import { useSettingsStore } from "@/store/useSettingsStore";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { TERMINAL_THEMES, TerminalWebView } from "@/components/TerminalWebView";
import type { TerminalFontFamily, TerminalThemeName } from "@/types/ssh";
import { DevOpsSuitePanel } from "@/components/DevOpsSuitePanel";
import { SshKeyManagerPanel } from "@/components/SshKeyManagerPanel";
import { LiveMetricsCard } from "@/components/LiveMetricsCard";
import { CommandGuardPanel } from "@/components/CommandGuardPanel";
import { analyzeCommandRisk } from "@/services/commandGuardService";
import { disconnectSession, resizeShell, sshEmitter, writeShell } from "@/services/sshService";
import { stopKeepAliveService } from "@/services/opsManagerService";
import { getSetting, listSnippets, saveSnippet, setSetting } from "@/services/database";
import { useAppStore } from "@/store/useAppStore";
import { Button, Sheet } from "@/components/ui";
import { useTheme } from "@/theme";

export default function TerminalScreen() {
  const navigation = useNavigation();
  const router = useRouter();
  const { settings, hydrate: hydrateSettings } = useSettingsStore();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const { sessions, activeSessionId, snippets, setActiveSession, removeSession, setSnippets, fontSize, setFontSize, theme, setTheme, fontFamily, setFontFamily, keywordRules, setKeywordRules } = useAppStore();

  const [streamChunk, setStreamChunk] = useState<Record<string, string>>({});
  const [immersive, setImmersive] = useState(true);
  const [kbOpen, setKbOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [kwInput, setKwInput] = useState("");
  const [toolsTab, setToolsTab] = useState<"sessions" | "snippets" | "devops" | "keys" | "metrics" | "guard">("sessions");
  const [newTitle, setNewTitle] = useState("");
  const [newCmd, setNewCmd] = useState("");

  const active = sessions.find((s) => s.sessionId === activeSessionId) ?? null;

  useEffect(() => {
    void listSnippets().then(setSnippets);
    void hydrateSettings();
    void getSetting("terminal_theme").then((v) => { if (v && v in TERMINAL_THEMES) setTheme(v as TerminalThemeName); });
    void getSetting("terminal_font_family").then((v) => { if (v === "monospace" || v === "JetBrains Mono" || v === "Fira Code") setFontFamily(v); });
    void getSetting("terminal_keywords").then((v) => { try { if (v) setKeywordRules(JSON.parse(v)); } catch {} });
    void getSetting("terminal_font_size").then((v) => {
      const n = Number(v);
      if (Number.isFinite(n) && n >= 9 && n <= 22) setFontSize(n);
    });
    const s1 = Keyboard.addListener("keyboardDidShow", () => setKbOpen(true));
    const s2 = Keyboard.addListener("keyboardDidHide", () => setKbOpen(false));
    return () => { s1.remove(); s2.remove(); };
  }, []);

  useEffect(() => {
    if (!sshEmitter) return;
    const sub = sshEmitter.addListener("ShellMate:Data", (ev: { sessionId: string; data: string }) => {
      setStreamChunk((prev) => ({ ...prev, [ev.sessionId]: ev.data }));
    });
    return () => sub.remove();
  }, []);

  // Hide app header & bottom tab bar while terminal is active & immersive
  useEffect(() => {
    const hideChrome = Boolean(active && immersive);
    navigation.setOptions({
      headerShown: !hideChrome,
      tabBarStyle: hideChrome
        ? { display: "none" }
        : { backgroundColor: colors.bgSurface, borderTopColor: colors.borderSubtle, height: 62, paddingBottom: 8, paddingTop: 6 },
    });
    return () => {
      navigation.setOptions({
        headerShown: true,
        tabBarStyle: { backgroundColor: colors.bgSurface, borderTopColor: colors.borderSubtle, height: 62, paddingBottom: 8, paddingTop: 6 },
      });
    };
  }, [active?.sessionId, immersive, colors.bgSurface, colors.borderSubtle, navigation]);

  const updateFont = (next: number) => {
    const clamped = Math.max(9, Math.min(22, next));
    setFontSize(clamped);
    void setSetting("terminal_font_size", String(clamped));
  };

  if (!active) {
    return (
      <View style={[styles.emptyWrap, { backgroundColor: colors.bgCanvas }]}>
        <Text style={{ color: colors.textSecondary, textAlign: "center" }}>
          No active SSH session. Connect to a host from the Hosts tab.
        </Text>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={[
        styles.root,
        {
          backgroundColor: "#000000",
          paddingTop: immersive ? insets.top : 0,
          paddingBottom: kbOpen ? 0 : immersive ? insets.bottom : 0,
        },
      ]}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      {/* Ultra-slim 22dp status strip */}
      <View style={styles.statusStrip}>
        <View style={styles.statusLeft}>
          <View style={[styles.dot, { backgroundColor: active.status === "connected" ? "#22C55E" : active.status === "error" ? "#EF4444" : "#F59E0B" }]} />
          <Text numberOfLines={1} style={styles.stripTxt}>{active.label}</Text>
          <Text style={styles.stripMeta}>• {active.status} • {fontSize}sp</Text>
        </View>
        <View style={styles.statusRight}>
          <Pressable onPress={() => setSearchOpen((v) => !v)} style={styles.stripBtn}>
            <Text style={styles.stripBtnTxt}>Find</Text>
          </Pressable>
          <Pressable onPress={() => router.push("/settings")} style={styles.stripBtn}><Text style={styles.stripBtnTxt}>Settings</Text></Pressable>
          <Pressable onPress={() => setToolsOpen(true)} style={styles.stripBtn}>
            <Text style={styles.stripBtnTxt}>Tools</Text>
          </Pressable>
          <Pressable onPress={() => setImmersive((v) => !v)} style={styles.stripBtn}>
            <Text style={styles.stripBtnTxt}>{immersive ? "Nav" : "Full"}</Text>
          </Pressable>
        </View>
      </View>

      {active.error ? <Text style={styles.errBanner}>{active.error}</Text> : null}

      {active.status === "connecting" ? (
        <View style={styles.emptyWrap}>
          <ActivityIndicator size="large" color={colors.accentPrimary} />
          <Text style={{ color: colors.textSecondary, marginTop: 10 }}>Connecting to {active.label}...</Text>
        </View>
      ) : (
        <TerminalWebView
          sessionId={active.sessionId}
          incomingData={streamChunk[active.sessionId] ?? null}
          fontSize={fontSize}
          fontFamily={fontFamily}
          theme={theme}
          keywordRules={keywordRules}
          searchOpen={searchOpen}
          onCloseSearch={() => setSearchOpen(false)}
          onInput={(d) => writeShell(active.sessionId, d)}
          onResize={(c, r) => resizeShell(active.sessionId, c, r)}
          onFontSizeChange={updateFont}
        />
      )}

      {/* Single Tools Bottom Sheet (Sessions, Snippets, Pro DevOps, Font) */}
      <Sheet visible={toolsOpen} title="Terminal Tools" onClose={() => setToolsOpen(false)}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 12 }} contentContainerStyle={{ gap: 6 }}>
          {([
            ["sessions", "Sessions"],
            ["snippets", "Snippets"],
            ["devops", "Pro Tools"],
            ["keys", "Keys"],
            ["metrics", "Metrics"],
            ["guard", "Guard"],
          ] as const).map(([t, lbl]) => (
            <TouchableOpacity key={t} style={[styles.sheetTab, { paddingHorizontal: 12 }, toolsTab === t && styles.sheetTabAct]} onPress={() => setToolsTab(t)}>
              <Text style={styles.sheetTabTxt}>{lbl}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        {toolsTab === "sessions" ? (
          <View style={{ gap: 8 }}>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Button label="Font A-" variant="secondary" onPress={() => updateFont(fontSize - 1)} style={{ flex: 1 }} />
              <Button label="Font A+" variant="secondary" onPress={() => updateFont(fontSize + 1)} style={{ flex: 1 }} />
              <Button label={immersive ? "Show Nav" : "Fullscreen"} variant="secondary" onPress={() => setImmersive((v) => !v)} style={{ flex: 1 }} />
            </View>
            <Text style={{ color: "#94A3B8", fontSize: 11, fontWeight: "700", marginTop: 4 }}>Theme</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
              {(Object.keys(TERMINAL_THEMES) as TerminalThemeName[]).map((tk) => (
                <TouchableOpacity
                  key={tk}
                  onPress={() => { setTheme(tk); void setSetting("terminal_theme", tk); }}
                  style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: theme === tk ? "#A855F7" : "#121218", borderWidth: 1, borderColor: "#1E1E24" }}
                >
                  <Text style={{ color: "#FFF", fontSize: 11, fontWeight: "700" }}>{TERMINAL_THEMES[tk].label}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <Text style={{ color: "#94A3B8", fontSize: 11, fontWeight: "700", marginTop: 4 }}>Font Family</Text>
            <View style={{ flexDirection: "row", gap: 6 }}>
              {(["monospace", "JetBrains Mono", "Fira Code"] as const).map((ff) => (
                <TouchableOpacity
                  key={ff}
                  onPress={() => { setFontFamily(ff); void setSetting("terminal_font_family", ff); }}
                  style={{ flex: 1, paddingVertical: 6, borderRadius: 8, backgroundColor: fontFamily === ff ? "#A855F7" : "#121218", borderWidth: 1, borderColor: "#1E1E24", alignItems: "center" }}
                >
                  <Text style={{ color: "#FFF", fontSize: 10, fontWeight: "700" }}>{ff === "monospace" ? "System" : ff}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <Text style={{ color: "#94A3B8", fontSize: 11, fontWeight: "700", marginTop: 4 }}>Keyword Highlights</Text>
            <View style={{ flexDirection: "row", gap: 6 }}>
              <TextInput placeholder="Regex/word (e.g. TIMEOUT)" placeholderTextColor="#64748B" value={kwInput} onChangeText={setKwInput} style={[styles.inp, { flex: 1, marginBottom: 0 }]} autoCapitalize="none" />
              <TouchableOpacity
                onPress={() => {
                  const pat = kwInput.trim();
                  if (!pat) return;
                  const next = [...keywordRules, { id: String(Date.now()), pattern: pat, color: "35", enabled: true }];
                  setKeywordRules(next);
                  setKwInput("");
                  void setSetting("terminal_keywords", JSON.stringify(next));
                }}
                style={{ paddingHorizontal: 12, justifyContent: "center", borderRadius: 10, backgroundColor: "#A855F7" }}
              >
                <Text style={{ color: "#FFF", fontSize: 11, fontWeight: "700" }}>Add</Text>
              </TouchableOpacity>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
              {keywordRules.map((kr) => (
                <TouchableOpacity
                  key={kr.id}
                  onPress={() => {
                    const next = keywordRules.filter((x) => x.id !== kr.id);
                    setKeywordRules(next);
                    void setSetting("terminal_keywords", JSON.stringify(next));
                  }}
                  style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, backgroundColor: "#121218", borderWidth: 1, borderColor: "#1E1E24" }}
                >
                  <Text style={{ color: "#E2E8F0", fontSize: 10, fontFamily: "monospace" }}>{kr.pattern} ✕</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            {sessions.map((s) => (
              <View key={s.sessionId} style={[styles.sessRow, { borderColor: s.sessionId === active.sessionId ? "#A855F7" : "#1E1E24" }]}>
                <TouchableOpacity style={{ flex: 1 }} onPress={() => { setActiveSession(s.sessionId); setToolsOpen(false); }}>
                  <Text style={{ color: "#FFF", fontWeight: "700", fontSize: 13 }}>{s.label}</Text>
                  <Text style={{ color: "#8A8F98", fontSize: 11 }}>{s.status}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={async () => {
                  await disconnectSession(s.sessionId);
                  removeSession(s.sessionId);
                  if (sessions.length <= 1) stopKeepAliveService();
                }}>
                  <Text style={{ color: "#EF4444", fontWeight: "700", paddingHorizontal: 8 }}>Close</Text>
                </TouchableOpacity>
              </View>
            ))}
          </View>
        ) : null}

        {toolsTab === "snippets" ? (
          <View>
            <TextInput placeholder="Snippet title" placeholderTextColor="#64748B" value={newTitle} onChangeText={setNewTitle} style={styles.inp} />
            <TextInput placeholder="Command (e.g. pm2 restart seraphine)" placeholderTextColor="#64748B" value={newCmd} onChangeText={setNewCmd} style={styles.inp} autoCapitalize="none" />
            <Button label="Save Snippet" onPress={async () => {
              if (!newTitle.trim() || !newCmd.trim()) return;
              await saveSnippet({ id: `sn_${Date.now()}`, title: newTitle.trim(), command: newCmd.trim(), category: "Custom" });
              setNewTitle(""); setNewCmd("");
              setSnippets(await listSnippets());
            }} style={{ marginBottom: 10 }} />
            {snippets.map((sn) => (
              <TouchableOpacity key={sn.id} style={styles.sessRow} onPress={() => {
                  const risk = analyzeCommandRisk(sn.command);
                  if (risk.risky) {
                    Alert.alert("Risky Snippet", risk.reasons.join("\n") + "\n\nTip: " + risk.dryRunHint, [
                      { text: "Cancel", style: "cancel" },
                      { text: "Run Anyway", style: "destructive", onPress: () => { writeShell(active.sessionId, sn.command + "\n"); setToolsOpen(false); } },
                    ]);
                  } else {
                    writeShell(active.sessionId, sn.command + "\n");
                    setToolsOpen(false);
                  }
                }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: "#FFF", fontWeight: "700", fontSize: 13 }}>{sn.title}</Text>
                  <Text style={{ color: "#8A8F98", fontFamily: "monospace", fontSize: 11 }}>{sn.command}</Text>
                </View>
                <Text style={{ color: "#A855F7", fontWeight: "700", fontSize: 12 }}>Run</Text>
              </TouchableOpacity>
            ))}
          </View>
        ) : null}

        {toolsTab === "devops" ? (
          <View style={{ minHeight: 360 }}>
            <DevOpsSuitePanel
              sessionId={active.status === "connected" ? active.sessionId : null}
              onExplainWithGemini={(txt) => {
                setToolsOpen(false);
                writeShell(active.sessionId, `# Copied error for Gemini (${txt.length} chars)\n`);
              }}
            />
          </View>
        ) : null}
        {toolsTab === "keys" ? (
          <SshKeyManagerPanel sessionId={active.status === "connected" ? active.sessionId : null} />
        ) : null}

        {toolsTab === "metrics" ? (
          <LiveMetricsCard sessionId={active.status === "connected" ? active.sessionId : null} />
        ) : null}

        {toolsTab === "guard" ? (
          <CommandGuardPanel
            onRunCommand={(cmd) => {
              writeShell(active.sessionId, cmd + "\n");
              setToolsOpen(false);
            }}
          />
        ) : null}
      </Sheet>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  emptyWrap: { flex: 1, justifyContent: "center", alignItems: "center", padding: 24 },
  statusStrip: { height: 22, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 8, backgroundColor: "#050507", borderBottomWidth: 1, borderBottomColor: "#14141A" },
  statusLeft: { flexDirection: "row", alignItems: "center", flex: 1, gap: 6 },
  statusRight: { flexDirection: "row", alignItems: "center", gap: 6 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  stripTxt: { color: "#E2E8F0", fontSize: 11, fontWeight: "700", maxWidth: 140 },
  stripMeta: { color: "#64748B", fontSize: 10, fontFamily: "monospace" },
  stripBtn: { paddingHorizontal: 7, paddingVertical: 1, borderRadius: 4, backgroundColor: "#121218", borderWidth: 1, borderColor: "#1E1E24" },
  stripBtnTxt: { color: "#C084FC", fontSize: 10, fontWeight: "700" },
  errBanner: { backgroundColor: "#7F1D1D", color: "#FECACA", padding: 6, fontSize: 11 },
  sheetTabs: { flexDirection: "row", gap: 6, marginBottom: 12 },
  sheetTab: { flex: 1, paddingVertical: 8, borderRadius: 8, backgroundColor: "#121218", borderWidth: 1, borderColor: "#1E1E24", alignItems: "center" },
  sheetTabAct: { backgroundColor: "#A855F7", borderColor: "#A855F7" },
  sheetTabTxt: { color: "#FFF", fontSize: 11, fontWeight: "700" },
  sessRow: { flexDirection: "row", alignItems: "center", backgroundColor: "#121218", borderWidth: 1, borderColor: "#1E1E24", borderRadius: 10, padding: 10, marginBottom: 8 },
  inp: { backgroundColor: "#121218", color: "#FFF", borderWidth: 1, borderColor: "#1E1E24", borderRadius: 10, padding: 10, marginBottom: 8 },
});
