import React, { useEffect, useState } from "react";
import { Alert, Share, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import {
  deleteManagedKey,
  deployPublicKeyToHost,
  generateManagedKey,
  importManagedKeyFromFile,
  KeyAlgo,
  listStoredKeys,
  StoredSshKey,
} from "@/services/keyManagerService";

interface Props {
  sessionId: string | null;
}

export const SshKeyManagerPanel: React.FC<Props> = ({ sessionId }) => {
  const [keys, setKeys] = useState<StoredSshKey[]>([]);
  const [name, setName] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [algo, setAlgo] = useState<KeyAlgo>("ed25519");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  const refresh = async () => {
    setKeys(await listStoredKeys());
  };

  useEffect(() => {
    void refresh();
  }, []);

  const onGenerate = async () => {
    try {
      setBusy(true);
      setStatus(null);
      const created = await generateManagedKey(name || `mshell-${algo}`, algo, passphrase);
      setName("");
      setPassphrase("");
      setStatus(`Generated ${created.name} (${created.algo.toUpperCase()}) in Keystore.`);
      await refresh();
    } catch (e) {
      setStatus(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const onImport = async () => {
    try {
      setBusy(true);
      setStatus(null);
      const imported = await importManagedKeyFromFile(name);
      if (imported) {
        setName("");
        setStatus(`Imported key "${imported.name}" into Keystore.`);
        await refresh();
      }
    } catch (e) {
      setStatus(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const onCopyId = async (k: StoredSshKey) => {
    if (!sessionId) {
      setStatus("Connect to a server first to run ssh-copy-id.");
      return;
    }
    try {
      setBusy(true);
      const out = await deployPublicKeyToHost(sessionId, k.publicKey);
      setStatus(out);
    } catch (e) {
      setStatus(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View>
      <TextInput
        placeholder="Key label (e.g. prod-vps)"
        placeholderTextColor="#64748B"
        value={name}
        onChangeText={setName}
        style={styles.inp}
      />
      <TextInput
        placeholder="Optional passphrase"
        placeholderTextColor="#64748B"
        secureTextEntry
        value={passphrase}
        onChangeText={setPassphrase}
        style={styles.inp}
      />
      <View style={styles.row}>
        {(["ed25519", "rsa", "ecdsa"] as const).map((a) => (
          <TouchableOpacity
            key={a}
            style={[styles.chip, algo === a && styles.chipAct]}
            onPress={() => setAlgo(a)}
          >
            <Text style={styles.chipTxt}>{a.toUpperCase()}</Text>
          </TouchableOpacity>
        ))}
      </View>
      <View style={[styles.row, { marginTop: 8, marginBottom: 10 }]}>
        <TouchableOpacity style={[styles.btn, styles.btnPrimary]} disabled={busy} onPress={() => void onGenerate()}>
          <Text style={styles.btnTxt}>{busy ? "Working..." : "Generate Key"}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.btn} disabled={busy} onPress={() => void onImport()}>
          <Text style={styles.btnTxt}>Import .pem</Text>
        </TouchableOpacity>
      </View>

      {status ? <Text style={styles.status}>{status}</Text> : null}

      {keys.length === 0 ? (
        <Text style={styles.empty}>No managed keys stored yet.</Text>
      ) : (
        keys.map((k) => (
          <View key={k.id} style={styles.card}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
              <Text style={styles.keyTitle}>{k.name}</Text>
              <Text style={styles.badge}>{k.algo.toUpperCase()}{k.hasPassphrase ? " • LOCKED" : ""}</Text>
            </View>
            {k.publicKey ? (
              <Text selectable numberOfLines={2} style={styles.pubTxt}>{k.publicKey}</Text>
            ) : (
              <Text style={styles.pubTxt}>Private key stored securely in Android Keystore.</Text>
            )}
            <View style={[styles.row, { marginTop: 8 }]}>
              {k.publicKey ? (
                <>
                  <TouchableOpacity
                    style={styles.miniBtn}
                    onPress={() => void Share.share({ message: k.publicKey, title: `${k.name}.pub` })}
                  >
                    <Text style={styles.miniTxt}>Share Pub</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.miniBtn} onPress={() => void onCopyId(k)}>
                    <Text style={styles.miniTxt}>ssh-copy-id</Text>
                  </TouchableOpacity>
                </>
              ) : null}
              <TouchableOpacity
                style={[styles.miniBtn, { borderColor: "#7F1D1D" }]}
                onPress={() =>
                  Alert.alert("Delete SSH Key", `Permanently delete "${k.name}" from Keystore?`, [
                    { text: "Cancel", style: "cancel" },
                    {
                      text: "Delete",
                      style: "destructive",
                      onPress: () => void deleteManagedKey(k.id).then(refresh),
                    },
                  ])
                }
              >
                <Text style={[styles.miniTxt, { color: "#EF4444" }]}>Delete</Text>
              </TouchableOpacity>
            </View>
          </View>
        ))
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  inp: { backgroundColor: "#121218", color: "#FFF", borderWidth: 1, borderColor: "#1E1E24", borderRadius: 8, padding: 9, marginBottom: 8, fontSize: 12 },
  row: { flexDirection: "row", gap: 6 },
  chip: { flex: 1, paddingVertical: 6, borderRadius: 6, backgroundColor: "#121218", borderWidth: 1, borderColor: "#1E1E24", alignItems: "center" },
  chipAct: { backgroundColor: "#A855F7", borderColor: "#A855F7" },
  chipTxt: { color: "#FFF", fontSize: 11, fontWeight: "700" },
  btn: { flex: 1, paddingVertical: 9, borderRadius: 8, backgroundColor: "#1E1E24", alignItems: "center" },
  btnPrimary: { backgroundColor: "#A855F7" },
  btnTxt: { color: "#FFF", fontSize: 12, fontWeight: "700" },
  status: { color: "#C084FC", fontSize: 11, fontFamily: "monospace", marginBottom: 8 },
  empty: { color: "#64748B", fontSize: 12, textAlign: "center", paddingVertical: 14 },
  card: { backgroundColor: "#121218", borderWidth: 1, borderColor: "#1E1E24", borderRadius: 10, padding: 10, marginBottom: 8 },
  keyTitle: { color: "#FFF", fontWeight: "700", fontSize: 13 },
  badge: { color: "#94A3B8", fontSize: 10, fontFamily: "monospace" },
  pubTxt: { color: "#8A8F98", fontSize: 10, fontFamily: "monospace", marginTop: 4 },
  miniBtn: { flex: 1, paddingVertical: 6, borderRadius: 6, backgroundColor: "#0B0B0F", borderWidth: 1, borderColor: "#1E1E24", alignItems: "center" },
  miniTxt: { color: "#E2E8F0", fontSize: 11, fontWeight: "700" },
});
