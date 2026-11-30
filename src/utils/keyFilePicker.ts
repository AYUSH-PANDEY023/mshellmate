import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system";

export interface PickedKeyFile {
  name: string;
  content: string;
}

const MAX_KEY_BYTES = 64 * 1024;

export async function pickSshPrivateKeyFile(): Promise<PickedKeyFile | null> {
  const res = await DocumentPicker.getDocumentAsync({
    type: "*/*",
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (res.canceled) return null;
  const asset = res.assets?.[0];
  if (!asset) return null;
  if (typeof asset.size === "number" && asset.size > MAX_KEY_BYTES) {
    throw new Error("Key file is too large (max 64 KB).");
  }
  const content = await FileSystem.readAsStringAsync(asset.uri, {
    encoding: FileSystem.EncodingType.UTF8,
  });
  const trimmed = content.trim();
  if (!trimmed.includes("PRIVATE KEY")) {
    throw new Error("Selected file does not look like a PEM/OpenSSH private key.");
  }
  return { name: asset.name, content: trimmed };
}
