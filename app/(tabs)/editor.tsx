import React, { useRef, useState } from "react";
import { Alert, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { CodeMirrorWebView, type CodeMirrorHandle } from "@/components/CodeMirrorWebView";
import { detectCodeMirrorMode, openRemoteFileForEdit, RemoteConflictError, saveRemoteFileWithSafety } from "@/services/editorService";
import { useEditorStore } from "@/store/useEditorStore";
import { useAppStore } from "@/store/useAppStore";

export default function EditorScreen() {
  const { openFile, autoBackup, setOpenFile, updateContent, setSelectedText, toggleAutoBackup, markSaved } = useEditorStore();
  const [saving, setSaving] = useState(false);
  const hostLabel = useAppStore((state) => state.sessions.find((session) => session.sessionId === openFile?.sessionId)?.label);
  const cmRef = useRef<CodeMirrorHandle>(null);

  if (!openFile) {
    return (
      <View style={styles.empty}>
        <Text style={styles.emptyTxt}>No file open. Open any file from the SFTP tab to edit it here.</Text>
      </View>
    );
  }

  const handleSave = async (forceOverwrite = false) => {
    const currentFile = useEditorStore.getState().openFile;
    if (!currentFile || currentFile.sessionId !== openFile.sessionId || currentFile.remotePath !== openFile.remotePath ||
        currentFile.openedRevision !== openFile.openedRevision || currentFile.content !== openFile.content) return;
    setSaving(true);
    try {
      const res = await saveRemoteFileWithSafety({
        sessionId: openFile.sessionId,
        remotePath: openFile.remotePath,
        content: openFile.content,
        openedRevision: openFile.openedRevision,
        autoBackup,
        forceOverwrite,
      });
      markSaved(openFile, res.revision);
      Alert.alert("Saved", `${openFile.remotePath}${res.backupCreated ? "\n(.bak backup created)" : ""}`);
    } catch (e: any) {
      if (e instanceof RemoteConflictError) {
        Alert.alert("Remote File Changed", `${openFile.remotePath} on ${hostLabel || "the original host"} changed after it was opened.`, [
          {
            text: "Reload Remote",
            onPress: async () => {
              try {
                const fresh = await openRemoteFileForEdit(openFile.sessionId, openFile.remotePath);
                if (useEditorStore.getState().openFile !== openFile) return;
                setOpenFile({ ...openFile, content: fresh.content, openedRevision: fresh.revision, dirty: false });
                cmRef.current?.setCode(fresh.content);
              } catch (error) {
                Alert.alert("Reload Failed", error instanceof Error ? error.message : String(error));
              }
            },
          },
          { text: "Overwrite Anyway", style: "destructive", onPress: () => void handleSave(true) },
          { text: "Cancel", style: "cancel" },
        ]);
      } else {
        Alert.alert("Save Failed", e?.message || "Unknown SFTP error");
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <Text numberOfLines={1} style={styles.path}>
          {openFile.dirty ? "● " : ""}{hostLabel ? hostLabel + " · " : ""}{openFile.remotePath}
        </Text>
        <TouchableOpacity style={styles.bakBtn} onPress={toggleAutoBackup}>
          <Text style={styles.btnTxt}>{autoBackup ? ".bak ON" : ".bak OFF"}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.saveBtn} disabled={saving} onPress={() => void handleSave(false)}>
          <Text style={styles.btnTxt}>{saving ? "Saving..." : "💾 Save"}</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.toolbar}>
        <TouchableOpacity style={styles.toolBtn} onPress={() => cmRef.current?.undo()}><Text style={styles.btnTxt}>↶ Undo</Text></TouchableOpacity>
        <TouchableOpacity style={styles.toolBtn} onPress={() => cmRef.current?.redo()}><Text style={styles.btnTxt}>↷ Redo</Text></TouchableOpacity>
        <TouchableOpacity style={styles.toolBtn} onPress={() => cmRef.current?.find()}><Text style={styles.btnTxt}>🔍 Find/Replace</Text></TouchableOpacity>
      </View>

      <CodeMirrorWebView
        ref={cmRef}
        initialContent={openFile.content}
        mode={detectCodeMirrorMode(openFile.remotePath)}
        onChange={updateContent}
        onSelectionChange={setSelectedText}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#090D16" },
  empty: { flex: 1, backgroundColor: "#05070E", justifyContent: "center", alignItems: "center", padding: 24 },
  emptyTxt: { color: "#94A3B8", textAlign: "center" },
  header: { flexDirection: "row", alignItems: "center", padding: 8, backgroundColor: "#0B1020", gap: 6 },
  path: { flex: 1, color: "#E2E8F0", fontSize: 12, fontWeight: "700" },
  bakBtn: { backgroundColor: "#1E293B", paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 },
  saveBtn: { backgroundColor: "#7C3AED", paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 },
  toolbar: { flexDirection: "row", gap: 6, paddingHorizontal: 8, paddingBottom: 6, backgroundColor: "#0B1020", borderBottomWidth: 1, borderBottomColor: "#1E293B" },
  toolBtn: { backgroundColor: "#1E293B", paddingHorizontal: 10, paddingVertical: 5, borderRadius: 6 },
  btnTxt: { color: "#FFF", fontSize: 11, fontWeight: "700" },
});
