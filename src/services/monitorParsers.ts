export interface MemInfo { totalMb: number; usedMb: number; availMb: number; cachedMb: number; swapTotalMb: number; swapUsedMb: number }
export interface CpuTimes { total: number; idle: number }
export interface DiskInfo { fs: string; mount: string; sizeMb: number; usedMb: number; pct: number }
export interface NetTotals { rx: number; tx: number }
export interface ProcInfo { pid: number; user: string; rssMb: number; cpu: number; etimes: number; name: string; cmd: string }
export interface Pm2App { id: number; name: string; status: string; restarts: number; memMb: number; cpu: number; pid: number; uptimeSec: number }
export interface GroupRow { key: string; rssMb: number; cpu: number; count: number; names: string[] }

export function splitSections(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  let cur = "";
  for (const line of text.split("\n")) {
    if (line.startsWith("##")) { cur = line.slice(2).trim(); out[cur] = ""; continue; }
    if (cur) out[cur] += line + "\n";
  }
  return out;
}

export function parseMeminfo(text: string): MemInfo {
  const m: Record<string, number> = {};
  for (const line of text.split("\n")) {
    const mt = line.match(/^(\w+)(?:\(\w+\))?:\s+(\d+)/);
    if (mt && mt[1]) m[mt[1]] = Number(mt[2]);
  }
  const kb = (k: string) => m[k] ?? 0;
  const totalKb = kb("MemTotal");
  const availKb = m["MemAvailable"] ?? kb("MemFree") + kb("Buffers") + kb("Cached");
  const cachedKb = kb("Cached") + kb("Buffers") + kb("SReclaimable");
  const swapTotal = kb("SwapTotal");
  const swapFree = kb("SwapFree");
  return {
    totalMb: totalKb / 1024,
    usedMb: Math.max(0, totalKb - availKb) / 1024,
    availMb: availKb / 1024,
    cachedMb: cachedKb / 1024,
    swapTotalMb: swapTotal / 1024,
    swapUsedMb: Math.max(0, swapTotal - swapFree) / 1024,
  };
}

export function parseCpuStat(text: string): CpuTimes[] {
  const rows: CpuTimes[] = [];
  for (const line of text.split("\n")) {
    if (!/^cpu\d*\s/.test(line)) continue;
    const f = line.trim().split(/\s+/).slice(1).map(Number);
    const total = f.slice(0, 8).reduce((a, b) => a + (b || 0), 0);
    rows.push({ total, idle: (f[3] || 0) + (f[4] || 0) });
  }
  return rows;
}

/** index 0 = overall, then per-core */
export function cpuPercents(prev: CpuTimes[], cur: CpuTimes[]): number[] {
  return cur.map((c, i) => {
    const p = prev[i];
    if (!p) return 0;
    const dt = c.total - p.total;
    const di = c.idle - p.idle;
    return dt > 0 ? Math.max(0, Math.min(100, (1 - di / dt) * 100)) : 0;
  });
}

export function parseLoadavg(text: string): string {
  return text.trim().split(/\s+/).slice(0, 3).join(" ");
}

export function parseDf(text: string): DiskInfo[] {
  const out: DiskInfo[] = [];
  for (const line of text.split("\n")) {
    const f = line.trim().split(/\s+/);
    if (f.length < 6) continue;
    const size = parseInt(f[1] ?? "", 10);
    const used = parseInt(f[2] ?? "", 10);
    const pct = parseInt(f[4] ?? "", 10);
    if (Number.isNaN(size) || Number.isNaN(used)) continue;
    out.push({
      fs: f[0] ?? "",
      mount: f.slice(5).join(" "),
      sizeMb: size,
      usedMb: used,
      pct: Number.isNaN(pct) ? (size > 0 ? Math.round((used / size) * 100) : 0) : pct,
    });
  }
  return out;
}

export function parseNetDev(text: string): NetTotals {
  let rx = 0;
  let tx = 0;
  for (const line of text.split("\n")) {
    const i = line.indexOf(":");
    if (i < 0) continue;
    const iface = line.slice(0, i).trim();
    if (!iface || iface === "lo" || iface.startsWith("docker") || iface.startsWith("veth") || iface.startsWith("br-")) continue;
    const f = line.slice(i + 1).trim().split(/\s+/).map(Number);
    rx += f[0] || 0;
    tx += f[8] || 0;
  }
  return { rx, tx };
}

