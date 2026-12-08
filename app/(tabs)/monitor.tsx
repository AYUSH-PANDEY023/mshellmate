import { useIsActiveSession } from "@/utils/useIsActiveSession";
import type { TerminalSession } from "@/types/ssh";
import React, { useCallback, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  LayoutChangeEvent,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useFocusEffect } from "expo-router";
import { useAppStore } from "@/store/useAppStore";
import { SessionSwitcherBar } from "@/components/SessionSwitcherBar";
import { fetchPm2, fetchSnapshot, killProcess, pm2Action, pm2Logs, type Snapshot } from "@/services/monitorService";
import {
  cpuPercents,
  fmtDuration,
  fmtMb,
  fmtRate,
  groupBy,
  projectOf,
  type CpuTimes,
  type DiskInfo,
  type Pm2App,
  type ProcInfo,
} from "@/services/monitorParsers";
import { explainCommandWithGemini } from "@/services/commandGuardService";
import { redactReportText } from "@/services/devToolsService";

type Tab = "procs" | "groups" | "projects" | "pm2";

const C = {
  bg: "#050507",
  card: "#0C0C10",
  inset: "#07070A",
  line: "#1B1B22",
  text: "#F8FAFC",
  mute: "#8A8F98",
  dim: "#525866",
  accent: "#A855F7",
  accentBg: "rgba(168,85,247,0.14)",
  accentBorder: "rgba(168,85,247,0.45)",
  ok: "#22C55E",
  okBg: "rgba(34,197,94,0.12)",
  warn: "#F59E0B",
  bad: "#EF4444",
  badBg: "rgba(239,68,68,0.12)",
  cyan: "#38BDF8",
};

const tone = (pct: number) => (pct < 60 ? C.ok : pct < 85 ? C.warn : C.bad);

function isNoiseMount(d: DiskInfo): boolean {
  const m = d.mount;
  const f = d.fs;
  return (
    m.startsWith("/sys") ||
    m.startsWith("/proc") ||
    m.startsWith("/dev") ||
    m.startsWith("/run") ||
    m.startsWith("/snap") ||
    m === "/boot/efi" ||
    f.startsWith("tmpfs") ||
    f.startsWith("devtmpfs") ||
    f.startsWith("efivarfs")
  );
}

function ThinBar({ pct, color }: { pct: number; color?: string }) {
  const p = Math.max(2, Math.min(100, pct));
  return (
    <View style={st.barBg}>
      <View style={[st.barFill, { width: `${p}%` as `${number}%`, backgroundColor: color ?? tone(p) }]} />
    </View>
  );
}

function MicroSpark({ data, color, maxVal = 100 }: { data: number[]; color: string; maxVal?: number }) {
  const [w, setW] = useState(0);
  const onLayout = (e: LayoutChangeEvent) => {
    const next = Math.floor(e.nativeEvent.layout.width);
    if (next > 0 && next !== w) setW(next);
  };
  const pts = data.length > 0 ? data : [0];
  const ceiling = Math.max(maxVal, ...pts, 1);
  const gap = 2;
  const bw = w > 0 ? Math.max(2, Math.min(5, Math.floor((w - gap * (pts.length - 1)) / pts.length))) : 3;

  return (
    <View style={st.sparkWrap} onLayout={onLayout}>
      {pts.map((v, i) => {
        const ratio = Math.max(0.08, Math.min(1, v / ceiling));
        return (
          <View
            key={i}
            style={{
              width: bw,
              height: Math.round(ratio * 24),
              backgroundColor: color,
              opacity: 0.25 + ((i + 1) / pts.length) * 0.75,
              borderRadius: 1.5,
              marginRight: i === pts.length - 1 ? 0 : gap,
            }}
          />
        );
      })}
    </View>
  );
}

export default function MonitorScreen() {
  const active = useAppStore((state) =>
    state.sessions.find((session) => session.sessionId === state.activeSessionId && session.status === "connected")
  );
  const connectedCount = useAppStore((state) => state.sessions.filter((session) => session.status === "connected").length);
  if (active) return <MonitorSession key={active.sessionId} active={active} showSwitcher={connectedCount > 1} />;
  return (
    <View style={st.emptyWrap}>
      <SessionSwitcherBar />
      <Text style={st.emptyTitle}>No active SSH session</Text>
      <Text style={st.emptySub}>Connect to a host from the Hosts tab to stream live server metrics.</Text>
    </View>
  );
}

