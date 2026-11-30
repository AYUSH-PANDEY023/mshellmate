import React, { useEffect, useState } from "react";
import { Alert, FlatList, Modal, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { useRouter } from "expo-router";
import { deleteHost, listHosts, upsertHost } from "@/services/database";
import { SecureStorage } from "@/services/secureStorage";
import { connectHost, generateKeyPair, startShell } from "@/services/sshService";
import { useAppStore } from "@/store/useAppStore";
import type { HostConfig } from "@/types/ssh";

export default function HostsScreen() {
  const router = useRouter();
  const { hosts, setHosts, addSession, updateSession } = useAppStore();
  const [modalOpen, setModalOpen] = useState(false);
  const [label, setLabel] = useState("");
  const [host, setHost] = useState("");
  const [port, setPort] = useState("22");
  const [username, setUsername] = useState("ubuntu");
  const [password, setPassword] = useState("");
  const [privateKey, setPrivateKey] = useState("");

  const reload = async () => setHosts(await listHosts());
  useEffect(() => { void reload(); }, []);

  const handleSave = async () => {
    if (!label.trim() || !host.trim() || !username.trim()) {
      Alert.alert("Missing fields", "Label, Host, and Username are required.");
      return;
    }
    const id = `h_${Date.now()}`;
    const item: HostConfig = {
      id,
      label: label.trim(),
      host: host.trim(),
      port: Number(port) || 22,
      username: username.trim(),
      authMethod: privateKey.trim() ? "key" : "password",
      groupName: "Servers",
      tags: [],
      color: "#7C3AED",
      keepAliveMs: 15000,
      autoReconnect: true,
      portForwards: [],
      createdAt: Date.now(),
    };
    await upsertHost(item);
    if (password) await SecureStorage.setSecret(SecureStorage.hostPasswordKey(id), password);
    if (privateKey.trim()) await SecureStorage.setSecret(SecureStorage.hostPrivateKey(id), privateKey.trim());
    setModalOpen(false);
    setLabel(""); setHost(""); setPassword(""); setPrivateKey("");
    await reload();
  };

  const handleConnect = async (item: HostConfig) => {
    const sessionId = `s_${Date.now()}`;
    addSession({ sessionId, hostId: item.id, label: item.label, status: "connecting" });
    router.push("/(tabs)/terminal");
    try {
      await connectHost(sessionId, item, hosts, (p) =>
        new Promise((resolve) => {
          const title = p.status === "mismatch" ? "⚠️ HOST KEY CHANGED!" : "Trust Host Key?";
          Alert.alert(title, `Fingerprint:\n${p.fingerprint}`, [
            { text: "Reject", style: "cancel", onPress: () => resolve(false) },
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

  return (
    <View style={styles.root}>
      <FlatList
        data={hosts}
        keyExtractor={(x) => x.id}
        ListEmptyComponent={<Text style={styles.empty}>No hosts yet. Tap + Add Host to start.</Text>}
        renderItem={({ item }) => (
          <TouchableOpacity style={styles.card} onPress={() => void handleConnect(item)} onLongPress={() => {
            Alert.alert("Delete Host?", item.label, [
              { text: "Cancel", style: "cancel" },
              { text: "Delete", style: "destructive", onPress: async () => { await deleteHost(item.id); await reload(); } },
            ]);
          }}>
            <View style={[styles.dot, { backgroundColor: item.color }]} />
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>{item.label}</Text>
              <Text style={styles.cardSub}>{item.username}@{item.host}:{item.port}</Text>
            </View>
            <Text style={styles.connectBadge}>Connect →</Text>
          </TouchableOpacity>
        )}
      />

      <TouchableOpacity style={styles.fab} onPress={() => setModalOpen(true)}>
        <Text style={styles.fabText}>+ Add Host</Text>
      </TouchableOpacity>

      <Modal visible={modalOpen} animationType="slide" transparent>
        <View style={styles.modalBg}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>New SSH Host</Text>
            <TextInput placeholder="Label (e.g. EC2 Prod)" placeholderTextColor="#64748B" style={styles.input} value={label} onChangeText={setLabel} />
            <TextInput placeholder="Host / IP" placeholderTextColor="#64748B" style={styles.input} value={host} onChangeText={setHost} autoCapitalize="none" />
            <TextInput placeholder="Port (22)" placeholderTextColor="#64748B" style={styles.input} value={port} onChangeText={setPort} keyboardType="numeric" />
            <TextInput placeholder="Username" placeholderTextColor="#64748B" style={styles.input} value={username} onChangeText={setUsername} autoCapitalize="none" />
            <TextInput placeholder="Password (optional)" placeholderTextColor="#64748B" style={styles.input} value={password} onChangeText={setPassword} secureTextEntry />
            <TextInput placeholder="Private Key PEM/OpenSSH (optional)" placeholderTextColor="#64748B" style={[styles.input, { height: 72 }]} value={privateKey} onChangeText={setPrivateKey} multiline />
            <TouchableOpacity style={styles.genBtn} onPress={async () => {
              try {
                const kp = await generateKeyPair("ED25519", "shellmate@android");
                setPrivateKey(kp.privateKey);
                Alert.alert("ED25519 Key Generated", `Public key:\n${kp.publicKey}`);
              } catch (e: any) { Alert.alert("Keygen", e?.message || "Use dev client"); }
            }}>
              <Text style={styles.genText}>🔑 Generate In-App ED25519 Key</Text>
            </TouchableOpacity>
            <View style={{ flexDirection: "row", gap: 10 }}>
              <TouchableOpacity style={[styles.saveBtn, { backgroundColor: "#334155", flex: 1 }]} onPress={() => setModalOpen(false)}><Text style={styles.saveText}>Cancel</Text></TouchableOpacity>
              <TouchableOpacity style={[styles.saveBtn, { flex: 1 }]} onPress={() => void handleSave()}><Text style={styles.saveText}>Save Host</Text></TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#05070E", padding: 14 },
  empty: { color: "#64748B", textAlign: "center", marginTop: 60, fontSize: 15 },
  card: { flexDirection: "row", alignItems: "center", backgroundColor: "#0F172A", padding: 14, borderRadius: 12, marginBottom: 10, borderWidth: 1, borderColor: "#1E293B" },
  dot: { width: 10, height: 10, borderRadius: 5, marginRight: 12 },
  cardTitle: { color: "#F8FAFC", fontSize: 16, fontWeight: "700" },
  cardSub: { color: "#94A3B8", fontSize: 12, marginTop: 2 },
  connectBadge: { color: "#A855F7", fontWeight: "700", fontSize: 13 },
  fab: { position: "absolute", right: 18, bottom: 18, backgroundColor: "#7C3AED", paddingHorizontal: 18, paddingVertical: 13, borderRadius: 999 },
  fabText: { color: "#FFF", fontWeight: "700" },
  modalBg: { flex: 1, backgroundColor: "rgba(0,0,0,0.75)", justifyContent: "center", padding: 18 },
  modalCard: { backgroundColor: "#0F172A", borderRadius: 16, padding: 16, borderWidth: 1, borderColor: "#334155" },
  modalTitle: { color: "#FFF", fontSize: 18, fontWeight: "700", marginBottom: 12 },
  input: { backgroundColor: "#1E293B", color: "#FFF", borderRadius: 8, padding: 10, marginBottom: 8 },
  genBtn: { backgroundColor: "#1E1B4B", padding: 10, borderRadius: 8, alignItems: "center", marginBottom: 12 },
  genText: { color: "#C4B5FD", fontWeight: "700", fontSize: 12 },
  saveBtn: { backgroundColor: "#7C3AED", padding: 12, borderRadius: 8, alignItems: "center" },
  saveText: { color: "#FFF", fontWeight: "700" },
});
