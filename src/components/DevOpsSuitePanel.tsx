import React, { useMemo, useState } from "react";
import { Alert, Linking, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import {
  OFFLINE_CHEATSHEET, addCronJob, auditPortsAndFirewall, exportRedactedReport,
  describeCronExpr, gitBranches, gitCommitPush, gitDiff, gitPull, gitStashPop, gitStashPush, gitStatus, isWriteSql, sqliteExportCsv, validateCronExpr, inspectNginxAndSsl, listBackupsInDir,
  listCronJobs, loadRemoteEnv, reloadNginx, restoreBackupFile, runSafeRescueCleanup,
  saveRemoteEnv, scanServerHogs, sqliteQuery, sqliteTables, type EnvEntry,
} from "@/services/devToolsService";
import { dockerList, multiExecBroadcast, pm2Action, systemctlList, tailRemoteLog } from "@/services/opsManagerService";
import { writeShell } from "@/services/sshService";
import { useAppStore } from "@/store/useAppStore";

type ToolId = "logs" | "git" | "env" | "sql" | "rescue" | "net" | "cron" | "ops" | "cheat";

interface Props {
  sessionId: string | null;
  onExplainWithGemini: (errorText: string) => void;
}

const TOOLS: Array<{ id: ToolId; label: string }> = [
  { id: "logs", label: "Live Logs" },
  { id: "git", label: "Git" },
  { id: "env", label: ".env" },
  { id: "sql", label: "SQLite" },
  { id: "rescue", label: "Rescue" },
  { id: "net", label: "Ports/SSL" },
  { id: "cron", label: "Cron" },
  { id: "ops", label: "Multi/Ops" },
  { id: "cheat", label: "Cheat-Sheet" },
];

export const DevOpsSuitePanel: React.FC<Props> = ({ sessionId, onExplainWithGemini }) => {
  const { sessions } = useAppStore();
  const [tool, setTool] = useState<ToolId>("logs");
  const [out, setOut] = useState("");
  const [busy, setBusy] = useState(false);

  // Logs
  const [logPath, setLogPath] = useState("~/.pm2/logs/seraphine-out.log");
  const [logFilter, setLogFilter] = useState("");
  // Git
  const [repoDir, setRepoDir] = useState("~/seraphine");
  const [commitMsg, setCommitMsg] = useState("");
  // Env
  const [envPath, setEnvPath] = useState("~/seraphine/.env");
  const [envEntries, setEnvEntries] = useState<EnvEntry[]>([]);
  const [envSource, setEnvSource] = useState<{ sessionId: string; path: string; revision: string } | null>(null);
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [newKey, setNewKey] = useState("");
  const [newVal, setNewVal] = useState("");
  // SQLite
  const [dbPath, setDbPath] = useState("~/seraphine/ayushbotz.db");
  const [sqlIn, setSqlIn] = useState("SELECT name FROM sqlite_master WHERE type='table';");
  // Rescue / Backups
  const [bakDir, setBakDir] = useState("~/seraphine/src");
  const [bakFiles, setBakFiles] = useState<string[]>([]);
  // Cron
  const [cronSched, setCronSched] = useState("0 3 * * *");
  const [cronCmd, setCronCmd] = useState("pm2 flush");
  // Multi-exec & PM2
  const [multiCmd, setMultiCmd] = useState("uptime && free -m | awk '/Mem:/ {print $3\"/\"$2\"MB\"}'");
  const [pm2Name, setPm2Name] = useState("seraphine");
  // Tunnel URL
  const [tunnelPort, setTunnelPort] = useState("3001");
  // Cheat filter
  const [cheatQ, setCheatQ] = useState("");

  const filteredCheat = useMemo(() => {
    const q = cheatQ.trim().toLowerCase();
    return OFFLINE_CHEATSHEET.filter((c) => !q || c.title.toLowerCase().includes(q) || c.cmd.toLowerCase().includes(q) || c.category.toLowerCase().includes(q));
  }, [cheatQ]);

  const run = async (fn: () => Promise<string>) => {
    if (!sessionId) { Alert.alert("Not Connected", "Connect to an SSH host first."); return; }
    setBusy(true);
    try { setOut(await fn()); }
    catch (e: any) { Alert.alert("Error", e?.message || "Command failed"); }
    finally { setBusy(false); }
  };

  return (
    <ScrollView style={{ flex: 1 }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }}>
        {TOOLS.map((t) => (
          <TouchableOpacity key={t.id} onPress={() => setTool(t.id)} style={[styles.pill, tool === t.id && styles.pillAct]}>
            <Text style={styles.pillTxt}>{t.label}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {tool === "logs" ? (
        <View style={styles.box}>
          <Text style={styles.lbl}>Remote Log Path</Text>
          <TextInput value={logPath} onChangeText={setLogPath} style={styles.inp} autoCapitalize="none" />
          <TextInput value={logFilter} onChangeText={setLogFilter} placeholder="Filter (e.g. ERROR, WARN, 405)..." placeholderTextColor="#64748B" style={styles.inp} autoCapitalize="none" />
          <View style={styles.row}>
            <TouchableOpacity style={styles.btn} onPress={() => void run(() => tailRemoteLog(sessionId!, logPath, 80, logFilter))}><Text style={styles.btnTxt}>Fetch Tail</Text></TouchableOpacity>
            <TouchableOpacity style={[styles.btn, { backgroundColor: "#1E1B4B" }]} onPress={() => { if (out) onExplainWithGemini(`Explain this server log error and give the exact fix:\n${out.slice(-2500)}`); }}><Text style={styles.btnTxt}>Ask Gemini</Text></TouchableOpacity>
          </View>
        </View>
      ) : null}

      {tool === "git" ? (
        <View style={styles.box}>
          <Text style={styles.lbl}>Repository Directory</Text>
          <TextInput value={repoDir} onChangeText={setRepoDir} style={styles.inp} autoCapitalize="none" />
          <View style={styles.row}>
            <TouchableOpacity style={styles.btn} onPress={() => void run(() => gitStatus(sessionId!, repoDir))}><Text style={styles.btnTxt}>Status</Text></TouchableOpacity>
            <TouchableOpacity style={styles.btn} onPress={() => void run(() => gitDiff(sessionId!, repoDir))}><Text style={styles.btnTxt}>Diff</Text></TouchableOpacity>
            <TouchableOpacity style={styles.btn} onPress={() => void run(() => gitPull(sessionId!, repoDir))}><Text style={styles.btnTxt}>Pull</Text></TouchableOpacity>
            <TouchableOpacity style={styles.btn} onPress={() => void run(() => gitBranches(sessionId!, repoDir))}><Text style={styles.btnTxt}>Branches</Text></TouchableOpacity>
          </View>
          <View style={[styles.row, { marginBottom: 8 }]}>
            <TouchableOpacity style={styles.miniBtn} onPress={() => void run(() => gitStashPush(sessionId!, repoDir))}><Text style={styles.btnTxt}>Stash Push</Text></TouchableOpacity>
            <TouchableOpacity style={styles.miniBtn} onPress={() => void run(() => gitStashPop(sessionId!, repoDir))}><Text style={styles.btnTxt}>Stash Pop</Text></TouchableOpacity>
          </View>
          <TextInput value={commitMsg} onChangeText={setCommitMsg} placeholder="Commit message..." placeholderTextColor="#64748B" style={styles.inp} />
          <TouchableOpacity style={[styles.btn, { backgroundColor: "#059669" }]} onPress={() => void run(() => gitCommitPush(sessionId!, repoDir, commitMsg))}><Text style={styles.btnTxt}>Commit & Push</Text></TouchableOpacity>
        </View>
      ) : null}

      {tool === "env" ? (
        <View style={styles.box}>
          <Text style={styles.lbl}>.env File Path (Masked Secret Editor)</Text>
          <TextInput value={envPath} onChangeText={setEnvPath} style={styles.inp} autoCapitalize="none" />
          <View style={styles.row}>
            <TouchableOpacity style={styles.btn} disabled={busy} onPress={async () => {
              if (!sessionId) return Alert.alert("Not Connected", "Connect to a host first.");
              setBusy(true);
              try {
                const loaded = await loadRemoteEnv(sessionId, envPath);
                setEnvEntries(loaded.entries);
                setEnvSource({ sessionId, path: envPath, revision: loaded.revision });
                setRevealed({});
                setOut("Loaded .env safely (values masked).");
              }
              catch (e: any) { Alert.alert("Error", e?.message || "Failed"); }
              finally { setBusy(false); }
            }}><Text style={styles.btnTxt}>Load .env</Text></TouchableOpacity>
            <TouchableOpacity style={[styles.btn, { backgroundColor: "#059669" }]} disabled={busy} onPress={async () => {
              if (!sessionId || envSource?.sessionId !== sessionId || envSource.path !== envPath) {
                Alert.alert("Load .env First", "Load this file from the selected host before saving.");
                return;
              }
              setBusy(true);
              try {
                const saved = await saveRemoteEnv(sessionId, envPath, envEntries, envSource.revision);
                setEnvSource({ ...envSource, revision: saved.revision });
                Alert.alert("Saved", ".env saved (.bak backup created).");
              }
              catch (e: any) { Alert.alert("Save Failed", e?.message || "Error"); }
              finally { setBusy(false); }
            }}><Text style={styles.btnTxt}>Save (.bak)</Text></TouchableOpacity>
          </View>
          {envEntries.map((item, idx) => (
            <View key={`${item.key}_${idx}`} style={styles.envRow}>
              <Text style={styles.envKey}>{item.key}</Text>
              <TextInput
                value={revealed[item.key] ? item.value : "••••••••"}
                editable={Boolean(revealed[item.key])}
                onChangeText={(v) => setEnvEntries((prev) => prev.map((x, i) => (i === idx ? { ...x, value: v } : x)))}
                style={styles.envVal}
              />
              <TouchableOpacity style={styles.miniBtn} onPress={() => setRevealed((p) => ({ ...p, [item.key]: !p[item.key] }))}>
                <Text style={styles.btnTxt}>{revealed[item.key] ? "Hide" : "Show"}</Text>
              </TouchableOpacity>
            </View>
          ))}
          <View style={styles.row}>
            <TextInput value={newKey} onChangeText={setNewKey} placeholder="NEW_KEY" placeholderTextColor="#64748B" style={[styles.inp, { flex: 1 }]} autoCapitalize="characters" />
            <TextInput value={newVal} onChangeText={setNewVal} placeholder="value" placeholderTextColor="#64748B" style={[styles.inp, { flex: 1 }]} autoCapitalize="none" />
          </View>
          <TouchableOpacity style={styles.btn} onPress={() => {
            if (!newKey.trim()) return;
            setEnvEntries((prev) => [...prev, { key: newKey.trim(), value: newVal.trim() }]);
            setNewKey(""); setNewVal("");
          }}><Text style={styles.btnTxt}>+ Add Secret</Text></TouchableOpacity>
        </View>
      ) : null}

      {tool === "sql" ? (
        <View style={styles.box}>
          <Text style={styles.lbl}>Remote SQLite Database Path</Text>
          <TextInput value={dbPath} onChangeText={setDbPath} style={styles.inp} autoCapitalize="none" />
          <TextInput value={sqlIn} onChangeText={setSqlIn} style={[styles.inp, { minHeight: 60 }]} multiline autoCapitalize="none" />
          <View style={styles.row}>
            <TouchableOpacity style={styles.btn} onPress={() => void run(() => sqliteTables(sessionId!, dbPath))}><Text style={styles.btnTxt}>List Tables</Text></TouchableOpacity>
            <TouchableOpacity style={[styles.btn, { backgroundColor: "#059669" }]} onPress={() => { if (isWriteSql(sqlIn)) { Alert.alert("Confirm Write SQL", sqlIn, [{ text: "Cancel", style: "cancel" }, { text: "Execute", style: "destructive", onPress: () => void run(() => sqliteQuery(sessionId!, dbPath, sqlIn)) }]); } else { void run(() => sqliteQuery(sessionId!, dbPath, sqlIn)); } }}><Text style={styles.btnTxt}>Run SQL</Text></TouchableOpacity>
            <TouchableOpacity style={styles.btn} onPress={() => void run(() => sqliteExportCsv(sessionId!, dbPath, sqlIn))}><Text style={styles.btnTxt}>Export CSV</Text></TouchableOpacity>
          </View>
        </View>
      ) : null}

      {tool === "rescue" ? (
        <View style={styles.box}>
          <Text style={styles.lbl}>Emergency Server Rescue & .bak Rollback</Text>
          <View style={styles.row}>
            <TouchableOpacity style={styles.btn} onPress={() => void run(() => scanServerHogs(sessionId!))}><Text style={styles.btnTxt}>Scan Disk/RAM</Text></TouchableOpacity>
            <TouchableOpacity style={[styles.btn, { backgroundColor: "#D97706" }]} onPress={() => Alert.alert("Safe Cleanup?", "Runs pm2 flush, npm cache clean, journalctl vacuum 3d.", [
              { text: "Cancel", style: "cancel" },
              { text: "Clean Now", onPress: () => void run(() => runSafeRescueCleanup(sessionId!)) },
            ])}><Text style={styles.btnTxt}>Safe Cleanup</Text></TouchableOpacity>
          </View>
          <TextInput value={bakDir} onChangeText={setBakDir} style={styles.inp} autoCapitalize="none" />
          <TouchableOpacity style={styles.btn} onPress={async () => {
            if (!sessionId) return;
            const list = await listBackupsInDir(sessionId, bakDir);
            setBakFiles(list);
            setOut(list.length ? `Found ${list.length} .bak snapshot(s).` : "No .bak files found.");
          }}><Text style={styles.btnTxt}>Scan .bak Snapshots</Text></TouchableOpacity>
          {bakFiles.map((f) => (
            <TouchableOpacity key={f} style={styles.envRow} onPress={() => Alert.alert("Rollback?", `Restore ${f}?`, [
              { text: "Cancel", style: "cancel" },
              { text: "Restore", onPress: () => void run(() => restoreBackupFile(sessionId!, f)) },
            ])}>
              <Text style={[styles.envVal, { flex: 1 }]} numberOfLines={1}>{f}</Text>
              <Text style={{ color: "#A855F7", fontSize: 11, fontWeight: "700" }}>Rollback</Text>
            </TouchableOpacity>
          ))}
        </View>
      ) : null}

      {tool === "net" ? (
        <View style={styles.box}>
          <Text style={styles.lbl}>Ports, Firewall, Nginx & SSL Inspector</Text>
          <View style={styles.row}>
            <TouchableOpacity style={styles.btn} onPress={() => void run(() => auditPortsAndFirewall(sessionId!))}><Text style={styles.btnTxt}>Ports & UFW</Text></TouchableOpacity>
            <TouchableOpacity style={styles.btn} onPress={() => void run(() => inspectNginxAndSsl(sessionId!))}><Text style={styles.btnTxt}>Nginx & SSL</Text></TouchableOpacity>
            <TouchableOpacity style={[styles.btn, { backgroundColor: "#059669" }]} onPress={() => void run(() => reloadNginx(sessionId!))}><Text style={styles.btnTxt}>Reload Nginx</Text></TouchableOpacity>
          </View>
          <View style={styles.row}>
            <TextInput value={tunnelPort} onChangeText={setTunnelPort} keyboardType="numeric" placeholder="Local forwarded port" placeholderTextColor="#64748B" style={[styles.inp, { flex: 1, marginBottom: 0 }]} />
            <TouchableOpacity style={styles.btn} onPress={() => void Linking.openURL(`http://127.0.0.1:${tunnelPort}`)}><Text style={styles.btnTxt}>Open Tunnel</Text></TouchableOpacity>
          </View>
        </View>
      ) : null}

      {tool === "cron" ? (
        <View style={styles.box}>
          <Text style={styles.lbl}>Cron Job Manager</Text>
          <TouchableOpacity style={[styles.btn, { marginBottom: 8 }]} onPress={() => void run(() => listCronJobs(sessionId!))}><Text style={styles.btnTxt}>List Cron Jobs</Text></TouchableOpacity>
          <View style={styles.row}>
            <TextInput value={cronSched} onChangeText={setCronSched} style={[styles.inp, { flex: 1 }]} autoCapitalize="none" />
            <TextInput value={cronCmd} onChangeText={setCronCmd} style={[styles.inp, { flex: 2 }]} autoCapitalize="none" />
          </View>
          <Text style={{ color: validateCronExpr(cronSched) ? "#22C55E" : "#EF4444", fontSize: 11, marginBottom: 6 }}>Preview: {describeCronExpr(cronSched)}</Text>
          <TouchableOpacity style={[styles.btn, { backgroundColor: "#059669" }]} onPress={() => void run(() => addCronJob(sessionId!, cronSched, cronCmd))}><Text style={styles.btnTxt}>+ Add Cron Job</Text></TouchableOpacity>
        </View>
      ) : null}

      {tool === "ops" ? (
        <View style={styles.box}>
          <Text style={styles.lbl}>PM2, Docker, Systemctl & Multi-Exec</Text>
          <View style={styles.row}>
            <TextInput value={pm2Name} onChangeText={setPm2Name} style={[styles.inp, { flex: 1, marginBottom: 0 }]} autoCapitalize="none" />
            <TouchableOpacity style={styles.btn} onPress={() => void run(() => pm2Action(sessionId!, "restart", pm2Name))}><Text style={styles.btnTxt}>PM2 Restart</Text></TouchableOpacity>
          </View>
          <View style={[styles.row, { marginTop: 8 }]}>
            <TouchableOpacity style={styles.btn} onPress={() => void run(() => dockerList(sessionId!))}><Text style={styles.btnTxt}>Docker</Text></TouchableOpacity>
            <TouchableOpacity style={styles.btn} onPress={() => void run(() => systemctlList(sessionId!))}><Text style={styles.btnTxt}>Systemd</Text></TouchableOpacity>
          </View>
          <Text style={[styles.lbl, { marginTop: 6 }]}>Multi-Exec Broadcast ({sessions.filter((s) => s.status === "connected").length} active)</Text>
          <TextInput value={multiCmd} onChangeText={setMultiCmd} style={styles.inp} autoCapitalize="none" />
          <TouchableOpacity style={[styles.btn, { backgroundColor: "#7C3AED" }]} onPress={async () => {
            const ids = sessions.filter((s) => s.status === "connected").map((s) => s.sessionId);
            if (!ids.length) return Alert.alert("No Sessions", "Connect at least one host.");
            setBusy(true);
            try {
              const res = await multiExecBroadcast(ids, multiCmd);
              setOut(res.map((r) => `=== ${r.sessionId} (exit ${r.exitCode}) ===\n${r.output}`).join("\n\n"));
            } finally { setBusy(false); }
          }}><Text style={styles.btnTxt}>Run on All Connected Hosts</Text></TouchableOpacity>
        </View>
      ) : null}

      {tool === "cheat" ? (
        <View style={styles.box}>
          <TextInput value={cheatQ} onChangeText={setCheatQ} placeholder="Search offline Linux/PM2/Docker commands..." placeholderTextColor="#64748B" style={styles.inp} />
          {filteredCheat.map((c) => (
            <TouchableOpacity key={c.title} style={styles.envRow} onPress={() => {
              if (sessionId) { writeShell(sessionId, c.cmd + "\n"); Alert.alert("Sent to Terminal", c.cmd); }
              else Alert.alert(c.title, c.cmd);
            }}>
              <View style={{ flex: 1 }}>
                <Text style={styles.envKey}>{c.title} ({c.category})</Text>
                <Text style={styles.envVal}>{c.cmd}</Text>
              </View>
              <Text style={{ color: "#A855F7", fontSize: 11, fontWeight: "700" }}>Run</Text>
            </TouchableOpacity>
          ))}
        </View>
      ) : null}

      {busy ? <Text style={{ color: "#A855F7", fontSize: 12, marginVertical: 6 }}>Running...</Text> : null}
      {out ? (
        <View style={styles.box}>
          <View style={[styles.row, { justifyContent: "space-between", marginBottom: 6 }]}>
            <Text style={styles.lbl}>Output</Text>
            <TouchableOpacity style={styles.miniBtn} onPress={() => void exportRedactedReport(tool.toUpperCase(), out)}>
              <Text style={styles.btnTxt}>Export Redacted</Text>
            </TouchableOpacity>
          </View>
          <Text style={styles.outTxt}>{out}</Text>
        </View>
      ) : null}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  pill: { backgroundColor: "#0B0B0F", borderWidth: 1, borderColor: "#1E1E24", paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, marginRight: 6 },
  pillAct: { backgroundColor: "#A855F7", borderColor: "#A855F7" },
  pillTxt: { color: "#FFFFFF", fontSize: 11, fontWeight: "700" },
  box: { backgroundColor: "#0B0B0F", borderWidth: 1, borderColor: "#1E1E24", borderRadius: 14, padding: 12, marginBottom: 10 },
  lbl: { color: "#94A3B8", fontSize: 11, fontWeight: "700", marginBottom: 6 },
  inp: { backgroundColor: "#121218", color: "#FFFFFF", borderWidth: 1, borderColor: "#1E1E24", borderRadius: 10, padding: 10, fontSize: 12, marginBottom: 8 },
  row: { flexDirection: "row", gap: 8, alignItems: "center" },
  btn: { flex: 1, backgroundColor: "#A855F7", paddingVertical: 10, paddingHorizontal: 10, borderRadius: 10, alignItems: "center" },
  miniBtn: { backgroundColor: "#1E1E24", paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 },
  btnTxt: { color: "#FFFFFF", fontSize: 11, fontWeight: "700" },
  envRow: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: "#121218", padding: 8, borderRadius: 8, marginBottom: 6, borderWidth: 1, borderColor: "#1E1E24" },
  envKey: { color: "#E2E8F0", fontSize: 11, fontWeight: "700" },
  envVal: { color: "#8A8F98", fontSize: 11, fontFamily: "monospace", flex: 1 },
  outTxt: { color: "#E2E8F0", fontFamily: "monospace", fontSize: 11 },
});
