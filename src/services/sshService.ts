import { NativeEventEmitter, NativeModules } from "react-native";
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
}

export async function connectHost(
  sessionId: string,
  host: HostConfig,
  allHosts: HostConfig[],
  onHostKeyPrompt: (prompt: HostKeyPrompt) => Promise<boolean>
): Promise<ConnectOutcome> {
  if (!ShellMateSsh) throw new Error("ShellMateSsh native module unavailable (use custom dev client).");

  const password = host.authMethod === "password" ? await SecureStorage.getSecret(SecureStorage.hostPasswordKey(host.id)) : null;
  const privateKey = host.authMethod === "key" ? await SecureStorage.getSecret(SecureStorage.hostPrivateKey(host.id)) : null;
  const passphrase = host.authMethod === "key" ? await SecureStorage.getSecret(SecureStorage.hostPassphraseKey(host.id)) : null;

  let jumpHostPayload: Record<string, unknown> | null = null;
  if (host.jumpHostId) {
    const j = allHosts.find((x) => x.id === host.jumpHostId);
    if (j) {
      jumpHostPayload = {
        host: j.host,
        port: j.port,
        username: j.username,
        password: await SecureStorage.getSecret(SecureStorage.hostPasswordKey(j.id)),
        privateKey: await SecureStorage.getSecret(SecureStorage.hostPrivateKey(j.id)),
      };
    }
  }

  const known = await getKnownHost(host.host, host.port);
  const baseConfig = {
    host: host.host,
    port: host.port,
    username: host.username,
    password,
    privateKey,
    passphrase,
    keepAliveMs: host.keepAliveMs,
    portForwards: host.portForwards,
    jumpHost: jumpHostPayload,
    expectedFingerprint: known?.fingerprint ?? null,
    trustUnknownHost: false,
  };

  try {
    return await ShellMateSsh.connect(sessionId, baseConfig);
  } catch (err: any) {
    if (err?.code === "HOST_KEY_UNKNOWN" || err?.code === "HOST_KEY_MISMATCH") {
      const actualFp = String(err.message || "");
      const approved = await onHostKeyPrompt({
        status: err.code === "HOST_KEY_MISMATCH" ? "mismatch" : "unknown",
        fingerprint: actualFp,
        expectedFingerprint: known?.fingerprint,
      });
      if (!approved) throw new Error("Host key verification rejected by user.");
      const res: ConnectOutcome = await ShellMateSsh.connect(sessionId, {
        ...baseConfig,
        expectedFingerprint: null,
        trustUnknownHost: true,
      });
      await saveKnownHost({
        hostKey: `${host.host}:${host.port}`,
        fingerprint: res.fingerprint,
        keyType: res.keyType,
        trustedAt: Date.now(),
      });
      return res;
    }
    throw err;
  }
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
