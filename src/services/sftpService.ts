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
  const res = await execCommand(sessionId, `cp -rf ${shQuote(srcPath)} ${shQuote(destPath)}`);
  if (res.exitCode !== 0) throw new Error(res.stderr || "copy failed");
}

export async function moveRemote(sessionId: string, srcPath: string, destPath: string): Promise<void> {
  const res = await execCommand(sessionId, `mv -f ${shQuote(srcPath)} ${shQuote(destPath)}`);
  if (res.exitCode !== 0) throw new Error(res.stderr || "move failed");
}

export async function zipRemote(sessionId: string, targetPath: string, outZipPath: string): Promise<void> {
  const parent = targetPath.substring(0, targetPath.lastIndexOf("/")) || "/";
  const base = targetPath.substring(targetPath.lastIndexOf("/") + 1);
  const res = await execCommand(sessionId, `cd ${shQuote(parent)} && zip -r ${shQuote(outZipPath)} ${shQuote(base)}`, 60000);
  if (res.exitCode !== 0) throw new Error(res.stderr || "zip failed (ensure zip is installed)");
}

function buildZipExtractCmd(qArch: string, qDest: string): string {
  return [
    `mkdir -p ${qDest} && (`,
    `if command -v unzip >/dev/null 2>&1; then unzip -o ${qArch} -d ${qDest};`,
    `elif command -v python3 >/dev/null 2>&1; then python3 -m zipfile -e ${qArch} ${qDest};`,
    `elif command -v bsdtar >/dev/null 2>&1; then bsdtar -xf ${qArch} -C ${qDest};`,
    `elif command -v 7z >/dev/null 2>&1; then 7z x -y -o${qDest} ${qArch};`,
    `elif command -v busybox >/dev/null 2>&1; then busybox unzip -o ${qArch} -d ${qDest};`,
    `elif command -v jar >/dev/null 2>&1; then (cd ${qDest} && jar xf ${qArch});`,
    `else echo "No zip extractor found on server. Install unzip: sudo apt install -y unzip" >&2; exit 127; fi`,
    `)`,
  ].join(" ");
}

function buildZipListCmd(qArch: string): string {
  return [
    `(`,
    `if command -v unzip >/dev/null 2>&1; then unzip -l ${qArch};`,
    `elif command -v python3 >/dev/null 2>&1; then python3 -m zipfile -l ${qArch};`,
    `elif command -v bsdtar >/dev/null 2>&1; then bsdtar -tf ${qArch};`,
    `elif command -v 7z >/dev/null 2>&1; then 7z l ${qArch};`,
    `elif command -v busybox >/dev/null 2>&1; then busybox unzip -l ${qArch};`,
    `else echo "No zip listing tool found (install unzip or python3)" >&2; exit 127; fi`,
    `) | head -n 120`,
  ].join(" ");
}

export async function compressRemotePaths(
  sessionId: string,
  baseDir: string,
  names: string[],
  outArchivePath: string,
  format: "zip" | "tar.gz" | "tar"
): Promise<void> {
  if (names.length === 0) throw new Error("No items selected to compress");
  const quotedNames = names.map((n) => shQuote(n)).join(" ");
  const qBase = shQuote(baseDir);
  const qOut = shQuote(outArchivePath);
  let cmd = "";
  if (format === "zip") {
    cmd = [
      `cd ${qBase} && (`,
      `if command -v zip >/dev/null 2>&1; then zip -r ${qOut} ${quotedNames};`,
      `elif command -v python3 >/dev/null 2>&1; then python3 -m zipfile -c ${qOut} ${quotedNames};`,
      `elif command -v 7z >/dev/null 2>&1; then 7z a -tzip ${qOut} ${quotedNames};`,
      `else echo "No zip tool found on server. Install zip: sudo apt install -y zip" >&2; exit 127; fi`,
      `)`,
    ].join(" ");
  } else if (format === "tar.gz") {
    cmd = `cd ${qBase} && tar -czf ${qOut} ${quotedNames}`;
  } else {
    cmd = `cd ${qBase} && tar -cf ${qOut} ${quotedNames}`;
  }
  const res = await execCommand(sessionId, cmd, 90000);
  if (res.exitCode !== 0) throw new Error(res.stderr || res.stdout || `Failed to create ${format} archive`);
}

export async function unzipRemote(sessionId: string, zipPath: string, destDir: string): Promise<void> {
  const res = await execCommand(sessionId, buildZipExtractCmd(shQuote(zipPath), shQuote(destDir)), 60000);
  if (res.exitCode !== 0) throw new Error(res.stderr || res.stdout || "unzip failed (ensure unzip or python3 is installed)");
}

