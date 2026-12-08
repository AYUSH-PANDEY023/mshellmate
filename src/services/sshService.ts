import { Alert, NativeEventEmitter, NativeModules } from "react-native";
import type { HostConfig } from "@/types/ssh";
import { getKnownHost, saveKnownHost } from "./database";
import { SecureStorage } from "./secureStorage";

const { ShellMateSsh } = NativeModules;
export const sshEmitter = ShellMateSsh ? new NativeEventEmitter(ShellMateSsh) : null;

export interface ConnectOutcome {
  sessionId: string;
  fingerprint: string;
  keyType: string;
}

export interface HostKeyPrompt {
  status: "unknown" | "mismatch";
  fingerprint: string;
  expectedFingerprint?: string;
  host: string;
  port: number;
  hop: "jump" | "destination";
}

export function promptForHostKey(key: HostKeyPrompt): Promise<boolean> {
  const title = key.status === "mismatch" ? "SSH Host Key Changed" : "Verify SSH Host Key";
  const label = key.hop === "jump" ? "Jump host" : "Destination";
  const previous = key.expectedFingerprint ? "\nPreviously trusted: " + key.expectedFingerprint : "";
  return new Promise((resolve) => Alert.alert(
    title,
    label + " " + key.host + ":" + key.port + "\nPresented: " + key.fingerprint + previous,
    [
      { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
      { text: "Trust & Connect", onPress: () => resolve(true) },
    ],
    { cancelable: true, onDismiss: () => resolve(false) }
  ));
}

async function connectionConfig(host: HostConfig) {
  const known = await getKnownHost(host.host, host.port);
  return {
    host: host.host,
    port: host.port,
    username: host.username,
    keepAliveMs: host.keepAliveMs,
    password: host.authMethod === "password" ? await SecureStorage.getSecret(SecureStorage.hostPasswordKey(host.id)) : null,
    privateKey: host.authMethod === "key" ? await SecureStorage.getSecret(SecureStorage.hostPrivateKey(host.id)) : null,
    passphrase: host.authMethod === "key" ? await SecureStorage.getSecret(SecureStorage.hostPassphraseKey(host.id)) : null,
    expectedFingerprint: known?.fingerprint ?? null,
  };
}

export class HostKeyVerificationError extends Error {}

export async function connectHost(
  sessionId: string,
  host: HostConfig,
  allHosts: HostConfig[],
  onHostKeyPrompt?: (prompt: HostKeyPrompt) => Promise<boolean>
): Promise<ConnectOutcome> {
  if (!ShellMateSsh) throw new Error("ShellMateSsh native module unavailable (use custom dev client).");
  const jump = allHosts.find((item) => item.id === host.jumpHostId);
  if (host.jumpHostId && !jump) throw new Error("The configured jump host is missing.");

  const destination = await connectionConfig(host);
  const jumpHost = jump ? await connectionConfig(jump) : null;
  const approved = new Map<string, { fingerprint: string; keyType: string }>();
  let outcome: ConnectOutcome;
  for (;;) {
    try {
      outcome = await ShellMateSsh.connect(sessionId, { ...destination, jumpHost, portForwards: host.portForwards });
      break;
    } catch (error) {
      const err = error as { code?: string; message?: string };
      if (err.code !== "HOST_KEY_UNKNOWN" && err.code !== "HOST_KEY_MISMATCH") throw error;
      let challenge: { hop?: string; fingerprint?: string; keyType?: string };
      try {
        challenge = JSON.parse(err.message ?? "");
      } catch {
        throw new HostKeyVerificationError("SSH host key could not be verified. Update the Android app and reconnect.");
      }
      const hop = challenge.hop;
      const endpoint = hop === "jump" ? jumpHost : hop === "destination" ? destination : null;
      const { fingerprint, keyType } = challenge;
      if (!endpoint || (hop !== "jump" && hop !== "destination") || !fingerprint ||
          !/^SHA256:[A-Za-z0-9+/]{43}$/.test(fingerprint) || !keyType) {
        throw new HostKeyVerificationError("Invalid SSH host key challenge.");
      }
      const status = err.code === "HOST_KEY_MISMATCH" ? "mismatch" : "unknown";
      const hostKey = endpoint.host + ":" + endpoint.port;
      const detail = (hop === "jump" ? "Jump host " : "Host ") + hostKey +
        (status === "mismatch" ? " presented a changed SSH key." : " needs SSH key verification.");
      if (approved.has(hostKey) || !onHostKeyPrompt || !await onHostKeyPrompt({
        hop, host: endpoint.host, port: endpoint.port, status, fingerprint,
        expectedFingerprint: endpoint.expectedFingerprint ?? undefined,
      })) {
        throw new HostKeyVerificationError(detail);
      }
      endpoint.expectedFingerprint = fingerprint;
      approved.set(hostKey, { fingerprint, keyType });
    }
  }
  try {
    for (const [hostKey, key] of approved) {
      await saveKnownHost({ hostKey, ...key, trustedAt: Date.now() });
    }
  } catch (error) {
    await disconnectSession(sessionId).catch(() => {});
    throw error;
  }
  return outcome;
}

export async function startShell(sessionId: string, cols: number, rows: number): Promise<void> {
  await ShellMateSsh.startShell(sessionId, cols, rows);
}

export function writeShell(sessionId: string, data: string): void {
  ShellMateSsh?.write(sessionId, data);
}

export function resizeShell(sessionId: string, cols: number, rows: number): void {
  ShellMateSsh?.resize(sessionId, cols, rows);
}

export async function execCommand(
  sessionId: string,
  cmd: string,
  timeoutMs = 15000,
  signal?: AbortSignal
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  if (signal?.aborted) throw new Error("Command cancelled.");
  const execId = `ex_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let abortHandler: (() => void) | null = null;
  const cancelNative = () => {
    try { void ShellMateSsh.cancelExec?.(execId); } catch {}
  };
  try {
    const execPromise = ShellMateSsh.execWithId
      ? ShellMateSsh.execWithId(sessionId, cmd, execId)
      : ShellMateSsh.exec(sessionId, cmd);
    const racePromises: Promise<{ stdout: string; stderr: string; exitCode: number }>[] = [
      execPromise,
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          cancelNative();
          reject(new Error(`Command timed out after ${Math.round(timeoutMs / 1000)}s`));
        }, timeoutMs);
      }),
    ];
    if (signal) {
      racePromises.push(
        new Promise((_, reject) => {
          abortHandler = () => {
            cancelNative();
            reject(new Error("Command cancelled."));
          };
          signal.addEventListener("abort", abortHandler, { once: true });
        })
      );
    }
    return await Promise.race(racePromises);
  } finally {
    if (timer) clearTimeout(timer);
    if (signal && abortHandler) signal.removeEventListener("abort", abortHandler);
  }
}

export async function installPublicKeyOnServer(sessionId: String, publicKey: string): Promise<void> {
  const escaped = publicKey.replace(/'/g, "'\\''");
  const cmd = `mkdir -p ~/.ssh && chmod 700 ~/.ssh && grep -qxF '${escaped}' ~/.ssh/authorized_keys 2>/dev/null || echo '${escaped}' >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys`;
  const res = await ShellMateSsh.exec(sessionId, cmd);
  if (res.exitCode !== 0) throw new Error(res.stderr || "Failed to install public key");
}

export async function generateKeyPair(type: "ED25519" | "RSA" | "ECDSA", comment: string, passphrase?: string) {
  return ShellMateSsh.generateKeyPair(type, comment, passphrase ?? null) as Promise<{ publicKey: string; privateKey: string }>;
}

export async function disconnectSession(sessionId: string): Promise<void> {
  await ShellMateSsh?.disconnect(sessionId);
}
