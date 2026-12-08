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

export interface LocalFileEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  mtime: number;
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

export async function listLocalFiles(relPath = "/root"): Promise<LocalFileEntry[]> {
  if (!ShellMateLocalhost) return [];
  return await ShellMateLocalhost.listLocalFiles(relPath);
}

export async function readLocalFile(relPath: string): Promise<string> {
  if (!ShellMateLocalhost) throw new Error("Localhost unavailable");
  return await ShellMateLocalhost.readLocalFile(relPath);
}

export async function writeLocalFile(relPath: string, content: string): Promise<void> {
  if (!ShellMateLocalhost) throw new Error("Localhost unavailable");
  await ShellMateLocalhost.writeLocalFile(relPath, content);
}

export async function mkdirLocal(relPath: string): Promise<void> {
  if (!ShellMateLocalhost) throw new Error("Localhost unavailable");
  await ShellMateLocalhost.mkdirLocal(relPath);
}

export async function deleteLocalPath(relPath: string): Promise<void> {
  if (!ShellMateLocalhost) throw new Error("Localhost unavailable");
  await ShellMateLocalhost.deleteLocalPath(relPath);
}

export async function importPhoneFile(sourceUri: string, destRelDir: string, fileName: string): Promise<void> {
  if (!ShellMateLocalhost) throw new Error("Localhost unavailable");
  await ShellMateLocalhost.importPhoneFile(sourceUri, destRelDir, fileName);
}

export async function execLocalCommand(command: string, timeoutMs = 120000): Promise<LocalExecResult> {
  if (!ShellMateLocalhost) throw new Error("Localhost native module unavailable.");
  return await ShellMateLocalhost.execLocal(command, timeoutMs);
}

export const DEV_STACK_SETUP_CMD = [
  "export DEBIAN_FRONTEND=noninteractive",
  "apt-get update -y",
  "apt-get install -y ca-certificates curl git nano build-essential python3 python3-pip pkg-config libcairo2-dev libpango1.0-dev libjpeg-dev libgif-dev librsvg2-dev libvips-dev ffmpeg",
  "curl -fsSL https://deb.nodesource.com/setup_22.x | bash -",
  "apt-get install -y nodejs",
  "npm install -g pm2",
  "node -v && python3 --version && pm2 -v",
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
