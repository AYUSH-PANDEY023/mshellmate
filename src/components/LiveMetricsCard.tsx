import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { safeExec } from "@/services/devToolsService";
import { SparklineChart } from "./SparklineChart";

interface Props {
  sessionId: string | null;
}

const MAX_POINTS = 24;

function pushSample(prev: number[], val: number): number[] {
  const next = [...prev, Number.isFinite(val) ? val : 0];
  return next.length > MAX_POINTS ? next.slice(next.length - MAX_POINTS) : next;
}

export const LiveMetricsCard: React.FC<Props> = ({ sessionId }) => {
  const [cpuHist, setCpuHist] = useState<number[]>([0]);
  const [ramHist, setRamHist] = useState<number[]>([0]);
  const [diskHist, setDiskHist] = useState<number[]>([0]);
  const [netHist, setNetHist] = useState<number[]>([0]);
  const [paused, setPaused] = useState(false);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const prevNetBytes = useRef<number | null>(null);
  const prevNetTs = useRef<number>(0);

  useEffect(() => {
    if (!sessionId || paused) return;
    let active = true;

    const poll = async () => {
      try {
        setLoading(true);
        const cmd =
          `awk '/^cpu /{u=$2+$4; t=$2+$4+$5; printf "CPU=%.1f\\n", (t>0?u*100/t:0)}' /proc/stat; ` +
          `free | awk '/Mem:/{printf "RAM=%.1f\\n", ($2>0?$3*100/$2:0)}'; ` +
          `df / | awk 'NR==2{gsub("%","",$5); printf "DISK=%s\\n", $5}'; ` +
          `awk 'NR>2 && $1 !~ /^lo:/{rx+=$2; tx+=$10} END{printf "NET=%.0f\\n", rx+tx}' /proc/net/dev`;
        const out = await safeExec(sessionId, cmd, 8000);
        if (!active) return;
        const map: Record<string, number> = {};
        for (const line of out.split(/\r?\n/)) {
          const [k, v] = line.split("=");
          if (k && v !== undefined) map[k.trim()] = Number(v.trim());
        }
        const cpu = map["CPU"] ?? 0;
        const ram = map["RAM"] ?? 0;
        const disk = map["DISK"] ?? 0;
        const totalBytes = map["NET"] ?? 0;
        const now = Date.now();
        let kbps = 0;
        if (prevNetBytes.current !== null && now > prevNetTs.current) {
          const dt = (now - prevNetTs.current) / 1000;
          kbps = Math.max(0, (totalBytes - prevNetBytes.current) / 1024 / dt);
        }
        prevNetBytes.current = totalBytes;
        prevNetTs.current = now;

        setCpuHist((p) => pushSample(p, cpu));
        setRamHist((p) => pushSample(p, ram));
        setDiskHist((p) => pushSample(p, disk));
        setNetHist((p) => pushSample(p, Math.round(kbps)));
        setErr(null);
      } catch (e) {
        if (active) setErr(e instanceof Error ? e.message : String(e));
      } finally {
        if (active) setLoading(false);
      }
    };

    void poll();
    const timer = setInterval(() => void poll(), 3000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [sessionId, paused]);

  if (!sessionId) {
    return <Text style={styles.empty}>Connect to an SSH session to stream live metrics.</Text>;
  }

  const lastCpu = cpuHist[cpuHist.length - 1] ?? 0;
  const lastRam = ramHist[ramHist.length - 1] ?? 0;
  const lastDisk = diskHist[diskHist.length - 1] ?? 0;
  const lastNet = netHist[netHist.length - 1] ?? 0;

  return (
    <View>
      <View style={styles.topRow}>
        <Text style={styles.sub}>Live telemetry (3s interval)</Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          {loading ? <ActivityIndicator size="small" color="#A855F7" /> : null}
          <TouchableOpacity style={styles.pill} onPress={() => setPaused((v) => !v)}>
            <Text style={styles.pillTxt}>{paused ? "Resume" : "Pause"}</Text>
          </TouchableOpacity>
        </View>
      </View>
      {err ? <Text style={styles.err}>{err}</Text> : null}
      <SparklineChart label="CPU LOAD" valueText={`${lastCpu.toFixed(1)}%`} data={cpuHist} maxVal={100} color="#A855F7" />
      <SparklineChart label="MEMORY" valueText={`${lastRam.toFixed(1)}%`} data={ramHist} maxVal={100} color="#22C55E" />
      <SparklineChart label="ROOT DISK" valueText={`${lastDisk.toFixed(0)}%`} data={diskHist} maxVal={100} color="#F59E0B" />
      <SparklineChart label="NETWORK I/O" valueText={`${lastNet} KB/s`} data={netHist} maxVal={Math.max(50, ...netHist)} color="#38BDF8" />
    </View>
  );
};

const styles = StyleSheet.create({
  topRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 8 },
  sub: { color: "#8A8F98", fontSize: 11, fontFamily: "monospace" },
  pill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 6, backgroundColor: "#1E1E24" },
  pillTxt: { color: "#E2E8F0", fontSize: 11, fontWeight: "700" },
  empty: { color: "#8A8F98", fontSize: 12, paddingVertical: 16, textAlign: "center" },
  err: { color: "#F87171", fontSize: 11, marginBottom: 8 },
});
