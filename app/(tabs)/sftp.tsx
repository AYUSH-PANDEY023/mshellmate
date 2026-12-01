import React, { useEffect, useMemo, useState } from "react";
import { Alert, FlatList, Modal, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system";
import * as Sharing from "expo-sharing";
import { useRouter } from "expo-router";
import {
  chmodRemote, chownRemote, copyRemote, createRemoteDir, createRemoteFile,
  deleteRemoteEntry, downloadFile, listRemoteDir, readRemoteText, renameRemoteEntry,
  unzipRemote, uploadFile, zipRemote,
} from "@/services/sftpService";
import { sshEmitter } from "@/services/sshService";
import { useAppStore } from "@/store/useAppStore";
import { SessionSwitcherBar } from "@/components/SessionSwitcherBar";
import { useSftpStore } from "@/store/useSftpStore";
import { useEditorStore } from "@/store/useEditorStore";
import type { LocalEntry, RemoteEntry } from "@/types/sftp";

export default function SftpScreen() {
  const router = useRouter();
  const setOpenFile = useEditorStore((s) => s.setOpenFile);
  const { activeSessionId, sessions } = useAppStore();
  const { cwd, entries, viewMode, showHidden, sortBy, dualPane, transfers, setListing, setViewMode, toggleHidden, cycleSort, toggleDualPane, addTransfer, updateTransfer } = useSftpStore();
  const [filter, setFilter] = useState("");
  const [loading, setLoading] = useState(false);
  const [localFiles, setLocalFiles] = useState<LocalEntry[]>([]);
  const [previewText, setPreviewText] = useState<{ title: string; body: string } | null>(null);
  const [queueOpen, setQueueOpen] = useState(false);
  const [promptState, setPromptState] = useState<{ title: string; initial: string; onConfirm: (v: string) => Promise<void> } | null>(null);
  const [promptVal, setPromptVal] = useState("");

  const activeSession = sessions.find((s) => s.sessionId === activeSessionId && s.status === "connected") ?? null;

  const loadRemote = async (targetPath = cwd) => {
    if (!activeSession) return;
    setLoading(true);
    try {
      const res = await listRemoteDir(activeSession.sessionId, targetPath);
      setListing(res.cwd, res.entries);
    } catch (e: any) {
      Alert.alert("SFTP Error", e?.message || "Failed to list directory");
    } finally { setLoading(false); }
  };

  const loadLocal = async () => {
    const dir = FileSystem.documentDirectory || "";
    const names = await FileSystem.readDirectoryAsync(dir);
    const items: LocalEntry[] = await Promise.all(names.map(async (name) => {
      const uri = dir + name;
      const info = await FileSystem.getInfoAsync(uri);
      return { name, uri, isDir: Boolean((info as any).isDirectory), size: Number((info as any).size || 0) };
    }));
    setLocalFiles(items);
  };

  useEffect(() => { if (activeSession) void loadRemote(""); }, [activeSession?.sessionId]);
  useEffect(() => { if (dualPane) void loadLocal(); }, [dualPane]);
  useEffect(() => {
    if (!sshEmitter) return;
    const sub = sshEmitter.addListener("ShellMate:SftpProgress", (ev: { transferId: string; percent: number }) => {
      updateTransfer(ev.transferId, { percent: ev.percent });
    });
    return () => sub.remove();
  }, []);

  const visibleEntries = useMemo(() => {
    return entries
      .filter((e) => (showHidden ? true : !e.name.startsWith(".")))
      .filter((e) => (filter ? e.name.toLowerCase().includes(filter.toLowerCase()) : true))
      .sort((a, b) => {
        if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
        if (sortBy === "size") return b.size - a.size;
        if (sortBy === "mtime") return b.mtime - a.mtime;
        return a.name.localeCompare(b.name);
      });
  }, [entries, showHidden, filter, sortBy]);

  const runSaveToPhone = async (item: RemoteEntry) => {
    if (!activeSession) return;
    const perm = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
    if (!perm.granted) return;
    const transferId = `tx_${Date.now()}`;
    const tempPath = `${FileSystem.cacheDirectory}${item.name}`;
    addTransfer({ id: transferId, sessionId: activeSession.sessionId, direction: "download", localPath: tempPath, remotePath: item.path, fileName: item.name, percent: 0, status: "running" });
    try {
      await downloadFile(activeSession.sessionId, transferId, item.path, tempPath, false);
      const b64 = await FileSystem.readAsStringAsync(tempPath, { encoding: FileSystem.EncodingType.Base64 });
      const destUri = await FileSystem.StorageAccessFramework.createFileAsync(perm.directoryUri, item.name, "application/octet-stream");
      await FileSystem.writeAsStringAsync(destUri, b64, { encoding: FileSystem.EncodingType.Base64 });
      updateTransfer(transferId, { percent: 100, status: "done" });
      Alert.alert("Saved to Phone", `${item.name} saved to selected folder!`);
    } catch (e: any) {
      updateTransfer(transferId, { status: "error", error: e?.message });
      Alert.alert("Save Failed", e?.message || "Error");
    }
  };

  const runDownload = async (item: RemoteEntry, shareAfter = false) => {
    if (!activeSession) return;
    const transferId = `tx_${Date.now()}`;
    const localPath = `${FileSystem.documentDirectory}downloads/${item.name}`;
    addTransfer({ id: transferId, sessionId: activeSession.sessionId, direction: "download", localPath, remotePath: item.path, fileName: item.name, percent: 0, status: "running" });
    try {
      await downloadFile(activeSession.sessionId, transferId, item.path, localPath, false);
      updateTransfer(transferId, { percent: 100, status: "done" });
      if (shareAfter && await Sharing.isAvailableAsync()) await Sharing.shareAsync(localPath);
      else Alert.alert("Downloaded", localPath);
    } catch (e: any) {
      updateTransfer(transferId, { status: "error", error: e?.message });
      Alert.alert("Download Failed", e?.message || "Error");
    }
  };

  const handleUpload = async () => {
    if (!activeSession) return;
    const res = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true });
    if (res.canceled || !res.assets[0]) return;
    const asset = res.assets[0];
    const remotePath = cwd.endsWith("/") ? `${cwd}${asset.name}` : `${cwd}/${asset.name}`;
    const transferId = `tx_${Date.now()}`;
    addTransfer({ id: transferId, sessionId: activeSession.sessionId, direction: "upload", localPath: asset.uri, remotePath, fileName: asset.name, percent: 0, status: "running" });
    try {
      await uploadFile(activeSession.sessionId, transferId, asset.uri, remotePath, false);
      updateTransfer(transferId, { percent: 100, status: "done" });
      await loadRemote(cwd);
    } catch (e: any) {
      updateTransfer(transferId, { status: "error", error: e?.message });
      Alert.alert("Upload Failed", e?.message || "Error");
    }
  };

  const openActions = (item: RemoteEntry) => {
    Alert.alert(item.name, `${item.permissions} (${item.permissionsOctal}) • ${item.size} B`, [
      ...(!item.isDir ? [
        { text: "✏️ Open in Editor", onPress: async () => {
          try {
            const r = await readRemoteText(activeSession!.sessionId, item.path, 2 * 1024 * 1024);
            setOpenFile({ sessionId: activeSession!.sessionId, remotePath: item.path, content: r.content, openedMtime: r.mtime, dirty: false, selectedText: "" });
            router.push("/(tabs)/editor");
          } catch (e: any) { Alert.alert("Editor", e?.message || "Cannot open file"); }
        } },
        { text: "💾 Save to Phone Folder", onPress: () => void runSaveToPhone(item) },
        { text: "Preview Text", onPress: async () => {
          try {
            const r = await readRemoteText(activeSession!.sessionId, item.path);
            setPreviewText({ title: item.name, body: r.content });
          } catch (e: any) { Alert.alert("Preview", e?.message || "Cannot preview"); }
        } },
        { text: "Share", onPress: () => void runDownload(item, true) },
      ] : []),
      { text: "Rename", onPress: () => { setPromptVal(item.name); setPromptState({ title: "Rename to", initial: item.name, onConfirm: async (v) => { const parent = cwd.endsWith("/") ? cwd : `${cwd}/`; await renameRemoteEntry(activeSession!.sessionId, item.path, `${parent}${v}`); await loadRemote(cwd); } }); } },
      { text: "Copy", onPress: () => { setPromptVal(`${item.path}.copy`); setPromptState({ title: "Copy destination path", initial: `${item.path}.copy`, onConfirm: async (v) => { await copyRemote(activeSession!.sessionId, item.path, v); await loadRemote(cwd); } }); } },
      { text: "Chmod (e.g. 755)", onPress: () => { setPromptVal(item.permissionsOctal); setPromptState({ title: "Octal Mode", initial: item.permissionsOctal, onConfirm: async (v) => { await chmodRemote(activeSession!.sessionId, item.path, v); await loadRemote(cwd); } }); } },
      { text: "Chown (user:group)", onPress: () => { setPromptVal("ubuntu:ubuntu"); setPromptState({ title: "Owner:Group", initial: "ubuntu:ubuntu", onConfirm: async (v) => { await chownRemote(activeSession!.sessionId, item.path, v); await loadRemote(cwd); } }); } },
      { text: item.name.endsWith(".zip") ? "Unzip Here" : "Zip Archive", onPress: async () => {
        if (item.name.endsWith(".zip")) await unzipRemote(activeSession!.sessionId, item.path, cwd);
        else await zipRemote(activeSession!.sessionId, item.path, `${item.path}.zip`);
        await loadRemote(cwd);
      } },
      { text: "Delete", style: "destructive", onPress: () => Alert.alert("Confirm Delete", `Delete ${item.name}?`, [
        { text: "Cancel", style: "cancel" },
        { text: "Delete", style: "destructive", onPress: async () => { await deleteRemoteEntry(activeSession!.sessionId, item.path, item.isDir); await loadRemote(cwd); } },
      ]) },
      { text: "Cancel", style: "cancel" },
    ]);
  };

  if (!activeSession) {
    return <View style={styles.empty}><Text style={styles.emptyTxt}>Connect to an SSH host first to browse SFTP files.</Text></View>;
  }

  return (
    <View style={styles.root}>
      <SessionSwitcherBar />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.crumbBar}>
        <TouchableOpacity style={styles.btn} onPress={() => { const up = cwd.substring(0, cwd.lastIndexOf("/")) || "/"; void loadRemote(up); }}><Text style={styles.btnTxt}>⬆ Up</Text></TouchableOpacity>
        <Text style={styles.cwdTxt}>{cwd || "/"}</Text>
      </ScrollView>

      <View style={styles.toolRow}>
        <TextInput placeholder="Filter..." placeholderTextColor="#64748B" value={filter} onChangeText={setFilter} style={styles.search} />
        <TouchableOpacity style={styles.btn} onPress={toggleHidden}><Text style={styles.btnTxt}>{showHidden ? ".* ON" : ".* OFF"}</Text></TouchableOpacity>
        <TouchableOpacity style={styles.btn} onPress={cycleSort}><Text style={styles.btnTxt}>{sortBy}</Text></TouchableOpacity>
        <TouchableOpacity style={styles.btn} onPress={() => setViewMode(viewMode === "list" ? "grid" : "list")}><Text style={styles.btnTxt}>{viewMode === "list" ? "Grid" : "List"}</Text></TouchableOpacity>
        <TouchableOpacity style={styles.btn} onPress={toggleDualPane}><Text style={styles.btnTxt}>{dualPane ? "1-Pane" : "2-Pane"}</Text></TouchableOpacity>
      </View>

      <View style={styles.toolRow}>
        <TouchableOpacity style={styles.actBtn} onPress={() => { setPromptVal(""); setPromptState({ title: "New File Name", initial: "", onConfirm: async (v) => { await createRemoteFile(activeSession.sessionId, `${cwd}/${v}`); await loadRemote(cwd); } }); }}><Text style={styles.actTxt}>+ File</Text></TouchableOpacity>
        <TouchableOpacity style={styles.actBtn} onPress={() => { setPromptVal(""); setPromptState({ title: "New Folder Name", initial: "", onConfirm: async (v) => { await createRemoteDir(activeSession.sessionId, `${cwd}/${v}`); await loadRemote(cwd); } }); }}><Text style={styles.actTxt}>+ Folder</Text></TouchableOpacity>
        <TouchableOpacity style={styles.actBtn} onPress={() => void handleUpload()}><Text style={styles.actTxt}>⬆ Upload</Text></TouchableOpacity>
        <TouchableOpacity style={styles.actBtn} onPress={() => setQueueOpen(true)}><Text style={styles.actTxt}>Queue ({transfers.length})</Text></TouchableOpacity>
      </View>

      <View style={{ flex: 1, flexDirection: dualPane ? "row" : "column", gap: 8 }}>
        <FlatList
          key={viewMode}
          numColumns={viewMode === "grid" ? 3 : 1}
          style={{ flex: 1 }}
          data={visibleEntries}
          refreshing={loading}
          onRefresh={() => void loadRemote(cwd)}
          keyExtractor={(x) => x.path}
          renderItem={({ item }) => (
            <TouchableOpacity
              style={[styles.row, viewMode === "grid" && styles.gridCell]}
              onPress={() => (item.isDir ? void loadRemote(item.path) : openActions(item))}
              onLongPress={() => openActions(item)}
            >
              <Text style={styles.icon}>{item.isDir ? "📁" : "📄"}</Text>
              <View style={{ flex: 1 }}>
                <Text numberOfLines={1} style={styles.name}>{item.name}</Text>
                <Text style={styles.meta}>{item.permissionsOctal} • {item.isDir ? "DIR" : `${item.size} B`}</Text>
              </View>
            </TouchableOpacity>
          )}
        />
        {dualPane ? (
          <View style={styles.localPane}>
            <Text style={styles.localHdr}>📱 Local App Storage</Text>
            <FlatList data={localFiles} keyExtractor={(x) => x.uri} renderItem={({ item }) => (
              <Text style={styles.localItem}>{item.isDir ? "📁" : "📄"} {item.name}</Text>
            )} />
          </View>
        ) : null}
      </View>

      <Modal visible={Boolean(previewText)} transparent animationType="fade">
        <View style={styles.modalBg}><View style={styles.modalCard}>
          <Text style={styles.modalTitle}>{previewText?.title}</Text>
          <ScrollView style={{ maxHeight: 360 }}><Text style={styles.previewBody}>{previewText?.body}</Text></ScrollView>
          <TouchableOpacity style={styles.actBtn} onPress={() => setPreviewText(null)}><Text style={styles.actTxt}>Close</Text></TouchableOpacity>
        </View></View>
      </Modal>

      <Modal visible={queueOpen} transparent animationType="slide">
        <View style={styles.modalBg}><View style={styles.modalCard}>
          <Text style={styles.modalTitle}>Transfer Queue</Text>
          <FlatList style={{ maxHeight: 280 }} data={transfers} keyExtractor={(x) => x.id} renderItem={({ item }) => (
            <View style={{ marginBottom: 8 }}>
              <Text style={styles.name}>{item.direction === "upload" ? "⬆" : "⬇"} {item.fileName} ({item.percent}%)</Text>
              <Text style={styles.meta}>{item.status} {item.error || ""}</Text>
            </View>
          )} />
          <TouchableOpacity style={styles.actBtn} onPress={() => setQueueOpen(false)}><Text style={styles.actTxt}>Close</Text></TouchableOpacity>
        </View></View>
      </Modal>

      <Modal visible={Boolean(promptState)} transparent animationType="fade">
        <View style={styles.modalBg}><View style={styles.modalCard}>
          <Text style={styles.modalTitle}>{promptState?.title}</Text>
          <TextInput value={promptVal} onChangeText={setPromptVal} style={styles.input} autoCapitalize="none" />
          <View style={{ flexDirection: "row", gap: 8 }}>
            <TouchableOpacity style={[styles.actBtn, { flex: 1, backgroundColor: "#334155" }]} onPress={() => setPromptState(null)}><Text style={styles.actTxt}>Cancel</Text></TouchableOpacity>
            <TouchableOpacity style={[styles.actBtn, { flex: 1 }]} onPress={async () => { const fn = promptState?.onConfirm; setPromptState(null); if (fn) await fn(promptVal); }}><Text style={styles.actTxt}>Confirm</Text></TouchableOpacity>
          </View>
        </View></View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#05070E", padding: 10 },
  empty: { flex: 1, backgroundColor: "#05070E", justifyContent: "center", alignItems: "center", padding: 24 },
  emptyTxt: { color: "#94A3B8", textAlign: "center" },
  crumbBar: { maxHeight: 38, marginBottom: 6 },
  cwdTxt: { color: "#C4B5FD", alignSelf: "center", marginLeft: 8, fontWeight: "700", fontSize: 12 },
  toolRow: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 8 },
  search: { flex: 1, backgroundColor: "#0F172A", color: "#FFF", borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, fontSize: 12 },
  btn: { backgroundColor: "#1E293B", paddingHorizontal: 10, paddingVertical: 7, borderRadius: 8 },
  btnTxt: { color: "#E2E8F0", fontSize: 11, fontWeight: "700" },
  actBtn: { flex: 1, backgroundColor: "#6D28D9", paddingVertical: 8, borderRadius: 8, alignItems: "center" },
  actTxt: { color: "#FFF", fontSize: 11, fontWeight: "700" },
  row: { flexDirection: "row", alignItems: "center", backgroundColor: "#0F172A", padding: 10, borderRadius: 10, marginBottom: 6 },
  gridCell: { flex: 1, margin: 3, flexDirection: "column", alignItems: "flex-start" },
  icon: { fontSize: 18, marginRight: 10 },
  name: { color: "#F8FAFC", fontSize: 13, fontWeight: "600" },
  meta: { color: "#64748B", fontSize: 11 },
  localPane: { flex: 1, backgroundColor: "#0B1020", borderRadius: 10, padding: 8, borderWidth: 1, borderColor: "#1E293B" },
  localHdr: { color: "#A855F7", fontWeight: "700", fontSize: 12, marginBottom: 6 },
  localItem: { color: "#CBD5E1", fontSize: 12, paddingVertical: 4 },
  modalBg: { flex: 1, backgroundColor: "rgba(0,0,0,0.75)", justifyContent: "center", padding: 18 },
  modalCard: { backgroundColor: "#0F172A", borderRadius: 14, padding: 16, borderWidth: 1, borderColor: "#334155" },
  modalTitle: { color: "#FFF", fontSize: 16, fontWeight: "700", marginBottom: 10 },
  previewBody: { color: "#E2E8F0", fontFamily: "monospace", fontSize: 12, marginBottom: 12 },
  input: { backgroundColor: "#1E293B", color: "#FFF", borderRadius: 8, padding: 10, marginBottom: 12 },
});
