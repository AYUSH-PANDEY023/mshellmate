import { NativeModules } from "react-native";
import * as FileSystem from "expo-file-system";
import * as DocumentPicker from "expo-document-picker";
import * as Sharing from "expo-sharing";
import { listHosts, listSnippets, saveSnippet, upsertHost } from "./database";
import { useSettingsStore, type AppSettings } from "@/store/useSettingsStore";
import type { HostConfig, SnippetItem } from "@/types/ssh";

const { ShellMateSsh } = NativeModules;

export async function exportEncryptedBackup(passphrase: string): Promise<string> {
  if (passphrase.length < 6) throw new Error("Use a passphrase of at least 6 characters.");
  if (!ShellMateSsh?.encryptAesGcm) throw new Error("Native AES-256-GCM crypto unavailable.");
  const hosts = await listHosts();
  const snippets = await listSnippets();
  const settings = useSettingsStore.getState().settings;
  const payload = JSON.stringify({ v: 3, magic: "MSHELLMATE_BAK", exportedAt: Date.now(), hosts, snippets, settings });
  const encrypted: string = await ShellMateSsh.encryptAesGcm(payload, passphrase);
  const path = `${FileSystem.documentDirectory}mshellmate_backup_${Date.now()}.mshellmate`;
  await FileSystem.writeAsStringAsync(path, encrypted, { encoding: FileSystem.EncodingType.UTF8 });
  if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(path);
  return path;
}

export async function importEncryptedBackup(passphrase: string): Promise<{ hosts: number; snippets: number }> {
  if (!passphrase) throw new Error("Enter the backup passphrase.");
  if (!ShellMateSsh?.decryptAesGcm) throw new Error("Native AES-256-GCM crypto unavailable.");
  const picked = await DocumentPicker.getDocumentAsync({ type: "*/*", copyToCacheDirectory: true });
  if (picked.canceled) return { hosts: 0, snippets: 0 };
  const asset = picked.assets?.[0];
  if (!asset) return { hosts: 0, snippets: 0 };
  const raw = await FileSystem.readAsStringAsync(asset.uri, { encoding: FileSystem.EncodingType.UTF8 });
  const plain: string = await ShellMateSsh.decryptAesGcm(raw, passphrase);
  const parsed = JSON.parse(plain) as { magic?: string; hosts?: HostConfig[]; snippets?: SnippetItem[]; settings?: Partial<AppSettings> };
  if (parsed.magic !== "MSHELLMATE_BAK") throw new Error("Invalid backup payload.");
  const hosts = parsed.hosts ?? [];
  const snippets = parsed.snippets ?? [];
  for (const h of hosts) await upsertHost(h);
  for (const s of snippets) await saveSnippet(s);
  if (parsed.settings) useSettingsStore.getState().replaceAll(parsed.settings);
  return { hosts: hosts.length, snippets: snippets.length };
}
