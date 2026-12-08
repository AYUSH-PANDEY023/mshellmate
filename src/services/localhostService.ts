import { NativeEventEmitter, NativeModules } from "react-native";

const { ShellMateLocalhost } = NativeModules;
export const localhostEmitter = ShellMateLocalhost ? new NativeEventEmitter(ShellMateLocalhost) : null;

export const UBUNTU_ARM64_ROOTFS_URL =
  "https://cdimage.ubuntu.com/ubuntu-base/releases/24.04/release/ubuntu-base-24.04.2-base-arm64.tar.gz";

export interface LocalhostStatus {
  hasProot: boolean;
  installed: boolean;
  nodeReady: boolean;
  canvasReady: boolean;
  runningShells: number;
  rootfsPath: string;
}

export interface LocalExecResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export async function getLocalhostStatus(): Promise<LocalhostStatus> {
  if (!ShellMateLocalhost) {
    return { hasProot: false, installed: false, nodeReady: false, canvasReady: false, runningShells: 0, rootfsPath: "" };
  }
  return await ShellMateLocalhost.getStatus();
}

export async function installLocalhostUbuntu(): Promise<void> {
  if (!ShellMateLocalhost) throw new Error("Localhost native module unavailable.");
  await ShellMateLocalhost.installUbuntu(UBUNTU_ARM64_ROOTFS_URL);
}

export async function execLocalCommand(command: string, timeoutMs = 120000): Promise<LocalExecResult> {
  if (!ShellMateLocalhost) throw new Error("Localhost native module unavailable.");
  return await ShellMateLocalhost.execLocal(command, timeoutMs);
}

export const BOT_RUNTIME_SETUP_CMD = [
  "export DEBIAN_FRONTEND=noninteractive",
  "apt-get update -y",
  "apt-get install -y ca-certificates curl git build-essential python3 pkg-config libcairo2-dev libpango1.0-dev libjpeg-dev libgif-dev librsvg2-dev libvips-dev ffmpeg",
  "curl -fsSL https://deb.nodesource.com/setup_22.x | bash -",
  "apt-get install -y nodejs",
  "npm install -g pm2",
  "node -v && npm -v && pm2 -v",
].join(" && ");

export async function startLocalShell(sessionId: string): Promise<void> {
  if (!ShellMateLocalhost) throw new Error("Localhost native module unavailable.");
  await ShellMateLocalhost.startLocalShell(sessionId);
}

export function writeLocalShell(sessionId: string, data: string): void {
  ShellMateLocalhost?.writeLocalShell(sessionId, data);
}

export async function stopLocalShell(sessionId: string): Promise<void> {
  if (!ShellMateLocalhost) return;
  await ShellMateLocalhost.stopLocalShell(sessionId);
}

export async function resetLocalhost(): Promise<void> {
  if (!ShellMateLocalhost) return;
  await ShellMateLocalhost.resetRootfs();
}
