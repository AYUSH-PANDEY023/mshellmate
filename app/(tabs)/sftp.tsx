import { useIsActiveSession } from "@/utils/useIsActiveSession";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system";
import * as Sharing from "expo-sharing";
import { useRouter } from "expo-router";
import {
  chmodRemote,
  compressRemotePaths,
  copyRemote,
  createRemoteDir,
  createRemoteFile,
  deleteRemoteEntry,
  downloadFile,
  extractRemoteArchive,
  fetchEntryHash,
  fetchStorageUsage,
  listArchiveContents,
  listRemoteDir,
  moveRemote,
  readRemoteText,
  renameRemoteEntry,
  shQuote,
  uploadFile,
} from "@/services/sftpService";
import { sshEmitter, writeShell } from "@/services/sshService";
import { SessionSwitcherBar } from "@/components/SessionSwitcherBar";
import { useAppStore } from "@/store/useAppStore";
import { useSftpStore } from "@/store/useSftpStore";
import { useEditorStore } from "@/store/useEditorStore";
import type { TerminalSession } from "@/types/ssh";
import type { LocalEntry, RemoteEntry } from "@/types/sftp";

type CategoryFilter = "all" | "folders" | "code" | "archives" | "media" | "recent";
type ClipboardState = { mode: "copy" | "cut"; items: RemoteEntry[] } | null;

const ARCHIVE_RE = /\.(zip|tar\.gz|tgz|tar\.bz2|tbz2|tar\.xz|txz|tar|7z|rar|gz)$/i;
const CODE_RE = /\.(ts|tsx|js|jsx|json|yml|yaml|env|md|sh|py|go|rs|java|kt|c|cpp|h|html|css|scss|sql|conf|ini|toml|xml|log|txt)$/i;
const MEDIA_RE = /\.(png|jpg|jpeg|gif|webp|svg|mp4|mkv|mp3|wav|ogg|pdf)$/i;

const C = {
  bg: "#050507",
  card: "#0C0C10",
  inset: "#07070A",
  line: "#1B1B22",
  text: "#F8FAFC",
  mute: "#8A8F98",
  dim: "#525866",
  accent: "#A855F7",
  accentBg: "rgba(168,85,247,0.15)",
  accentBorder: "rgba(168,85,247,0.5)",
  ok: "#22C55E",
  warn: "#F59E0B",
  bad: "#EF4444",
};

function fmtSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function fmtDate(epochSec: number): string {
  if (!epochSec) return "";
  const d = new Date(epochSec * 1000);
  const diffH = Math.floor((Date.now() - d.getTime()) / 3600000);
  if (diffH < 1) return "Just now";
  if (diffH < 24) return `${diffH}h ago`;
  return d.toLocaleDateString();
}

function entryIcon(item: RemoteEntry): { name: keyof typeof Ionicons.glyphMap; color: string } {
  if (item.isDir) return { name: "folder", color: "#FBBF24" };
  if (ARCHIVE_RE.test(item.name)) return { name: "archive-outline", color: "#C084FC" };
  if (CODE_RE.test(item.name)) return { name: "code-slash-outline", color: "#38BDF8" };
  if (MEDIA_RE.test(item.name)) return { name: "image-outline", color: "#34D399" };
  return { name: "document-text-outline", color: "#94A3B8" };
}

export default function SftpScreen() {
  const active = useAppStore((state) =>
    state.sessions.find((session) => session.sessionId === state.activeSessionId && session.status === "connected")
  );
  if (active) return <SftpSession key={active.sessionId} activeSession={active} />;
  return (
    <View style={st.emptyWrap}>
      <SessionSwitcherBar />
      <Ionicons name="folder-open-outline" size={38} color={C.dim} />
      <Text style={st.emptyTitle}>No active SSH session</Text>
      <Text style={st.emptySub}>Connect to a host from the Hosts tab to browse & edit server files.</Text>
    </View>
  );
}

