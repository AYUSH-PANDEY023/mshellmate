import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import * as DocumentPicker from "expo-document-picker";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { TerminalWebView } from "@/components/TerminalWebView";
import { useAppStore } from "@/store/useAppStore";
import {
  deleteLocalPath,
  DEV_STACK_SETUP_CMD,
  getLocalhostStatus,
  importPhoneFile,
  installLocalhostUbuntu,
  listLocalFiles,
  localhostEmitter,
  mkdirLocal,
  readLocalFile,
  resetLocalhost,
  startLocalShell,
  stopLocalShell,
  writeLocalFile,
  writeLocalShell,
  type LocalFileEntry,
  type LocalhostStatus,
} from "@/services/localhostService";
import { startKeepAliveService } from "@/services/opsManagerService";

const LOCAL_SESSION_ID = "localhost_main";

export function LocalhostCard() {
  const insets = useSafeAreaInsets();
  const { fontSize, setFontSize, theme, fontFamily, keywordRules } = useAppStore();

  const [status, setStatus] = useState<LocalhostStatus | null>(null);
  const [installing, setInstalling] = useState(false);
  const [progressMsg, setProgressMsg] = useState("");
  const [progressPct, setProgressPct] = useState(0);

  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [wsTab, setWsTab] = useState<"terminal" | "files">("terminal");
  const [shellRunning, setShellRunning] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  // Lossless chunk streaming into TerminalWebView (prevents React deduplicating identical keystrokes)
  const [streamChunk, setStreamChunk] = useState<string | null>(null);
  const pendingBufRef = useRef<string>("");
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Local File Browser & Editor State
  const [cwd, setCwd] = useState("/root");
  const [files, setFiles] = useState<LocalFileEntry[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [editingPath, setEditingPath] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");
  const [newItemMode, setNewItemMode] = useState<"file" | "folder" | null>(null);
  const [newItemName, setNewItemName] = useState("");

  const pushToTerminal = (data: string) => {
    if (!data) return;
    pendingBufRef.current += data;
    if (flushTimerRef.current) return;
    flushTimerRef.current = setTimeout(() => {
      flushTimerRef.current = null;
      const chunk = pendingBufRef.current;
      pendingBufRef.current = "";
      if (chunk) {
        setStreamChunk(chunk);
        // Reset to null on next tick so subsequent identical single-char echoes always trigger xterm write
        setTimeout(() => {
          setStreamChunk((curr) => (curr === chunk ? null : curr));
        }, 0);
      }
    }, 12);
  };

  const refresh = async () => {
    const st = await getLocalhostStatus();
    setStatus(st);
  };

  const loadFiles = async (dir = cwd) => {
    setLoadingFiles(true);
    try {
      const list = await listLocalFiles(dir);
      setCwd(dir);
      setFiles(list);
    } catch (e: any) {
      Alert.alert("Local Files Error", e?.message || "Failed to list directory");
    } finally {
      setLoadingFiles(false);
    }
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
      pushToTerminal(String(ev.data || ""));
    });
    const cSub = localhostEmitter.addListener("ShellMate:LocalClose", (ev: any) => {
      if (ev?.sessionId !== LOCAL_SESSION_ID) return;
      setShellRunning(false);
    });
    return () => {
      pSub.remove();
      dSub.remove();
      cSub.remove();
      if (flushTimerRef.current) clearTimeout(flushTimerRef.current);
    };
  }, []);

  const handleInstallUbuntu = async () => {
    setInstalling(true);
    setProgressPct(2);
    setProgressMsg("Starting Ubuntu 24.04 ARM64 setup...");
    try {
      await installLocalhostUbuntu();
      await refresh();
      Alert.alert("Localhost Ready", "Ubuntu 24.04 ARM64 installed! Open Localhost to use Terminal, Files, or install the Dev Stack.");
    } catch (e: any) {
      Alert.alert("Install Failed", e?.message || "Could not install Ubuntu rootfs.");
    } finally {
      setInstalling(false);
    }
  };

  const launchShell = async (initialCmd?: string) => {
    try {
      startKeepAliveService("Localhost Ubuntu");
      await startLocalShell(LOCAL_SESSION_ID);
      setShellRunning(true);
      pushToTerminal("\x1b[1;35m● MshellMate Localhost\x1b[0m \x1b[90m(Ubuntu 24.04 ARM64 • Interactive PTY)\x1b[0m\r\n");
      if (initialCmd) {
        setTimeout(() => writeLocalShell(LOCAL_SESSION_ID, initialCmd + "\n"), 650);
      }
    } catch (e: any) {
      Alert.alert("Localhost Shell Error", e?.message || "Failed to start local Ubuntu shell.");
    }
  };

  const openWorkspace = async (tab: "terminal" | "files" = "terminal", initialCmd?: string) => {
    setWsTab(tab);
    setWorkspaceOpen(true);
    if (tab === "files") {
      void loadFiles(cwd);
      return;
    }
    if (!shellRunning) {
      await launchShell(initialCmd);
    } else if (initialCmd) {
      writeLocalShell(LOCAL_SESSION_ID, initialCmd + "\n");
    }
  };

  const handleRestartShell = async () => {
    try {
      await stopLocalShell(LOCAL_SESSION_ID);
    } catch {
      // ignore if already stopped
    }
    setShellRunning(false);
    pushToTerminal("\r\n\x1b[36m↻ Restarting Ubuntu shell...\x1b[0m\r\n");
    await launchShell();
  };

  const handleOpenFile = async (entry: LocalFileEntry) => {
    if (entry.isDir) {
      void loadFiles(entry.path);
      return;
    }
    try {
      const content = await readLocalFile(entry.path);
      setEditingPath(entry.path);
      setEditingText(content);
    } catch (e: any) {
      Alert.alert("Cannot Open File", e?.message || "File may be binary or > 512 KB.");
    }
  };

  const handleSaveEditor = async () => {
    if (!editingPath) return;
    try {
      await writeLocalFile(editingPath, editingText);
      Alert.alert("Saved", `Updated ${editingPath}`);
      setEditingPath(null);
      void loadFiles(cwd);
    } catch (e: any) {
      Alert.alert("Save Failed", e?.message || "Could not save file.");
    }
  };

  const handleCreateItem = async () => {
    const name = newItemName.trim().replace(/^\/+/, "");
    if (!name || !newItemMode) return;
    const target = `${cwd.replace(/\/$/, "")}/${name}`;
    try {
      if (newItemMode === "folder") await mkdirLocal(target);
      else await writeLocalFile(target, "");
      setNewItemMode(null);
      setNewItemName("");
      await loadFiles(cwd);
      if (newItemMode === "file") {
        setEditingPath(target);
        setEditingText("");
      }
    } catch (e: any) {
      Alert.alert("Create Failed", e?.message || "Error");
    }
  };

  const handleImportFromPhone = async () => {
    try {
      const picked = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true });
      if (picked.canceled || !picked.assets?.[0]) return;
      const a = picked.assets[0];
      await importPhoneFile(a.uri, cwd, a.name || `imported_${Date.now()}`);
      Alert.alert("Imported", `Copied ${a.name} into ${cwd}`);
      void loadFiles(cwd);
    } catch (e: any) {
      Alert.alert("Import Failed", e?.message || "Could not import file.");
    }
  };

  const handleDeleteEntry = (entry: LocalFileEntry) => {
    Alert.alert("Delete Item?", `Delete ${entry.name}?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          await deleteLocalPath(entry.path);
          void loadFiles(cwd);
        },
      },
    ]);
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
          setStreamChunk(null);
          await refresh();
        },
      },
    ]);
  };

  if (!status) return null;

  const badgeText = !status.hasProot
    ? "PRoot Missing"
    : !status.installed
    ? "Not Installed"
    : status.nodeReady && status.canvasReady
    ? "Dev Stack Ready"
    : "Ubuntu Ready";

  const badgeColor =
    status.nodeReady && status.canvasReady ? "#22C55E" : status.installed ? "#7C3AED" : "#F59E0B";

  return (
    <View style={styles.card}>
      <View style={styles.topRow}>
        <View style={styles.titleRow}>
          <Ionicons name="phone-portrait-outline" size={18} color="#7C3AED" />
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>Localhost (On-Device Linux)</Text>
            <Text style={styles.sub}>Ubuntu ARM64 • Full PTY Terminal • Files • Node • Python</Text>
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
          <TouchableOpacity style={[styles.primaryBtn, { flex: 1 }]} onPress={() => void openWorkspace("terminal")}>
            <Ionicons name="terminal-outline" size={16} color="#FFF" />
            <Text style={styles.btnTxt}>Terminal</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.secondaryBtn, { flex: 1 }]} onPress={() => void openWorkspace("files")}>
            <Ionicons name="folder-open-outline" size={16} color="#C4B5FD" />
            <Text style={styles.secTxt}>Local Files</Text>
          </TouchableOpacity>
          {!status.nodeReady || !status.canvasReady ? (
            <TouchableOpacity style={styles.iconBtn} onPress={() => void openWorkspace("terminal", DEV_STACK_SETUP_CMD)}>
              <Ionicons name="construct-outline" size={16} color="#22C55E" />
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity style={styles.iconBtn} onPress={handleReset}>
            <Ionicons name="trash-outline" size={16} color="#EF4444" />
          </TouchableOpacity>
        </View>
      )}

      {/* Full Localhost Workspace Modal (xterm.js Terminal + Files + Code Editor) */}
      <Modal visible={workspaceOpen} animationType="slide" onRequestClose={() => setWorkspaceOpen(false)}>
        <KeyboardAvoidingView
          style={[styles.modalRoot, { paddingTop: Math.max(insets.top, 8), paddingBottom: Math.max(insets.bottom, 4) }]}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          <View style={styles.modalHdr}>
            <View style={[styles.titleRow, { flex: 1 }]}>
              <Ionicons name="cube-outline" size={18} color="#7C3AED" />
              <View style={{ flex: 1 }}>
                <Text style={styles.title} numberOfLines={1}>Localhost — Ubuntu</Text>
                <Text style={styles.hdrSub} numberOfLines={1}>
                  {shellRunning ? "● PTY Connected" : "○ Stopped"}
                </Text>
              </View>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <TouchableOpacity
                style={[styles.tabPill, wsTab === "terminal" && styles.tabPillOn]}
                onPress={() => void openWorkspace("terminal")}
              >
                <Text style={styles.btnTxt}>Term</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.tabPill, wsTab === "files" && styles.tabPillOn]}
                onPress={() => void openWorkspace("files")}
              >
                <Text style={styles.btnTxt}>Files</Text>
              </TouchableOpacity>
              {wsTab === "terminal" ? (
                <>
                  <TouchableOpacity style={styles.iconBtn} onPress={() => setSearchOpen((v) => !v)}>
                    <Ionicons name="search-outline" size={16} color={searchOpen ? "#A855F7" : "#CBD5E1"} />
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.iconBtn} onPress={() => void handleRestartShell()}>
                    <Ionicons name="refresh-outline" size={16} color="#22C55E" />
                  </TouchableOpacity>
                </>
              ) : null}
              <TouchableOpacity style={styles.iconBtn} onPress={() => { setWorkspaceOpen(false); void refresh(); }}>
                <Ionicons name="close-outline" size={18} color="#FFF" />
              </TouchableOpacity>
            </View>
          </View>

          {wsTab === "terminal" ? (
            <View style={{ flex: 1 }}>
              <TerminalWebView
                sessionId={LOCAL_SESSION_ID}
                incomingData={streamChunk}
                fontSize={fontSize}
                fontFamily={fontFamily}
                theme={theme}
                keywordRules={keywordRules}
                searchOpen={searchOpen}
                onCloseSearch={() => setSearchOpen(false)}
                onToggleSearch={() => setSearchOpen((v) => !v)}
                onFontSizeChange={setFontSize}
                onInput={(data) => {
                  if (!shellRunning) {
                    void launchShell();
                    return;
                  }
                  writeLocalShell(LOCAL_SESSION_ID, data);
                }}
                onResize={() => {
                  // FitAddon handles terminal viewport cleanly inside WebView
                }}
              />
            </View>
          ) : editingPath ? (
            <View style={{ flex: 1, padding: 12 }}>
              <View style={styles.editorHdr}>
                <Text style={styles.pathTxt} numberOfLines={1}>{editingPath}</Text>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <TouchableOpacity style={styles.tabPill} onPress={() => setEditingPath(null)}>
                    <Text style={styles.btnTxt}>Back</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[styles.tabPill, { backgroundColor: "#16A34A", borderColor: "#16A34A" }]} onPress={() => void handleSaveEditor()}>
                    <Text style={styles.btnTxt}>Save</Text>
                  </TouchableOpacity>
                </View>
              </View>
              <TextInput
                value={editingText}
                onChangeText={setEditingText}
                multiline
                textAlignVertical="top"
                autoCapitalize="none"
                autoCorrect={false}
                style={styles.editorArea}
              />
            </View>
          ) : (
            <View style={{ flex: 1, padding: 12 }}>
              <View style={styles.fileBar}>
                <TouchableOpacity
                  style={styles.iconBtn}
                  onPress={() => {
                    const parent = cwd.split("/").slice(0, -1).join("/") || "/";
                    void loadFiles(parent);
                  }}
                >
                  <Ionicons name="arrow-up-outline" size={16} color="#FFF" />
                </TouchableOpacity>
                <Text style={styles.pathTxt} numberOfLines={1}>{cwd}</Text>
                <TouchableOpacity style={styles.iconBtn} onPress={() => setNewItemMode("file")}>
                  <Ionicons name="document-outline" size={16} color="#C4B5FD" />
                </TouchableOpacity>
                <TouchableOpacity style={styles.iconBtn} onPress={() => setNewItemMode("folder")}>
                  <Ionicons name="folder-outline" size={16} color="#F59E0B" />
                </TouchableOpacity>
                <TouchableOpacity style={styles.iconBtn} onPress={() => void handleImportFromPhone()}>
                  <Ionicons name="download-outline" size={16} color="#22C55E" />
                </TouchableOpacity>
              </View>

              {newItemMode ? (
                <View style={[styles.inputBar, { borderTopWidth: 0, paddingHorizontal: 0, marginBottom: 8 }]}>
                  <TextInput
                    value={newItemName}
                    onChangeText={setNewItemName}
                    placeholder={newItemMode === "folder" ? "New folder name..." : "New file name (e.g. app.js)..."}
                    placeholderTextColor="#64748B"
                    style={styles.cmdInp}
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                  <TouchableOpacity style={styles.sendBtn} onPress={() => void handleCreateItem()}>
                    <Ionicons name="checkmark-outline" size={18} color="#FFF" />
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.iconBtn} onPress={() => { setNewItemMode(null); setNewItemName(""); }}>
                    <Ionicons name="close-outline" size={16} color="#94A3B8" />
                  </TouchableOpacity>
                </View>
              ) : null}

              {loadingFiles ? (
                <ActivityIndicator style={{ marginTop: 24 }} color="#7C3AED" />
              ) : (
                <ScrollView style={{ flex: 1 }}>
                  {files.length === 0 ? (
                    <Text style={[styles.sub, { textAlign: "center", marginTop: 24 }]}>
                      Empty folder — create a file or tap the green icon to import from phone storage.
                    </Text>
                  ) : (
                    files.map((item) => (
                      <TouchableOpacity
                        key={item.path}
                        style={styles.fileRow}
                        onPress={() => void handleOpenFile(item)}
                        onLongPress={() => handleDeleteEntry(item)}
                      >
                        <Ionicons
                          name={item.isDir ? "folder" : "document-text-outline"}
                          size={18}
                          color={item.isDir ? "#F59E0B" : "#A78BFA"}
                        />
                        <View style={{ flex: 1 }}>
                          <Text style={styles.fileName} numberOfLines={1}>{item.name}</Text>
                          <Text style={styles.sub}>
                            {item.isDir ? "Folder" : `${(item.size / 1024).toFixed(1)} KB`}
                          </Text>
                        </View>
                        <TouchableOpacity onPress={() => handleDeleteEntry(item)} style={{ padding: 6 }}>
                          <Ionicons name="trash-outline" size={15} color="#EF4444" />
                        </TouchableOpacity>
                      </TouchableOpacity>
                    ))
                  )}
                </ScrollView>
              )}
            </View>
          )}
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: "#0B0B14",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(124,58,237,0.35)",
    padding: 12,
    marginBottom: 12,
  },
  topRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 10 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  title: { color: "#F8FAFC", fontWeight: "700", fontSize: 14 },
  sub: { color: "#94A3B8", fontSize: 11, marginTop: 2 },
  hdrSub: { color: "#22C55E", fontSize: 10, fontWeight: "600" },
  badge: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 },
  badgeTxt: { fontSize: 10, fontWeight: "700" },
  btnRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  primaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: "#7C3AED",
    borderRadius: 10,
    paddingVertical: 9,
    paddingHorizontal: 12,
  },
  secondaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: "rgba(124,58,237,0.14)",
    borderWidth: 1,
    borderColor: "rgba(124,58,237,0.4)",
    borderRadius: 10,
    paddingVertical: 9,
    paddingHorizontal: 12,
  },
  btnTxt: { color: "#FFF", fontWeight: "700", fontSize: 12 },
  secTxt: { color: "#C4B5FD", fontWeight: "700", fontSize: 12 },
  iconBtn: {
    borderWidth: 1,
    borderColor: "#1E1E30",
    backgroundColor: "#11111D",
    borderRadius: 9,
    padding: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  progWrap: { gap: 6 },
  progTrack: { height: 6, borderRadius: 99, backgroundColor: "#1E1E30", overflow: "hidden" },
  progFill: { height: "100%", backgroundColor: "#7C3AED" },
  progRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  progTxt: { color: "#CBD5E1", fontSize: 11, flex: 1 },
  modalRoot: { flex: 1, backgroundColor: "#05050A" },
  modalHdr: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderColor: "#1A1A2C",
    backgroundColor: "#090912",
    gap: 8,
  },
  tabPill: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#26263A",
    backgroundColor: "#11111E",
  },
  tabPillOn: { backgroundColor: "#7C3AED", borderColor: "#7C3AED" },
  inputBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    padding: 10,
    borderTopWidth: 1,
    borderColor: "#1A1A2C",
    backgroundColor: "#080810",
  },
  cmdInp: {
    flex: 1,
    backgroundColor: "#11111E",
    borderWidth: 1,
    borderColor: "#26263A",
    borderRadius: 10,
    color: "#F8FAFC",
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 13,
  },
  sendBtn: {
    backgroundColor: "#7C3AED",
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  fileBar: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 10 },
  pathTxt: { flex: 1, color: "#E2E8F0", fontSize: 12, fontFamily: "monospace" },
  fileRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderBottomWidth: 1,
    borderColor: "#141422",
  },
  fileName: { color: "#F8FAFC", fontSize: 13, fontWeight: "600" },
  editorHdr: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 8 },
  editorArea: {
    flex: 1,
    backgroundColor: "#0A0A14",
    borderWidth: 1,
    borderColor: "#1F1F33",
    borderRadius: 10,
    color: "#E2E8F0",
    fontFamily: "monospace",
    fontSize: 12,
    padding: 10,
  },
});
