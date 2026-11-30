import { cpuPercents, groupBy, parseCpuStat, parseDf, parseMeminfo, parsePm2Json, parsePs, projectOf } from "@/services/monitorParsers";

describe("monitorParsers", () => {
  it("parses meminfo using MemAvailable", () => {
    const m = parseMeminfo("MemTotal: 2048000 kB\nMemFree: 100000 kB\nMemAvailable: 1024000 kB\nSwapTotal: 1024000 kB\nSwapFree: 512000 kB\n");
    expect(Math.round(m.totalMb)).toBe(2000);
    expect(Math.round(m.usedMb)).toBe(1000);
    expect(Math.round(m.swapUsedMb)).toBe(500);
  });

  it("computes cpu percent from two samples", () => {
    const a = parseCpuStat("cpu  100 0 100 800 0 0 0 0\ncpu0 100 0 100 800 0 0 0 0\n");
    const b = parseCpuStat("cpu  200 0 200 1600 0 0 0 0\ncpu0 200 0 200 1600 0 0 0 0\n");
    expect(Math.round(cpuPercents(a, b)[0]!)).toBe(20);
  });

  it("parses df -PBM", () => {
    const d = parseDf("/dev/root 18688M 10000M 8688M 54% /\n");
    expect(d[0]!.mount).toBe("/");
    expect(d[0]!.pct).toBe(54);
  });

  it("parses ps and groups by name and project", () => {
    const p = parsePs("123 ubuntu 204800 1.5 3600 node /home/ubuntu/seraphine/index.js\n124 ubuntu 102400 0.5 3600 ffmpeg -i a.mp4\n");
    expect(p[0]!.name).toBe("node");
    expect(Math.round(p[0]!.rssMb)).toBe(200);
    const g = groupBy(p, (x) => x.name);
    expect(g[0]!.key).toBe("node");
    expect(projectOf("/home/ubuntu/seraphine")).toBe("~/seraphine");
    expect(projectOf(undefined)).toBe("other (no access)");
  });

  it("parses pm2 jlist even with leading noise", () => {
    const a = parsePm2Json('[PM2] noise\n[{"name":"bot","pm_id":0,"pid":9,"monit":{"memory":104857600,"cpu":3},"pm2_env":{"status":"online","restart_time":2,"pm_uptime":0}}]');
    expect(a[0]!.name).toBe("bot");
    expect(Math.round(a[0]!.memMb)).toBe(100);
    expect(a[0]!.restarts).toBe(2);
  });
});