export function baseName(cmd: string): string {
  const first = cmd.trim().split(/\s+/)[0] || "";
  if (first.startsWith("[")) return first.replace(/^\[|\]$/g, "") || "?";
  const b = first.split("/").pop() || first;
  return b.replace(/:$/, "") || "?";
}

/** expects: ps -eo pid=,user=,rss=,pcpu=,etimes=,args= */
export function parsePs(text: string): ProcInfo[] {
  const out: ProcInfo[] = [];
  for (const line of text.split("\n")) {
    const t = line.trim();
    if (!t) continue;
    const m = t.match(/^(\d+)\s+(\S+)\s+(\d+)\s+([\d.]+)\s+(\d+)\s*(.*)$/);
    if (!m) continue;
    const cmd = m[6] || "?";
    out.push({
      pid: Number(m[1]),
      user: m[2] ?? "",
      rssMb: Number(m[3]) / 1024,
      cpu: Number(m[4]),
      etimes: Number(m[5]),
      name: baseName(cmd),
      cmd,
    });
  }
  return out;
}

export function parseCwd(text: string): Record<number, string> {
  const out: Record<number, string> = {};
  for (const line of text.split("\n")) {
    const t = line.trim();
    if (!t) continue;
    const i = t.indexOf(" ");
    const pid = Number(i < 0 ? t : t.slice(0, i));
    if (!Number.isInteger(pid)) continue;
    out[pid] = i < 0 ? "" : t.slice(i + 1).trim();
  }
  return out;
}

export function projectOf(cwd?: string): string {
  if (!cwd) return "other (no access)";
  if (cwd === "/") return "system (/)";
  let m = cwd.match(/^\/home\/[^/]+\/([^/]+)/);
  if (m) return "~/" + m[1];
  if (/^\/home\/[^/]+\/?$/.test(cwd)) return "~ (home)";
  m = cwd.match(/^\/root\/([^/]+)/);
  if (m) return "/root/" + m[1];
  m = cwd.match(/^\/(?:opt|srv|var\/www)\/([^/]+)/);
  if (m) return cwd.split("/").slice(0, m[0].split("/").length).join("/");
  return cwd;
}

export function groupBy(procs: ProcInfo[], keyOf: (p: ProcInfo) => string): GroupRow[] {
  const map = new Map<string, GroupRow>();
  for (const p of procs) {
    const k = keyOf(p);
    const g = map.get(k) ?? { key: k, rssMb: 0, cpu: 0, count: 0, names: [] };
    g.rssMb += p.rssMb;
    g.cpu += p.cpu;
    g.count += 1;
    if (!g.names.includes(p.name)) g.names.push(p.name);
    map.set(k, g);
  }
  return Array.from(map.values()).sort((a, b) => b.rssMb - a.rssMb);
}

export function parsePm2Json(text: string): Pm2App[] {
  const start = text.search(/\[\s*(\{|\])/);
  if (start < 0) return [];
  let arr: any[] = [];
  try {
    arr = JSON.parse(text.slice(start));
  } catch {
    try {
      arr = JSON.parse(text.slice(start, text.lastIndexOf("]") + 1));
    } catch {
      return [];
    }
  }
  if (!Array.isArray(arr)) return [];
  return arr.map((a: any) => {
    const up = Number(a?.pm2_env?.pm_uptime) || 0;
    return {
      id: Number(a?.pm_id ?? -1),
      name: String(a?.name ?? "?"),
      status: String(a?.pm2_env?.status ?? "unknown"),
      restarts: Number(a?.pm2_env?.restart_time ?? 0),
      memMb: (Number(a?.monit?.memory) || 0) / 1048576,
      cpu: Number(a?.monit?.cpu) || 0,
      pid: Number(a?.pid) || 0,
      uptimeSec: up > 0 ? Math.max(0, Math.floor((Date.now() - up) / 1000)) : 0,
    };
  });
}

export function stripAnsi(s: string): string {
  return s.replace(/\u001b\[[0-9;]*[A-Za-z]/g, "");
}

export function fmtMb(mb: number): string {
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`;
}

export function fmtRate(bps: number): string {
  if (bps >= 1048576) return `${(bps / 1048576).toFixed(1)} MB/s`;
  if (bps >= 1024) return `${Math.round(bps / 1024)} KB/s`;
  return `${Math.round(bps)} B/s`;
}

export function fmtDuration(sec: number): string {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}
