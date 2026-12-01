import { NativeModules } from "react-native";
import { execCommand } from "./sshService";
import { shQuote } from "./sftpService";

const { ShellMateSsh } = NativeModules;

export function startKeepAliveService(label: string): void { ShellMateSsh?.startKeepAlive?.(label); }
export function stopKeepAliveService(): void { ShellMateSsh?.stopKeepAlive?.(); }

export async function pm2Action(sessionId: string, action: "restart" | "stop" | "reload", appName: string): Promise<string> {
  const res = await execCommand(sessionId, `pm2 ${action} ${shQuote(appName)} --no-color`);
  return res.stdout || res.stderr;
}
export async function systemctlList(sessionId: string): Promise<string> {
  const res = await execCommand(sessionId, "systemctl list-units --type=service --state=running --no-pager | head -n 25");
  return res.stdout || res.stderr;
}
export async function dockerList(sessionId: string): Promise<string> {
  const res = await execCommand(sessionId, "docker ps -a --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}' 2>/dev/null || echo 'Docker not installed'");
  return res.stdout || res.stderr;
}
export async function tailRemoteLog(sessionId: string, logPath: string, lines = 80, grepFilter = ""): Promise<string> {
  const safeLines = Math.max(1, Math.min(5000, Math.floor(Number(lines) || 80)));
  const cleanFilter = grepFilter.trim();
  const filterPipe = cleanFilter ? ` | grep -iF -- ${shQuote(cleanFilter)}` : "";
  const res = await execCommand(sessionId, `tail -n ${safeLines} ${shQuote(logPath)} 2>&1${filterPipe}`);
  return res.stdout || res.stderr || "(no log output)";
}
export async function multiExecBroadcast(sessionIds: string[], command: string): Promise<Array<{ sessionId: string; output: string; exitCode: number }>> {
  return Promise.all(
    sessionIds.map(async (sessionId) => {
      try {
        const r = await execCommand(sessionId, command);
        return { sessionId, output: r.stdout || r.stderr || "(empty)", exitCode: r.exitCode };
      } catch (e: any) {
        return { sessionId, output: String(e?.message || "Failed"), exitCode: -1 };
      }
    })
  );
}
