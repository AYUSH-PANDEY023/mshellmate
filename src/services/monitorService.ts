import { shQuote } from "./sftpService";
import { execCommand } from "./sshService";
import {
  parseCpuStat, parseCwd, parseDf, parseLoadavg, parseMeminfo, parseNetDev, parsePm2Json, parsePs,
  splitSections, stripAnsi,
  type CpuTimes, type DiskInfo, type MemInfo, type NetTotals, type Pm2App, type ProcInfo,
} from "./monitorParsers";

export interface Snapshot {
  ts: number;
  mem: MemInfo;
  cpu: CpuTimes[];
  cores: number;
  load: string;
  uptimeSec: number;
  disks: DiskInfo[];
  net: NetTotals;
  procs: ProcInfo[];
  cwd: Record<number, string>;
}

const SNAPSHOT_CMD = [
  "echo '##MEM'; cat /proc/meminfo",
  "echo '##CPU'; grep '^cpu' /proc/stat",
  "echo '##LOAD'; cat /proc/loadavg",
  "echo '##UP'; cut -d' ' -f1 /proc/uptime",
  "echo '##DF'; df -PBM -x tmpfs -x devtmpfs -x squashfs -x overlay 2>/dev/null | tail -n +2",
  "echo '##NET'; cat /proc/net/dev",
  "echo '##PS'; ps -eo pid=,user=,rss=,pcpu=,etimes=,args= --sort=-rss 2>/dev/null | head -n 60",
  "echo '##CWD'; for p in $(ps -eo pid= --sort=-rss 2>/dev/null | head -n 40); do echo \"$p $(readlink /proc/$p/cwd 2>/dev/null)\"; done",
].join("\n");

export async function fetchSnapshot(sessionId: string): Promise<Snapshot> {
  const res = await execCommand(sessionId, SNAPSHOT_CMD);
  const s = splitSections(res.stdout || "");
  const cpu = parseCpuStat(s.CPU || "");
  return {
    ts: Date.now(),
    mem: parseMeminfo(s.MEM || ""),
    cpu,
    cores: cpu.length > 1 ? cpu.length - 1 : 1,
    load: parseLoadavg(s.LOAD || ""),
    uptimeSec: parseFloat((s.UP || "0").trim()) || 0,
    disks: parseDf(s.DF || ""),
    net: parseNetDev(s.NET || ""),
    procs: parsePs(s.PS || ""),
    cwd: parseCwd(s.CWD || ""),
  };
}

function assertSafeInt(n: number, label: string): number {
  const v = Math.floor(n);
  if (!Number.isFinite(n) || v < 0) throw new Error(`Invalid ${label}`);
  return v;
}

// finds pm2 even when it lives under nvm (non-interactive SSH has a minimal PATH)
const PM2_PRE =
  'PM2=$(command -v pm2 || ls -d "$HOME"/.nvm/versions/node/*/bin/pm2 2>/dev/null | tail -n 1); ' +
  "if [ -z \"$PM2\" ]; then echo '##NOPM2'; exit 0; fi; " +
  'export PATH="$(dirname "$PM2"):$PATH"; ';

export async function fetchPm2(sessionId: string): Promise<{ installed: boolean; apps: Pm2App[] }> {
  const res = await execCommand(sessionId, PM2_PRE + "pm2 jlist 2>/dev/null");
  const out = res.stdout || "";
  if (out.includes("##NOPM2")) return { installed: false, apps: [] };
  return { installed: true, apps: parsePm2Json(out) };
}

export async function pm2Action(sessionId: string, action: "restart" | "stop" | "start", id: number) {
  if (!Number.isInteger(id) || id < 0) throw new Error("Invalid PM2 id");
  const safeId = assertSafeInt(id, "pm2 id");
  if (!["restart", "stop", "start"].includes(action)) throw new Error("Invalid PM2 action");
  return execCommand(sessionId, PM2_PRE + `pm2 ${action} ${shQuote(String(safeId))} 2>&1 | tail -n 5`);
}

export async function pm2Logs(sessionId: string, id: number, lines = 60): Promise<string> {
  if (!Number.isInteger(id) || id < 0) throw new Error("Invalid PM2 id");
  const safeId = assertSafeInt(id, "pm2 id");
  const safeLines = Math.max(1, Math.min(2000, assertSafeInt(lines, "lines")));
  const res = await execCommand(sessionId, PM2_PRE + `pm2 logs ${shQuote(String(safeId))} --nostream --lines ${safeLines} --raw 2>&1 | tail -n ${safeLines * 2}`);
  return stripAnsi(res.stdout || res.stderr || "(no logs)");
}

export async function killProcess(sessionId: string, pid: number, force: boolean) {
  if (!Number.isInteger(pid) || pid <= 1) throw new Error("Invalid PID");
  const sig = force ? 9 : 15;
  const safePid = assertSafeInt(pid, "pid");
  if (safePid <= 0) throw new Error("Invalid pid");
  const safeSig = String(sig).toUpperCase();
  if (!/^(TERM|KILL|INT|HUP|9|15)$/.test(safeSig)) throw new Error("Invalid signal");
  return execCommand(sessionId, `kill -${safeSig} ${shQuote(String(safePid))} 2>&1 || sudo -n kill -${safeSig} ${shQuote(String(safePid))} 2>&1`);
}