function MonitorSession({ active, showSwitcher }: { active: TerminalSession; showSwitcher: boolean }) {
  const sessionId = active.sessionId;
  const isCurrent = useIsActiveSession(sessionId);
  const snapshotRequest = useRef(0);
  const pm2Request = useRef(0);

  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [cpuPct, setCpuPct] = useState<number[]>([]);
  const [cpuHist, setCpuHist] = useState<number[]>([]);
  const [netRxHist, setNetRxHist] = useState<number[]>([]);
  const [net, setNet] = useState({ rx: 0, tx: 0 });
  const [err, setErr] = useState("");
  const [intervalMs, setIntervalMs] = useState(5000);
  const [tab, setTab] = useState<Tab>("pm2");
  const [sortBy, setSortBy] = useState<"ram" | "cpu">("ram");
  const [query, setQuery] = useState("");
  const [openPid, setOpenPid] = useState<number | null>(null);
  const [showAllMounts, setShowAllMounts] = useState(false);

  const [pm2, setPm2] = useState<{ installed: boolean; apps: Pm2App[] } | null>(null);
  const [pm2Log, setPm2Log] = useState<{ id: number; text: string; expanded: boolean } | null>(null);
  const [aiNote, setAiNote] = useState<{ id: number; text: string; loading: boolean } | null>(null);
  const [pulling, setPulling] = useState(false);

  const prevCpu = useRef<CpuTimes[] | null>(null);
  const prevNet = useRef<{ ts: number; rx: number; tx: number } | null>(null);
  const tabRef = useRef<Tab>(tab);
  tabRef.current = tab;

  const loadPm2 = useCallback(async () => {
    if (!isCurrent()) return;
    const request = ++pm2Request.current;
    try {
      const result = await fetchPm2(sessionId);
      if (isCurrent() && request === pm2Request.current) setPm2(result);
    } catch (e) {
      if (isCurrent() && request === pm2Request.current) setErr(e instanceof Error ? e.message : String(e));
    }
  }, [sessionId, isCurrent]);

  const refresh = useCallback(async () => {
    if (!isCurrent()) return;
    const request = ++snapshotRequest.current;
    try {
      const s = await fetchSnapshot(sessionId);
      if (!isCurrent() || request !== snapshotRequest.current) return;
      const pct = prevCpu.current ? cpuPercents(prevCpu.current, s.cpu) : s.cpu.map(() => 0);
      prevCpu.current = s.cpu;
      const pn = prevNet.current;
      let rxRate = 0;
      let txRate = 0;
      if (pn) {
        const dt = (s.ts - pn.ts) / 1000;
        if (dt > 0) {
          rxRate = Math.max(0, (s.net.rx - pn.rx) / dt);
          txRate = Math.max(0, (s.net.tx - pn.tx) / dt);
          setNet({ rx: rxRate, tx: txRate });
        }
      }
      prevNet.current = { ts: s.ts, rx: s.net.rx, tx: s.net.tx };
      setSnap(s);
      setCpuPct(pct);
      setCpuHist((h) => [...h.slice(-23), pct[0] ?? 0]);
      setNetRxHist((h) => [...h.slice(-23), Math.round((rxRate + txRate) / 1024)]);
      setErr("");
      if (tabRef.current === "pm2") await loadPm2();
    } catch (e) {
      if (isCurrent() && request === snapshotRequest.current) setErr(e instanceof Error ? e.message : String(e));
    }
  }, [sessionId, loadPm2, isCurrent]);

  useFocusEffect(
    useCallback(() => {
      let stop = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const loop = async () => {
        await refresh();
        if (!stop) timer = setTimeout(() => void loop(), intervalMs);
      };
      void loop();
      return () => {
        stop = true;
        if (timer) clearTimeout(timer);
      };
    }, [sessionId, intervalMs, refresh])
  );

  const procs: ProcInfo[] = snap ? snap.procs : [];
  const filteredProcs = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? procs.filter((p) => p.name.toLowerCase().includes(q) || p.cmd.toLowerCase().includes(q) || String(p.pid).includes(q))
      : procs;
    return [...list].sort((a, b) => (sortBy === "ram" ? b.rssMb - a.rssMb : b.cpu - a.cpu));
  }, [procs, query, sortBy]);

  const groups = useMemo(() => groupBy(filteredProcs, (p) => p.name), [filteredProcs]);
  const projects = useMemo(() => groupBy(filteredProcs, (p) => projectOf(p.cmd)), [filteredProcs]);

  const allDisks: DiskInfo[] = snap ? snap.disks : [];
  const primaryDisk = allDisks.find((d) => d.mount === "/") ?? allDisks.find((d) => !isNoiseMount(d)) ?? allDisks[0] ?? null;
  const extraDisks = allDisks.filter((d) => d !== primaryDisk && !isNoiseMount(d));
  const hiddenCount = Math.max(0, allDisks.length - 1);

  const ramPct = snap && snap.mem.totalMb > 0 ? Math.round((snap.mem.usedMb / snap.mem.totalMb) * 100) : 0;
  const overallCpu = Math.round(cpuPct[0] ?? 0);
  const coreCount = Math.max(1, cpuPct.length - 1);
  const coreSummary = cpuPct
    .slice(1, 5)
    .map((v, i) => `C${i} ${Math.round(v)}%`)
    .join(" · ");

  const runPm2 = (app: Pm2App, action: "restart" | "stop" | "start") => {
    if (!isCurrent()) return;
    const go = async () => {
      if (!isCurrent()) return;
      try {
        await pm2Action(sessionId, action, app.id);
        await loadPm2();
      } catch (e) {
        setErr(e instanceof Error ? e.message : String(e));
      }
    };
    if (action !== "start") {
      const verb = action === "stop" ? "Stop" : "Restart";
      Alert.alert(`${verb} PM2 App`, `${verb} "${app.name}" (id ${app.id}) on ${active.label}?`, [
        { text: "Cancel", style: "cancel" },
        { text: verb, style: "destructive", onPress: () => void go() },
      ]);
    } else {
      void go();
    }
  };

  const togglePm2Logs = async (app: Pm2App) => {
    if (!isCurrent()) return;
    if (pm2Log?.id === app.id) {
      setPm2Log(null);
      return;
    }
    try {
      const text = await pm2Logs(sessionId, app.id, 40);
      if (isCurrent()) setPm2Log({ id: app.id, text, expanded: false });
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const explainPm2Logs = async (app: Pm2App) => {
    if (!isCurrent()) return;
    setAiNote({ id: app.id, text: "", loading: true });
    try {
      const raw = pm2Log?.id === app.id ? pm2Log.text : await pm2Logs(sessionId, app.id, 40);
      if (!isCurrent()) return;
      const safe = redactReportText(raw).slice(-2500);
      const res = await explainCommandWithGemini(`Analyze these PM2 logs for ${app.name} and give root cause + fix:\n${safe}`);
      if (isCurrent()) setAiNote({ id: app.id, text: res, loading: false });
    } catch (e) {
      setAiNote({ id: app.id, text: e instanceof Error ? e.message : String(e), loading: false });
    }
  };

  const confirmKill = (p: ProcInfo, sig: "TERM" | "KILL") => {
    if (!isCurrent()) return;
    Alert.alert(`Send SIG${sig}`, `Terminate ${p.name} (PID ${p.pid}) on ${active.label}?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: `SIG${sig}`,
        style: "destructive",
        onPress: async () => {
          if (!isCurrent()) return;
          try {
            await killProcess(sessionId, p.pid, sig === "KILL");
            await refresh();
          } catch (e) {
            setErr(e instanceof Error ? e.message : String(e));
          }
        },
      },
    ]);
  };

  return (
    <ScrollView
      style={st.root}
      contentContainerStyle={st.content}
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
      {showSwitcher ? <SessionSwitcherBar /> : null}
      {/* Compact single-row header */}
      <View style={st.topRow}>
        <View style={st.hostLeft}>
          <View style={st.liveDot} />
          <Text numberOfLines={1} style={st.hostName}>{active.label}</Text>
          {snap ? <Text style={st.uptime}>up {fmtDuration(snap.uptimeSec)}</Text> : null}
        </View>
        <View style={st.segPill}>
          {([2000, 5000, 10000] as const).map((ms) => {
            const on = intervalMs === ms;
            return (
              <TouchableOpacity key={ms} onPress={() => setIntervalMs(ms)} style={[st.segItem, on && st.segItemOn]}>
                <Text style={[st.segTxt, on && st.segTxtOn]}>{ms / 1000}s</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      {err ? (
        <View style={st.errBox}>
          <Text style={st.errTxt}>{err}</Text>
        </View>
      ) : null}

      {!snap ? (
        <View style={st.loadingRow}>
          <ActivityIndicator size="small" color={C.accent} />
          <Text style={st.dimTxt}>Loading live telemetry...</Text>
        </View>
      ) : (
        <>
          {/* 2x2 Obsidian Bento Grid */}
          <View style={st.bentoGrid}>
            {/* Tile 1: RAM */}
            <View style={st.bentoCard}>
              <Text style={st.tileLabel}>RAM</Text>
              <Text style={st.bigVal}>{ramPct}%</Text>
              <ThinBar pct={ramPct} color={ramPct < 75 ? C.accent : tone(ramPct)} />
              <Text numberOfLines={1} style={st.tileMeta}>
                {fmtMb(snap.mem.usedMb)} / {fmtMb(snap.mem.totalMb)}
              </Text>
              <Text numberOfLines={1} style={st.tileSub}>
                {snap.mem.swapTotalMb > 0
                  ? `Swap ${fmtMb(snap.mem.swapUsedMb)} / ${fmtMb(snap.mem.swapTotalMb)}`
                  : `Cache ${fmtMb(snap.mem.cachedMb)}`}
              </Text>
            </View>

            {/* Tile 2: CPU */}
            <View style={st.bentoCard}>
              <Text style={st.tileLabel}>CPU · {coreCount}c</Text>
              <Text style={st.bigVal}>{overallCpu}%</Text>
              <MicroSpark data={cpuHist} color={C.accent} maxVal={100} />
              <Text numberOfLines={1} style={st.tileSub}>{coreSummary || "Sampling..."}</Text>
            </View>

            {/* Tile 3: Disk / */}
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={() => setShowAllMounts((v) => !v)}
              style={st.bentoCard}
            >
              <Text style={st.tileLabel}>DISK {primaryDisk?.mount ?? "/"}</Text>
              <Text style={st.bigVal}>{primaryDisk ? `${primaryDisk.pct}%` : "--"}</Text>
              <ThinBar pct={primaryDisk?.pct ?? 0} />
              <Text numberOfLines={1} style={st.tileMeta}>
                {primaryDisk ? `${fmtMb(primaryDisk.usedMb)} / ${fmtMb(primaryDisk.sizeMb)}` : "No mounts"}
              </Text>
              <Text numberOfLines={1} style={st.tileSub}>
                {hiddenCount > 0 ? (showAllMounts ? "Hide mounts" : `+${hiddenCount} mounts`) : "Primary volume"}
              </Text>
            </TouchableOpacity>

            {/* Tile 4: Network & Load */}
            <View style={st.bentoCard}>
              <Text style={st.tileLabel}>NETWORK & LOAD</Text>
              <View style={st.netRow}>
                <Text numberOfLines={1} style={st.netVal}>↓ {fmtRate(net.rx)}</Text>
                <Text numberOfLines={1} style={st.netVal}>↑ {fmtRate(net.tx)}</Text>
              </View>
              <MicroSpark data={netRxHist} color={C.cyan} maxVal={Math.max(25, ...netRxHist)} />
              <Text numberOfLines={1} style={st.tileSub}>Load {snap.load}</Text>
            </View>
          </View>

          {showAllMounts ? (
            <View style={st.mountsCard}>
              <Text style={st.tileLabel}>ALL VOLUMES</Text>
              {(extraDisks.length > 0 ? extraDisks : allDisks).map((d) => (
                <View key={d.mount + d.fs} style={st.mountRow}>
                  <View style={st.mountHead}>
                    <Text numberOfLines={1} ellipsizeMode="middle" style={st.mountPath}>{d.mount}</Text>
                    <Text style={st.mountMeta}>{fmtMb(d.usedMb)} / {fmtMb(d.sizeMb)} ({d.pct}%)</Text>
                  </View>
                  <ThinBar pct={d.pct} />
                </View>
              ))}
            </View>
          ) : null}
        </>
      )}

      {/* Single-Row Full-Width Segmented Tab Bar */}
      <View style={st.tabBar}>
        {([
          ["procs", "Processes"],
          ["groups", "Groups"],
          ["projects", "Projects"],
          ["pm2", "PM2"],
        ] as const).map(([key, label]) => {
          const on = tab === key;
          return (
            <TouchableOpacity
              key={key}
              onPress={() => {
                setTab(key);
                if (key === "pm2") void loadPm2();
              }}
              style={[st.tabItem, on && st.tabItemOn]}
            >
              <Text numberOfLines={1} style={[st.tabTxt, on && st.tabTxtOn]}>{label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Processes / Groups / Projects */}
      {tab !== "pm2" ? (
        <View>
          <View style={st.filterRow}>
            <TextInput
              placeholder="Filter name, command or PID"
              placeholderTextColor={C.dim}
              value={query}
              onChangeText={setQuery}
              style={st.searchInp}
              autoCapitalize="none"
            />
            <View style={st.segPill}>
              {(["ram", "cpu"] as const).map((k) => {
                const on = sortBy === k;
                return (
                  <TouchableOpacity key={k} onPress={() => setSortBy(k)} style={[st.segItem, on && st.segItemOn]}>
                    <Text style={[st.segTxt, on && st.segTxtOn]}>{k.toUpperCase()}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          {tab === "procs"
            ? filteredProcs.slice(0, 60).map((p) => {
                const open = openPid === p.pid;
                return (
                  <TouchableOpacity
                    key={p.pid}
                    activeOpacity={0.85}
                    onPress={() => setOpenPid(open ? null : p.pid)}
                    style={st.rowCard}
                  >
                    <View style={st.rowTop}>
                      <Text numberOfLines={1} style={st.rowTitle}>{p.name}</Text>
                      <Text style={st.rowMetric}>{fmtMb(p.rssMb)} · {p.cpu.toFixed(1)}%</Text>
                    </View>
                    <Text numberOfLines={1} style={st.rowSub}>pid {p.pid} · {p.user} · up {fmtDuration(p.etimes)}</Text>
                    {open ? (
                      <View style={st.detailBox}>
                        <Text selectable style={st.monoTxt}>{p.cmd}</Text>
                        <View style={st.ghostRow}>
                          <TouchableOpacity style={st.ghostBtn} onPress={() => confirmKill(p, "TERM")}>
                            <Text style={[st.ghostTxt, { color: C.warn }]}>SIGTERM</Text>
                          </TouchableOpacity>
                          <TouchableOpacity style={[st.ghostBtn, { borderColor: "rgba(239,68,68,0.4)" }]} onPress={() => confirmKill(p, "KILL")}>
                            <Text style={[st.ghostTxt, { color: C.bad }]}>SIGKILL</Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    ) : null}
                  </TouchableOpacity>
                );
              })
            : (tab === "groups" ? groups : projects).map((g) => (
                <View key={g.key} style={st.rowCard}>
                  <View style={st.rowTop}>
                    <Text numberOfLines={1} style={st.rowTitle}>{g.key}</Text>
                    <Text style={st.rowMetric}>{fmtMb(g.rssMb)} · {g.cpu.toFixed(1)}%</Text>
                  </View>
                  <Text numberOfLines={1} style={st.rowSub}>{g.count} procs · {g.names.slice(0, 4).join(", ")}</Text>
                </View>
              ))}
        </View>
      ) : null}

      {/* PM2 Tab — Sleek Ghost Actions + Compact Log Box */}
      {tab === "pm2" ? (
        <View>
          {!pm2 ? <Text style={st.dimTxt}>Loading PM2 services...</Text> : null}
          {pm2 && !pm2.installed ? <Text style={st.dimTxt}>PM2 is not installed on this server.</Text> : null}
          {pm2 && pm2.installed && pm2.apps.length === 0 ? <Text style={st.dimTxt}>No PM2 apps running.</Text> : null}
          {pm2?.apps.map((a) => {
            const online = a.status === "online";
            const logOpen = pm2Log?.id === a.id;
            const aiOpen = aiNote?.id === a.id;
            return (
              <View key={a.id} style={st.pm2Card}>
                <View style={st.rowTop}>
                  <View style={st.pm2Left}>
                    <View style={[st.statusDot, { backgroundColor: online ? C.ok : C.bad }]} />
                    <Text numberOfLines={1} style={st.pm2Name}>{a.name}</Text>
                    <View style={[st.statusPill, { backgroundColor: online ? C.okBg : C.badBg }]}>
                      <Text style={[st.statusPillTxt, { color: online ? C.ok : C.bad }]}>{a.status.toUpperCase()}</Text>
                    </View>
                  </View>
                  <Text style={st.rowMetric}>{fmtMb(a.memMb)} · {a.cpu}%</Text>
                </View>

                <Text style={st.rowSub}>
                  id {a.id} · {a.restarts} restarts · up {fmtDuration(a.uptimeSec)}
                </Text>

                <View style={st.ghostRow}>
                  <TouchableOpacity style={st.ghostBtn} onPress={() => runPm2(a, "restart")}>
                    <Text style={[st.ghostTxt, { color: "#C084FC" }]}>Restart</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={st.ghostBtn} onPress={() => runPm2(a, online ? "stop" : "start")}>
                    <Text style={[st.ghostTxt, { color: online ? C.warn : C.ok }]}>{online ? "Stop" : "Start"}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={st.ghostBtn} onPress={() => void togglePm2Logs(a)}>
                    <Text style={st.ghostTxt}>{logOpen ? "Hide" : "Logs"}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[st.ghostBtn, st.ghostAi]} onPress={() => void explainPm2Logs(a)}>
                    <Text style={[st.ghostTxt, { color: "#D8B4FE" }]}>AI Fix</Text>
                  </TouchableOpacity>
                </View>

                {aiOpen && aiNote ? (
                  <View style={st.aiBox}>
                    <View style={st.rowTop}>
                      <Text style={st.tileLabel}>GEMINI ANALYSIS (REDACTED)</Text>
                      <TouchableOpacity onPress={() => setAiNote(null)}>
                        <Text style={st.closeTxt}>Close</Text>
                      </TouchableOpacity>
                    </View>
                    {aiNote.loading ? (
                      <ActivityIndicator size="small" color={C.accent} style={{ marginVertical: 8 }} />
                    ) : (
                      <Text selectable style={st.aiTxt}>{aiNote.text}</Text>
                    )}
                  </View>
                ) : null}

                {logOpen && pm2Log ? (
                  <View style={st.logBox}>
                    <ScrollView nestedScrollEnabled style={{ maxHeight: pm2Log.expanded ? 320 : 120 }}>
                      <Text selectable style={st.monoTxt}>{pm2Log.text || "(empty logs)"}</Text>
                    </ScrollView>
                    <TouchableOpacity
                      style={st.logFooter}
                      onPress={() => setPm2Log((prev) => (prev ? { ...prev, expanded: !prev.expanded } : null))}
                    >
                      <Text style={st.logFooterTxt}>{pm2Log.expanded ? "Collapse Logs" : "Expand Logs"}</Text>
                    </TouchableOpacity>
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      ) : null}
    </ScrollView>
  );
}

const st = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  content: { padding: 12, paddingBottom: 28 },
  emptyWrap: { flex: 1, backgroundColor: C.bg, justifyContent: "center", alignItems: "center", padding: 24 },
  emptyTitle: { color: C.text, fontSize: 15, fontWeight: "700", marginBottom: 6 },
  emptySub: { color: C.mute, fontSize: 12, textAlign: "center" },

  topRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 12, gap: 8 },
  hostLeft: { flexDirection: "row", alignItems: "center", flex: 1, gap: 7 },
  liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: C.ok },
  hostName: { color: C.text, fontSize: 16, fontWeight: "700", maxWidth: 140 },
  uptime: { color: C.mute, fontSize: 11, fontFamily: "monospace" },

  segPill: { flexDirection: "row", backgroundColor: C.card, borderRadius: 8, borderWidth: 1, borderColor: C.line, padding: 2 },
  segItem: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 },
  segItemOn: { backgroundColor: C.accentBg, borderWidth: 1, borderColor: C.accentBorder },
  segTxt: { color: C.mute, fontSize: 11, fontWeight: "600", fontFamily: "monospace" },
  segTxtOn: { color: C.text },

  errBox: { backgroundColor: C.badBg, borderWidth: 1, borderColor: "rgba(239,68,68,0.35)", borderRadius: 8, padding: 8, marginBottom: 10 },
  errTxt: { color: "#FCA5A5", fontSize: 11 },
  loadingRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingVertical: 20 },
  dimTxt: { color: C.mute, fontSize: 12, textAlign: "center", paddingVertical: 12 },

  bentoGrid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: 8, marginBottom: 12 },
  bentoCard: {
    width: "48.8%",
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 12,
    padding: 11,
    justifyContent: "space-between",
  },
  tileLabel: { color: C.mute, fontSize: 10, fontWeight: "700", letterSpacing: 0.7 },
  bigVal: { color: C.text, fontSize: 22, fontWeight: "700", fontFamily: "monospace", marginVertical: 4 },
  barBg: { height: 3, backgroundColor: "#1A1A22", borderRadius: 2, overflow: "hidden", marginVertical: 5 },
  barFill: { height: 3, borderRadius: 2 },
  tileMeta: { color: "#CBD5E1", fontSize: 11, fontFamily: "monospace", marginTop: 2 },
  tileSub: { color: C.dim, fontSize: 10, fontFamily: "monospace", marginTop: 2 },
  sparkWrap: { height: 26, flexDirection: "row", alignItems: "flex-end", overflow: "hidden", marginVertical: 4 },
  netRow: { flexDirection: "row", justifyContent: "space-between", marginTop: 6, marginBottom: 2 },
  netVal: { color: C.text, fontSize: 12, fontWeight: "700", fontFamily: "monospace" },

  mountsCard: { backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 12, padding: 11, marginBottom: 12, gap: 8 },
  mountRow: { gap: 3 },
  mountHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  mountPath: { color: C.text, fontSize: 11, fontFamily: "monospace", flex: 1 },
  mountMeta: { color: C.mute, fontSize: 10, fontFamily: "monospace" },

  tabBar: { flexDirection: "row", backgroundColor: C.card, borderRadius: 10, borderWidth: 1, borderColor: C.line, padding: 3, marginBottom: 12 },
  tabItem: { flex: 1, paddingVertical: 7, borderRadius: 7, alignItems: "center" },
  tabItemOn: { backgroundColor: "#1C1826", borderWidth: 1, borderColor: C.accentBorder },
  tabTxt: { color: C.mute, fontSize: 11, fontWeight: "600" },
  tabTxtOn: { color: C.text, fontWeight: "700" },

  filterRow: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 10 },
  searchInp: { flex: 1, backgroundColor: C.card, color: C.text, borderWidth: 1, borderColor: C.line, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 7, fontSize: 12 },

  rowCard: { backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 10, padding: 10, marginBottom: 8 },
  rowTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  rowTitle: { color: C.text, fontSize: 13, fontWeight: "700", flex: 1 },
  rowMetric: { color: "#CBD5E1", fontSize: 11, fontFamily: "monospace" },
  rowSub: { color: C.dim, fontSize: 11, fontFamily: "monospace", marginTop: 3 },
  detailBox: { marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: C.line },

  pm2Card: { backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 12, padding: 12, marginBottom: 10 },
  pm2Left: { flexDirection: "row", alignItems: "center", gap: 6, flex: 1 },
  statusDot: { width: 7, height: 7, borderRadius: 4 },
  pm2Name: { color: C.text, fontSize: 14, fontWeight: "700", maxWidth: 130 },
  statusPill: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 5 },
  statusPillTxt: { fontSize: 9, fontWeight: "700", letterSpacing: 0.5 },

  ghostRow: { flexDirection: "row", gap: 6, marginTop: 10 },
  ghostBtn: { flex: 1, paddingVertical: 7, borderRadius: 8, backgroundColor: "#09090D", borderWidth: 1, borderColor: C.line, alignItems: "center" },
  ghostAi: { borderColor: C.accentBorder, backgroundColor: C.accentBg },
  ghostTxt: { color: C.text, fontSize: 11, fontWeight: "600" },

  aiBox: { marginTop: 10, backgroundColor: C.inset, borderWidth: 1, borderColor: C.accentBorder, borderRadius: 8, padding: 9 },
  aiTxt: { color: "#E2E8F0", fontSize: 11, lineHeight: 16, marginTop: 4 },
  closeTxt: { color: C.mute, fontSize: 11 },

  logBox: { marginTop: 10, backgroundColor: C.inset, borderWidth: 1, borderColor: C.line, borderRadius: 8, padding: 8 },
  monoTxt: { color: "#CBD5E1", fontSize: 10, fontFamily: "monospace", lineHeight: 15 },
  logFooter: { marginTop: 6, paddingTop: 6, borderTopWidth: 1, borderTopColor: C.line, alignItems: "center" },
  logFooterTxt: { color: "#C084FC", fontSize: 11, fontWeight: "600" },
});
