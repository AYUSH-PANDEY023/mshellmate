import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, RefreshControl, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { useAppStore } from "@/store/useAppStore";
import { fetchPm2, fetchSnapshot, killProcess, pm2Action, pm2Logs, type Snapshot } from "@/services/monitorService";
import {
  cpuPercents, fmtDuration, fmtMb, fmtRate, groupBy, projectOf,
  type CpuTimes, type Pm2App, type ProcInfo,
} from "@/services/monitorParsers";

type Tab = "procs" | "groups" | "projects" | "pm2";

const C = {
  bg: "#05070E", card: "#0F172A", line: "#1E293B", text: "#F8FAFC", mute: "#94A3B8", dim: "#64748B",
  accent: "#7C3AED", ok: "#22C55E", warn: "#F59E0B", bad: "#EF4444",
};
const tone = (pct: number) => (pct < 60 ? C.ok : pct < 85 ? C.warn : C.bad);

function Bar({ pct, color }: { pct: number; color?: string }) {
  const p = Math.max(0, Math.min(100, pct));
  return (
    <View style={st.barBg}>
      <View style={[st.barFill, { width: `${p}%` as `${number}%`, backgroundColor: color ?? tone(p) }]} />
    </View>
  );
}

function Spark({ data, color }: { data: number[]; color: string }) {
  return (
    <View style={st.spark}>
      {data.map((v, i) => (
        <View key={i} style={[st.sparkBar, { height: Math.max(2, (Math.min(100, v) / 100) * 36), backgroundColor: color }]} />
      ))}
    </View>
  );
}

function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <TouchableOpacity onPress={onPress} style={[st.chip, active && st.chipActive]}>
      <Text style={[st.chipTxt, active && { color: C.text }]}>{label}</Text>
    </TouchableOpacity>
  );
}