function SftpSession({ activeSession }: { activeSession: TerminalSession }) {
  const router = useRouter();
  const setOpenFile = useEditorStore((s) => s.setOpenFile);
  const [listing, setListing] = useState<{ cwd: string; entries: RemoteEntry[] }>({ cwd: "", entries: [] });
  const { cwd, entries } = listing;
  const isCurrent = useIsActiveSession(activeSession.sessionId);
  const requestRef = useRef(0);
  const {
    viewMode,
    showHidden,
    sortBy,
    dualPane,
    transfers,
    setViewMode,
    toggleHidden,
    cycleSort,
    toggleDualPane,
    addTransfer,
    updateTransfer,
  } = useSftpStore();

  const [filter, setFilter] = useState("");
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [loading, setLoading] = useState(false);
  const [storage, setStorage] = useState<{ usedGb: string; totalGb: string; pct: number } | null>(null);
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [clipboard, setClipboard] = useState<ClipboardState>(null);

  const [localFiles, setLocalFiles] = useState<LocalEntry[]>([]);
  const [previewText, setPreviewText] = useState<{ title: string; body: string } | null>(null);
  const [queueOpen, setQueueOpen] = useState(false);
  const [fabOpen, setFabOpen] = useState(false);
  const [actionItem, setActionItem] = useState<RemoteEntry | null>(null);
  const [propsModal, setPropsModal] = useState<{ item: RemoteEntry; sha256: string } | null>(null);
  const [compressModal, setCompressModal] = useState<{ names: string[]; archiveName: string; format: "zip" | "tar.gz" | "tar" } | null>(null);

  const [promptState, setPromptState] = useState<{ title: string; initial: string; onConfirm: (v: string) => Promise<void> } | null>(null);
  const [promptVal, setPromptVal] = useState("");

  const loadRemote = async (targetPath = cwd) => {
    if (!isCurrent()) return;
    const request = ++requestRef.current;
    const isLatest = () => isCurrent() && requestRef.current === request;
    setLoading(true);
    try {
      const res = await listRemoteDir(activeSession.sessionId, targetPath);
      if (!isLatest()) return;
      setListing(res);
      setSelectedPaths([]);
      void fetchStorageUsage(activeSession.sessionId, res.cwd).then((usage) => {
        if (isLatest()) setStorage(usage);
      });
    } catch (e: unknown) {
      if (!isLatest()) return;
      const msg = e instanceof Error ? e.message : "Failed to list directory";
      Alert.alert("SFTP Error", msg);
    } finally {
      if (isLatest()) setLoading(false);
    }
  };

  const loadLocal = async () => {
    const dir = FileSystem.documentDirectory || "";
    const names = await FileSystem.readDirectoryAsync(dir);
    const items: LocalEntry[] = await Promise.all(
      names.map(async (name) => {
        const uri = dir + name;
        const info = await FileSystem.getInfoAsync(uri);
        const rec = info as unknown as { isDirectory?: boolean; size?: number };
        return { name, uri, isDir: Boolean(rec.isDirectory), size: Number(rec.size || 0) };
      })
    );
    setLocalFiles(items);
  };

  useEffect(() => {
    void loadRemote("");
  }, [activeSession.sessionId]);

  useEffect(() => {
    if (dualPane) void loadLocal();
  }, [dualPane]);

  useEffect(() => {
    if (!sshEmitter) return;
    const sub = sshEmitter.addListener("ShellMate:SftpProgress", (ev: { transferId: string; percent: number }) => {
      updateTransfer(ev.transferId, { percent: ev.percent });
    });
    return () => sub.remove();
  }, []);

  const visibleEntries = useMemo(() => {
    const nowSec = Math.floor(Date.now() / 1000);
    return entries
      .filter((e) => (showHidden ? true : !e.name.startsWith(".")))
      .filter((e) => (filter ? e.name.toLowerCase().includes(filter.toLowerCase()) : true))
      .filter((e) => {
        if (category === "folders") return e.isDir;
        if (category === "code") return !e.isDir && CODE_RE.test(e.name);
        if (category === "archives") return !e.isDir && ARCHIVE_RE.test(e.name);
        if (category === "media") return !e.isDir && MEDIA_RE.test(e.name);
        if (category === "recent") return nowSec - e.mtime < 86400 * 3;
        return true;
      })
      .sort((a, b) => {
        if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
        if (sortBy === "size") return b.size - a.size;
        if (sortBy === "mtime") return b.mtime - a.mtime;
        return a.name.localeCompare(b.name);
      });
  }, [entries, showHidden, filter, category, sortBy]);

  const selectedItems = useMemo(
    () => entries.filter((e) => selectedPaths.includes(e.path)),
    [entries, selectedPaths]
  );
  const selectedFoldersCount = selectedItems.filter((i) => i.isDir).length;
  const selectedFilesCount = selectedItems.length - selectedFoldersCount;

  const breadcrumbs = useMemo(() => {
    const parts = cwd.split("/").filter(Boolean);
    return parts.map((name, idx) => ({
      name,
      path: "/" + parts.slice(0, idx + 1).join("/"),
    }));
  }, [cwd]);

  const toggleSelect = (item: RemoteEntry) => {
    setSelectedPaths((prev) =>
      prev.includes(item.path) ? prev.filter((p) => p !== item.path) : [...prev, item.path]
    );
  };

  const selectAllVisible = () => {
    if (selectedPaths.length === visibleEntries.length && visibleEntries.length > 0) {
      setSelectedPaths([]);
    } else {
      setSelectedPaths(visibleEntries.map((e) => e.path));
    }
  };

  const openInTerminal = (dirPath: string) => {
    if (!isCurrent()) return;
    writeShell(activeSession.sessionId, `cd ${shQuote(dirPath)}\n`);
    router.push("/terminal");
  };

  const openInQuickEdit = async (item: RemoteEntry) => {
    if (!isCurrent()) return;
    try {
      setLoading(true);
      const res = await readRemoteText(activeSession.sessionId, item.path);
      if (!isCurrent()) return;
      setOpenFile({
        sessionId: activeSession.sessionId,
        remotePath: item.path,
        content: res.content,
        openedRevision: res.revision,
        dirty: false,
        selectedText: "",
      });
      router.push("/editor");
    } catch (e: unknown) {
      Alert.alert("Open Failed", e instanceof Error ? e.message : "Could not read file");
    } finally {
      setLoading(false);
    }
  };

  const handlePasteHere = async () => {
    if (!isCurrent() || !clipboard || clipboard.items.length === 0) return;
    setLoading(true);
    try {
      for (const item of clipboard.items) {
        const baseDest = `${cwd === "/" ? "" : cwd}/${item.name}`;
        const dest = item.path === baseDest && clipboard.mode === "copy" ? `${baseDest}_copy` : baseDest;
        if (clipboard.mode === "copy") {
          await copyRemote(activeSession.sessionId, item.path, dest);
        } else {
          await moveRemote(activeSession.sessionId, item.path, dest);
        }
      }
      if (clipboard.mode === "cut") setClipboard(null);
      await loadRemote(cwd);
    } catch (e: unknown) {
      Alert.alert("Paste Failed", e instanceof Error ? e.message : "Operation failed");
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteItems = (items: RemoteEntry[]) => {
    if (!isCurrent() || items.length === 0) return;
    const label = items.length === 1 ? items[0]?.name : `${items.length} items`;
    Alert.alert("Delete", `Permanently delete ${label} on ${activeSession.label}?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          if (!isCurrent()) return;
          setLoading(true);
          try {
            for (const it of items) await deleteRemoteEntry(activeSession.sessionId, it.path, it.isDir);
            await loadRemote(cwd);
          } catch (e: unknown) {
            Alert.alert("Delete Failed", e instanceof Error ? e.message : "Could not delete");
          } finally {
            setLoading(false);
          }
        },
      },
    ]);
  };

  const handleUpload = async () => {
    if (!isCurrent()) return;
    setFabOpen(false);
    const picked = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
    if (!isCurrent() || picked.canceled || !picked.assets?.length) return;
    for (const asset of picked.assets) {
      if (!isCurrent()) break;
      const txId = `up_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const remotePath = `${cwd === "/" ? "" : cwd}/${asset.name}`;
      addTransfer({
        id: txId,
        sessionId: activeSession.sessionId,
        direction: "upload",
        localPath: asset.uri,
        remotePath,
        fileName: asset.name,
        percent: 0,
        status: "running",
      });
      try {
        await uploadFile(activeSession.sessionId, txId, asset.uri, remotePath, false);
        updateTransfer(txId, { percent: 100, status: "done" });
      } catch (e: unknown) {
        updateTransfer(txId, { status: "error", error: e instanceof Error ? e.message : "Upload failed" });
      }
    }
    await loadRemote(cwd);
  };

  const runSaveToPhone = async (item: RemoteEntry) => {
    if (!isCurrent()) return;
    const perm = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
    if (!isCurrent() || !perm.granted) return;
    const transferId = `tx_${Date.now()}`;
    const tempPath = `${FileSystem.cacheDirectory}${item.name}`;
    addTransfer({
      id: transferId,
      sessionId: activeSession.sessionId,
      direction: "download",
      localPath: tempPath,
      remotePath: item.path,
      fileName: item.name,
      percent: 0,
      status: "running",
    });
    try {
      await downloadFile(activeSession.sessionId, transferId, item.path, tempPath, false);
      const b64 = await FileSystem.readAsStringAsync(tempPath, { encoding: FileSystem.EncodingType.Base64 });
      const destUri = await FileSystem.StorageAccessFramework.createFileAsync(
        perm.directoryUri,
        item.name,
        "application/octet-stream"
      );
      await FileSystem.writeAsStringAsync(destUri, b64, { encoding: FileSystem.EncodingType.Base64 });
      updateTransfer(transferId, { percent: 100, status: "done" });
      Alert.alert("Saved to Phone", `${item.name} saved to your selected folder.`);
    } catch (e: unknown) {
      updateTransfer(transferId, { status: "error", error: e instanceof Error ? e.message : "Save failed" });
      Alert.alert("Save Failed", e instanceof Error ? e.message : "Could not save file");
    }
  };

  const runShareFile = async (item: RemoteEntry) => {
    if (!isCurrent()) return;
    const txId = `dl_${Date.now()}`;
    const localPath = `${FileSystem.cacheDirectory}${item.name}`;
    addTransfer({
      id: txId,
      sessionId: activeSession.sessionId,
      direction: "download",
      localPath,
      remotePath: item.path,
      fileName: item.name,
      percent: 0,
      status: "running",
    });
    try {
      await downloadFile(activeSession.sessionId, txId, item.path, localPath, false);
      updateTransfer(txId, { percent: 100, status: "done" });
      if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(localPath);
    } catch (e: unknown) {
      updateTransfer(txId, { status: "error", error: e instanceof Error ? e.message : "Download failed" });
      Alert.alert("Share Failed", e instanceof Error ? e.message : "Could not download file");
    }
  };

  const openPrompt = (title: string, initial: string, onConfirm: (v: string) => Promise<void>) => {
    setPromptVal(initial);
    setPromptState({ title: `${title} on ${activeSession.label}`, initial, onConfirm });
  };

  return (
    <View style={st.root}>
      <SessionSwitcherBar />

      {/* Header Row */}
      <View style={st.headerBar}>
        <View style={{ flex: 1 }}>
          <Text style={st.headerSub}>
            {activeSession.label}{storage ? ` · ${storage.usedGb} / ${storage.totalGb} GB (${storage.pct}% used)` : ""}
          </Text>
        </View>
        <View style={st.iconGroup}>
          <TouchableOpacity style={st.iconBtn} onPress={() => void loadRemote(cwd)}>
            <Ionicons name="refresh-outline" size={17} color={C.text} />
          </TouchableOpacity>
          <TouchableOpacity style={[st.iconBtn, viewMode === "grid" && st.iconBtnOn]} onPress={() => setViewMode(viewMode === "list" ? "grid" : "list")}>
            <Ionicons name={viewMode === "grid" ? "list-outline" : "grid-outline"} size={17} color={C.text} />
          </TouchableOpacity>
          <TouchableOpacity style={[st.iconBtn, dualPane && st.iconBtnOn]} onPress={toggleDualPane}>
            <Ionicons name="albums-outline" size={17} color={C.text} />
          </TouchableOpacity>
          <TouchableOpacity style={st.iconBtn} onPress={() => setQueueOpen(true)}>
            <Ionicons name="swap-vertical-outline" size={17} color={transfers.length ? C.accent : C.text} />
          </TouchableOpacity>
        </View>
      </View>

      {/* Chevron Breadcrumbs */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={st.crumbScroll} contentContainerStyle={st.crumbRow}>
        <TouchableOpacity style={st.crumbChip} onPress={() => void loadRemote("/")}>
          <Ionicons name="home-outline" size={13} color={C.text} />
        </TouchableOpacity>
        {breadcrumbs.map((b, idx) => {
          const isLast = idx === breadcrumbs.length - 1;
          return (
            <React.Fragment key={b.path}>
              <Ionicons name="chevron-forward" size={13} color={C.dim} />
              <TouchableOpacity
                onPress={() => void loadRemote(b.path)}
                style={[st.crumbChip, isLast && st.crumbChipOn]}
              >
                <Text style={[st.crumbTxt, isLast && { color: C.text }]}>{b.name}</Text>
              </TouchableOpacity>
            </React.Fragment>
          );
        })}
      </ScrollView>

      {/* Search + Hidden + Sort */}
      <View style={st.searchRow}>
        <View style={st.searchBox}>
          <Ionicons name="search-outline" size={15} color={C.dim} />
          <TextInput
            placeholder="Search files & folders..."
            placeholderTextColor={C.dim}
            value={filter}
            onChangeText={setFilter}
            style={st.searchInp}
            autoCapitalize="none"
          />
          {filter ? (
            <TouchableOpacity onPress={() => setFilter("")}>
              <Ionicons name="close-circle" size={15} color={C.dim} />
            </TouchableOpacity>
          ) : null}
        </View>
        <TouchableOpacity style={[st.metaBtn, showHidden && st.metaBtnOn]} onPress={toggleHidden}>
          <Text style={st.metaBtnTxt}>{showHidden ? ".* ON" : ".* OFF"}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={st.metaBtn} onPress={cycleSort}>
          <Text style={st.metaBtnTxt}>{sortBy}</Text>
        </TouchableOpacity>
      </View>

      {/* Category Filter Pills */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={st.catScroll} contentContainerStyle={st.catRow}>
        {([
          ["all", "All", "apps-outline"],
          ["folders", "Folders", "folder-outline"],
          ["code", "Code", "code-slash-outline"],
          ["archives", "Archives", "archive-outline"],
          ["media", "Media", "musical-notes-outline"],
          ["recent", "Recent", "time-outline"],
        ] as const).map(([key, label, icon]) => {
          const on = category === key;
          return (
            <TouchableOpacity key={key} onPress={() => setCategory(key)} style={[st.catPill, on && st.catPillOn]}>
              <Ionicons name={icon} size={13} color={on ? C.text : C.mute} />
              <Text style={[st.catTxt, on && { color: C.text }]}>{label}</Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {/* Selection & Paste Toolbar */}
      <View style={st.selBar}>
        <Text style={st.selSummary}>
          {selectedPaths.length > 0
            ? `${selectedFoldersCount} folders • ${selectedFilesCount} files selected`
            : `${visibleEntries.length} items`}
        </Text>
        <View style={{ flexDirection: "row", gap: 6 }}>
          {clipboard ? (
            <TouchableOpacity style={[st.selBtn, { borderColor: C.accentBorder, backgroundColor: C.accentBg }]} onPress={() => void handlePasteHere()}>
              <Text style={[st.selBtnTxt, { color: "#D8B4FE" }]}>
                Paste ({clipboard.items.length})
              </Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity style={st.selBtn} onPress={selectAllVisible}>
            <Text style={st.selBtnTxt}>{selectedPaths.length === visibleEntries.length && visibleEntries.length > 0 ? "Clear" : "Select All"}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={st.selBtn} onPress={() => setQueueOpen(true)}>
            <Text style={st.selBtnTxt}>Queue ({transfers.length})</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Multi-Select ZArchiver Batch Action Bar */}
      {selectedItems.length > 0 ? (
        <View style={st.batchBar}>
          <TouchableOpacity
            style={st.batchBtn}
            onPress={() => {
              setClipboard({ mode: "copy", items: selectedItems });
              setSelectedPaths([]);
            }}
          >
            <Ionicons name="copy-outline" size={14} color={C.text} />
            <Text style={st.batchTxt}>Copy</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={st.batchBtn}
            onPress={() => {
              setClipboard({ mode: "cut", items: selectedItems });
              setSelectedPaths([]);
            }}
          >
            <Ionicons name="cut-outline" size={14} color={C.warn} />
            <Text style={[st.batchTxt, { color: C.warn }]}>Cut</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={st.batchBtn}
            onPress={() => {
              const base = selectedItems.length === 1 ? selectedItems[0]!.name : "archive";
              setCompressModal({ names: selectedItems.map((i) => i.name), archiveName: `${base}.zip`, format: "zip" });
            }}
          >
            <Ionicons name="archive-outline" size={14} color="#C084FC" />
            <Text style={[st.batchTxt, { color: "#C084FC" }]}>Compress</Text>
          </TouchableOpacity>
          <TouchableOpacity style={st.batchBtn} onPress={() => handleDeleteItems(selectedItems)}>
            <Ionicons name="trash-outline" size={14} color={C.bad} />
            <Text style={[st.batchTxt, { color: C.bad }]}>Delete</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {/* File List / Grid */}
      {loading && visibleEntries.length === 0 ? (
        <View style={st.center}>
          <ActivityIndicator size="small" color={C.accent} />
          <Text style={st.emptySub}>Loading {cwd || "/"}...</Text>
        </View>
      ) : (
        <FlatList
          key={viewMode}
          data={visibleEntries}
          numColumns={viewMode === "grid" ? 2 : 1}
          keyExtractor={(item) => item.path}
          contentContainerStyle={{ paddingHorizontal: 10, paddingBottom: 90 }}
          columnWrapperStyle={viewMode === "grid" ? { gap: 8 } : undefined}
          ListEmptyComponent={
            <View style={st.center}>
              <Text style={st.emptySub}>No files match this filter in {cwd || "/"}.</Text>
            </View>
          }
          renderItem={({ item }) => {
            const ic = entryIcon(item);
            const selected = selectedPaths.includes(item.path);
            return (
              <TouchableOpacity
                activeOpacity={0.85}
                onLongPress={() => toggleSelect(item)}
                onPress={() => {
                  if (selectedPaths.length > 0) {
                    toggleSelect(item);
                  } else if (item.isDir) {
                    void loadRemote(item.path);
                  } else if (ARCHIVE_RE.test(item.name)) {
                    setActionItem(item);
                  } else {
                    void openInQuickEdit(item);
                  }
                }}
                style={[st.card, viewMode === "grid" && { flex: 1 }, selected && st.cardSelected]}
              >
                <View style={st.cardLeft}>
                  <Ionicons name={ic.name} size={24} color={ic.color} />
                </View>

                <View style={st.cardBody}>
                  <View style={st.cardTop}>
                    <Text numberOfLines={1} style={st.cardName}>{item.name}</Text>
                    {item.isDir && viewMode === "list" ? (
                      <TouchableOpacity style={st.termChip} onPress={() => openInTerminal(item.path)}>
                        <Ionicons name="terminal-outline" size={11} color="#CBD5E1" />
                        <Text style={st.termTxt}>Terminal</Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>

                  <View style={st.cardMetaRow}>
                    <Text numberOfLines={1} style={st.cardMeta}>
                      {item.isDir ? "DIR" : fmtSize(item.size)} · {fmtDate(item.mtime)}
                    </Text>
                    <View style={st.permBadge}>
                      <Text style={st.permTxt}>{item.permissionsOctal || "644"}</Text>
                    </View>
                  </View>
                </View>

                <TouchableOpacity onPress={() => toggleSelect(item)} style={st.checkWrap}>
                  <Ionicons name={selected ? "checkbox" : "square-outline"} size={18} color={selected ? C.accent : C.dim} />
                </TouchableOpacity>
                <TouchableOpacity onPress={() => setActionItem(item)} style={st.moreWrap}>
                  <Ionicons name="ellipsis-vertical" size={16} color={C.mute} />
                </TouchableOpacity>
              </TouchableOpacity>
            );
          }}
        />
      )}

      {/* Dual-Pane Local Files Drawer */}
      {dualPane ? (
        <View style={st.localPane}>
          <Text style={st.localTitle}>Local Sandbox Files ({localFiles.length})</Text>
          <ScrollView style={{ maxHeight: 120 }}>
            {localFiles.map((lf) => (
              <Text key={lf.uri} numberOfLines={1} style={st.localItem}>
                {lf.name} ({fmtSize(lf.size)})
              </Text>
            ))}
          </ScrollView>
        </View>
      ) : null}

      {/* Floating + FAB */}
      {fabOpen ? (
        <View style={st.fabMenu}>
          <TouchableOpacity
            style={st.fabItem}
            onPress={() => {
              setFabOpen(false);
              openPrompt("New File Name", "untitled.txt", async (val) => {
                await createRemoteFile(activeSession.sessionId, `${cwd === "/" ? "" : cwd}/${val.trim()}`);
                await loadRemote(cwd);
              });
            }}
          >
            <Ionicons name="document-outline" size={15} color={C.text} />
            <Text style={st.fabItemTxt}>New File</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={st.fabItem}
            onPress={() => {
              setFabOpen(false);
              openPrompt("New Folder Name", "new-folder", async (val) => {
                await createRemoteDir(activeSession.sessionId, `${cwd === "/" ? "" : cwd}/${val.trim()}`);
                await loadRemote(cwd);
              });
            }}
          >
            <Ionicons name="folder-outline" size={15} color={C.text} />
            <Text style={st.fabItemTxt}>New Folder</Text>
          </TouchableOpacity>
          <TouchableOpacity style={st.fabItem} onPress={() => void handleUpload()}>
            <Ionicons name="cloud-upload-outline" size={15} color={C.accent} />
            <Text style={st.fabItemTxt}>Upload File(s)</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      <TouchableOpacity style={st.fab} onPress={() => setFabOpen((v) => !v)}>
        <Ionicons name={fabOpen ? "close" : "add"} size={26} color="#FFF" />
      </TouchableOpacity>

      {/* ZArchiver + QuickEdit Item Action Sheet */}
      <Modal visible={actionItem !== null} transparent animationType="slide" onRequestClose={() => setActionItem(null)}>
        <TouchableOpacity style={st.modalOverlay} activeOpacity={1} onPress={() => setActionItem(null)}>
          <View style={st.sheet}>
            <Text numberOfLines={1} style={st.sheetTitle}>{actionItem?.name}</Text>
            <Text style={st.sheetSub}>{actionItem?.path}</Text>
            <ScrollView style={{ maxHeight: 380 }}>
              {actionItem && !actionItem.isDir ? (
                <TouchableOpacity
                  style={st.sheetRow}
                  onPress={() => {
                    const target = actionItem;
                    setActionItem(null);
                    void openInQuickEdit(target);
                  }}
                >
                  <Ionicons name="create-outline" size={18} color="#38BDF8" />
                  <Text style={st.sheetRowTxt}>Open in QuickEdit (CodeMirror)</Text>
                </TouchableOpacity>
              ) : null}

              {actionItem && ARCHIVE_RE.test(actionItem.name) ? (
                <>
                  <TouchableOpacity
                    style={st.sheetRow}
                    onPress={async () => {
                      const target = actionItem;
                      setActionItem(null);
                      try {
                        const out = await listArchiveContents(activeSession.sessionId, target.path);
                        setPreviewText({ title: `Archive: ${target.name}`, body: out });
                      } catch (e: unknown) {
                        Alert.alert("Archive Error", e instanceof Error ? e.message : "Failed to inspect archive");
                      }
                    }}
                  >
                    <Ionicons name="eye-outline" size={18} color="#C084FC" />
                    <Text style={st.sheetRowTxt}>View Archive Contents</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={st.sheetRow}
                    onPress={async () => {
                      const target = actionItem;
                      setActionItem(null);
                      setLoading(true);
                      try {
                        await extractRemoteArchive(activeSession.sessionId, target.path, cwd);
                        await loadRemote(cwd);
                      } catch (e: unknown) {
                        Alert.alert("Extract Failed", e instanceof Error ? e.message : "Extraction failed");
                      } finally {
                        setLoading(false);
                      }
                    }}
                  >
                    <Ionicons name="folder-open-outline" size={18} color={C.ok} />
                    <Text style={st.sheetRowTxt}>Extract Here</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={st.sheetRow}
                    onPress={async () => {
                      const target = actionItem;
                      const folderName = target.name.replace(ARCHIVE_RE, "") || "extracted";
                      setActionItem(null);
                      setLoading(true);
                      try {
                        await extractRemoteArchive(activeSession.sessionId, target.path, `${cwd === "/" ? "" : cwd}/${folderName}`);
                        await loadRemote(cwd);
                      } catch (e: unknown) {
                        Alert.alert("Extract Failed", e instanceof Error ? e.message : "Extraction failed");
                      } finally {
                        setLoading(false);
                      }
                    }}
                  >
                    <Ionicons name="albums-outline" size={18} color={C.ok} />
                    <Text style={st.sheetRowTxt}>Extract to "{actionItem.name.replace(ARCHIVE_RE, "")}/"</Text>
                  </TouchableOpacity>
                </>
              ) : null}

              {actionItem ? (
                <>
                  <TouchableOpacity
                    style={st.sheetRow}
                    onPress={() => {
                      const target = actionItem;
                      setActionItem(null);
                      setCompressModal({ names: [target.name], archiveName: `${target.name}.zip`, format: "zip" });
                    }}
                  >
                    <Ionicons name="archive-outline" size={18} color="#C084FC" />
                    <Text style={st.sheetRowTxt}>Compress (.zip / .tar.gz / .tar)</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={st.sheetRow}
                    onPress={() => {
                      const target = actionItem;
                      setActionItem(null);
                      setClipboard({ mode: "copy", items: [target] });
                    }}
                  >
                    <Ionicons name="copy-outline" size={18} color={C.text} />
                    <Text style={st.sheetRowTxt}>Copy</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={st.sheetRow}
                    onPress={() => {
                      const target = actionItem;
                      setActionItem(null);
                      setClipboard({ mode: "cut", items: [target] });
                    }}
                  >
                    <Ionicons name="cut-outline" size={18} color={C.warn} />
                    <Text style={st.sheetRowTxt}>Cut (Move)</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={st.sheetRow}
                    onPress={() => {
                      const target = actionItem;
                      setActionItem(null);
                      openPrompt("Rename", target.name, async (v) => {
                        const parent = target.path.substring(0, target.path.lastIndexOf("/")) || "";
                        await renameRemoteEntry(activeSession.sessionId, target.path, `${parent}/${v.trim()}`);
                        await loadRemote(cwd);
                      });
                    }}
                  >
                    <Ionicons name="pencil-outline" size={18} color={C.text} />
                    <Text style={st.sheetRowTxt}>Rename</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={st.sheetRow}
                    onPress={() => {
                      const target = actionItem;
                      setActionItem(null);
                      openPrompt("Permissions (octal chmod)", target.permissionsOctal || "755", async (v) => {
                        await chmodRemote(activeSession.sessionId, target.path, v.trim());
                        await loadRemote(cwd);
                      });
                    }}
                  >
                    <Ionicons name="shield-checkmark-outline" size={18} color={C.ok} />
                    <Text style={st.sheetRowTxt}>Permissions (chmod {actionItem.permissionsOctal || "755"})</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={st.sheetRow}
                    onPress={async () => {
                      const target = actionItem;
                      setActionItem(null);
                      const sha256 = target.isDir ? "N/A (directory)" : await fetchEntryHash(activeSession.sessionId, target.path);
                      setPropsModal({ item: target, sha256 });
                    }}
                  >
                    <Ionicons name="information-circle-outline" size={18} color={C.mute} />
                    <Text style={st.sheetRowTxt}>Properties & SHA256</Text>
                  </TouchableOpacity>

                  {!actionItem.isDir ? (
                    <>
                      <TouchableOpacity
                        style={st.sheetRow}
                        onPress={() => {
                          const target = actionItem;
                          setActionItem(null);
                          void runSaveToPhone(target);
                        }}
                      >
                        <Ionicons name="download-outline" size={18} color={C.ok} />
                        <Text style={st.sheetRowTxt}>Save to Phone Folder</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={st.sheetRow}
                        onPress={() => {
                          const target = actionItem;
                          setActionItem(null);
                          void runShareFile(target);
                        }}
                      >
                        <Ionicons name="share-outline" size={18} color={C.text} />
                        <Text style={st.sheetRowTxt}>Share File</Text>
                      </TouchableOpacity>
                    </>
                  ) : (
                    <TouchableOpacity
                      style={st.sheetRow}
                      onPress={() => {
                        const target = actionItem;
                        setActionItem(null);
                        openInTerminal(target.path);
                      }}
                    >
                      <Ionicons name="terminal-outline" size={18} color="#C084FC" />
                      <Text style={st.sheetRowTxt}>Open in Terminal</Text>
                    </TouchableOpacity>
                  )}

                  <TouchableOpacity
                    style={st.sheetRow}
                    onPress={() => {
                      const target = actionItem;
                      setActionItem(null);
                      handleDeleteItems([target]);
                    }}
                  >
                    <Ionicons name="trash-outline" size={18} color={C.bad} />
                    <Text style={[st.sheetRowTxt, { color: C.bad }]}>Delete</Text>
                  </TouchableOpacity>
                </>
              ) : null}
            </ScrollView>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* Compress Modal */}
      <Modal visible={compressModal !== null} transparent animationType="fade" onRequestClose={() => setCompressModal(null)}>
        <View style={st.centerModal}>
          <View style={st.dialog}>
            <Text style={st.sheetTitle}>Compress ({compressModal?.names.length ?? 0} items)</Text>
            <View style={{ flexDirection: "row", gap: 6, marginVertical: 10 }}>
              {(["zip", "tar.gz", "tar"] as const).map((fmt) => {
                const on = compressModal?.format === fmt;
                return (
                  <TouchableOpacity
                    key={fmt}
                    style={[st.catPill, { flex: 1, justifyContent: "center" }, on && st.catPillOn]}
                    onPress={() =>
                      setCompressModal((prev) =>
                        prev
                          ? {
                              ...prev,
                              format: fmt,
                              archiveName: prev.archiveName.replace(/\.(zip|tar\.gz|tar)$/i, "") + "." + fmt,
                            }
                          : null
                      )
                    }
                  >
                    <Text style={[st.catTxt, on && { color: C.text }]}>.{fmt}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            <TextInput
              value={compressModal?.archiveName ?? ""}
              onChangeText={(v) => setCompressModal((prev) => (prev ? { ...prev, archiveName: v } : null))}
              style={st.dialogInp}
              autoCapitalize="none"
            />
            <View style={{ flexDirection: "row", gap: 8, marginTop: 10 }}>
              <TouchableOpacity style={[st.selBtn, { flex: 1, paddingVertical: 10 }]} onPress={() => setCompressModal(null)}>
                <Text style={[st.selBtnTxt, { textAlign: "center" }]}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[st.selBtn, { flex: 1, paddingVertical: 10, backgroundColor: C.accent, borderColor: C.accent }]}
                onPress={async () => {
                  if (!compressModal) return;
                  const cfg = compressModal;
                  setCompressModal(null);
                  setLoading(true);
                  try {
                    const outPath = `${cwd === "/" ? "" : cwd}/${cfg.archiveName.trim()}`;
                    await compressRemotePaths(activeSession.sessionId, cwd, cfg.names, outPath, cfg.format);
                    await loadRemote(cwd);
                  } catch (e: unknown) {
                    Alert.alert("Compress Failed", e instanceof Error ? e.message : "Failed to compress");
                  } finally {
                    setLoading(false);
                  }
                }}
              >
                <Text style={[st.selBtnTxt, { color: "#FFF", textAlign: "center" }]}>Create</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Generic Prompt Modal */}
      <Modal visible={promptState !== null} transparent animationType="fade" onRequestClose={() => setPromptState(null)}>
        <View style={st.centerModal}>
          <View style={st.dialog}>
            <Text style={st.sheetTitle}>{promptState?.title}</Text>
            <TextInput value={promptVal} onChangeText={setPromptVal} style={[st.dialogInp, { marginTop: 10 }]} autoCapitalize="none" />
            <View style={{ flexDirection: "row", gap: 8, marginTop: 10 }}>
              <TouchableOpacity style={[st.selBtn, { flex: 1, paddingVertical: 10 }]} onPress={() => setPromptState(null)}>
                <Text style={[st.selBtnTxt, { textAlign: "center" }]}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[st.selBtn, { flex: 1, paddingVertical: 10, backgroundColor: C.accent, borderColor: C.accent }]}
                onPress={async () => {
                  if (!isCurrent() || !promptState) return;
                  const fn = promptState.onConfirm;
                  const val = promptVal;
                  setPromptState(null);
                  try {
                    await fn(val);
                  } catch (e: unknown) {
                    Alert.alert("Error", e instanceof Error ? e.message : "Operation failed");
                  }
                }}
              >
                <Text style={[st.selBtnTxt, { color: "#FFF", textAlign: "center" }]}>Confirm</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Archive / Text Preview Modal */}
      <Modal visible={previewText !== null} transparent animationType="fade" onRequestClose={() => setPreviewText(null)}>
        <View style={st.centerModal}>
          <View style={[st.dialog, { maxHeight: "75%" }]}>
            <Text numberOfLines={1} style={st.sheetTitle}>{previewText?.title}</Text>
            <ScrollView style={{ marginVertical: 10 }}>
              <Text selectable style={st.monoTxt}>{previewText?.body}</Text>
            </ScrollView>
            <TouchableOpacity style={[st.selBtn, { paddingVertical: 10 }]} onPress={() => setPreviewText(null)}>
              <Text style={[st.selBtnTxt, { textAlign: "center" }]}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Properties + SHA256 Modal */}
      <Modal visible={propsModal !== null} transparent animationType="fade" onRequestClose={() => setPropsModal(null)}>
        <View style={st.centerModal}>
          <View style={st.dialog}>
            <Text style={st.sheetTitle}>Properties</Text>
            {propsModal ? (
              <View style={{ gap: 6, marginVertical: 10 }}>
                <Text selectable style={st.monoTxt}>Name: {propsModal.item.name}</Text>
                <Text selectable style={st.monoTxt}>Path: {propsModal.item.path}</Text>
                <Text style={st.monoTxt}>Size: {fmtSize(propsModal.item.size)} ({propsModal.item.size} B)</Text>
                <Text style={st.monoTxt}>Permissions: {propsModal.item.permissions} ({propsModal.item.permissionsOctal})</Text>
                <Text style={st.monoTxt}>UID / GID: {propsModal.item.uid}:{propsModal.item.gid}</Text>
                <Text selectable style={st.monoTxt}>SHA256: {propsModal.sha256}</Text>
              </View>
            ) : null}
            <TouchableOpacity style={[st.selBtn, { paddingVertical: 10 }]} onPress={() => setPropsModal(null)}>
              <Text style={[st.selBtnTxt, { textAlign: "center" }]}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Transfer Queue Modal */}
      <Modal visible={queueOpen} transparent animationType="fade" onRequestClose={() => setQueueOpen(false)}>
        <View style={st.centerModal}>
          <View style={[st.dialog, { maxHeight: "70%" }]}>
            <Text style={st.sheetTitle}>Transfer Queue ({transfers.length})</Text>
            <ScrollView style={{ marginVertical: 10 }}>
              {transfers.length === 0 ? (
                <Text style={st.emptySub}>No active or recent transfers.</Text>
              ) : (
                transfers.map((t) => (
                  <View key={t.id} style={st.qRow}>
                    <Text numberOfLines={1} style={{ color: C.text, fontSize: 12, fontWeight: "700" }}>
                      {t.direction.toUpperCase()} • {t.fileName}
                    </Text>
                    <Text style={{ color: t.status === "error" ? C.bad : C.mute, fontSize: 11, fontFamily: "monospace" }}>
                      {t.status} ({t.percent}%) {t.error ?? ""}
                    </Text>
                  </View>
                ))
              )}
            </ScrollView>
            <TouchableOpacity style={[st.selBtn, { paddingVertical: 10 }]} onPress={() => setQueueOpen(false)}>
              <Text style={[st.selBtnTxt, { textAlign: "center" }]}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const st = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  emptyWrap: { flex: 1, backgroundColor: C.bg, justifyContent: "center", alignItems: "center", padding: 24, gap: 8 },
  emptyTitle: { color: C.text, fontSize: 15, fontWeight: "700" },
  emptySub: { color: C.mute, fontSize: 12, textAlign: "center" },
  center: { flex: 1, justifyContent: "center", alignItems: "center", padding: 32, gap: 8 },

  headerBar: { flexDirection: "row", alignItems: "center", paddingHorizontal: 12, paddingVertical: 6, gap: 8 },
  headerSub: { color: C.mute, fontSize: 11, fontFamily: "monospace" },
  iconGroup: { flexDirection: "row", gap: 6 },
  iconBtn: { width: 32, height: 32, borderRadius: 8, backgroundColor: C.card, borderWidth: 1, borderColor: C.line, alignItems: "center", justifyContent: "center" },
  iconBtnOn: { borderColor: C.accentBorder, backgroundColor: C.accentBg },

  crumbScroll: { flexGrow: 0, minHeight: 42, marginBottom: 8 },
  crumbRow: { paddingHorizontal: 10, alignItems: "center", gap: 4 },
  crumbChip: { paddingHorizontal: 11, paddingVertical: 7, minHeight: 34, justifyContent: "center", borderRadius: 8, backgroundColor: C.card, borderWidth: 1, borderColor: C.line },
  crumbChipOn: { borderColor: C.accentBorder, backgroundColor: C.accentBg },
  crumbTxt: { color: C.mute, fontSize: 12, fontWeight: "600", fontFamily: "monospace" },

  searchRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: 10, gap: 6, marginBottom: 8 },
  searchBox: { flex: 1, flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 10, paddingHorizontal: 10, height: 42 },
  searchInp: { flex: 1, color: C.text, fontSize: 12 },
  metaBtn: { height: 42, paddingHorizontal: 12, borderRadius: 9, backgroundColor: C.card, borderWidth: 1, borderColor: C.line, justifyContent: "center" },
  metaBtnOn: { borderColor: C.accentBorder, backgroundColor: C.accentBg },
  metaBtnTxt: { color: C.text, fontSize: 11, fontWeight: "700", fontFamily: "monospace" },

  catScroll: { flexGrow: 0, minHeight: 42, marginBottom: 10 },
  catRow: { paddingHorizontal: 10, gap: 6, alignItems: "center" },
  catPill: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, paddingVertical: 7, minHeight: 34, borderRadius: 999, backgroundColor: C.card, borderWidth: 1, borderColor: C.line },
  catPillOn: { backgroundColor: C.accentBg, borderColor: C.accentBorder },
  catTxt: { color: C.mute, fontSize: 12, fontWeight: "600" },

  selBar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 12, paddingVertical: 6, borderTopWidth: 1, borderBottomWidth: 1, borderColor: C.line, backgroundColor: "#08080B", marginBottom: 8 },
  selSummary: { color: C.mute, fontSize: 11, fontFamily: "monospace" },
  selBtn: { paddingHorizontal: 9, paddingVertical: 5, borderRadius: 7, backgroundColor: C.card, borderWidth: 1, borderColor: C.line },
  selBtnTxt: { color: C.text, fontSize: 11, fontWeight: "700" },

  batchBar: { flexDirection: "row", gap: 6, paddingHorizontal: 10, marginBottom: 8 },
  batchBtn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, paddingVertical: 7, borderRadius: 8, backgroundColor: C.card, borderWidth: 1, borderColor: C.line },
  batchTxt: { color: C.text, fontSize: 11, fontWeight: "700" },

  card: { flexDirection: "row", alignItems: "center", backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 12, padding: 10, marginBottom: 8, gap: 10 },
  cardSelected: { borderColor: C.accent, backgroundColor: "rgba(168,85,247,0.08)" },
  cardLeft: { width: 34, alignItems: "center", justifyContent: "center" },
  cardBody: { flex: 1, gap: 4 },
  cardTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 },
  cardName: { color: C.text, fontSize: 14, fontWeight: "700", flex: 1 },
  termChip: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, backgroundColor: "#14141B", borderWidth: 1, borderColor: "#262632" },
  termTxt: { color: "#CBD5E1", fontSize: 10, fontWeight: "600" },
  cardMetaRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  cardMeta: { color: C.mute, fontSize: 11, fontFamily: "monospace" },
  permBadge: { paddingHorizontal: 6, paddingVertical: 1, borderRadius: 5, backgroundColor: "rgba(34,197,94,0.12)" },
  permTxt: { color: C.ok, fontSize: 10, fontFamily: "monospace", fontWeight: "700" },
  checkWrap: { padding: 4 },
  moreWrap: { padding: 4 },

  localPane: { backgroundColor: C.card, borderTopWidth: 1, borderColor: C.line, padding: 10 },
  localTitle: { color: C.accent, fontSize: 11, fontWeight: "700", marginBottom: 4 },
  localItem: { color: C.mute, fontSize: 11, fontFamily: "monospace", paddingVertical: 2 },

  fab: { position: "absolute", right: 16, bottom: 16, width: 54, height: 54, borderRadius: 27, backgroundColor: C.accent, alignItems: "center", justifyContent: "center", elevation: 6 },
  fabMenu: { position: "absolute", right: 16, bottom: 78, backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 12, padding: 6, gap: 4, width: 165 },
  fabItem: { flexDirection: "row", alignItems: "center", gap: 8, padding: 9, borderRadius: 8 },
  fabItemTxt: { color: C.text, fontSize: 12, fontWeight: "600" },

  modalOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.65)", justifyContent: "flex-end" },
  sheet: { backgroundColor: C.card, borderTopLeftRadius: 16, borderTopRightRadius: 16, borderTopWidth: 1, borderColor: C.line, padding: 16, paddingBottom: 26 },
  sheetTitle: { color: C.text, fontSize: 15, fontWeight: "700" },
  sheetSub: { color: C.dim, fontSize: 11, fontFamily: "monospace", marginBottom: 10 },
  sheetRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: "#14141A" },
  sheetRowTxt: { color: C.text, fontSize: 13, fontWeight: "600" },

  centerModal: { flex: 1, backgroundColor: "rgba(0,0,0,0.72)", justifyContent: "center", padding: 18 },
  dialog: { backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 14, padding: 16 },
  dialogInp: { backgroundColor: C.inset, color: C.text, borderWidth: 1, borderColor: C.line, borderRadius: 9, padding: 10, fontFamily: "monospace", fontSize: 12 },
  monoTxt: { color: "#CBD5E1", fontSize: 11, fontFamily: "monospace", lineHeight: 16 },
  qRow: { paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: C.line },
});
