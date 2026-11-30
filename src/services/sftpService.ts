import { NativeModules } from "react-native";
import type { RemoteEntry } from "@/types/sftp";
import { execCommand } from "./sshService";

const { ShellMateSsh } = NativeModules;

export function shQuote(val: string): string {
  return "'" + val.replace(/'/g, "'\\''") + "'";
}

export async function listRemoteDir(sessionId: string, remotePath: string): Promise<{ cwd: string; entries: RemoteEntry[] }> {
  return ShellMateSsh.sftpList(sessionId, remotePath);
}

export async function createRemoteDir(sessionId: string, remotePath: string): Promise<void> {
  await ShellMateSsh.sftpMkdir(sessionId, remotePath);
}

export async function createRemoteFile(sessionId: string, remotePath: string): Promise<void> {
  await ShellMateSsh.sftpCreateFile(sessionId, remotePath);
}

export async function renameRemoteEntry(sessionId: string, oldPath: string, newPath: string): Promise<void> {
  await ShellMateSsh.sftpRename(sessionId, oldPath, newPath);
}

export async function deleteRemoteEntry(sessionId: string, remotePath: string, isDir: boolean): Promise<void> {
  await ShellMateSsh.sftpDelete(sessionId, remotePath, isDir);
}

export async function chmodRemote(sessionId: string, remotePath: string, octalMode: string): Promise<void> {
  await ShellMateSsh.sftpChmod(sessionId, remotePath, octalMode);
}

export async function chownRemote(sessionId: string, remotePath: string, ownerGroup: string): Promise<void> {
  const res = await execCommand(sessionId, `chown ${shQuote(ownerGroup)} ${shQuote(remotePath)}`);
  if (res.exitCode !== 0) throw new Error(res.stderr || "chown failed");
}

export async function copyRemote(sessionId: string, srcPath: string, destPath: string): Promise<void> {
  const res = await execCommand(sessionId, `cp -r ${shQuote(srcPath)} ${shQuote(destPath)}`);
  if (res.exitCode !== 0) throw new Error(res.stderr || "copy failed");
}

export async function zipRemote(sessionId: string, targetPath: string, outZipPath: string): Promise<void> {
  const parent = targetPath.substring(0, targetPath.lastIndexOf("/")) || "/";
  const base = targetPath.substring(targetPath.lastIndexOf("/") + 1);
  const res = await execCommand(sessionId, `cd ${shQuote(parent)} && zip -r ${shQuote(outZipPath)} ${shQuote(base)}`);
  if (res.exitCode !== 0) throw new Error(res.stderr || "zip failed (ensure zip is installed)");
}

export async function unzipRemote(sessionId: string, zipPath: string, destDir: string): Promise<void> {
  const res = await execCommand(sessionId, `unzip -o ${shQuote(zipPath)} -d ${shQuote(destDir)}`);
  if (res.exitCode !== 0) throw new Error(res.stderr || "unzip failed (ensure unzip is installed)");
}

export async function uploadFile(sessionId: string, transferId: string, localPath: string, remotePath: string, resume = false): Promise<void> {
  await ShellMateSsh.sftpUpload(sessionId, transferId, localPath, remotePath, resume);
}

export async function downloadFile(sessionId: string, transferId: string, remotePath: string, localPath: string, resume = false): Promise<void> {
  await ShellMateSsh.sftpDownload(sessionId, transferId, remotePath, localPath, resume);
}

export async function readRemoteText(sessionId: string, remotePath: string, maxBytes = 1024 * 1024): Promise<{ content: string; mtime: number }> {
  return ShellMateSsh.sftpReadText(sessionId, remotePath, maxBytes);
}

export async function writeRemoteText(sessionId: string, remotePath: string, content: string): Promise<{ mtime: number }> {
  return ShellMateSsh.sftpWriteText(sessionId, remotePath, content);
}

export async function statRemote(sessionId: string, remotePath: string): Promise<{ size: number; mtime: number; permissionsOctal: string }> {
  return ShellMateSsh.sftpStat(sessionId, remotePath);
}
