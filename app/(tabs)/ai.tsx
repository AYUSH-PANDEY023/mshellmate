import React, { useEffect, useState } from "react";
import { Alert, Linking, ScrollView, StyleSheet, Switch, Text, TextInput, TouchableOpacity, View } from "react-native";
import { askGemini, computeLineDiff, detectDestructiveCommand, type DiffLine, type GeminiModel, type TokenUsage } from "@/services/geminiService";
import { saveRemoteFileWithSafety } from "@/services/editorService";
import { SecureStorage } from "@/services/secureStorage";
import { execCommand } from "@/services/sshService";
import { parseSshConfigText } from "@/services/serverOpsService";
import { exportEncryptedBackup, importEncryptedBackup } from "@/services/backupService";
import { upsertHost, listHosts } from "@/services/database";
import { DevOpsSuitePanel } from "@/components/DevOpsSuitePanel";
import { AgentWorkspacePanel } from "@/components/AgentWorkspacePanel";
import { BRANDING } from "@/constants/branding";
import { useAppStore } from "@/store/useAppStore";
import { SessionSwitcherBar } from "@/components/SessionSwitcherBar";
import { useEditorStore, type OpenEditorFile } from "@/store/useEditorStore";

export default function AiAndOpsScreen() {
  const { activeSessionId, sessions, hosts, setHosts, setFlagSecure, flagSecure } = useAppStore();
  const { openFile, autoBackup, markSaved } = useEditorStore();

  const [tab, setTab] = useState<"agent" | "ai" | "pro" | "settings">("agent");
  const [model, setModel] = useState<GeminiModel>("gemini-3.5-flash-lite");
  const [redact, setRedact] = useState(true);
  const [shellMode, setShellMode] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [answer, setAnswer] = useState("");
  const [usage, setUsage] = useState<TokenUsage | null>(null);
  const [loading, setLoading] = useState(false);
  const [proposedCode, setProposedCode] = useState<string | null>(null);
  const [proposalFile, setProposalFile] = useState<OpenEditorFile | null>(null);
  const [diffLines, setDiffLines] = useState<DiffLine[]>([]);
  const [apiKeyIn, setApiKeyIn] = useState("");
  const [sshCfgIn, setSshCfgIn] = useState("");
  const [bakPass, setBakPass] = useState("");

  const active = sessions.find((s) => s.sessionId === activeSessionId && s.status === "connected") ?? null;
  const host = hosts.find((item) => item.id === active?.hostId);
  const hostIdentity = active?.fingerprint && host
    ? JSON.stringify([host.id, host.host, host.port, host.username, active.fingerprint])
    : null;

  useEffect(() => {
    void SecureStorage.getSecret(SecureStorage.geminiApiKey()).then((k) => { if (k) setApiKeyIn(k); });
  }, []);

  const runAi = async (customPrompt?: string) => {
    const q = (customPrompt ?? prompt).trim();
    if (!q) return;
    setLoading(true);
    setProposedCode(null);
    setDiffLines([]);
    try {
      const ctxParts: string[] = [
        shellMode
          ? "Mode: AI SHELL. Return ONLY exact Linux commands inside a ```bash code block, plus a 1-line explanation."
          : "Mode: DevOps & Code Assistant. If proposing a full replacement for the open file, wrap it in ```code ... ```.",
      ];
      if (openFile) {
        ctxParts.push(`Open File: ${openFile.remotePath}\nSelected:\n${openFile.selectedText || "(none)"}\nContent:\n${openFile.content.slice(0, 8000)}`);
      }
      const res = await askGemini({ prompt: q, systemContext: ctxParts.join("\n\n"), model, redact });
      setAnswer(res.text);
      setUsage(res.usage);

      const codeMatch = res.text.match(/```(?:[a-z]+)?\n([\s\S]*?)```/);
      if (!shellMode && openFile && codeMatch?.[1]) {
        const nextCode = codeMatch[1];
        setProposedCode(nextCode);
        setProposalFile(openFile);
        setDiffLines(computeLineDiff(openFile.content, nextCode).slice(0, 120));
      }
    } catch (e: any) {
      Alert.alert("Gemini Error", e?.message || "Failed");
    } finally { setLoading(false); }
  };

  const runApprovedShell = async () => {
    if (!active) { Alert.alert("No SSH Session", "Connect to a host first."); return; }
    const cmdMatch = answer.match(/```(?:bash|sh)?\n([\s\S]*?)```/);
    const cmd = (cmdMatch?.[1] || answer).trim();
    const danger = detectDestructiveCommand(cmd);
    const executeNow = async () => {
      const r = await execCommand(active.sessionId, cmd);
      Alert.alert(`Exit ${r.exitCode}`, (r.stdout || r.stderr || "(no output)").slice(0, 1500));
    };

    if (danger.length > 0) {
      Alert.alert("DESTRUCTIVE COMMAND DETECTED", `Matched: ${danger.join(", ")}\n\nCommand:\n${cmd}`, [
        { text: "Cancel", style: "cancel" },
        { text: "Proceed", style: "destructive", onPress: () => Alert.alert("Final Confirmation", "Run destructive command on server?", [
          { text: "Abort", style: "cancel" },
          { text: "EXECUTE", style: "destructive", onPress: () => void executeNow() },
        ]) },
      ]);
      return;
    }

    Alert.alert("Approve Command?", cmd, [
      { text: "Cancel", style: "cancel" },
      { text: "Run on Server", onPress: () => void executeNow() },
    ]);
  };

  const applyDiff = async () => {
    if (!proposalFile || proposedCode === null) return;
    const file = useEditorStore.getState().openFile;
    if (!file || file.sessionId !== proposalFile.sessionId || file.remotePath !== proposalFile.remotePath ||
        file.openedRevision !== proposalFile.openedRevision || file.content !== proposalFile.content ||
        useAppStore.getState().activeSessionId !== file.sessionId) {
      Alert.alert("File Changed", "Reopen the original file on the original host and generate a fresh diff.");
      return;
    }
    try {
      const res = await saveRemoteFileWithSafety({
        sessionId: file.sessionId,
        remotePath: file.remotePath,
        content: proposedCode,
        openedRevision: file.openedRevision,
        autoBackup,
        forceOverwrite: false,
      });
      markSaved(file, res.revision, proposedCode);
      setProposedCode(null);
      setProposalFile(null);
      setDiffLines([]);
      Alert.alert("Applied", `Saved changes to ${file.remotePath}`);
    } catch (e: any) { Alert.alert("Apply Error", e?.message || "Failed"); }
  };

  return (
    <View style={styles.root}>
      <SessionSwitcherBar />
      <View style={styles.topTabs}>
        {(["agent", "ai", "pro", "settings"] as const).map((t) => (
          <TouchableOpacity key={t} style={[styles.topTab, tab === t && styles.topTabAct]} onPress={() => setTab(t)}>
            <Text style={styles.txt}>{t === "agent" ? "Agent" : t === "ai" ? "Chat" : t === "pro" ? "Pro Tools" : "Settings"}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {tab === "agent" ? (
        <AgentWorkspacePanel sessionId={active?.sessionId ?? null} hostLabel={active?.label} hostIdentity={hostIdentity} />
      ) : null}

      {tab === "ai" ? (
        <ScrollView style={{ flex: 1 }}>
          <View style={styles.row}>
            <TouchableOpacity style={styles.pill} onPress={() => setModel(model === "gemini-3.5-flash-lite" ? "gemini-2.5-pro" : "gemini-3.5-flash-lite")}>
              <Text style={styles.txt}>Model: {model}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.pill, shellMode && { backgroundColor: "#A855F7" }]} onPress={() => setShellMode(!shellMode)}>
              <Text style={styles.txt}>{shellMode ? "Shell Mode ON" : "Code Mode"}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.pill} onPress={() => setRedact(!redact)}>
              <Text style={styles.txt}>{redact ? "Redact ON" : "Redact OFF"}</Text>
            </TouchableOpacity>
          </View>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 8 }}>
            {["Why is my RAM high?", "Explain open file", "Fix bugs", "Write nginx config"].map((q) => (
              <TouchableOpacity key={q} style={styles.chip} onPress={() => void runAi(q)}><Text style={styles.txt}>{q}</Text></TouchableOpacity>
            ))}
          </ScrollView>

          <TextInput
            placeholder={shellMode ? "Describe task (e.g. find large logs > 100MB)..." : "Ask Gemini about open file or server..."}
            placeholderTextColor="#64748B"
            style={styles.input}
            value={prompt}
            onChangeText={setPrompt}
            multiline
          />
          <TouchableOpacity style={styles.goBtn} onPress={() => void runAi()} disabled={loading}>
            <Text style={styles.txt}>{loading ? "Thinking..." : "Ask Gemini"}</Text>
          </TouchableOpacity>

          {usage ? <Text style={styles.usage}>Tokens: {usage.totalTokens} (In {usage.promptTokens} / Out {usage.outputTokens})</Text> : null}
          {answer ? <Text style={styles.ansBox}>{answer}</Text> : null}
          {shellMode && answer ? (
            <TouchableOpacity style={[styles.goBtn, { backgroundColor: "#059669" }]} onPress={() => void runApprovedShell()}>
              <Text style={styles.txt}>Review & Run Command</Text>
            </TouchableOpacity>
          ) : null}

          {diffLines.length > 0 ? (
            <View style={styles.diffBox}>
              <Text style={styles.diffHdr}>Proposed Diff ({proposalFile?.remotePath})</Text>
              {diffLines.map((l, idx) => (
                <Text key={idx} style={[styles.diffLine, l.type === "add" && styles.diffAdd, l.type === "del" && styles.diffDel]}>
                  {l.type === "add" ? "+ " : l.type === "del" ? "- " : "  "}{l.text}
                </Text>
              ))}
              <View style={styles.row}>
                <TouchableOpacity style={[styles.goBtn, { flex: 1, backgroundColor: "#1E1E24" }]} onPress={() => { setProposedCode(null); setDiffLines([]); }}><Text style={styles.txt}>Reject</Text></TouchableOpacity>
                <TouchableOpacity style={[styles.goBtn, { flex: 1, backgroundColor: "#16A34A" }]} onPress={() => void applyDiff()}><Text style={styles.txt}>Approve & Save</Text></TouchableOpacity>
              </View>
            </View>
          ) : null}
        </ScrollView>
      ) : null}

      {tab === "pro" ? (
        <DevOpsSuitePanel
          key={active?.sessionId ?? "offline"}
          sessionId={active?.sessionId ?? null}
          onExplainWithGemini={(errTxt) => {
            setPrompt(errTxt);
            setTab("ai");
            void runAi(errTxt);
          }}
        />
      ) : null}

      {tab === "settings" ? (
        <ScrollView style={{ flex: 1 }}>
          <Text style={styles.lbl}>Gemini API Key (Android Keystore)</Text>
          <TextInput value={apiKeyIn} onChangeText={setApiKeyIn} placeholder="AIza..." placeholderTextColor="#64748B" secureTextEntry style={styles.input} />
          <TouchableOpacity style={styles.goBtn} onPress={async () => { await SecureStorage.setSecret(SecureStorage.geminiApiKey(), apiKeyIn.trim()); Alert.alert("Saved", "Gemini API key stored securely."); }}>
            <Text style={styles.txt}>Save Gemini Key</Text>
          </TouchableOpacity>

          <View style={[styles.row, { justifyContent: "space-between", marginVertical: 10 }]}>
            <Text style={styles.txt}>Screen Security (FLAG_SECURE)</Text>
            <Switch value={flagSecure} onValueChange={setFlagSecure} />
          </View>

          <Text style={styles.lbl}>Encrypted Backup & Restore (.mshellmate)</Text>
          <Text style={{ color: "#94A3B8", fontSize: 11, marginBottom: 6 }}>SSH keys are not included in backups.</Text>
          <TextInput value={bakPass} onChangeText={setBakPass} placeholder="Backup password (min 4 chars)..." placeholderTextColor="#64748B" secureTextEntry style={styles.input} />
          <View style={styles.row}>
            <TouchableOpacity style={[styles.goBtn, { flex: 1 }]} onPress={async () => {
              try { await exportEncryptedBackup(bakPass); Alert.alert("Backup Ready", "Encrypted .mshellmate backup exported."); }
              catch (e: any) { Alert.alert("Backup Error", e?.message || "Failed"); }
            }}><Text style={styles.txt}>Export Backup</Text></TouchableOpacity>
            <TouchableOpacity style={[styles.goBtn, { flex: 1, backgroundColor: "#1E1E24" }]} onPress={async () => {
              try {
                const res = await importEncryptedBackup(bakPass);
                setHosts(await listHosts());
                Alert.alert("Restored", `Restored ${res.hosts} hosts & ${res.snippets} snippets.`);
              } catch (e: any) { Alert.alert("Restore Error", e?.message || "Failed"); }
            }}><Text style={styles.txt}>Restore Backup</Text></TouchableOpacity>
          </View>

          <Text style={styles.lbl}>Import ~/.ssh/config</Text>
          <TextInput value={sshCfgIn} onChangeText={setSshCfgIn} placeholder="Paste ~/.ssh/config..." placeholderTextColor="#64748B" multiline style={[styles.input, { height: 84 }]} />
          <TouchableOpacity style={styles.goBtn} onPress={async () => {
            const parsed = parseSshConfigText(sshCfgIn);
            for (const h of parsed) await upsertHost(h);
            setHosts(await listHosts());
            Alert.alert("Imported", `Imported ${parsed.length} host(s)`);
          }}>
            <Text style={styles.txt}>Import Hosts</Text>
          </TouchableOpacity>

          <View style={[styles.card, { marginTop: 10, borderWidth: 1, borderColor: "#1E1E24" }]}>
            <Text style={styles.txt}>{BRANDING.APP_NAME} • Created by {BRANDING.CREATOR_NAME}</Text>
            <Text style={{ color: "#8A8F98", fontSize: 11 }}>Support the project by following on GitHub ({BRANDING.GITHUB_HANDLE})</Text>
            <TouchableOpacity style={[styles.goBtn, { marginTop: 8, marginBottom: 0 }]} onPress={() => void Linking.openURL(BRANDING.GITHUB_URL)}>
              <Text style={styles.txt}>Follow {BRANDING.GITHUB_HANDLE} on GitHub</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#050507", padding: 12 },
  topTabs: { flexDirection: "row", gap: 6, marginBottom: 10 },
  topTab: { flex: 1, backgroundColor: "#0B0B0F", borderWidth: 1, borderColor: "#1E1E24", paddingVertical: 8, borderRadius: 8, alignItems: "center" },
  topTabAct: { backgroundColor: "#A855F7", borderColor: "#A855F7" },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 8, alignItems: "center" },
  pill: { backgroundColor: "#121218", borderWidth: 1, borderColor: "#1E1E24", paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 },
  chip: { backgroundColor: "#0B0B0F", borderWidth: 1, borderColor: "#1E1E24", paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, marginRight: 6 },
  input: { backgroundColor: "#0B0B0F", color: "#FFF", borderRadius: 10, padding: 10, marginBottom: 8, borderWidth: 1, borderColor: "#1E1E24" },
  goBtn: { backgroundColor: "#A855F7", padding: 11, borderRadius: 10, alignItems: "center", marginBottom: 8 },
  txt: { color: "#FFFFFF", fontSize: 12, fontWeight: "700" },
  usage: { color: "#C084FC", fontSize: 11, marginBottom: 6 },
  ansBox: { backgroundColor: "#0B0B0F", color: "#E2E8F0", padding: 12, borderRadius: 10, borderWidth: 1, borderColor: "#1E1E24", fontFamily: "monospace", fontSize: 12, marginBottom: 10 },
  diffBox: { backgroundColor: "#090D16", padding: 10, borderRadius: 10, borderWidth: 1, borderColor: "#1E1E24", marginBottom: 16 },
  diffHdr: { color: "#FFFFFF", fontWeight: "700", marginBottom: 6 },
  diffLine: { fontFamily: "monospace", fontSize: 11, color: "#94A3B8" },
  diffAdd: { backgroundColor: "rgba(22,163,74,0.25)", color: "#86EFAC" },
  diffDel: { backgroundColor: "rgba(220,38,38,0.25)", color: "#FCA5A5" },
  card: { backgroundColor: "#0B0B0F", padding: 12, borderRadius: 10, gap: 4, marginBottom: 10 },
  lbl: { color: "#94A3B8", fontSize: 12, fontWeight: "700", marginBottom: 6 },
});
