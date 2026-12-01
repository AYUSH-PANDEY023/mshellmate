import { NativeModules } from "react-native";
import * as SecureStore from "expo-secure-store";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system";
import { getSetting, setSetting } from "./database";
import { safeExec } from "./devToolsService";
import { shQuote } from "./sftpService";

const { ShellMateSsh } = NativeModules;
const INDEX_KEY = "ssh_keys_index_v1";

export type KeyAlgo = "ed25519" | "rsa" | "ecdsa";

export interface StoredSshKey {
  id: string;
  name: string;
  algo: KeyAlgo | "imported";
  publicKey: string;
  createdAt: number;
  hasPassphrase: boolean;
}

function privStoreKey(id: string): string {
  return `mshellmate_ssh_priv_${id}`;
}

export async function listStoredKeys(): Promise<StoredSshKey[]> {
  const raw = await getSetting(INDEX_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as StoredSshKey[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function saveKeyIndex(items: StoredSshKey[]): Promise<void> {
  await setSetting(INDEX_KEY, JSON.stringify(items));
}

async function savePrivateSecret(id: string, privateKey: string): Promise<void> {
  try {
    await SecureStore.setItemAsync(privStoreKey(id), privateKey, { requireAuthentication: true });
  } catch {
    await SecureStore.setItemAsync(privStoreKey(id), privateKey);
  }
}

export async function getPrivateKeySecret(id: string): Promise<string | null> {
  return SecureStore.getItemAsync(privStoreKey(id));
}

export async function generateManagedKey(
  name: string,
  algo: KeyAlgo,
  passphrase = ""
): Promise<StoredSshKey> {
  if (!ShellMateSsh?.generateKeyPair) {
    throw new Error("Native SSH key generator is unavailable on this build.");
  }
  const cleanName = name.trim() || `${algo}-${Date.now()}`;
  const res = (await ShellMateSsh.generateKeyPair(algo, cleanName, passphrase)) as {
    privateKey?: string;
    publicKey?: string;
  };
  if (!res?.privateKey || !res?.publicKey) {
    throw new Error("Key generation returned an incomplete keypair.");
  }
  const id = `key_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  await savePrivateSecret(id, res.privateKey);
  const entry: StoredSshKey = {
    id,
    name: cleanName,
    algo,
    publicKey: res.publicKey.trim(),
    createdAt: Date.now(),
    hasPassphrase: passphrase.length > 0,
  };
  const existing = await listStoredKeys();
  await saveKeyIndex([entry, ...existing]);
  return entry;
}

export async function importManagedKeyFromFile(customName?: string): Promise<StoredSshKey | null> {
  const picked = await DocumentPicker.getDocumentAsync({ type: "*/*", copyToCacheDirectory: true });
  if (picked.canceled) return null;
  const asset = picked.assets?.[0];
  if (!asset) return null;
  const content = (await FileSystem.readAsStringAsync(asset.uri, { encoding: FileSystem.EncodingType.UTF8 })).trim();
  if (!content.includes("PRIVATE KEY")) {
    throw new Error("Selected file does not look like a PEM/OpenSSH private key.");
  }
  const id = `key_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  await savePrivateSecret(id, content);
  const entry: StoredSshKey = {
    id,
    name: (customName?.trim() || asset.name || "Imported Key").replace(/\.[^.]+$/, ""),
    algo: "imported",
    publicKey: "",
    createdAt: Date.now(),
    hasPassphrase: content.includes("ENCRYPTED"),
  };
  const existing = await listStoredKeys();
  await saveKeyIndex([entry, ...existing]);
  return entry;
}

export async function deleteManagedKey(id: string): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(privStoreKey(id));
  } catch {
    // ignore missing keystore entry
  }
  const existing = await listStoredKeys();
  await saveKeyIndex(existing.filter((k) => k.id !== id));
}

export async function deployPublicKeyToHost(sessionId: string, publicKey: string): Promise<string> {
  const clean = publicKey.trim();
  if (!clean) throw new Error("This key has no public key attached for ssh-copy-id.");
  const q = shQuote(clean);
  return safeExec(
    sessionId,
    `mkdir -p ~/.ssh && chmod 700 ~/.ssh && touch ~/.ssh/authorized_keys && (grep -qxF ${q} ~/.ssh/authorized_keys || echo ${q} >> ~/.ssh/authorized_keys) && chmod 600 ~/.ssh/authorized_keys && echo "Public key installed in ~/.ssh/authorized_keys"`
  );
}
