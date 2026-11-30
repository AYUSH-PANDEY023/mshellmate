import { execCommand } from "./sshService";
import type { HostConfig } from "@/types/ssh";

export interface ServerMetrics {
  cpuLoad: string;
  memUsedMb: number;
  memTotalMb: number;
  diskUsedPct: string;
  uptime: string;
}

export async function fetchServerMetrics(sessionId: string): Promise<ServerMetrics> {
  const cmd = `echo "LOAD:$(cut -d' ' -f1-3 /proc/loadavg)"; free -m | awk '/Mem:/ {print "MEM:"$3"/"$2}'; df -h / | awk 'NR==2 {print "DISK:"$5}'; uptime -p 2>/dev/null || uptime`;
  const res = await execCommand(sessionId, cmd);
  const out = res.stdout || "";
  const load = out.match(/LOAD:([^\n]+)/)?.[1]?.trim() || "0.00";
  const memM = out.match(/MEM:(\d+)\/(\d+)/);
  const disk = out.match(/DISK:([^\n]+)/)?.[1]?.trim() || "0%";
  const up = out.split("\n").pop()?.trim() || "";
  return {
    cpuLoad: load,
    memUsedMb: Number(memM?.[1] || 0),
    memTotalMb: Number(memM?.[2] || 0),
    diskUsedPct: disk,
    uptime: up,
  };
}

export async function fetchPm2List(sessionId: string): Promise<string> {
  const res = await execCommand(sessionId, "pm2 ls --no-color 2>/dev/null || echo 'PM2 not installed'");
  return res.stdout || res.stderr;
}

export async function fetchTopProcesses(sessionId: string): Promise<string> {
  const res = await execCommand(sessionId, "ps aux --sort=-%mem | head -n 15");
  return res.stdout || res.stderr;
}

export function parseSshConfigText(configText: string): HostConfig[] {
  const hosts: HostConfig[] = [];
  const blocks = configText.split(/\n(?=Host\s+)/i);
  for (const b of blocks) {
    const alias = b.match(/^Host\s+([^\s*]+)/i)?.[1];
    const hostName = b.match(/^\s*HostName\s+([^\s]+)/im)?.[1];
    if (!alias || !hostName) continue;
    const user = b.match(/^\s*User\s+([^\s]+)/im)?.[1] || "ubuntu";
    const port = Number(b.match(/^\s*Port\s+(\d+)/im)?.[1] || 22);
    hosts.push({
      id: `imp_${Date.now()}_${hosts.length}`,
      label: alias,
      host: hostName,
      port,
      username: user,
      authMethod: "key",
      groupName: "Imported",
      tags: ["ssh-config"],
      color: "#0EA5E9",
      keepAliveMs: 15000,
      autoReconnect: true,
      portForwards: [],
      createdAt: Date.now(),
    });
  }
  return hosts;
}
