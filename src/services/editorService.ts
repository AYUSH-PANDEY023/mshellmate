import { readRemoteText, writeRemoteText } from "./sftpService";

export class RemoteConflictError extends Error {
  constructor() {
    super("File was modified remotely since it was opened.");
    this.name = "RemoteConflictError";
  }
}

export function openRemoteFileForEdit(sessionId: string, remotePath: string) {
  return readRemoteText(sessionId, remotePath, 2 * 1024 * 1024);
}

export async function saveRemoteFileWithSafety(params: {
  sessionId: string;
  remotePath: string;
  content: string;
  openedRevision: string;
  autoBackup: boolean;
  forceOverwrite?: boolean;
}): Promise<{ mtime: number; revision: string; backupCreated: boolean }> {
  const { sessionId, remotePath, content, openedRevision, autoBackup, forceOverwrite = false } = params;
  if (!forceOverwrite && !openedRevision) throw new Error("Reopen the file before saving to verify its remote version.");
  try {
    return await writeRemoteText(sessionId, remotePath, content, forceOverwrite ? null : openedRevision, autoBackup);
  } catch (error) {
    if ((error as { code?: string } | null)?.code === "SFTP_EDIT_CONFLICT") throw new RemoteConflictError();
    throw error;
  }
}

export function detectCodeMirrorMode(path: string): string {
  const p = path.toLowerCase();
  if (p.endsWith(".ts") || p.endsWith(".tsx") || p.endsWith(".js") || p.endsWith(".jsx") || p.endsWith(".json")) return "javascript";
  if (p.endsWith(".py")) return "python";
  if (p.endsWith(".sh") || p.endsWith(".bash") || p.endsWith(".zsh") || p.endsWith(".env")) return "shell";
  if (p.endsWith(".yml") || p.endsWith(".yaml")) return "yaml";
  if (p.endsWith(".html") || p.endsWith(".xml")) return "xml";
  if (p.endsWith(".css")) return "css";
  if (p.endsWith(".sql")) return "sql";
  if (p.endsWith(".md")) return "markdown";
  if (p.endsWith(".conf") || p.includes("nginx")) return "nginx";
  return "javascript";
}