export default function MonitorScreen() {
  const { sessions, activeSessionId } = useAppStore();
  const active = sessions.find((s) => s.sessionId === activeSessionId && s.status === "connected") ?? null;
  const sessionId = active?.sessionId ?? null;

  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [cpuPct, setCpuPct] = useState<number[]>([]);
  const [cpuHist, setCpuHist] = useState<number[]>([]);
  const [ramHist, setRamHist] = useState<number[]>([]);
  const [net, setNet] = useState({ rx: 0, tx: 0 });
  const [err, setErr] = useState("");
  const [intervalMs, setIntervalMs] = useState(5000);
  const [tab, setTab] = useState<Tab>("procs");
  const [sortBy, setSortBy] = useState<"ram" | "cpu">("ram");
  const [query, setQuery] = useState("");
  const [openPid, setOpenPid] = useState<number | null>(null);
  const [pm2, setPm2] = useState<{ installed: boolean; apps: Pm2App[] } | null>(null);
  const [pm2Log, setPm2Log] = useState<{ id: number; text: string } | null>(null);
  const [pulling, setPulling] = useState(false);

  const prevCpu = useRef<CpuTimes[] | null>(null);
  const prevNet = useRef<{ ts: number; rx: number; tx: number } | null>(null);
  const tabRef = useRef<Tab>(tab);
  tabRef.current = tab;

  useEffect(() => {
    prevCpu.current = null;
    prevNet.current = null;
    setSnap(null);
    setCpuHist([]);
    setRamHist([]);
    setPm2(null);
    setPm2Log(null);
    setErr("");
  }, [sessionId]);

  const loadPm2 = useCallback(async () => {
    if (!sessionId) return;
    try {
      setPm2(await fetchPm2(sessionId));
    } catch (e: any) {
      setErr(String(e?.message ?? e));
    }
  }, [sessionId]);

  const refresh = useCallback(async () => {
    if (!sessionId) return;
    try {
      const s = await fetchSnapshot(sessionId);
      const pct = prevCpu.current ? cpuPercents(prevCpu.current, s.cpu) : s.cpu.map(() => 0);
      prevCpu.current = s.cpu;
      const pn = prevNet.current;
      if (pn) {
        const dt = (s.ts - pn.ts) / 1000;
        if (dt > 0) setNet({ rx: Math.max(0, (s.net.rx - pn.rx) / dt), tx: Math.max(0, (s.net.tx - pn.tx) / dt) });
      }
      prevNet.current = { ts: s.ts, rx: s.net.rx, tx: s.net.tx };
      setSnap(s);
      setCpuPct(pct);
      setCpuHist((h) => [...h.slice(-39), pct[0] ?? 0]);
      setRamHist((h) => [...h.slice(-39), s.mem.totalMb > 0 ? (s.mem.usedMb / s.mem.totalMb) * 100 : 0]);
      setErr("");
      if (tabRef.current === "pm2") await loadPm2();
    } catch (e: any) {
      setErr(String(e?.message ?? e));
    }
  }, [sessionId, loadPm2]);

  // auto-refresh only while this screen is focused
  useFocusEffect(
    useCallback(() => {
      if (!sessionId) return;
      let stop = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const loop = async () => {
        await refresh();
        if (!stop) timer = setTimeout(loop, intervalMs);
      };
      void loop();
      return () => {
        stop = true;
        if (timer) clearTimeout(timer);
      };
    }, [sessionId, intervalMs, refresh])
  );

  const procs = snap?.procs;
  const q = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    const list = procs ?? [];
    const f = q ? list.filter((p) => p.name.toLowerCase().includes(q) || p.cmd.toLowerCase().includes(q) || String(p.pid) === q) : list;
    return [...f].sort((a, b) => (sortBy === "ram" ? b.rssMb - a.rssMb : b.cpu - a.cpu));
  }, [procs, q, sortBy]);
  const groups = useMemo(() => groupBy(filtered, (p) => p.name), [filtered]);
  const cwdMap = snap?.cwd;
  const projects = useMemo(() => groupBy(filtered, (p) => projectOf(cwdMap?.[p.pid])), [filtered, cwdMap]);

  const confirmKill = (p: ProcInfo, force: boolean) => {
    Alert.alert(
      force ? `Force kill ${p.name}?` : `Terminate ${p.name}?`,
      `PID ${p.pid} uses ${fmtMb(p.rssMb)} RAM.\n\n${p.cmd.slice(0, 160)}`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: force ? "Force kill" : "Terminate",
          style: "destructive",
          onPress: async () => {
            if (!sessionId) return;
            try {
              const r = await killProcess(sessionId, p.pid, force);
              if (r.exitCode !== 0) Alert.alert("Failed", (r.stdout || r.stderr || "kill failed").slice(0, 300));
            } catch (e: any) {
              Alert.alert("Failed", String(e?.message ?? e));
            }
            setOpenPid(null);
            setTimeout(() => void refresh(), 800);
          },
        },
      ]
    );
  };

  const runPm2 = async (action: "restart" | "stop" | "start", app: Pm2App) => {
    if (!sessionId) return;
    try {
      await pm2Action(sessionId, action, app.id);
    } catch (e: any) {
      Alert.alert("PM2", String(e?.message ?? e));
    }
    setTimeout(() => void loadPm2(), 600);
  };

  const showLogs = async (app: Pm2App) => {
    if (!sessionId) return;
    setPm2Log({ id: app.id, text: "Loading..." });
    try {
      setPm2Log({ id: app.id, text: await pm2Logs(sessionId, app.id) });
    } catch (e: any) {
      setPm2Log({ id: app.id, text: String(e?.message ?? e) });
    }
  };

  if (!active) {
    return (
      <View style={st.root}>
        <Text style={st.empty}>Connect to a host first (Hosts tab) to see live server stats.</Text>
      </View>
    );
  }

  const mem = snap?.mem;
  const ramPct = mem && mem.totalMb > 0 ? (mem.usedMb / mem.totalMb) * 100 : 0;
  const swapPct = mem && mem.swapTotalMb > 0 ? (mem.swapUsedMb / mem.swapTotalMb) * 100 : 0;
  const cpuAll = cpuPct[0] ?? 0;
  const totalMb = mem?.totalMb ?? 0;

  return (
    <ScrollView
      style={st.root}
      contentContainerStyle={{ paddingBottom: 40 }}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={pulling}
          tintColor={C.accent}
          onRefresh={async () => {
            setPulling(true);
            await refresh();
            setPulling(false);
          }}
        />
      }
    >
      <View style={st.rowBetween}>
        <View style={st.row}>
          <View style={[st.dot, { backgroundColor: err ? C.bad : C.ok }]} />
          <Text style={st.h}>{active.label}</Text>
        </View>
        <View style={st.row}>
          {[2000, 5000, 10000].map((ms) => (
            <Chip key={ms} label={`${ms / 1000}s`} active={intervalMs === ms} onPress={() => setIntervalMs(ms)} />
          ))}
        </View>
      </View>

      {err ? <Text style={st.errBox}>{err}</Text> : null}
      {!snap ? <Text style={st.empty}>Loading server stats...</Text> : null}

      {snap && mem ? (
        <>
          <View style={st.card}>
            <View style={st.rowBetween}>
              <Text style={st.label}>RAM</Text>
              <Text style={[st.big, { color: tone(ramPct) }]}>{ramPct.toFixed(0)}%</Text>
            </View>
            <Text style={st.body}>{fmtMb(mem.usedMb)} used of {fmtMb(mem.totalMb)}</Text>
            <Bar pct={ramPct} />
            <Text style={st.sub}>Available {fmtMb(mem.availMb)}  ·  Cache {fmtMb(mem.cachedMb)}</Text>
            <Spark data={ramHist} color={tone(ramPct)} />
            {mem.swapTotalMb > 0 ? (
              <>
                <Text style={[st.sub, { marginTop: 8 }]}>Swap {fmtMb(mem.swapUsedMb)} / {fmtMb(mem.swapTotalMb)}</Text>
                <Bar pct={swapPct} />
              </>
            ) : null}
          </View>

          <View style={st.card}>
            <View style={st.rowBetween}>
              <Text style={st.label}>CPU ({snap.cores} cores)</Text>
              <Text style={[st.big, { color: tone(cpuAll) }]}>{cpuAll.toFixed(0)}%</Text>
            </View>
            <Bar pct={cpuAll} />
            <Spark data={cpuHist} color={tone(cpuAll)} />
            <View style={st.coreWrap}>
              {cpuPct.slice(1).map((v, i) => (
                <View key={i} style={st.core}>
                  <Text style={st.sub}>C{i} {v.toFixed(0)}%</Text>
                  <Bar pct={v} />
                </View>
              ))}
            </View>
            <Text style={st.sub}>Load {snap.load}  ·  Uptime {fmtDuration(snap.uptimeSec)}</Text>
            <Text style={st.sub}>Network  ↓ {fmtRate(net.rx)}   ↑ {fmtRate(net.tx)}</Text>
          </View>

          <View style={st.card}>
            <Text style={st.label}>Disks</Text>
            {snap.disks.map((d) => (
              <View key={d.mount} style={{ marginTop: 8 }}>
                <View style={st.rowBetween}>
                  <Text style={st.body}>{d.mount}</Text>
                  <Text style={st.sub}>{fmtMb(d.usedMb)} / {fmtMb(d.sizeMb)}  ({d.pct}%)</Text>
                </View>
                <Bar pct={d.pct} />
              </View>
            ))}
          </View>
        </>
      ) : null}

      <View style={[st.row, { marginBottom: 8 }]}>
        <Chip label="Processes" active={tab === "procs"} onPress={() => setTab("procs")} />
        <Chip label="Groups" active={tab === "groups"} onPress={() => setTab("groups")} />
        <Chip label="Projects" active={tab === "projects"} onPress={() => setTab("projects")} />
        <Chip
          label="PM2"
          active={tab === "pm2"}
          onPress={() => {
            setTab("pm2");
            void loadPm2();
          }}
        />
      </View>

      {tab !== "pm2" ? (
        <>
          <TextInput value={query} onChangeText={setQuery} placeholder="Search name, command or PID" placeholderTextColor={C.dim} style={st.input} />
          <View style={[st.row, { marginBottom: 8 }]}>
            <Text style={st.sub}>Sort by</Text>
            <Chip label="RAM" active={sortBy === "ram"} onPress={() => setSortBy("ram")} />
            <Chip label="CPU avg" active={sortBy === "cpu"} onPress={() => setSortBy("cpu")} />
          </View>
          <Text style={[st.sub, { marginBottom: 8 }]}>Top 60 processes by RAM. Process CPU is the average since the process started.</Text>
        </>
      ) : null}

      {tab === "procs"
        ? filtered.slice(0, 50).map((p) => (
            <TouchableOpacity key={p.pid} style={st.card} onPress={() => setOpenPid(openPid === p.pid ? null : p.pid)} activeOpacity={0.8}>
              <View style={st.rowBetween}>
                <View style={{ flex: 1 }}>
                  <Text style={st.name}>{p.name}</Text>
                  <Text style={st.sub}>PID {p.pid} · {p.user} · up {fmtDuration(p.etimes)}</Text>
                </View>
                <View style={{ alignItems: "flex-end" }}>
                  <Text style={[st.big, { fontSize: 16, color: totalMb > 0 ? tone((p.rssMb / totalMb) * 400) : C.text }]}>{fmtMb(p.rssMb)}</Text>
                  <Text style={st.sub}>{p.cpu.toFixed(1)}% cpu</Text>
                </View>
              </View>
              {openPid === p.pid ? (
                <View style={{ marginTop: 8 }}>
                  <Text selectable style={st.mono}>{p.cmd}</Text>
                  <Text style={st.sub}>cwd: {snap?.cwd[p.pid] || "unknown"}</Text>
                  <View style={[st.row, { marginTop: 8 }]}>
                    <TouchableOpacity style={st.btn} onPress={() => confirmKill(p, false)}>
                      <Text style={st.btnTxt}>Terminate</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={[st.btn, { backgroundColor: C.bad }]} onPress={() => confirmKill(p, true)}>
                      <Text style={st.btnTxt}>Force kill</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : null}
            </TouchableOpacity>
          ))
        : null}

      {tab === "groups" || tab === "projects"
        ? (tab === "groups" ? groups : projects).slice(0, 40).map((g) => (
            <View key={g.key} style={st.card}>
              <View style={st.rowBetween}>
                <View style={{ flex: 1 }}>
                  <Text style={st.name}>{g.key}{tab === "groups" ? `  ×${g.count}` : ""}</Text>
                  <Text style={st.sub}>
                    {tab === "projects" ? `${g.count} process${g.count > 1 ? "es" : ""} · ${g.names.slice(0, 4).join(", ")}` : `${g.cpu.toFixed(1)}% cpu (avg)`}
                  </Text>
                </View>
                <Text style={[st.big, { fontSize: 16 }]}>{fmtMb(g.rssMb)}</Text>
              </View>
              <Bar pct={totalMb > 0 ? (g.rssMb / totalMb) * 100 : 0} color={C.accent} />
            </View>
          ))
        : null}

      {tab === "pm2" ? (
        <>
          {!pm2 ? <Text style={st.empty}>Loading PM2...</Text> : null}
          {pm2 && !pm2.installed ? <Text style={st.empty}>PM2 not found on this server.</Text> : null}
          {pm2 && pm2.installed && pm2.apps.length === 0 ? <Text style={st.empty}>No PM2 apps running.</Text> : null}
          {pm2?.apps.map((a) => (
            <View key={`${a.id}-${a.name}`} style={st.card}>
              <View style={st.rowBetween}>
                <View style={{ flex: 1 }}>
                  <Text style={st.name}>{a.name}</Text>
                  <Text style={st.sub}>
                    id {a.id} · {a.restarts} restarts · up {fmtDuration(a.uptimeSec)}
                  </Text>
                </View>
                <View style={{ alignItems: "flex-end" }}>
                  <Text style={[st.big, { fontSize: 16 }]}>{fmtMb(a.memMb)}</Text>
                  <Text style={st.sub}>{a.cpu.toFixed(0)}% cpu</Text>
                </View>
              </View>
              <Text style={[st.status, { color: a.status === "online" ? C.ok : a.status === "stopped" ? C.warn : C.bad }]}>{a.status}</Text>
              <View style={st.row}>
                <TouchableOpacity style={st.btn} onPress={() => void runPm2("restart", a)}>
                  <Text style={st.btnTxt}>Restart</Text>
                </TouchableOpacity>
                {a.status === "online" ? (
                  <TouchableOpacity style={[st.btn, { backgroundColor: C.warn }]} onPress={() => void runPm2("stop", a)}>
                    <Text style={st.btnTxt}>Stop</Text>
                  </TouchableOpacity>
                ) : (
                  <TouchableOpacity style={[st.btn, { backgroundColor: C.ok }]} onPress={() => void runPm2("start", a)}>
                    <Text style={st.btnTxt}>Start</Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity style={[st.btn, { backgroundColor: C.line }]} onPress={() => void showLogs(a)}>
                  <Text style={st.btnTxt}>Logs</Text>
                </TouchableOpacity>
              </View>
              {pm2Log?.id === a.id ? <Text selectable style={[st.mono, { marginTop: 8 }]}>{pm2Log.text}</Text> : null}
            </View>
          ))}
        </>
      ) : null}
    </ScrollView>
  );
}

const st = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg, padding: 12 },
  row: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 6 },
  card: { backgroundColor: C.card, borderRadius: 14, padding: 14, marginBottom: 10, borderWidth: 1, borderColor: C.line },
  h: { color: C.text, fontSize: 18, fontWeight: "700" },
  label: { color: C.mute, fontSize: 13, fontWeight: "700", letterSpacing: 0.5 },
  big: { color: C.text, fontSize: 22, fontWeight: "800" },
  body: { color: C.text, fontSize: 14, marginBottom: 6 },
  sub: { color: C.mute, fontSize: 13, marginTop: 2 },
  name: { color: C.text, fontSize: 15, fontWeight: "700" },
  mono: { color: "#CBD5E1", fontFamily: "monospace", fontSize: 12, backgroundColor: "#090D16", padding: 8, borderRadius: 8 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  chip: { backgroundColor: C.card, borderWidth: 1, borderColor: C.line, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, minHeight: 36, justifyContent: "center" },
  chipActive: { backgroundColor: C.accent, borderColor: C.accent },
  chipTxt: { color: C.mute, fontSize: 13, fontWeight: "700" },
  barBg: { height: 8, backgroundColor: C.line, borderRadius: 4, overflow: "hidden", marginVertical: 4 },
  barFill: { height: 8, borderRadius: 4 },
  spark: { flexDirection: "row", alignItems: "flex-end", height: 36, gap: 1, marginTop: 8 },
  sparkBar: { flex: 1, borderRadius: 1, opacity: 0.85 },
  coreWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 10, marginBottom: 4 },
  core: { width: "47%" },
  input: { backgroundColor: C.card, color: C.text, borderRadius: 12, padding: 12, borderWidth: 1, borderColor: C.line, marginBottom: 8, fontSize: 14 },
  btn: { backgroundColor: C.accent, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 10, minHeight: 40, justifyContent: "center" },
  btnTxt: { color: C.text, fontSize: 13, fontWeight: "700" },
  status: { fontSize: 13, fontWeight: "700", marginVertical: 6 },
  empty: { color: C.dim, textAlign: "center", marginTop: 40, fontSize: 14 },
  errBox: { color: "#FCA5A5", backgroundColor: "rgba(220,38,38,0.15)", padding: 10, borderRadius: 10, marginBottom: 8, fontSize: 13 },
});
