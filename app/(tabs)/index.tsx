import React, { useEffect, useMemo, useState } from "react";
import { Alert, FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { deleteHost, listHosts, upsertHost } from "@/services/database";
import { SecureStorage } from "@/services/secureStorage";
import { connectHost, generateKeyPair, startShell } from "@/services/sshService";
import { useAppStore } from "@/store/useAppStore";
import { Button, Card, CenteredContainer, Chip, EmptyState, ResponsiveRow, Sheet } from "@/components/ui";
import { useResponsive } from "@/responsive";
import { RADII, SPACING, TOUCH_TARGET_MIN, TYPOGRAPHY, useTheme } from "@/theme";
import { pickSshPrivateKeyFile } from "@/utils/keyFilePicker";
import type { AuthMethod, HostConfig } from "@/types/ssh";

export default function HostsScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const { gridColumns } = useResponsive();
  const { hosts, setHosts, addSession, updateSession } = useAppStore();

  const [search, setSearch] = useState("");
  const [groupFilter, setGroupFilter] = useState("All");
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

  const reload = async () => setHosts(await listHosts());
  useEffect(() => { void reload(); }, []);

  const groups = useMemo(() => {
    const set = new Set<string>(["All"]);
    for (const h of hosts) set.add(h.groupName || "Servers");
    return Array.from(set);
  }, [hosts]);

  const filteredHosts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return hosts.filter((h) => {
      if (groupFilter !== "All" && (h.groupName || "Servers") !== groupFilter) return false;
      if (!q) return true;
      return (
        h.label.toLowerCase().includes(q) ||
        h.host.toLowerCase().includes(q) ||
        h.username.toLowerCase().includes(q)
      );
    });
  }, [hosts, search, groupFilter]);

  const handleUploadKeyFile = async () => {
    try {
      const picked = await pickSshPrivateKeyFile();
      if (!picked) return;
      setAuthTab("key");
      setPrivateKey(picked.content);
      setKeyFileName(picked.name);
      Alert.alert("SSH Key Loaded", `${picked.name} loaded safely into form.`);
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
      groupName: "Servers",
      tags: keyFileName ? [keyFileName] : [],
      color: colors.accentPrimary,
      keepAliveMs: 15000,
      autoReconnect: true,
      portForwards: [],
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
    setLabel(""); setHost(""); setPassword(""); setPrivateKey(""); setKeyFileName(""); setPassphrase("");
    await reload();
  };

  const handleConnect = async (item: HostConfig) => {
    const sessionId = `s_${Date.now()}`;
    addSession({ sessionId, hostId: item.id, label: item.label, status: "connecting" });
    router.navigate("/(tabs)/terminal");
    try {
      await connectHost(sessionId, item, hosts, (p) =>
        new Promise((resolve) => {
          const title = p.status === "mismatch" ? "Host Key Changed" : "Verify Host Key";
          Alert.alert(title, `SHA256 Fingerprint:\n${p.fingerprint}`, [
            { text: "Disconnect", style: "cancel", onPress: () => resolve(false) },
            { text: "Trust & Connect", onPress: () => resolve(true) },
          ]);
        })
      );
      await startShell(sessionId, 80, 24);
      updateSession(sessionId, { status: "connected" });
    } catch (e: any) {
      updateSession(sessionId, { status: "error", error: e?.message || "Connection failed" });
    }
  };

  const cols = gridColumns(300);

  return (
    <View style={[styles.root, { backgroundColor: colors.bgCanvas }]}>
      <CenteredContainer style={{ flex: 1 }}>
        <View style={[styles.searchBox, { backgroundColor: colors.bgElevated, borderColor: colors.borderSubtle }]}>
          <Ionicons name="search-outline" size={18} color={colors.textSecondary} />
          <TextInput
            placeholder="Search hosts, IPs, usernames..."
            placeholderTextColor={colors.textSecondary}
            value={search}
            onChangeText={setSearch}
            style={[TYPOGRAPHY.body, { flex: 1, color: colors.textPrimary, marginLeft: SPACING.sm }]}
          />
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow} contentContainerStyle={{ gap: SPACING.sm }}>
          {groups.map((g) => (
            <Chip key={g} label={g} active={groupFilter === g} onPress={() => setGroupFilter(g)} />
          ))}
        </ScrollView>

        <FlatList
          key={cols}
          numColumns={cols}
          data={filteredHosts}
          keyExtractor={(x) => x.id}
          contentContainerStyle={{ paddingBottom: 96, gap: SPACING.md }}
          columnWrapperStyle={cols > 1 ? { gap: SPACING.md } : undefined}
          ListEmptyComponent={
            <EmptyState
              title="No Servers Yet"
              description="Add your first SSH host with password, generated key, or uploaded .pem file."
              actionLabel="Add Host"
              onAction={() => setSheetOpen(true)}
            />
          }
          renderItem={({ item }) => (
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
              <Card stripeColor={item.color || colors.accentPrimary}>
                <View style={styles.cardRow}>
                  <View style={{ flex: 1 }}>
                    <View style={styles.statusRow}>
                      <View style={[styles.dot, { backgroundColor: colors.statusOk }]} />
                      <Text style={[TYPOGRAPHY.titleMd, { color: colors.textPrimary, flexShrink: 1 }]}>
                        {item.label}
                      </Text>
                    </View>
                    <Text style={[TYPOGRAPHY.mono, { color: colors.textSecondary, marginTop: SPACING.xs }]}>
                      {item.username}@{item.host}:{item.port}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward-outline" size={20} color={colors.accentPrimary} />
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
        style={[styles.fab, { backgroundColor: colors.accentPrimary }]}
      >
        <Ionicons name="add-outline" size={26} color={colors.onAccent} />
      </Pressable>

      <Sheet visible={sheetOpen} title="Add SSH Host" onClose={() => setSheetOpen(false)}>
        <TextInput placeholder="Label (e.g. AWS Mumbai Prod)" placeholderTextColor={colors.textSecondary} style={[styles.input, { backgroundColor: colors.bgElevated, borderColor: colors.borderSubtle, color: colors.textPrimary }]} value={label} onChangeText={setLabel} />
        <TextInput placeholder="Host / IP Address" placeholderTextColor={colors.textSecondary} style={[styles.input, { backgroundColor: colors.bgElevated, borderColor: colors.borderSubtle, color: colors.textPrimary }]} value={host} onChangeText={setHost} autoCapitalize="none" />
        <ResponsiveRow gap={SPACING.sm}>
          <TextInput placeholder="Port (22)" placeholderTextColor={colors.textSecondary} style={[styles.input, { flex: 1, backgroundColor: colors.bgElevated, borderColor: colors.borderSubtle, color: colors.textPrimary }]} value={port} onChangeText={setPort} keyboardType="numeric" />
          <TextInput placeholder="Username" placeholderTextColor={colors.textSecondary} style={[styles.input, { flex: 2, backgroundColor: colors.bgElevated, borderColor: colors.borderSubtle, color: colors.textPrimary }]} value={username} onChangeText={setUsername} autoCapitalize="none" />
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
                    const kp = await generateKeyPair("ED25519", "shellmate@android");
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

        <ResponsiveRow gap={SPACING.sm}>
          <Button label="Cancel" variant="secondary" onPress={() => setSheetOpen(false)} style={{ flex: 1 }} />
          <Button label="Save Host" variant="primary" onPress={() => void handleSave()} style={{ flex: 1 }} />
        </ResponsiveRow>
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, padding: SPACING.lg },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: TOUCH_TARGET_MIN,
    paddingHorizontal: SPACING.md,
    borderRadius: RADII.input,
    borderWidth: 1,
    marginBottom: SPACING.md,
  },
  chipRow: { maxHeight: 44, marginBottom: SPACING.md },
  cardRow: { flexDirection: "row", alignItems: "center", gap: SPACING.md },
  statusRow: { flexDirection: "row", alignItems: "center", gap: SPACING.sm },
  dot: { width: 8, height: 8, borderRadius: 4 },
  fab: {
    position: "absolute",
    right: SPACING.lg,
    bottom: SPACING.lg,
    width: 56,
    height: 56,
    borderRadius: 28,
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
