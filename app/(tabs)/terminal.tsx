import React, { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, Vibration, View } from "react-native";
import * as LocalAuthentication from "expo-local-authentication";
import { useNavigation, useRouter } from "expo-router";
import { useSettingsStore } from "@/store/useSettingsStore";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { TERMINAL_THEMES, TerminalWebView } from "@/components/TerminalWebView";
import type { TerminalThemeName } from "@/types/ssh";
import { DevOpsSuitePanel } from "@/components/DevOpsSuitePanel";
import { SshKeyManagerPanel } from "@/components/SshKeyManagerPanel";
import { LiveMetricsCard } from "@/components/LiveMetricsCard";
import { CommandGuardPanel } from "@/components/CommandGuardPanel";
import { analyzeCommandRisk } from "@/services/commandGuardService";
import { connectHost, disconnectSession, HostKeyVerificationError, promptForHostKey, resizeShell, sshEmitter, startShell, writeShell } from "@/services/sshService";
import { stopKeepAliveService } from "@/services/opsManagerService";
import { appendHostCommandHistory, getHostCommandHistory, getHostMetaMap, getSetting, listSnippets, saveSnippet, setSetting, updateHostMeta, type HostMeta } from "@/services/database";
import { useAppStore } from "@/store/useAppStore";
import { Button, Sheet } from "@/components/ui";
import { useTheme } from "@/theme";

