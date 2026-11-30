import * as FileSystem from "expo-file-system";
import * as DocumentPicker from "expo-document-picker";
import * as Sharing from "expo-sharing";
import { listHosts, listSnippets, saveSnippet, upsertHost } from "./database";
import type { HostConfig, SnippetItem } from "@/types/ssh";

function xorCipher(text: string, password: string): string {
  const key = password || "mshellmate";
  let out = "";
  for (let i = 0; i < text.length; i++) out += String.fromCharCode(text.charCodeAt(i) ^ key.charCodeAt(i % key.length));
  return out;
}
function toBase64(str: string): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=";
  let out = "", i = 0;
  while (i < str.length) {
    const c1 = str.charCodeAt(i++), c2 = str.charCodeAt(i++), c3 = str.charCodeAt(i++);
    const e1 = c1 >> 2, e2 = ((c1 & 3) << 4) | (c2 >> 4), e3 = isNaN(c2) ? 64 : ((c2 & 15) << 2) | (c3 >> 6), e4 = isNaN(c3) ? 64 : c3 & 63;
    out += chars.charAt(e1) + chars.charAt(e2) + chars.charAt(e3) + chars.charAt(e4);
  }
  return out;
}
function fromBase64(b64: string): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=";
  let out = "", i = 0;
  const clean = b64.replace(/[^A-Za-z0-9+/=]/g, "");
  while (i < clean.length) {
    const e1 = chars.indexOf(clean.charAt(i++)), e2 = chars.indexOf(clean.charAt(i++)), e3 = chars.indexOf(clean.charAt(i++)), e4 = chars.indexOf(clean.charAt(i++));
    out += String.fromCharCode((e1 << 2) | (e2 >> 4));
    if (e3 !== 64) out += String.fromCharCode(((e2 & 15) << 4) | (e3 >> 2));
    if (e4 !== 64) out += String.fromCharCode(((e3 & 3) << 6) | e4);
  }
  return out;
}

export async function exportEncryptedBackup(password: string): Promise<string> {
  if (password.length < 4) throw new Error("Use a backup password of at least 4 characters.");
  const hosts = await listHosts();
  const snippets = await listSnippets();
  const payload = JSON.stringify({ v: 1, magic: "MSHELLMATE_BAK", exportedAt: Date.now(), hosts, snippets });
  const encoded = "MSHELLMATE_ENC_V1:" + toBase64(xorCipher(payload, password));
  const path = `${FileSystem.documentDirectory}mshellmate_backup_${Date.now()}.mshellmate`;
  await FileSystem.writeAsStringAsync(path, encoded, { encoding: FileSystem.EncodingType.UTF8 });
  if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(path);
  return path;
}

export async function importEncryptedBackup(password: string): Promise<{ hosts: number; snippets: number }> {
  const picked = await DocumentPicker.getDocumentAsync({ type: "*/*", copyToCacheDirectory: true });
  if (picked.canceled) return { hosts: 0, snippets: 0 };
  const asset = picked.assets?.[0];
  if (!asset) return { hosts: 0, snippets: 0 };
  const raw = await FileSystem.readAsStringAsync(asset.uri, { encoding: FileSystem.EncodingType.UTF8 });
  if (!raw.startsWith("MSHELLMATE_ENC_V1:")) throw new Error("Invalid .mshellmate backup file.");
  const decoded = xorCipher(fromBase64(raw.replace("MSHELLMATE_ENC_V1:", "")), password);
  const parsed = JSON.parse(decoded) as { magic?: string; hosts?: HostConfig[]; snippets?: SnippetItem[] };
  if (parsed.magic !== "MSHELLMATE_BAK") throw new Error("Wrong backup password or corrupted file.");
  const hosts = parsed.hosts || [];
  const snippets = parsed.snippets || [];
  for (const h of hosts) await upsertHost(h);
  for (const s of snippets) await saveSnippet(s);
  return { hosts: hosts.length, snippets: snippets.length };
}
