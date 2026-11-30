import { readRemoteText, shQuote, statRemote, writeRemoteText } from "./sftpService";
import { execCommand } from "./sshService";

export class RemoteConflictError extends Error {
  constructor(public remoteMtime: number) {
    super("File was modified remotely since it was opened.");
    this.name = "RemoteConflictError";
  }
}

export async function openRemoteFileForEdit(sessionId: string, remotePath: string): Promise<{ content: string; mtime: number }> {
  return readRemoteText(sessionId, remotePath, 2 * 1024 * 1024);
}

export async function saveRemoteFileWithSafety(params: {
  sessionId: string;
  remotePath: string;
  content: string;
  openedMtime: number;
  autoBackup: boolean;
  forceOverwrite?: boolean;
}): Promise<{ mtime: number }> {
  const { sessionId, remotePath, content, openedMtime, autoBackup, forceOverwrite = false } = params;

  if (!forceOverwrite && openedMtime > 0) {
    try {
      const st = await statRemote(sessionId, remotePath);
      if (st.mtime > openedMtime + 1000) {
        throw new RemoteConflictError(st.mtime);
      }
    } catch (e) {
      if (e instanceof RemoteConflictError) throw e;
    }
  }

  if (autoBackup) {
    await execCommand(sessionId, `cp -f ${shQuote(remotePath)} ${shQuote(remotePath + ".bak")} 2>/dev/null || true`);
  }

  return writeRemoteText(sessionId, remotePath, content);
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
