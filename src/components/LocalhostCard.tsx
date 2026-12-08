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
import * as DocumentPicker from "expo-document-picker";
import { Ionicons } from "@expo/vector-icons";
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
  const [status, setStatus] = useState<LocalhostStatus | null>(null);
  const [installing, setInstalling] = useState(false);
  const [progressMsg, setProgressMsg] = useState("");
  const [progressPct, setProgressPct] = useState(0);

  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [wsTab, setWsTab] = useState<"terminal" | "files">("terminal");
  const [shellRunning, setShellRunning] = useState(false);
  const [output, setOutput] = useState("");
  const [cmdInput, setCmdInput] = useState("");
  const scrollRef = useRef<ScrollView | null>(null);

  // Local File Browser & Editor State
  const [cwd, setCwd] = useState("/root");
  const [files, setFiles] = useState<LocalFileEntry[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [editingPath, setEditingPath] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");
  const [newItemMode, setNewItemMode] = useState<"file" | "folder" | null>(null);
  const [newItemName, setNewItemName] = useState("");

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
      setOutput((prev) => (prev + String(ev.data || "")).slice(-18000));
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
      Alert.alert("Localhost Ready", "Ubuntu 24.04 ARM64 installed! Open Localhost to use Terminal, Files, or install the Dev Stack.");
    } catch (e: any) {
      Alert.alert("Install Failed", e?.message || "Could not install Ubuntu rootfs.");
    } finally {
      setInstalling(false);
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
          setOutput("");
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
            <Text style={styles.sub}>Ubuntu ARM64 • Files & Editor • Node 22 • Python • Canvas • Sharp</Text>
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

      {/* Full Localhost Workspace Modal (Terminal + Files + Code Editor) */}
      <Modal visible={workspaceOpen} animationType="slide" onRequestClose={() => setWorkspaceOpen(false)}>
        <View style={styles.modalRoot}>
          <View style={styles.modalHdr}>
            <View style={styles.titleRow}>
              <Ionicons name="cube-outline" size={18} color="#7C3AED" />
              <Text style={styles.title}>Localhost — Ubuntu ARM64</Text>
            </View>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <TouchableOpacity
                style={[styles.tabPill, wsTab === "terminal" && styles.tabPillOn]}
                onPress={() => void openWorkspace("terminal")}
              >
                <Text style={styles.btnTxt}>Terminal</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.tabPill, wsTab === "files" && styles.tabPillOn]}
                onPress={() => void openWorkspace("files")}
              >
                <Text style={styles.btnTxt}>Files</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.iconBtn} onPress={() => { setWorkspaceOpen(false); void refresh(); }}>
                <Ionicons name="close-outline" size={18} color="#FFF" />
              </TouchableOpacity>
            </View>
          </View>

          {wsTab === "terminal" ? (
            <>
              <ScrollView ref={scrollRef} style={styles.consoleBox} contentContainerStyle={{ padding: 10 }}>
                <Text style={styles.consoleTxt} selectable>{output || "Starting Ubuntu shell..."}</Text>
              </ScrollView>
              <View style={styles.inputBar}>
                <TextInput
                  value={cmdInput}
                  onChangeText={setCmdInput}
                  onSubmitEditing={sendCommand}
                  placeholder="bash command (node, python3, git, pm2...)"
                  placeholderTextColor="#64748B"
                  style={styles.cmdInp}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                <TouchableOpacity style={styles.sendBtn} onPress={sendCommand}>
                  <Ionicons name="return-down-back-outline" size={18} color="#FFF" />
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.iconBtn, { borderColor: "#EF4444" }]}
                  onPress={async () => { await stopLocalShell(LOCAL_SESSION_ID); setShellRunning(false); }}
                >
                  <Ionicons name="stop-outline" size={16} color="#EF4444" />
                </TouchableOpacity>
              </View>
            </>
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
                      <View key={item.path} style={styles.fileRow}>
                        <TouchableOpacity style={styles.fileMain} onPress={() => void handleOpenFile(item)}>
                          <Ionicons
                            name={item.isDir ? "folder-outline" : "document-text-outline"}
                            size={18}
                            color={item.isDir ? "#F59E0B" : "#C4B5FD"}
                          />
                          <View style={{ flex: 1 }}>
                            <Text style={styles.fileName} numberOfLines={1}>{item.name}</Text>
                            <Text style={styles.fileMeta}>{item.isDir ? "Folder" : `${(item.size / 1024).toFixed(1)} KB`}</Text>
                          </View>
                        </TouchableOpacity>
                        <TouchableOpacity style={styles.delBtn} onPress={() => handleDeleteEntry(item)}>
                          <Ionicons name="trash-outline" size={15} color="#EF4444" />
                        </TouchableOpacity>
                      </View>
                    ))
                  )}
                </ScrollView>
              )}
            </View>
          )}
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
  iconBtn: { width: 40, height: 40, borderRadius: 10, backgroundColor: "#121218", borderWidth: 1, borderColor: "#262630", alignItems: "center", justifyContent: "center" },
  tabPill: { paddingHorizontal: 12, height: 38, borderRadius: 10, backgroundColor: "#121218", borderWidth: 1, borderColor: "#262630", justifyContent: "center" },
  tabPillOn: { backgroundColor: "#7C3AED", borderColor: "#7C3AED" },
  modalRoot: { flex: 1, backgroundColor: "#050507", paddingTop: 42 },
  modalHdr: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 12, paddingBottom: 10, borderBottomWidth: 1, borderBottomColor: "#1E1E24" },
  consoleBox: { flex: 1, backgroundColor: "#050507" },
  consoleTxt: { color: "#E2E8F0", fontFamily: "monospace", fontSize: 12, lineHeight: 18 },
  inputBar: { flexDirection: "row", alignItems: "center", gap: 8, padding: 10, borderTopWidth: 1, borderTopColor: "#1E1E24", backgroundColor: "#0B0B0F" },
  cmdInp: { flex: 1, backgroundColor: "#050507", color: "#FFF", borderWidth: 1, borderColor: "#1E1E24", borderRadius: 10, paddingHorizontal: 12, height: 44, fontFamily: "monospace", fontSize: 13 },
  sendBtn: { width: 44, height: 44, borderRadius: 10, backgroundColor: "#7C3AED", alignItems: "center", justifyContent: "center" },
  fileBar: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 10 },
  pathTxt: { flex: 1, color: "#E2E8F0", fontFamily: "monospace", fontSize: 12, fontWeight: "700" },
  fileRow: { flexDirection: "row", alignItems: "center", backgroundColor: "#0B0B0F", borderRadius: 12, borderWidth: 1, borderColor: "#1E1E24", padding: 10, marginBottom: 8 },
  fileMain: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10 },
  fileName: { color: "#FFFFFF", fontSize: 13, fontWeight: "600" },
  fileMeta: { color: "#94A3B8", fontSize: 11, fontFamily: "monospace" },
  delBtn: { padding: 8 },
  editorHdr: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 10 },
  editorArea: { flex: 1, backgroundColor: "#0B0B0F", color: "#E2E8F0", borderRadius: 12, borderWidth: 1, borderColor: "#1E1E24", padding: 12, fontFamily: "monospace", fontSize: 12, lineHeight: 18 },
});