export async function extractRemoteArchive(sessionId: string, archivePath: string, destDir: string): Promise<void> {
  const lower = archivePath.toLowerCase();
  const qArch = shQuote(archivePath);
  const qDest = shQuote(destDir);
  let cmd = "";
  if (lower.endsWith(".zip")) {
    cmd = buildZipExtractCmd(qArch, qDest);
  } else if (lower.endsWith(".tar.gz") || lower.endsWith(".tgz")) {
    cmd = `mkdir -p ${qDest} && tar -xzf ${qArch} -C ${qDest}`;
  } else if (lower.endsWith(".tar.bz2") || lower.endsWith(".tbz2")) {
    cmd = `mkdir -p ${qDest} && tar -xjf ${qArch} -C ${qDest}`;
  } else if (lower.endsWith(".tar.xz") || lower.endsWith(".txz")) {
    cmd = `mkdir -p ${qDest} && tar -xJf ${qArch} -C ${qDest}`;
  } else if (lower.endsWith(".tar")) {
    cmd = `mkdir -p ${qDest} && tar -xf ${qArch} -C ${qDest}`;
  } else if (lower.endsWith(".7z")) {
    cmd = `mkdir -p ${qDest} && (if command -v 7z >/dev/null 2>&1; then 7z x -y -o${qDest} ${qArch}; elif command -v 7za >/dev/null 2>&1; then 7za x -y -o${qDest} ${qArch}; elif command -v bsdtar >/dev/null 2>&1; then bsdtar -xf ${qArch} -C ${qDest}; else echo "Install p7zip-full: sudo apt install -y p7zip-full" >&2; exit 127; fi)`;
  } else if (lower.endsWith(".rar")) {
    cmd = `mkdir -p ${qDest} && (if command -v unrar >/dev/null 2>&1; then unrar x -o+ ${qArch} ${qDest}/; elif command -v bsdtar >/dev/null 2>&1; then bsdtar -xf ${qArch} -C ${qDest}; elif command -v 7z >/dev/null 2>&1; then 7z x -y -o${qDest} ${qArch}; else echo "Install unrar: sudo apt install -y unrar" >&2; exit 127; fi)`;
  } else if (lower.endsWith(".gz")) {
    cmd = `gunzip -kf ${qArch}`;
  } else {
    throw new Error("Unsupported archive format");
  }
  const res = await execCommand(sessionId, cmd, 90000);
  if (res.exitCode !== 0) throw new Error(res.stderr || res.stdout || "Extraction failed");
}

export async function listArchiveContents(sessionId: string, archivePath: string): Promise<string> {
  const lower = archivePath.toLowerCase();
  const qArch = shQuote(archivePath);
  let cmd = "";
  if (lower.endsWith(".zip")) cmd = buildZipListCmd(qArch);
  else if (lower.endsWith(".tar.gz") || lower.endsWith(".tgz")) cmd = `tar -tzf ${qArch} | head -n 120`;
  else if (lower.endsWith(".tar")) cmd = `tar -tf ${qArch} | head -n 120`;
  else if (lower.endsWith(".7z")) cmd = `7z l ${qArch} | head -n 120`;
  else if (lower.endsWith(".rar")) cmd = `unrar l ${qArch} | head -n 120`;
  else throw new Error("Archive preview unavailable for this format");
  const res = await execCommand(sessionId, cmd, 15000);
  return res.stdout || res.stderr || "(empty archive)";
}

export async function fetchStorageUsage(sessionId: string, targetPath: string): Promise<{ usedGb: string; totalGb: string; pct: number } | null> {
  try {
    const res = await execCommand(sessionId, `df -kP ${shQuote(targetPath || "/")} 2>/dev/null | awk 'NR==2{print $2,$3,$5}'`, 8000);
    const parts = (res.stdout || "").trim().split(/\s+/);
    if (parts.length < 3) return null;
    const totalKb = Number(parts[0]);
    const usedKb = Number(parts[1]);
    const pct = Number(String(parts[2] || "0").replace("%", "")) || 0;
    if (!Number.isFinite(totalKb) || totalKb <= 0) return null;
    return {
      totalGb: (totalKb / (1024 * 1024)).toFixed(1),
      usedGb: (usedKb / (1024 * 1024)).toFixed(1),
      pct,
    };
  } catch {
    return null;
  }
}

export async function fetchEntryHash(sessionId: string, remotePath: string): Promise<string> {
  try {
    const res = await execCommand(sessionId, `sha256sum ${shQuote(remotePath)} 2>/dev/null | awk '{print $1}'`, 12000);
    return (res.stdout || "").trim() || "Unavailable";
  } catch {
    return "Unavailable (timed out)";
  }
}

export async function uploadFile(sessionId: string, transferId: string, localPath: string, remotePath: string, resume = false): Promise<void> {
  await ShellMateSsh.sftpUpload(sessionId, transferId, localPath, remotePath, resume);
}

export async function downloadFile(sessionId: string, transferId: string, remotePath: string, localPath: string, resume = false): Promise<void> {
  await ShellMateSsh.sftpDownload(sessionId, transferId, remotePath, localPath, resume);
}

export async function readRemoteText(sessionId: string, remotePath: string, maxBytes = 1024 * 1024): Promise<{ content: string; mtime: number; revision: string }> {
  return ShellMateSsh.sftpReadText(sessionId, remotePath, maxBytes);
}

export async function writeRemoteText(
  sessionId: string, remotePath: string, content: string, expectedRevision: string | null = null, autoBackup = false
): Promise<{ mtime: number; revision: string; backupCreated: boolean }> {
  return ShellMateSsh.sftpWriteText(sessionId, remotePath, content, expectedRevision, autoBackup);
}

export async function statRemote(sessionId: string, remotePath: string): Promise<{ size: number; mtime: number; permissionsOctal: string }> {
  return ShellMateSsh.sftpStat(sessionId, remotePath);
}
