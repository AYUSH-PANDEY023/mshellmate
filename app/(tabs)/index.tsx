import { useSettingsStore } from "@/store/useSettingsStore";
import React, { useEffect, useMemo, useState } from "react";
import { Alert, FlatList, Image, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { deleteHost, getHostMetaMap, listHosts, updateHostMeta, upsertHost, type HostMeta } from "@/services/database";
import { SecureStorage } from "@/services/secureStorage";
import { connectHost, generateKeyPair, promptForHostKey, startShell } from "@/services/sshService";
import { startKeepAliveService } from "@/services/opsManagerService";
import { useAppStore } from "@/store/useAppStore";
import { Button, Card, CenteredContainer, Chip, EmptyState, ResponsiveRow, Sheet } from "@/components/ui";
import { useResponsive } from "@/responsive";
import { RADII, SPACING, TOUCH_TARGET_MIN, TYPOGRAPHY, useTheme } from "@/theme";
import { pickSshPrivateKeyFile } from "@/utils/keyFilePicker";
import { BRANDING } from "@/constants/branding";
import { LocalhostCard } from "@/components/LocalhostCard";
import type { AuthMethod, HostConfig, PortForwardMode, PortForwardRule } from "@/types/ssh";

const ANIME_BANNER_IMG = "https://s4.anilist.co/file/anilistcdn/character/large/b124381-2gAVq76HPfL2.png";

export default function HostsScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const { gridColumns } = useResponsive();
  const { hosts, setHosts, addSession, updateSession } = useAppStore();

  const [search, setSearch] = useState("");
  const [groupFilter, setGroupFilter] = useState("All");
  const [hostMeta, setHostMeta] = useState<Record<string, HostMeta>>({});
  const [groupInput, setGroupInput] = useState("Servers");
  const [tagsInput, setTagsInput] = useState("");
  const [jumpHostId, setJumpHostId] = useState<string | null>(null);
  const [portForwards, setPortForwards] = useState<PortForwardRule[]>([]);
  const [pfMode, setPfMode] = useState<PortForwardMode>("local");
  const [pfBindPort, setPfBindPort] = useState("");
  const [pfDestHost, setPfDestHost] = useState("127.0.0.1");
  const [pfDestPort, setPfDestPort] = useState("");
  const [sheetOpen, setSheetOpen] = useState(false);

  const [label, setLabel] = useState("");
  const [host, setHost] = useState("");
  const [port, setPort] = useState("22");
  const [username, setUsername] = useState("ubuntu");
  const [authTab, setAuthTab] = useState<AuthMethod>("password");
  const [password, setPassword] = useState("");
  const [privateKey, setPrivateKey] = useState("");
  const [keyFileName, setKeyFileName] = useState("");
  const [passphrase, setPassphrase] = useState("");

  const reload = async () => {
    setHosts(await listHosts());
    setHostMeta(await getHostMetaMap());
  };
  useEffect(() => { void reload(); }, []);

  const groups = useMemo(() => {
    const set = new Set<string>(["All", "★ Favorites"]);
    for (const h of hosts) set.add(h.groupName || "Servers");
    return Array.from(set);
  }, [hosts]);

  const recentHosts = useMemo(() => {
    return [...hosts]
      .filter((h) => hostMeta[h.id]?.lastConnectedAt)
      .sort((a, b) => (hostMeta[b.id]?.lastConnectedAt || 0) - (hostMeta[a.id]?.lastConnectedAt || 0))
      .slice(0, 5);
  }, [hosts, hostMeta]);

  const filteredHosts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return hosts
      .filter((h) => {
        if (groupFilter === "★ Favorites" && !hostMeta[h.id]?.favorite) return false;
        else if (groupFilter !== "All" && groupFilter !== "★ Favorites" && (h.groupName || "Servers") !== groupFilter) return false;
        if (!q) return true;
        return (
          h.label.toLowerCase().includes(q) ||
          h.host.toLowerCase().includes(q) ||
          h.username.toLowerCase().includes(q) ||
          (h.groupName || "").toLowerCase().includes(q) ||
          h.tags.some((t) => t.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => Number(Boolean(hostMeta[b.id]?.favorite)) - Number(Boolean(hostMeta[a.id]?.favorite)));
  }, [hosts, hostMeta, search, groupFilter]);

  const handleUploadKeyFile = async () => {
    try {
      const picked = await pickSshPrivateKeyFile();
      if (!picked) return;
      setAuthTab("key");
      setPrivateKey(picked.content);
      setKeyFileName(picked.name);
      Alert.alert("SSH Key Loaded", `${picked.name} loaded safely.`);
    } catch (e: any) {
      Alert.alert("Key Upload Failed", e?.message || "Could not read key file.");
    }
  };

  const handleSave = async () => {
    if (!label.trim() || !host.trim() || !username.trim()) {
      Alert.alert("Missing Fields", "Label, Host, and Username are required.");
      return;
    }
    const id = `h_${Date.now()}`;
    const item: HostConfig = {
      id,
      label: label.trim(),
      host: host.trim(),
      port: Number(port) || 22,
      username: username.trim(),
      authMethod: authTab,
      groupName: groupInput.trim() || "Servers",
      tags: [
        ...tagsInput.split(",").map((t) => t.trim()).filter(Boolean),
        ...(keyFileName ? [keyFileName] : []),
      ],
      color: colors.accentPrimary,
      jumpHostId,
      keepAliveMs: 15000,
      autoReconnect: true,
      portForwards,
      createdAt: Date.now(),
    };
    await upsertHost(item);
    if (authTab === "password" && password) {
      await SecureStorage.setSecret(SecureStorage.hostPasswordKey(id), password);
    }
    if (authTab === "key" && privateKey.trim()) {
      await SecureStorage.setSecret(SecureStorage.hostPrivateKey(id), privateKey.trim());
      if (passphrase) await SecureStorage.setSecret(SecureStorage.hostPassphraseKey(id), passphrase);
    }
    setSheetOpen(false);
    setLabel(""); setHost(""); setPassword(""); setPrivateKey(""); setKeyFileName(""); setPassphrase(""); setGroupInput("Servers"); setTagsInput(""); setJumpHostId(null); setPortForwards([]); setPfBindPort(""); setPfDestHost("127.0.0.1"); setPfDestPort("");
    await reload();
  };

  const handleConnect = async (item: HostConfig) => {
    const sessionId = `s_${Date.now()}`;
    addSession({ sessionId, hostId: item.id, label: item.label, status: "connecting" });
    router.navigate("/(tabs)/terminal");
    try {
      const strict = useSettingsStore.getState().settings.connection.hostKeyPolicy === "strict";
      const connected = await connectHost(sessionId, item, hosts, strict ? undefined : promptForHostKey);
      await startShell(sessionId, 80, 24);
      updateSession(sessionId, { status: "connected", fingerprint: connected.fingerprint });
      startKeepAliveService(item.label);
      void updateHostMeta(item.id, { lastConnectedAt: Date.now() }).then(setHostMeta);
    } catch (e: any) {
      updateSession(sessionId, { status: "error", error: e?.message || "Connection failed" });
    }
  };

  const cols = gridColumns(300);

  return (
    <View style={[styles.root, { backgroundColor: colors.bgCanvas }]}>
      <CenteredContainer style={{ flex: 1 }}>
        {/* Monochrome Anime Header Banner + Hard-Coded Creator Credits */}
        <Card style={styles.bannerCard}>
          <View style={styles.bannerRow}>
            <View style={{ flex: 1, paddingRight: SPACING.sm }}>
              <View style={styles.brandTitleRow}>
                <Text style={[TYPOGRAPHY.titleLg, { color: colors.textPrimary }]}>{BRANDING.APP_NAME}</Text>
                <View style={[styles.jpPill, { borderColor: colors.borderSubtle, backgroundColor: colors.bgElevated }]}>
                  <Text style={{ color: colors.textSecondary, fontSize: 10, fontFamily: "monospace" }}>
                    {BRANDING.KATAKANA_TAG}
                  </Text>
                </View>
              </View>
              <Text style={[TYPOGRAPHY.mono, { color: colors.textSecondary, fontSize: 11, marginTop: 2 }]}>
                {BRANDING.TAGLINE}
              </Text>
              <Pressable
                onPress={() => void Linking.openURL(BRANDING.GITHUB_URL)}
                style={[styles.creditPill, { borderColor: colors.borderSubtle, backgroundColor: colors.bgElevated }]}
              >
                <Ionicons name="logo-github" size={14} color={colors.accentPrimary} />
                <Text style={{ color: colors.textPrimary, fontSize: 11, fontWeight: "600" }}>
                  Created by {BRANDING.CREATOR_NAME} • Follow {BRANDING.GITHUB_HANDLE}
                </Text>
              </Pressable>
            

</View>
            <Image source={{ uri: ANIME_BANNER_IMG }} style={[styles.animeThumb, { borderColor: colors.borderSubtle }]} />
          </View>
        </Card>

        <View style={[styles.searchBox, { backgroundColor: colors.bgSurface, borderColor: colors.borderSubtle }]}>
          <Ionicons name="search-outline" size={18} color={colors.textSecondary} />
          <TextInput
            placeholder="Search servers or tags..."
            placeholderTextColor={colors.textSecondary}
            value={search}
            onChangeText={setSearch}
            style={[TYPOGRAPHY.body, { flex: 1, color: colors.textPrimary, marginLeft: SPACING.sm }]}
          />
        </View>

        <FlatList
          key={cols}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={
            <View style={{ marginBottom: SPACING.sm }}>
              {recentHosts.length > 0 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, minHeight: 42, marginBottom: 8 }} contentContainerStyle={{ gap: SPACING.xs, alignItems: "center" }}>
            <Text style={{ color: colors.textSecondary, fontSize: 11, fontWeight: "700", marginRight: 4 }}>Recent:</Text>
            {recentHosts.map((rh) => (
              <Pressable key={rh.id} onPress={() => void handleConnect(rh)} style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8, backgroundColor: colors.bgElevated, borderWidth: 1, borderColor: colors.borderSubtle }}>
                <Text style={{ color: colors.textPrimary, fontSize: 11, fontWeight: "600" }}>{rh.label}</Text>
              </Pressable>
            ))}
          </ScrollView>
        ) : null}

        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow} contentContainerStyle={{ gap: SPACING.sm }}>
          {groups.map((g) => (
            <Chip key={g} label={g} active={groupFilter === g} onPress={() => setGroupFilter(g)} />
          ))}
        </ScrollView>
              <LocalhostCard />
            </View>
          }
          numColumns={cols}
          data={filteredHosts}
          keyExtractor={(x) => x.id}
          contentContainerStyle={{ paddingBottom: 96, gap: SPACING.md }}
          columnWrapperStyle={cols > 1 ? { gap: SPACING.md } : undefined}
          ListEmptyComponent={
            <EmptyState
              title="No Servers Configured"
              description="Tap + to add an SSH server with password, ED25519 key, or uploaded .pem file."
              actionLabel="Add Server"
              onAction={() => setSheetOpen(true)}
            />
          }
          renderItem={({ item, index }) => (
            <Pressable
              style={{ flex: 1 }}
              onPress={() => void handleConnect(item)}
              onLongPress={() =>
                Alert.alert("Delete Host", `Remove ${item.label}?`, [
                  { text: "Cancel", style: "cancel" },
                  { text: "Delete", style: "destructive", onPress: async () => { await deleteHost(item.id); await reload(); } },
                ])
              }
            >
              <Card>
                <View style={styles.cardRow}>
                  <View style={{ flex: 1 }}>
                    <View style={styles.statusRow}>
                      <Text style={[TYPOGRAPHY.titleMd, { color: colors.textPrimary, flexShrink: 1 }]}>
                        {item.label}
                      </Text>
                      <View style={styles.nodeMeta}>
                        <View style={[styles.dot, { backgroundColor: colors.statusOk }]} />
                        <Text style={[TYPOGRAPHY.mono, { color: colors.textSecondary, fontSize: 11 }]}>
                          NODE-{String(index + 1).padStart(2, "0")}
                        </Text>
                      </View>
                    </View>
                    <Text style={[TYPOGRAPHY.mono, { color: colors.textSecondary, marginTop: SPACING.xs }]}>
                      {item.username}@{item.host} • port {item.port} • {item.groupName || "Servers"}
                    </Text>
                    {item.tags.length > 0 ? (
                      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4, marginTop: 6 }}>
                        {item.tags.map((tg, ti) => (
                          <View key={`${tg}_${ti}`} style={{ paddingHorizontal: 6, paddingVertical: 2, borderRadius: 5, backgroundColor: colors.bgElevated, borderWidth: 1, borderColor: colors.borderSubtle }}>
                            <Text style={{ color: colors.textSecondary, fontSize: 10, fontFamily: "monospace" }}>{tg}</Text>
                          </View>
                        ))}
                      </View>
                    ) : null}
                  </View>
                  <Pressable
                    hitSlop={8}
                    onPress={(e) => {
                      e.stopPropagation();
                      void updateHostMeta(item.id, { favorite: !hostMeta[item.id]?.favorite }).then(setHostMeta);
                    }}
                    style={{ padding: 6 }}
                  >
                    <Ionicons name={hostMeta[item.id]?.favorite ? "star" : "star-outline"} size={18} color={hostMeta[item.id]?.favorite ? "#FACC15" : colors.textSecondary} />
                  </Pressable>
                  <Ionicons name="chevron-forward-outline" size={18} color={colors.textSecondary} />
                </View>
              </Card>
            </Pressable>
          )}
        />
      </CenteredContainer>

      <Pressable
        onPress={() => setSheetOpen(true)}
        accessibilityRole="button"
        accessibilityLabel="Add Host"
        style={[styles.fab, { backgroundColor: colors.bgElevated, borderColor: colors.borderSubtle }]}
      >
        <Ionicons name="add-outline" size={26} color={colors.textPrimary} />
      </Pressable>

      <Sheet visible={sheetOpen} title="Add SSH Server" onClose={() => setSheetOpen(false)}>
        <TextInput placeholder="Label (e.g. AWS Mumbai Prod)" placeholderTextColor={colors.textSecondary} style={[styles.input, { backgroundColor: colors.bgElevated, borderColor: colors.borderSubtle, color: colors.textPrimary }]} value={label} onChangeText={setLabel} />
        <TextInput placeholder="Host / IP Address" placeholderTextColor={colors.textSecondary} style={[styles.input, { backgroundColor: colors.bgElevated, borderColor: colors.borderSubtle, color: colors.textPrimary }]} value={host} onChangeText={setHost} autoCapitalize="none" />
        <ResponsiveRow gap={SPACING.sm}>
          <TextInput placeholder="Port (22)" placeholderTextColor={colors.textSecondary} style={[styles.input, { flex: 1, backgroundColor: colors.bgElevated, borderColor: colors.borderSubtle, color: colors.textPrimary }]} value={port} onChangeText={setPort} keyboardType="numeric" />
          <TextInput placeholder="Username" placeholderTextColor={colors.textSecondary} style={[styles.input, { flex: 2, backgroundColor: colors.bgElevated, borderColor: colors.borderSubtle, color: colors.textPrimary }]} value={username} onChangeText={setUsername} autoCapitalize="none" />
        </ResponsiveRow>

        <ResponsiveRow gap={SPACING.sm}>
          <TextInput placeholder="Group (e.g. Prod)" placeholderTextColor={colors.textSecondary} style={[styles.input, { flex: 1, backgroundColor: colors.bgElevated, borderColor: colors.borderSubtle, color: colors.textPrimary }]} value={groupInput} onChangeText={setGroupInput} />
          <TextInput placeholder="Tags (comma separated)" placeholderTextColor={colors.textSecondary} style={[styles.input, { flex: 1, backgroundColor: colors.bgElevated, borderColor: colors.borderSubtle, color: colors.textPrimary }]} value={tagsInput} onChangeText={setTagsInput} autoCapitalize="none" />
        </ResponsiveRow>

        <ResponsiveRow gap={SPACING.sm} style={{ marginBottom: SPACING.md }}>
          <Chip label="Password" active={authTab === "password"} onPress={() => setAuthTab("password")} style={{ flex: 1 }} />
          <Chip label="SSH Key" active={authTab === "key"} onPress={() => setAuthTab("key")} style={{ flex: 1 }} />
        </ResponsiveRow>

        {authTab === "password" ? (
          <TextInput placeholder="Password" placeholderTextColor={colors.textSecondary} style={[styles.input, { backgroundColor: colors.bgElevated, borderColor: colors.borderSubtle, color: colors.textPrimary }]} value={password} onChangeText={setPassword} secureTextEntry />
        ) : (
          <View style={{ gap: SPACING.sm, marginBottom: SPACING.md }}>
            <ResponsiveRow gap={SPACING.sm} stackOnCompact>
              <Button label="Upload Key File (.pem)" variant="secondary" onPress={() => void handleUploadKeyFile()} style={{ flex: 1 }} />
              <Button
                label="Generate ED25519"
                variant="secondary"
                onPress={async () => {
                  try {
                    const kp = await generateKeyPair("ED25519", "mshellmate@android");
                    setPrivateKey(kp.privateKey);
                    setKeyFileName("generated_ed25519");
                    Alert.alert("Key Generated", kp.publicKey);
                  } catch (e: any) {
                    Alert.alert("Keygen", e?.message || "Failed");
                  }
                }}
                style={{ flex: 1 }}
              />
            </ResponsiveRow>
            {keyFileName ? <Text style={[TYPOGRAPHY.mono, { color: colors.statusOk }]}>Loaded: {keyFileName}</Text> : null}
            <TextInput placeholder="Or paste PEM / OpenSSH Private Key" placeholderTextColor={colors.textSecondary} style={[styles.input, { minHeight: 84, backgroundColor: colors.bgElevated, borderColor: colors.borderSubtle, color: colors.textPrimary }]} value={privateKey} onChangeText={setPrivateKey} multiline />
            <TextInput placeholder="Key Passphrase (optional)" placeholderTextColor={colors.textSecondary} style={[styles.input, { backgroundColor: colors.bgElevated, borderColor: colors.borderSubtle, color: colors.textPrimary }]} value={passphrase} onChangeText={setPassphrase} secureTextEntry />
          </View>
        )}

        {/* J: Jump Host (Bastion) */}
        <Text style={{ color: colors.textSecondary, fontSize: 11, fontWeight: "700", marginBottom: 6 }}>Jump Host (Bastion)</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, minHeight: 44, marginBottom: SPACING.md }} contentContainerStyle={{ gap: 6 }}>
          <Chip label="None" active={!jumpHostId} onPress={() => setJumpHostId(null)} />
          {hosts.map((jh) => (
            <Chip key={jh.id} label={jh.label} active={jumpHostId === jh.id} onPress={() => setJumpHostId(jh.id)} />
          ))}
        </ScrollView>

        {/* I: Port Forwarding (Local / Remote) */}
        <Text style={{ color: colors.textSecondary, fontSize: 11, fontWeight: "700", marginBottom: 6 }}>Port Forwarding (-L / -R)</Text>
        <View style={{ flexDirection: "row", gap: 6, marginBottom: 6 }}>
          <Chip label="Local (-L)" active={pfMode === "local"} onPress={() => setPfMode("local")} />
          <Chip label="Remote (-R)" active={pfMode === "remote"} onPress={() => setPfMode("remote")} />
          <View style={{ paddingHorizontal: 8, paddingVertical: 6, borderRadius: 8, backgroundColor: colors.bgElevated, borderWidth: 1, borderColor: colors.borderSubtle, opacity: 0.6 }}>
            <Text style={{ color: colors.textSecondary, fontSize: 10 }}>SOCKS (-D): Unsupported in JSch</Text>
          </View>
        </View>
        <View style={{ flexDirection: "row", gap: 6, marginBottom: 8 }}>
          <TextInput placeholder="Bind" placeholderTextColor={colors.textSecondary} keyboardType="numeric" value={pfBindPort} onChangeText={setPfBindPort} style={[styles.input, { flex: 1, marginBottom: 0, backgroundColor: colors.bgElevated, borderColor: colors.borderSubtle, color: colors.textPrimary }]} />
          <TextInput placeholder="Dest Host" placeholderTextColor={colors.textSecondary} value={pfDestHost} onChangeText={setPfDestHost} autoCapitalize="none" style={[styles.input, { flex: 2, marginBottom: 0, backgroundColor: colors.bgElevated, borderColor: colors.borderSubtle, color: colors.textPrimary }]} />
          <TextInput placeholder="Dest Port" placeholderTextColor={colors.textSecondary} keyboardType="numeric" value={pfDestPort} onChangeText={setPfDestPort} style={[styles.input, { flex: 1, marginBottom: 0, backgroundColor: colors.bgElevated, borderColor: colors.borderSubtle, color: colors.textPrimary }]} />
          <Pressable
            onPress={() => {
              const bp = Number(pfBindPort);
              const dp = Number(pfDestPort);
              if (!bp || !dp || !pfDestHost.trim()) return;
              setPortForwards((prev) => [...prev, { id: `pf_${Date.now()}`, mode: pfMode, bindPort: bp, destHost: pfDestHost.trim(), destPort: dp }]);
              setPfBindPort(""); setPfDestPort("");
            }}
            style={{ paddingHorizontal: 12, justifyContent: "center", borderRadius: 10, backgroundColor: colors.accentPrimary }}
          >
            <Text style={{ color: "#FFF", fontSize: 11, fontWeight: "700" }}>Add</Text>
          </Pressable>
        </View>
        {portForwards.length > 0 ? (
          <View style={{ gap: 4, marginBottom: SPACING.md }}>
            {portForwards.map((pf) => (
              <View key={pf.id} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 8, borderRadius: 8, backgroundColor: colors.bgElevated, borderWidth: 1, borderColor: colors.borderSubtle }}>
                <Text style={{ color: colors.textPrimary, fontSize: 11, fontFamily: "monospace" }}>
                  {pf.mode === "local" ? "-L" : "-R"} {pf.bindPort} → {pf.destHost}:{pf.destPort}
                </Text>
                <Pressable onPress={() => setPortForwards((prev) => prev.filter((x) => x.id !== pf.id))}>
                  <Text style={{ color: "#EF4444", fontSize: 11, fontWeight: "700" }}>Remove</Text>
                </Pressable>
              </View>
            ))}
          </View>
        ) : null}

        <ResponsiveRow gap={SPACING.sm}>
          <Button label="Cancel" variant="secondary" onPress={() => setSheetOpen(false)} style={{ flex: 1 }} />
          <Button label="Save Server" variant="primary" onPress={() => void handleSave()} style={{ flex: 1 }} />
        </ResponsiveRow>
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, padding: SPACING.lg },
  bannerCard: { marginBottom: SPACING.md, padding: SPACING.md },
  bannerRow: { flexDirection: "row", alignItems: "center" },
  brandTitleRow: { flexDirection: "row", alignItems: "center", gap: SPACING.sm, flexWrap: "wrap" },
  jpPill: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, borderWidth: 1 },
  creditPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    alignSelf: "flex-start",
    marginTop: SPACING.sm,
    paddingHorizontal: SPACING.sm,
    paddingVertical: 5,
    borderRadius: RADII.chip,
    borderWidth: 1,
  },
  animeThumb: { width: 64, height: 64, borderRadius: 14, borderWidth: 1, opacity: 0.9 },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: TOUCH_TARGET_MIN,
    paddingHorizontal: SPACING.md,
    borderRadius: RADII.input,
    borderWidth: 1,
    marginBottom: SPACING.md,
  },
  chipRow: { flexGrow: 0, minHeight: 46, marginBottom: 10 },
  cardRow: { flexDirection: "row", alignItems: "center", gap: SPACING.md },
  statusRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACING.sm },
  nodeMeta: { flexDirection: "row", alignItems: "center", gap: 6 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  fab: {
    position: "absolute",
    right: SPACING.lg,
    bottom: SPACING.lg,
    width: 54,
    height: 54,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    elevation: 4,
  },
  input: {
    minHeight: TOUCH_TARGET_MIN,
    borderRadius: RADII.input,
    borderWidth: 1,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    marginBottom: SPACING.sm,
  },
});
