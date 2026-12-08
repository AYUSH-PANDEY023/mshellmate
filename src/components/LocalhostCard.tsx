import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import {
  BOT_RUNTIME_SETUP_CMD,
  getLocalhostStatus,
  installLocalhostUbuntu,
  localhostEmitter,
  resetLocalhost,
  startLocalShell,
  stopLocalShell,
  writeLocalShell,
  type LocalhostStatus,
} from "@/services/localhostService";
import { startKeepAliveService } from "@/services/opsManagerService";

const LOCAL_SESSION_ID = "localhost_main";

export function LocalhostCard() {
  const [status, setStatus] = useState<LocalhostStatus | null>(null);
  const [installing, setInstalling] = useState(false);
  const [progressMsg, setProgressMsg] = useState("");
  const [progressPct, setProgressPct] = useState(0);

  const [consoleOpen, setConsoleOpen] = useState(false);
  const [shellRunning, setShellRunning] = useState(false);
  const [output, setOutput] = useState("");
  const [cmdInput, setCmdInput] = useState("");
  const scrollRef = useRef<ScrollView | null>(null);

  const refresh = async () => {
    const st = await getLocalhostStatus();
    setStatus(st);
  };

  useEffect(() => {
    void refresh();
    if (!localhostEmitter) return;
    const pSub = localhostEmitter.addListener("ShellMate:LocalhostProgress", (ev: any) => {
      setProgressPct(Number(ev?.percent || 0));
      setProgressMsg(String(ev?.message || ""));
    });
    const dSub = localhostEmitter.addListener("ShellMate:LocalData", (ev: any) => {
      if (ev?.sessionId !== LOCAL_SESSION_ID) return;
      setOutput((prev) => (prev + String(ev.data || "")).slice(-16000));
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: false }), 40);
    });
    const cSub = localhostEmitter.addListener("ShellMate:LocalClose", (ev: any) => {
      if (ev?.sessionId !== LOCAL_SESSION_ID) return;
      setShellRunning(false);
    });
    return () => {
      pSub.remove();
      dSub.remove();
      cSub.remove();
    };
  }, []);

  const handleInstallUbuntu = async () => {
    setInstalling(true);
    setProgressPct(2);
    setProgressMsg("Starting Ubuntu 24.04 ARM64 setup...");
    try {
      await installLocalhostUbuntu();
      await refresh();
      Alert.alert("Localhost Ready", "Ubuntu 24.04 ARM64 installed! Tap 'Setup Bot Runtime' to install Node 22, Canvas, Sharp, SQLite & PM2.");
    } catch (e: any) {
      Alert.alert("Install Failed", e?.message || "Could not install Ubuntu rootfs.");
    } finally {
      setInstalling(false);
    }
  };

  const openConsole = async (initialCmd?: string) => {
    setConsoleOpen(true);
    if (!shellRunning) {
      try {
        startKeepAliveService("Localhost Ubuntu");
        await startLocalShell(LOCAL_SESSION_ID);
        setShellRunning(true);
        setOutput("Connected to MshellMate Localhost (Ubuntu 24.04 ARM64 glibc)\n");
        if (initialCmd) {
          setTimeout(() => writeLocalShell(LOCAL_SESSION_ID, initialCmd + "\n"), 600);
        }
      } catch (e: any) {
        Alert.alert("Localhost Shell Error", e?.message || "Failed to start local Ubuntu shell.");
      }
    } else if (initialCmd) {
      writeLocalShell(LOCAL_SESSION_ID, initialCmd + "\n");
    }
  };

  const sendCommand = () => {
    const c = cmdInput.trim();
    if (!c) return;
    writeLocalShell(LOCAL_SESSION_ID, c + "\n");
    setCmdInput("");
  };

  const handleReset = () => {
    Alert.alert("Reset Localhost?", "This deletes the local Ubuntu filesystem inside MshellMate.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Reset",
        style: "destructive",
        onPress: async () => {
          await resetLocalhost();
          setShellRunning(false);
          setOutput("");
          await refresh();
        },
      },
    ]);
  };

  if (!status) return null;

  const badgeText = !status.hasProot
    ? "ARM64 APK Only"
    : !status.installed
    ? "Not Installed"
    : status.nodeReady && status.canvasReady
    ? "Bot Runtime Ready"
    : "Ubuntu Ready";

  const badgeColor =
    status.nodeReady && status.canvasReady ? "#22C55E" : status.installed ? "#7C3AED" : "#F59E0B";

  return (
    <View style={styles.card}>
      <View style={styles.topRow}>
        <View style={styles.titleRow}>
          <Ionicons name="phone-portrait-outline" size={18} color="#7C3AED" />
          <View>
            <Text style={styles.title}>Localhost (On-Device Ubuntu)</Text>
            <Text style={styles.sub}>Node 22 • Canvas • Sharp • SQLite • FFmpeg • PM2</Text>
          </View>
        </View>
        <View style={[styles.badge, { borderColor: badgeColor }]}>
          <Text style={[styles.badgeTxt, { color: badgeColor }]}>{badgeText}</Text>
        </View>
      </View>

      {installing ? (
        <View style={styles.progWrap}>
          <View style={styles.progTrack}>
            <View style={[styles.progFill, { width: `${Math.min(100, progressPct)}%` }]} />
          </View>
          <View style={styles.progRow}>
            <ActivityIndicator size="small" color="#7C3AED" />
            <Text style={styles.progTxt}>{progressMsg} ({progressPct}%)</Text>
          </View>
        </View>
      ) : !status.installed ? (
        <TouchableOpacity
          style={[styles.primaryBtn, !status.hasProot && { opacity: 0.5 }]}
          onPress={() => void handleInstallUbuntu()}
          disabled={!status.hasProot}
        >
          <Ionicons name="cloud-download-outline" size={16} color="#FFF" />
          <Text style={styles.btnTxt}>Install Standalone Ubuntu ARM64 (~30 MB)</Text>
        </TouchableOpacity>
      ) : (
        <View style={styles.btnRow}>
          <TouchableOpacity style={[styles.primaryBtn, { flex: 1 }]} onPress={() => void openConsole()}>
            <Ionicons name="terminal-outline" size={16} color="#FFF" />
            <Text style={styles.btnTxt}>Open Localhost</Text>
          </TouchableOpacity>
          {!status.nodeReady || !status.canvasReady ? (
            <TouchableOpacity
              style={[styles.secondaryBtn, { flex: 1 }]}
              onPress={() => void openConsole(BOT_RUNTIME_SETUP_CMD)}
            >
              <Ionicons name="construct-outline" size={16} color="#C4B5FD" />
              <Text style={styles.secTxt}>Setup Bot Runtime</Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity style={styles.iconBtn} onPress={handleReset}>
            <Ionicons name="trash-outline" size={16} color="#EF4444" />
          </TouchableOpacity>
        </View>
      )}

      {/* Interactive Localhost Console Modal */}
      <Modal visible={consoleOpen} animationType="slide" onRequestClose={() => setConsoleOpen(false)}>
        <View style={styles.modalRoot}>
          <View style={styles.modalHdr}>
            <View style={styles.titleRow}>
              <Ionicons name="terminal-outline" size={18} color="#22C55E" />
              <Text style={styles.title}>Localhost — Ubuntu 24.04 ARM64</Text>
            </View>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <TouchableOpacity
                style={styles.iconBtn}
                onPress={async () => {
                  await stopLocalShell(LOCAL_SESSION_ID);
                  setShellRunning(false);
                }}
              >
                <Ionicons name="stop-outline" size={16} color="#EF4444" />
              </TouchableOpacity>
              <TouchableOpacity style={styles.iconBtn} onPress={() => { setConsoleOpen(false); void refresh(); }}>
                <Ionicons name="close-outline" size={18} color="#FFF" />
              </TouchableOpacity>
            </View>
          </View>

          <ScrollView ref={scrollRef} style={styles.consoleBox} contentContainerStyle={{ padding: 10 }}>
            <Text style={styles.consoleTxt} selectable>{output || "Starting Ubuntu shell..."}</Text>
          </ScrollView>

          <View style={styles.inputBar}>
            <TextInput
              value={cmdInput}
              onChangeText={setCmdInput}
              onSubmitEditing={sendCommand}
              placeholder="Enter bash command (e.g. node -v, pm2 status, git clone ...)"
              placeholderTextColor="#64748B"
              style={styles.cmdInp}
              autoCapitalize="none"
              autoCorrect={false}
            />
            <TouchableOpacity style={styles.sendBtn} onPress={sendCommand}>
              <Ionicons name="return-down-back-outline" size={18} color="#FFF" />
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: "#0B0B0F", borderRadius: 16, padding: 12, borderWidth: 1, borderColor: "#26203A", marginBottom: 12 },
  topRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 10 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 8, flex: 1 },
  title: { color: "#FFFFFF", fontSize: 14, fontWeight: "700" },
  sub: { color: "#94A3B8", fontSize: 11, marginTop: 2 },
  badge: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3 },
  badgeTxt: { fontSize: 11, fontWeight: "700" },
  progWrap: { gap: 8 },
  progTrack: { height: 7, backgroundColor: "#1E1E24", borderRadius: 999, overflow: "hidden" },
  progFill: { height: "100%", backgroundColor: "#7C3AED" },
  progRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  progTxt: { color: "#CBD5E1", fontSize: 12 },
  btnRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  primaryBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, backgroundColor: "#7C3AED", minHeight: 44, borderRadius: 12, paddingHorizontal: 12 },
  secondaryBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, backgroundColor: "#141221", borderWidth: 1, borderColor: "#7C3AED", minHeight: 44, borderRadius: 12, paddingHorizontal: 10 },
  btnTxt: { color: "#FFFFFF", fontSize: 12, fontWeight: "700" },
  secTxt: { color: "#C4B5FD", fontSize: 12, fontWeight: "700" },
  iconBtn: { width: 42, height: 42, borderRadius: 10, backgroundColor: "#121218", borderWidth: 1, borderColor: "#262630", alignItems: "center", justifyContent: "center" },
  modalRoot: { flex: 1, backgroundColor: "#050507", paddingTop: 42 },
  modalHdr: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 14, paddingBottom: 10, borderBottomWidth: 1, borderBottomColor: "#1E1E24" },
  consoleBox: { flex: 1, backgroundColor: "#050507" },
  consoleTxt: { color: "#E2E8F0", fontFamily: "monospace", fontSize: 12, lineHeight: 18 },
  inputBar: { flexDirection: "row", alignItems: "center", gap: 8, padding: 10, borderTopWidth: 1, borderTopColor: "#1E1E24", backgroundColor: "#0B0B0F" },
  cmdInp: { flex: 1, backgroundColor: "#050507", color: "#FFF", borderWidth: 1, borderColor: "#1E1E24", borderRadius: 10, paddingHorizontal: 12, height: 44, fontFamily: "monospace", fontSize: 13 },
  sendBtn: { width: 44, height: 44, borderRadius: 10, backgroundColor: "#7C3AED", alignItems: "center", justifyContent: "center" },
});