export default function TerminalScreen() {
  const navigation = useNavigation();
  const router = useRouter();
  const { settings, hydrate: hydrateSettings } = useSettingsStore();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const { hosts, sessions, activeSessionId, snippets, setActiveSession, updateSession, removeSession, setSnippets, fontSize, setFontSize, theme, setTheme, fontFamily, setFontFamily, keywordRules, setKeywordRules } = useAppStore();

  const [streamChunk, setStreamChunk] = useState<Record<string, string>>({});
  const [immersive, setImmersive] = useState(true);
  const [kbOpen, setKbOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [kwInput, setKwInput] = useState("");
  const [toolsTab, setToolsTab] = useState<"sessions" | "snippets" | "devops" | "keys" | "metrics" | "guard">("sessions");
  const [newTitle, setNewTitle] = useState("");
  const [newCmd, setNewCmd] = useState("");
  const [hostMeta, setHostMeta] = useState<Record<string, HostMeta>>({});
  const [hostHistory, setHostHistory] = useState<string[]>([]);
  const [typedPrefix, setTypedPrefix] = useState("");
  const lineBufRef = useRef<Record<string, string>>({});
  const manualCloseRef = useRef<Set<string>>(new Set());
  const startupRanRef = useRef<Set<string>>(new Set());
  const [reconnectState, setReconnectState] = useState<Record<string, { active: boolean; attempt: number; max: number }>>({});
  const reconnectTimerRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const reconnectRunRef = useRef(new Map<string, object>());
  const reconnectingRef = useRef(new Set<string>());
  const [varPrompt, setVarPrompt] = useState<{ title: string; template: string; vars: string[]; values: Record<string, string> } | null>(null);
  const [vaultUnlocked, setVaultUnlocked] = useState(false);

  const active = sessions.find((s) => s.sessionId === activeSessionId) ?? null;
  const activeHost = useMemo(() => (active ? hosts.find((h) => h.id === active.hostId) ?? null : null), [active, hosts]);

  useEffect(() => {
    if (!active) return;
    setTypedPrefix(lineBufRef.current[active.sessionId] ?? "");
    void getHostCommandHistory(active.hostId).then(setHostHistory);
  }, [active?.sessionId, active?.hostId]);

  const resolveSnippetBuiltins = (raw: string) => {
    if (!activeHost) return raw;
    return raw
      .replace(/\{\{host\}\}/g, activeHost.host)
      .replace(/\{\{user\}\}/g, activeHost.username)
      .replace(/\{\{port\}\}/g, String(activeHost.port))
      .replace(/\{\{label\}\}/g, activeHost.label);
  };

  const executeSnippetResolved = (cmd: string) => {
    if (!active) return;
    const risk = analyzeCommandRisk(cmd);
    if (risk.risky) {
      Alert.alert("Risky Snippet", risk.reasons.join("\n") + "\n\nTip: " + risk.dryRunHint, [
        { text: "Cancel", style: "cancel" },
        { text: "Run Anyway", style: "destructive", onPress: () => { writeShell(active.sessionId, cmd + "\n"); setToolsOpen(false); } },
      ]);
    } else {
      writeShell(active.sessionId, cmd + "\n");
      setToolsOpen(false);
    }
  };

  const runSnippetTemplate = (title: string, rawTemplate: string) => {
    const withBuiltins = resolveSnippetBuiltins(rawTemplate);
    const matches = Array.from(withBuiltins.matchAll(/\{\{ask:([^}]+)\}\}/g)).map((m) => (m[1] ?? "").trim()).filter(Boolean);
    const uniqVars = Array.from(new Set(matches));
    if (uniqVars.length > 0 && settings.highlighting.snippetVariablePrompts) {
      const init: Record<string, string> = {};
      for (const v of uniqVars) init[v] = "";
      setVarPrompt({ title, template: withBuiltins, vars: uniqVars, values: init });
      return;
    }
    executeSnippetResolved(withBuiltins);
  };

  useEffect(() => {
    if (!active || active.status !== "connected") return;
    if (startupRanRef.current.has(active.sessionId)) return;
    const sidStartup = hostMeta[active.hostId]?.startupSnippetId;
    if (!sidStartup) return;
    const sn = snippets.find((x) => x.id === sidStartup);
    if (!sn) return;
    startupRanRef.current.add(active.sessionId);
    const cmd = resolveSnippetBuiltins(sn.command);
    if (!/\{\{ask:/.test(cmd) && !analyzeCommandRisk(cmd).risky) {
      setTimeout(() => writeShell(active.sessionId, cmd + "\n"), 450);
    }
  }, [active?.sessionId, active?.status, hostMeta, snippets]);

  const historyMatches = useMemo(() => {
    const q = typedPrefix.trim().toLowerCase();
    if (q.length < 2) return [];
    return hostHistory.filter((h) => h.toLowerCase().startsWith(q) && h !== typedPrefix.trim()).slice(0, 5);
  }, [hostHistory, typedPrefix]);

  const handleTerminalInput = (d: string) => {
    if (!active) return;
    writeShell(active.sessionId, d);
    let cur = lineBufRef.current[active.sessionId] ?? "";
    if (d === "\r" || d === "\n") {
      const cmd = cur.trim();
      cur = "";
      if (cmd && settings.security.saveCommandHistory) {
        void appendHostCommandHistory(active.hostId, cmd).then(setHostHistory);
      }
    } else if (d === "\x7f" || d === "\b") {
      cur = cur.slice(0, -1);
    } else if (d.startsWith("\x1b")) {
      // ignore escape sequences
    } else {
      cur += d.replace(/[\r\n]/g, "");
    }
    lineBufRef.current[active.sessionId] = cur;
    setTypedPrefix(cur);
  };

  useEffect(() => {
    void listSnippets().then(setSnippets);
    void getHostMetaMap().then(setHostMeta);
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
    const subClose = sshEmitter.addListener("ShellMate:Close", (ev: { sessionId: string }) => {
      const sid = ev.sessionId;
      if (manualCloseRef.current.has(sid)) {
        manualCloseRef.current.delete(sid);
        return;
      }
      const sess = useAppStore.getState().sessions.find((x) => x.sessionId === sid);
      const hostCfg = sess ? useAppStore.getState().hosts.find((h) => h.id === sess.hostId) : null;
      const connCfg = useSettingsStore.getState().settings.connection;
      if (!sess || !hostCfg || !hostCfg.autoReconnect || !connCfg.autoReconnect) {
        updateSession(sid, { status: "disconnected" });
        return;
      }
      updateSession(sid, { status: "disconnected" });
      setStreamChunk((prev) => ({ ...prev, [sid]: "\r\n\x1b[33m[Connection lost — auto-reconnecting...]\x1b[0m\r\n" }));
      const run = {};
      reconnectRunRef.current.set(sid, run);
      const attemptReconnect = (attempt: number) => {
        if (reconnectRunRef.current.get(sid) !== run) return;
        if (attempt > connCfg.maxRetries) {
          reconnectRunRef.current.delete(sid);
          setReconnectState((prev) => ({ ...prev, [sid]: { active: false, attempt, max: connCfg.maxRetries } }));
          updateSession(sid, { status: "error", error: "Auto-reconnect failed after max retries." });
          return;
        }
        setReconnectState((prev) => ({ ...prev, [sid]: { active: true, attempt, max: connCfg.maxRetries } }));
        const delay = Math.min(30000, connCfg.backoffSec * 1000 * Math.pow(2, attempt - 1));
        reconnectTimerRef.current[sid] = setTimeout(async () => {
          if (reconnectRunRef.current.get(sid) !== run) return;
          reconnectingRef.current.add(sid);
          try {
            const connected = await connectHost(sid, { ...hostCfg, keepAliveMs: connCfg.keepAliveSec * 1000 }, useAppStore.getState().hosts);
            if (reconnectRunRef.current.get(sid) !== run) {
              await disconnectSession(sid);
              return;
            }
            await startShell(sid, 80, 24);
            if (reconnectRunRef.current.get(sid) !== run) {
              await disconnectSession(sid);
              return;
            }
            reconnectRunRef.current.delete(sid);
            updateSession(sid, { status: "connected", error: undefined, fingerprint: connected.fingerprint });
            setReconnectState((prev) => ({ ...prev, [sid]: { active: false, attempt: 0, max: connCfg.maxRetries } }));
            setStreamChunk((prev) => ({ ...prev, [sid]: "\r\n\x1b[32m[Reconnected]\x1b[0m\r\n" }));
          } catch (error) {
            if (reconnectRunRef.current.get(sid) !== run) return;
            if (error instanceof HostKeyVerificationError) {
              reconnectRunRef.current.delete(sid);
              updateSession(sid, { status: "error", error: error.message });
              setReconnectState((prev) => ({ ...prev, [sid]: { active: false, attempt, max: connCfg.maxRetries } }));
            } else {
              attemptReconnect(attempt + 1);
            }
          } finally {
            reconnectingRef.current.delete(sid);
          }
        }, delay);
      };
      attemptReconnect(1);
    });
    return () => {
      sub.remove();
      subClose.remove();
      Object.values(reconnectTimerRef.current).forEach(clearTimeout);
      reconnectRunRef.current.clear();
    };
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
      {(reconnectState[active.sessionId]?.active || (activeHost && ["error", "disconnected"].includes(active.status))) ? (
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: "#422006", paddingHorizontal: 10, paddingVertical: 5 }}>
          <Text style={{ color: "#FDE68A", fontSize: 11, fontWeight: "700" }}>
            {reconnectState[active.sessionId]?.active
              ? `Reconnecting (${reconnectState[active.sessionId]?.attempt}/${reconnectState[active.sessionId]?.max})...`
              : "Disconnected"}
          </Text>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Pressable onPress={() => {
              clearTimeout(reconnectTimerRef.current[active.sessionId]);
              reconnectRunRef.current.delete(active.sessionId);
              setReconnectState((prev) => ({ ...prev, [active.sessionId]: { active: false, attempt: 0, max: 0 } }));
            }}>
              <Text style={{ color: "#FCA5A5", fontSize: 11, fontWeight: "700" }}>Cancel</Text>
            </Pressable>
            <Pressable onPress={async () => {
              if (!activeHost || reconnectingRef.current.has(active.sessionId)) return;
              clearTimeout(reconnectTimerRef.current[active.sessionId]);
              const run = {};
              reconnectRunRef.current.set(active.sessionId, run);
              reconnectingRef.current.add(active.sessionId);
              updateSession(active.sessionId, { status: "connecting", error: undefined });
              setReconnectState((prev) => ({ ...prev, [active.sessionId]: { active: false, attempt: 0, max: 0 } }));
              try {
                const strict = useSettingsStore.getState().settings.connection.hostKeyPolicy === "strict";
                const connected = await connectHost(active.sessionId, activeHost, hosts, strict ? undefined : promptForHostKey);
                if (reconnectRunRef.current.get(active.sessionId) !== run) {
                  await disconnectSession(active.sessionId);
                  return;
                }
                await startShell(active.sessionId, 80, 24);
                if (reconnectRunRef.current.get(active.sessionId) !== run) {
                  await disconnectSession(active.sessionId);
                  return;
                }
                updateSession(active.sessionId, { status: "connected", error: undefined, fingerprint: connected.fingerprint });
                setReconnectState((prev) => ({ ...prev, [active.sessionId]: { active: false, attempt: 0, max: 0 } }));
              } catch (error) {
                if (reconnectRunRef.current.get(active.sessionId) === run) {
                  updateSession(active.sessionId, { status: "error", error: error instanceof Error ? error.message : "Reconnect failed." });
                }
              } finally {
                if (reconnectRunRef.current.get(active.sessionId) === run) reconnectRunRef.current.delete(active.sessionId);
                reconnectingRef.current.delete(active.sessionId);
              }
            }}>
              <Text style={{ color: "#86EFAC", fontSize: 11, fontWeight: "700" }}>Retry Now</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
      {historyMatches.length > 0 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ maxHeight: 30, backgroundColor: "#0B0B10", borderBottomWidth: 1, borderBottomColor: "#14141A" }} contentContainerStyle={{ gap: 6, paddingHorizontal: 8, alignItems: "center" }}>
          {historyMatches.map((cmd, idx) => (
            <Pressable
              key={`${cmd}_${idx}`}
              onPress={() => {
                const backspaces = "\x7f".repeat(typedPrefix.length);
                writeShell(active.sessionId, backspaces + cmd);
                lineBufRef.current[active.sessionId] = cmd;
                setTypedPrefix(cmd);
              }}
              style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, backgroundColor: "#181824", borderWidth: 1, borderColor: "#2E2E3E" }}
            >
              <Text numberOfLines={1} style={{ color: "#C084FC", fontSize: 11, fontFamily: "monospace" }}>{cmd}</Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}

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
          onInput={handleTerminalInput}
          onResize={(c, r) => resizeShell(active.sessionId, c, r)}
          onFontSizeChange={updateFont}
          hardwareShortcuts={settings.keyboard.hardwareShortcuts}
          onToggleSearch={() => setSearchOpen((v) => !v)}
          onBell={() => {
            if (settings.terminal.bell === "haptic") Vibration.vibrate(25);
            else if (settings.terminal.bell === "notification") Vibration.vibrate([0, 40, 60, 40]);
          }}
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
            <TouchableOpacity key={t} style={[styles.sheetTab, { paddingHorizontal: 12 }, toolsTab === t && styles.sheetTabAct]} onPress={async () => {
              if (t === "keys" && settings.security.biometricVaultLock && !vaultUnlocked) {
                try {
                  const hasHw = await LocalAuthentication.hasHardwareAsync();
                  if (hasHw) {
                    const res = await LocalAuthentication.authenticateAsync({ promptMessage: "Unlock SSH Key Vault" });
                    if (!res.success) return;
                  }
                } catch {}
                setVaultUnlocked(true);
              }
              setToolsTab(t);
            }}>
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
                  manualCloseRef.current.add(s.sessionId);
                  clearTimeout(reconnectTimerRef.current[s.sessionId]);
                  reconnectRunRef.current.delete(s.sessionId);
                  await disconnectSession(s.sessionId).finally(() => manualCloseRef.current.delete(s.sessionId));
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
            <TextInput placeholder="Cmd (supports {{host}}, {{user}}, {{ask:name}})" placeholderTextColor="#64748B" value={newCmd} onChangeText={setNewCmd} style={styles.inp} autoCapitalize="none" />
            <Button label="Save Snippet" onPress={async () => {
              if (!newTitle.trim() || !newCmd.trim()) return;
              await saveSnippet({ id: `sn_${Date.now()}`, title: newTitle.trim(), command: newCmd.trim(), category: "Custom" });
              setNewTitle(""); setNewCmd("");
              setSnippets(await listSnippets());
            }} style={{ marginBottom: 10 }} />
            {snippets.map((sn) => {
              const isStartup = hostMeta[active.hostId]?.startupSnippetId === sn.id;
              return (
                <View key={sn.id} style={styles.sessRow}>
                  <TouchableOpacity style={{ flex: 1 }} onPress={() => runSnippetTemplate(sn.title, sn.command)}>
                    <Text style={{ color: "#FFF", fontWeight: "700", fontSize: 13 }}>{sn.title}</Text>
                    <Text style={{ color: "#8A8F98", fontFamily: "monospace", fontSize: 11 }}>{sn.command}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => void updateHostMeta(active.hostId, { startupSnippetId: isStartup ? null : sn.id }).then(setHostMeta)}
                    style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, backgroundColor: isStartup ? "#3B0764" : "#181820", marginRight: 8 }}
                  >
                    <Text style={{ color: isStartup ? "#E9D5FF" : "#94A3B8", fontSize: 10, fontWeight: "700" }}>{isStartup ? "Startup ✓" : "Startup"}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => runSnippetTemplate(sn.title, sn.command)}>
                    <Text style={{ color: "#A855F7", fontWeight: "700", fontSize: 12 }}>Run</Text>
                  </TouchableOpacity>
                </View>
              );
            })}
          </View>
        ) : null}

        {toolsTab === "devops" ? (
          <View style={{ minHeight: 360 }}>
            <DevOpsSuitePanel
              key={active.sessionId}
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
      <Sheet visible={Boolean(varPrompt)} title={varPrompt ? `Snippet: ${varPrompt.title}` : "Variables"} onClose={() => setVarPrompt(null)}>
        {varPrompt?.vars.map((v) => (
          <View key={v} style={{ marginBottom: 8 }}>
            <Text style={{ color: "#94A3B8", fontSize: 11, fontFamily: "monospace", marginBottom: 4 }}>{v}</Text>
            <TextInput
              placeholder={`Enter ${v}`}
              placeholderTextColor="#64748B"
              value={varPrompt.values[v] || ""}
              onChangeText={(txt) => setVarPrompt((prev) => prev ? { ...prev, values: { ...prev.values, [v]: txt } } : null)}
              style={styles.inp}
              autoCapitalize="none"
            />
          </View>
        ))}
        <Button
          label="Run Command"
          onPress={() => {
            if (!varPrompt) return;
            let resolved = varPrompt.template;
            for (const v of varPrompt.vars) {
              resolved = resolved.split(`{{ask:${v}}}`).join(varPrompt.values[v] || "");
            }
            setVarPrompt(null);
            executeSnippetResolved(resolved);
          }}
        />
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
