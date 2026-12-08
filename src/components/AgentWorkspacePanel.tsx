import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Linking,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import {
  createEmptyAgentContext,
  getAgentCredentials,
  runAutonomousAgent,
  saveAgentCredentials,
  type AgentApprovalRequest,
  type AgentExecutionMode,
  type AgentProvider,
  type AgentSessionContext,
  type AgentStep,
} from "@/services/agentService";
import {
  deleteAgentSession,
  listAgentSessions,
  saveAgentSession,
  type AgentRunBinding,
  type SavedAgentSession,
} from "@/services/agentHistoryService";

import { agentShell, applyAgentRollback, previewAgentRollback, type AgentCheckpoint, type AgentShell } from "@/services/agentRollbackService";
import { useAppStore } from "@/store/useAppStore";

interface Props {
  sessionId: string | null;
  hostLabel?: string;
  hostIdentity: string | null;
}

const GEMINI_MODELS = ["gemini-3.5-flash-lite", "gemini-3.6-flash", "gemini-2.5-pro"] as const;
const CLAUDE_MODELS = ["claude-sonnet-4-20250514", "claude-3-7-sonnet-20250219", "claude-3-5-haiku-20241022"] as const;
const OPENAI_MODELS = ["gpt-4.1-mini", "gpt-4.1", "o4-mini"] as const;
const PROVIDERS: AgentProvider[] = ["gemini", "claude", "openai"];

export function AgentWorkspacePanel({ sessionId, hostLabel, hostIdentity }: Props) {
  const [provider, setProvider] = useState<AgentProvider>("gemini");
  const [model, setModel] = useState<string>("gemini-3.5-flash-lite");
  const [mode, setMode] = useState<AgentExecutionMode>("review");
  const [target, setTarget] = useState<"vps" | "localhost">("vps");
  const [workspaceDir, setWorkspaceDir] = useState("~");
  const [goal, setGoal] = useState("");

  const [hasKey, setHasKey] = useState(false);
  const [showAuthCard, setShowAuthCard] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [baseUrlInput, setBaseUrlInput] = useState("https://api.openai.com/v1");

  const [threadId, setThreadId] = useState<string>(() => `ag_${Date.now()}`);
  const [threadTitle, setThreadTitle] = useState<string>("");
  const [agentCtx, setAgentCtx] = useState<AgentSessionContext>(createEmptyAgentContext);
  const [showHistory, setShowHistory] = useState(false);
  const [historyList, setHistoryList] = useState<SavedAgentSession[]>([]);

  const [running, setRunning] = useState(false);
  const [steps, setSteps] = useState<AgentStep[]>([]);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [pendingApproval, setPendingApproval] = useState<AgentApprovalRequest | null>(null);
  const [savedRun, setSavedRun] = useState<SavedAgentSession | null>(null);
  const [rollingBack, setRollingBack] = useState(false);
  const busy = running || rollingBack;

  const abortRef = useRef<AbortController | null>(null);
  const approvalResolverRef = useRef<((ok: boolean) => void) | null>(null);
  const scrollRef = useRef<ScrollView | null>(null);
  const latestStepsRef = useRef<AgentStep[]>([]);

  useEffect(() => () => {
    abortRef.current?.abort();
    approvalResolverRef.current?.(false);
  }, []);


  useEffect(() => {
    latestStepsRef.current = steps;
  }, [steps]);

  useEffect(() => {
    void (async () => {
      const c = await getAgentCredentials(provider);
      setHasKey(Boolean(c.apiKey));
      setApiKeyInput(c.apiKey);
      if (provider === "openai") setBaseUrlInput(c.baseUrl);
      setModel(provider === "gemini" ? GEMINI_MODELS[0] : provider === "claude" ? CLAUDE_MODELS[0] : OPENAI_MODELS[0]);
    })();
  }, [provider]);

  const refreshHistory = async () => {
    try {
      const list = await listAgentSessions(20);
      setHistoryList(list);
    } catch {
      setHistoryList([]);
    }
  };

  const toggleHistory = () => {
    const next = !showHistory;
    setShowHistory(next);
    if (next) void refreshHistory();
  };

  const startNewThread = () => {
    if (busy) return;
    setThreadId(`ag_${Date.now()}`);
    setThreadTitle("");
    setAgentCtx(createEmptyAgentContext());
    setSteps([]);
    setSavedRun(null);
    setShowHistory(false);
  };

  const loadHistorySession = (item: SavedAgentSession) => {
    if (busy) return;
    setThreadId(item.id);
    setThreadTitle(item.title);
    setWorkspaceDir(item.workspaceDir);
    setProvider(item.provider);
    setModel(item.model);
    setSteps(item.steps);
    setAgentCtx(item.context || createEmptyAgentContext());
    setTarget(item.binding?.target ?? "vps");
    setSavedRun(item);
    setShowHistory(false);
  };

  const handleSaveAuth = async () => {
    if (!apiKeyInput.trim()) {
      Alert.alert("API Key Required", "Paste your API key first.");
      return;
    }
    await saveAgentCredentials(provider, apiKeyInput.trim(), provider === "openai" ? baseUrlInput.trim() : undefined);
    setHasKey(true);
    setShowAuthCard(false);
    Alert.alert("Connected", `${provider === "gemini" ? "Google Gemini" : provider === "claude" ? "Anthropic Claude" : "OpenAI / Custom"} API key saved in Android Keystore.`);
  };

  const resolveApproval = (decision: boolean) => {
    const fn = approvalResolverRef.current;
    approvalResolverRef.current = null;
    setPendingApproval(null);
    fn?.(decision);
  };

  const handleStop = () => {
    abortRef.current?.abort();
    resolveApproval(false);
  };

  const handleRollback = async () => {
    const binding = savedRun?.binding;
    const checkpoint = savedRun?.checkpoint;
    if (busy || !binding || !checkpoint) return;
    if (binding.target === "vps" && (!sessionId || binding.hostIdentity !== hostIdentity)) {
      Alert.alert("Original Host Required", `Reconnect to ${savedRun.hostLabel} to roll back this run.`);
      return;
    }

    const run = agentShell(binding.target, sessionId || "localhost");
    const shell: AgentShell = (cmd, timeout) => {
      if (binding.target === "vps") {
        const current = useAppStore.getState();
        const active = current.sessions.find((item) => item.sessionId === sessionId);
        const host = current.hosts.find((item) => item.id === active?.hostId);
        if (current.activeSessionId !== sessionId || active?.status !== "connected" || !host ||
            JSON.stringify([host.id, host.host, host.port, host.username, active.fingerprint]) !== binding.hostIdentity) {
          throw new Error("The original SSH session is no longer selected.");
        }
      }
      return run(cmd, timeout);
    };
    setRollingBack(true);
    try {
      const items = await previewAgentRollback(shell, checkpoint);
      if (!items.length) {
        Alert.alert("No File Changes to Roll Back", "The recorded files already match their original state.");
        return;
      }
      const approved = await new Promise<boolean>((resolve) => Alert.alert(
        "Review File Rollback",
        [savedRun.hostLabel + " · " + checkpoint.workspace,
          ...items.map((item) => (item.before === "missing" ? "Remove " : "Restore ") +
            item.file.slice(checkpoint.workspace.replace(/\/$/, "").length + 1)),
          "Shell-command side effects are outside this rollback."].join("\n"),
        [
          { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
          { text: "Roll Back Files", style: "destructive", onPress: () => resolve(true) },
        ],
        { cancelable: true, onDismiss: () => resolve(false) }
      ));
      if (!approved) return;
      await applyAgentRollback(shell, checkpoint, items);
      const updated = { ...savedRun, checkpoint: null, updatedAt: Date.now() };
      await saveAgentSession(updated);
      setSavedRun(updated);
      Alert.alert("Files Rolled Back", `Reverted ${items.length} file change(s) on ${savedRun.hostLabel}.`);
    } catch (error) {
      Alert.alert("Rollback Stopped", error instanceof Error ? error.message : String(error));
    } finally {
      setRollingBack(false);
    }
  };

  const handleStartAgent = async (customGoal?: string) => {
    const task = (customGoal ?? goal).trim();
    if (busy || !task) return;
    if (target === "vps" && (!sessionId || !hostIdentity)) {
      Alert.alert("VPS Not Connected", "Connect to a host from the Hosts tab or switch Target to Localhost.");
      return;
    }
    if (!hasKey) {
      setShowAuthCard(true);
      return;
    }

    const binding: AgentRunBinding = { target, hostIdentity: target === "vps" ? hostIdentity! : "localhost" };
    if (savedRun && (savedRun.binding?.target !== target || savedRun.binding?.hostIdentity !== binding.hostIdentity ||
        savedRun.workspaceDir !== workspaceDir)) {
      Alert.alert("Start a New Thread", "This history belongs to a different host or workspace.");
      return;
    }

    const activeTitle = threadTitle || task.slice(0, 80);
    if (!threadTitle) setThreadTitle(activeTitle);
    setGoal("");
    setShowHistory(false);

    const ac = new AbortController();
    abortRef.current = ac;
    setRunning(true);

    const userStep: AgentStep = {
      id: `user_${Date.now()}`,
      ts: Date.now(),
      kind: "status",
      title: `Task: ${task}`,
      status: "ok",
    };
    setSteps((prev) => [...prev, userStep]);

    let nextCtx = agentCtx;
    let checkpoint: AgentCheckpoint | null = savedRun?.checkpoint ?? null;
    const saveRun = async (recovery: AgentCheckpoint | null) => {
      const record: SavedAgentSession = {
        id: threadId, hostLabel: target === "localhost" ? "Localhost" : hostLabel || "VPS",
        workspaceDir, provider, model, title: activeTitle, steps: latestStepsRef.current,
        context: nextCtx, binding, checkpoint: recovery, updatedAt: Date.now(),
      };
      await saveAgentSession(record);
      return record;
    };
    try {
      const result = await runAutonomousAgent({
        sessionId: sessionId || "localhost",
        goal: task,
        config: {
          provider,
          model,
          mode,
          target,
          workspaceDir,
          customBaseUrl: provider === "openai" ? baseUrlInput : undefined,
        },
        priorContext: agentCtx,
        checkpoint,
        signal: ac.signal,
        callbacks: {
          onStep: (s) => {
            setSteps((prev) => [...prev, s]);
            setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 60);
          },
          onUpdateStep: (id, patch) => {
            setSteps((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));
          },
          onRollbackAvailable: async (prepared) => {
            const record = await saveRun(prepared);
            checkpoint = prepared;
            setSavedRun(record);
          },
          onRequestApproval: (req) =>
            new Promise<boolean>((resolve) => {
              approvalResolverRef.current = resolve;
              setPendingApproval(req);
              setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
            }),
        },
      });
      nextCtx = result.context;
      setAgentCtx(nextCtx);
    } catch (err: any) {
      setSteps((prev) => [
        ...prev,
        {
          id: `err_${Date.now()}`,
          ts: Date.now(),
          kind: "error",
          title: "Agent Stopped",
          detail: err?.message || "Execution failed",
          status: "error",
        },
      ]);
    } finally {
      abortRef.current = null;
      approvalResolverRef.current = null;
      setPendingApproval(null);

      try {
        setSavedRun(await saveRun(checkpoint));
      } catch (error) {
        Alert.alert("History Save Failed", error instanceof Error ? error.message : String(error));
      } finally {
        setRunning(false);
      }
    }
  };

  const cycleModel = () => {
    const list = provider === "gemini" ? GEMINI_MODELS : provider === "claude" ? CLAUDE_MODELS : OPENAI_MODELS;
    const idx = list.indexOf(model as never);
    setModel(list[(idx + 1) % list.length] ?? list[0]);
  };

  const statusColor = (st: AgentStep["status"]) =>
    st === "ok" ? "#22C55E" : st === "warn" ? "#F59E0B" : st === "error" ? "#EF4444" : "#7C3AED";

  return (
    <View style={styles.root}>
      {/* Connection & Provider Header Card */}
      <View style={styles.card}>
        <View style={styles.headerRow}>
          <View style={styles.headerLeft}>
            <Ionicons name="sparkles-outline" size={18} color="#7C3AED" />
            <Text style={styles.title}>VPS Coding Agent</Text>
          </View>
          <View style={styles.headerActions}>
            <TouchableOpacity style={styles.iconBtn} onPress={toggleHistory} disabled={busy}>
              <Ionicons name="time-outline" size={16} color={showHistory ? "#C4B5FD" : "#94A3B8"} />
            </TouchableOpacity>
            <TouchableOpacity style={styles.iconBtn} onPress={startNewThread} disabled={busy}>
              <Ionicons name="add-circle-outline" size={16} color="#94A3B8" />
            </TouchableOpacity>
            <View style={[styles.statusBadge, { borderColor: sessionId ? "#22C55E" : "#EF4444" }]}>
              <View style={[styles.dot, { backgroundColor: sessionId ? "#22C55E" : "#EF4444" }]} />
              <Text style={styles.statusTxt}>{sessionId ? hostLabel || "Connected" : "Offline"}</Text>
            </View>
          </View>
        </View>

        <View style={styles.controlsRow}>
          <TouchableOpacity
            style={[styles.pill, target === "localhost" && styles.pillAuto]}
            onPress={() => {
              const next = target === "vps" ? "localhost" : "vps";
              if (savedRun) startNewThread();
              setTarget(next);
              setWorkspaceDir(next === "localhost" ? "/root" : "~");
            }}
            disabled={busy}
          >
            <Ionicons name={target === "localhost" ? "phone-portrait-outline" : "server-outline"} size={14} color="#FFF" />
            <Text style={styles.pillTxt}>{target === "localhost" ? "Target: Localhost" : "Target: VPS"}</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.pill}
            onPress={() => {
              const idx = PROVIDERS.indexOf(provider);
              setProvider(PROVIDERS[(idx + 1) % PROVIDERS.length] ?? "gemini");
            }}
            disabled={busy}
          >
            <Ionicons name="sparkles-outline" size={14} color="#E2E8F0" />
            <Text style={styles.pillTxt}>{provider === "gemini" ? "Google Gemini" : provider === "claude" ? "Anthropic Claude" : "OpenAI / Custom"}</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.pill} onPress={cycleModel} disabled={busy}>
            <Ionicons name="hardware-chip-outline" size={14} color="#C4B5FD" />
            <Text style={styles.pillTxt}>{model}</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.pill, mode === "auto" && styles.pillAuto]}
            onPress={() => setMode(mode === "review" ? "auto" : "review")}
            disabled={busy}
          >
            <Ionicons name={mode === "auto" ? "flash-outline" : "shield-checkmark-outline"} size={14} color="#FFF" />
            <Text style={styles.pillTxt}>{mode === "auto" ? "Full-Auto" : "Review Mode"}</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.pill} onPress={() => setShowAuthCard(!showAuthCard)}>
            <Ionicons name={hasKey ? "key-outline" : "log-in-outline"} size={14} color={hasKey ? "#22C55E" : "#F59E0B"} />
            <Text style={styles.pillTxt}>{hasKey ? "Auth OK" : "Sign In"}</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.cwdRow}>
          <Ionicons name="folder-open-outline" size={16} color="#94A3B8" />
          <Text style={styles.cwdLbl}>Workspace:</Text>
          <TextInput
            value={workspaceDir}
            onChangeText={setWorkspaceDir}
            placeholder="~/project"
            placeholderTextColor="#64748B"
            style={styles.cwdInput}
            editable={!busy}
            autoCapitalize="none"
            autoCorrect={false}
          />
          {savedRun?.checkpoint ? (
            <TouchableOpacity style={styles.rollbackBtn} onPress={() => void handleRollback()} disabled={busy}>
              <Ionicons name="arrow-undo-outline" size={14} color="#F59E0B" />
              <Text style={styles.rollbackTxt}>Roll Back Files</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      {savedRun?.binding && savedRun.binding.target === "vps" && savedRun.binding.hostIdentity !== hostIdentity ? (
        <Text style={styles.authSub}>This history belongs to {savedRun.hostLabel}. Reconnect to resume or start a new thread.</Text>
      ) : null}

      {/* Saved Session History Drawer */}
      {showHistory ? (
        <View style={styles.historyCard}>
          <View style={styles.headerRow}>
            <Text style={styles.authTitle}>Recent Agent Runs</Text>
            <TouchableOpacity onPress={() => setShowHistory(false)}>
              <Ionicons name="close-outline" size={18} color="#94A3B8" />
            </TouchableOpacity>
          </View>
          {historyList.length === 0 ? (
            <Text style={styles.authSub}>No saved agent runs yet.</Text>
          ) : (
            <ScrollView style={{ maxHeight: 200 }}>
              {historyList.map((h) => (
                <View key={h.id} style={styles.histRow}>
                  <TouchableOpacity style={{ flex: 1 }} onPress={() => loadHistorySession(h)}>
                    <Text style={styles.stepTitle} numberOfLines={1}>{h.title}</Text>
                    <Text style={styles.histMeta}>{h.hostLabel} • {h.workspaceDir} • {h.steps.length} steps</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.iconBtn}
                    onPress={async () => {
                      await deleteAgentSession(h.id);
                      await refreshHistory();
                    }}
                  >
                    <Ionicons name="trash-outline" size={15} color="#EF4444" />
                  </TouchableOpacity>
                </View>
              ))}
            </ScrollView>
          )}
        </View>
      ) : null}

      {/* Provider Sign-In / API Key Card */}
      {showAuthCard || !hasKey ? (
        <View style={styles.authCard}>
          <Text style={styles.authTitle}>
            {provider === "gemini" ? "Connect Google Gemini (BYOK)" : provider === "claude" ? "Connect Anthropic Claude (BYOK)" : "Connect OpenAI / Custom (BYOK)"}
          </Text>
          <Text style={styles.authSub}>
            {provider === "gemini"
              ? "Sign in with Google AI Studio to get a free or pro Gemini API key (stored in Android Keystore)."
              : "Paste your OpenAI or OpenAI-compatible API key & base URL."}
          </Text>
          {provider === "gemini" ? (
            <TouchableOpacity
              style={styles.linkBtn}
              onPress={() => void Linking.openURL("https://aistudio.google.com/apikey")}
            >
              <Ionicons name="open-outline" size={15} color="#C4B5FD" />
              <Text style={styles.linkTxt}>Get Free Google Gemini API Key</Text>
            </TouchableOpacity>
          ) : provider === "claude" ? (
            <TouchableOpacity
              style={styles.linkBtn}
              onPress={() => void Linking.openURL("https://console.anthropic.com/settings/keys")}
            >
              <Ionicons name="open-outline" size={15} color="#C4B5FD" />
              <Text style={styles.linkTxt}>Get Anthropic Claude API Key</Text>
            </TouchableOpacity>
          ) : (
            <TextInput
              value={baseUrlInput}
              onChangeText={setBaseUrlInput}
              placeholder="https://api.openai.com/v1"
              placeholderTextColor="#64748B"
              style={styles.input}
              autoCapitalize="none"
              autoCorrect={false}
            />
          )}
          <TextInput
            value={apiKeyInput}
            onChangeText={setApiKeyInput}
            placeholder={provider === "gemini" ? "AIza..." : provider === "claude" ? "sk-ant-..." : "sk-..."}
            placeholderTextColor="#64748B"
            secureTextEntry
            style={styles.input}
            autoCapitalize="none"
            autoCorrect={false}
          />
          <TouchableOpacity style={styles.primaryBtn} onPress={() => void handleSaveAuth()}>
            <Ionicons name="checkmark-circle-outline" size={16} color="#FFF" />
            <Text style={styles.primaryTxt}>Save & Connect</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {/* Quick Prompts */}
      {steps.length === 0 && !running ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipsScroll}>
          {[
            "Find and fix TypeScript build errors, then run tests",
            "Check PM2 logs, diagnose latest crash, fix & restart",
            "Inspect repo structure and suggest top 3 improvements",
          ].map((q) => (
            <TouchableOpacity key={q} style={styles.chip} onPress={() => setGoal(q)}>
              <Text style={styles.chipTxt}>{q}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      ) : null}

      {/* Live Timeline */}
      <ScrollView ref={scrollRef} style={styles.timeline} contentContainerStyle={{ paddingBottom: 16 }}>
        {steps.map((s) => {
          const isOpen = expanded[s.id] ?? (s.kind === "summary" || s.status === "error");
          return (
            <TouchableOpacity
              key={s.id}
              activeOpacity={0.85}
              style={[styles.stepCard, { borderLeftColor: statusColor(s.status) }]}
              onPress={() => setExpanded((p) => ({ ...p, [s.id]: !isOpen }))}
            >
              <View style={styles.stepHdr}>
                {s.status === "running" ? (
                  <ActivityIndicator size="small" color="#7C3AED" />
                ) : (
                  <Ionicons
                    name={
                      s.kind === "summary"
                        ? "checkmark-done-outline"
                        : s.status === "error"
                        ? "alert-circle-outline"
                        : s.status === "warn"
                        ? "warning-outline"
                        : "terminal-outline"
                    }
                    size={16}
                    color={statusColor(s.status)}
                  />
                )}
                <Text style={styles.stepTitle} numberOfLines={2}>
                  {s.title}
                </Text>
                {typeof s.exitCode === "number" ? (
                  <Text style={[styles.exitPill, { color: s.exitCode === 0 ? "#22C55E" : "#EF4444" }]}>
                    exit {s.exitCode}
                  </Text>
                ) : null}
              </View>

              {isOpen && s.detail ? <Text style={styles.stepDetail}>{s.detail}</Text> : null}
              {isOpen && s.diff && s.diff.length > 0 ? (
                <View style={styles.diffWrap}>
                  {s.diff.slice(0, 40).map((dl, idx) => (
                    <Text
                      key={idx}
                      style={[
                        styles.diffLine,
                        dl.type === "add" && styles.diffAdd,
                        dl.type === "del" && styles.diffDel,
                      ]}
                    >
                      {dl.type === "add" ? "+ " : dl.type === "del" ? "- " : "  "}
                      {dl.text}
                    </Text>
                  ))}
                </View>
              ) : null}
            </TouchableOpacity>
          );
        })}

        {/* Inline Approval Card */}
        {pendingApproval ? (
          <View style={[styles.approvalCard, pendingApproval.riskLevel === "critical" && { borderColor: "#EF4444" }]}>
            <View style={styles.stepHdr}>
              <Ionicons
                name={pendingApproval.riskLevel === "critical" ? "shield-outline" : "hand-left-outline"}
                size={18}
                color={pendingApproval.riskLevel === "critical" ? "#EF4444" : "#F59E0B"}
              />
              <Text style={styles.approvalTitle}>{pendingApproval.title}</Text>
            </View>
            {pendingApproval.command ? (
              <Text style={styles.cmdPreview}>{pendingApproval.command}{"\n"}Shell-command side effects are outside file rollback.</Text>
            ) : null}
            {pendingApproval.riskReasons.length > 0 ? (
              <Text style={styles.riskTxt}>{pendingApproval.riskReasons.join("\n")}</Text>
            ) : null}
            {pendingApproval.diff && pendingApproval.diff.length > 0 ? (
              <View style={styles.diffWrap}>
                {pendingApproval.diff.slice(0, 30).map((dl, idx) => (
                  <Text
                    key={idx}
                    style={[styles.diffLine, dl.type === "add" && styles.diffAdd, dl.type === "del" && styles.diffDel]}
                  >
                    {dl.type === "add" ? "+ " : dl.type === "del" ? "- " : "  "}
                    {dl.text}
                  </Text>
                ))}
              </View>
            ) : null}
            <View style={styles.approvalActions}>
              <TouchableOpacity style={styles.rejectBtn} onPress={() => resolveApproval(false)}>
                <Text style={styles.primaryTxt}>Reject</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.approveBtn, pendingApproval.riskLevel === "critical" && { backgroundColor: "#DC2626" }]}
                onPress={() => resolveApproval(true)}
              >
                <Text style={styles.primaryTxt}>Approve & Run</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : null}
      </ScrollView>

      {/* Command Prompt Input Bar */}
      <View style={styles.composer}>
        <TextInput
          value={goal}
          onChangeText={setGoal}
          placeholder={
            !sessionId
              ? "Connect to a VPS host first..."
              : steps.length > 0
              ? "Send a follow-up instruction in this session..."
              : "Tell the agent what to build, fix, test & restart..."
          }
          placeholderTextColor="#64748B"
          style={styles.goalInput}
          multiline
          editable={!busy}
        />
        {running ? (
          <TouchableOpacity style={styles.stopBtn} onPress={handleStop}>
            <Ionicons name="stop-circle-outline" size={20} color="#FFF" />
            <Text style={styles.primaryTxt}>Stop</Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            style={[styles.runBtn, ((target === "vps" && !sessionId) || !goal.trim()) && { opacity: 0.45 }]}
            onPress={() => void handleStartAgent()}
            disabled={(target === "vps" && !sessionId) || !goal.trim()}
          >
            <Ionicons name="play-outline" size={18} color="#FFF" />
            <Text style={styles.primaryTxt}>Run</Text>
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  card: { backgroundColor: "#0B0B0F", borderRadius: 16, padding: 12, borderWidth: 1, borderColor: "#1E1E24", marginBottom: 10 },
  headerRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 10 },
  headerLeft: { flexDirection: "row", alignItems: "center", gap: 8 },
  headerActions: { flexDirection: "row", alignItems: "center", gap: 6 },
  iconBtn: { width: 32, height: 32, borderRadius: 8, backgroundColor: "#121218", borderWidth: 1, borderColor: "#262630", justifyContent: "center", alignItems: "center" },
  title: { color: "#FFFFFF", fontSize: 15, fontWeight: "700" },
  statusBadge: { flexDirection: "row", alignItems: "center", gap: 6, borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  statusTxt: { color: "#E2E8F0", fontSize: 11, fontWeight: "600" },
  controlsRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 10 },
  pill: { flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: "#121218", borderWidth: 1, borderColor: "#262630", paddingHorizontal: 10, paddingVertical: 7, borderRadius: 10 },
  pillAuto: { backgroundColor: "#7C3AED", borderColor: "#7C3AED" },
  pillTxt: { color: "#F8FAFC", fontSize: 12, fontWeight: "600" },
  cwdRow: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#050507", borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6, borderWidth: 1, borderColor: "#1E1E24" },
  cwdLbl: { color: "#94A3B8", fontSize: 12, fontWeight: "600" },
  cwdInput: { flex: 1, color: "#FFFFFF", fontSize: 13, fontFamily: "monospace", paddingVertical: 2 },
  rollbackBtn: { flexDirection: "row", alignItems: "center", gap: 4, borderWidth: 1, borderColor: "#F59E0B", borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 },
  rollbackTxt: { color: "#F59E0B", fontSize: 11, fontWeight: "700" },
  historyCard: { backgroundColor: "#0B0B0F", borderRadius: 16, padding: 12, borderWidth: 1, borderColor: "#262630", marginBottom: 10 },
  histRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 8, borderTopWidth: 1, borderTopColor: "#1E1E24" },
  histMeta: { color: "#94A3B8", fontSize: 11, marginTop: 2 },
  authCard: { backgroundColor: "#0B0B0F", borderRadius: 16, padding: 12, borderWidth: 1, borderColor: "#7C3AED", marginBottom: 10 },
  authTitle: { color: "#FFFFFF", fontSize: 14, fontWeight: "700", marginBottom: 4 },
  authSub: { color: "#94A3B8", fontSize: 12, marginBottom: 8 },
  linkBtn: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 8 },
  linkTxt: { color: "#C4B5FD", fontSize: 12, fontWeight: "700" },
  input: { backgroundColor: "#050507", color: "#FFFFFF", borderRadius: 10, padding: 10, marginBottom: 8, borderWidth: 1, borderColor: "#1E1E24", fontSize: 13 },
  primaryBtn: { flexDirection: "row", justifyContent: "center", alignItems: "center", gap: 6, backgroundColor: "#7C3AED", minHeight: 44, borderRadius: 12 },
  primaryTxt: { color: "#FFFFFF", fontSize: 13, fontWeight: "700" },
  chipsScroll: { maxHeight: 42, marginBottom: 8 },
  chip: { backgroundColor: "#0B0B0F", borderWidth: 1, borderColor: "#1E1E24", paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, marginRight: 8, justifyContent: "center" },
  chipTxt: { color: "#CBD5E1", fontSize: 12 },
  timeline: { flex: 1 },
  stepCard: { backgroundColor: "#0B0B0F", borderRadius: 14, padding: 11, marginBottom: 8, borderWidth: 1, borderColor: "#1E1E24", borderLeftWidth: 3 },
  stepHdr: { flexDirection: "row", alignItems: "center", gap: 8 },
  stepTitle: { flex: 1, color: "#F8FAFC", fontSize: 13, fontWeight: "600" },
  exitPill: { fontSize: 11, fontWeight: "700", fontFamily: "monospace" },
  stepDetail: { color: "#CBD5E1", fontSize: 12, fontFamily: "monospace", marginTop: 8, lineHeight: 17 },
  diffWrap: { backgroundColor: "#050507", borderRadius: 8, padding: 8, marginTop: 8, borderWidth: 1, borderColor: "#1E1E24" },
  diffLine: { fontFamily: "monospace", fontSize: 11, color: "#94A3B8" },
  diffAdd: { backgroundColor: "rgba(34,197,94,0.18)", color: "#86EFAC" },
  diffDel: { backgroundColor: "rgba(239,68,68,0.18)", color: "#FCA5A5" },
  approvalCard: { backgroundColor: "#12101A", borderRadius: 16, padding: 12, borderWidth: 1.5, borderColor: "#F59E0B", marginBottom: 12 },
  approvalTitle: { color: "#FFFFFF", fontSize: 14, fontWeight: "700", flex: 1 },
  cmdPreview: { backgroundColor: "#050507", color: "#E2E8F0", fontFamily: "monospace", fontSize: 12, padding: 8, borderRadius: 8, marginTop: 8 },
  riskTxt: { color: "#FCA5A5", fontSize: 12, marginTop: 6 },
  approvalActions: { flexDirection: "row", gap: 8, marginTop: 10 },
  rejectBtn: { flex: 1, backgroundColor: "#1E1E24", minHeight: 44, borderRadius: 10, justifyContent: "center", alignItems: "center" },
  approveBtn: { flex: 1, backgroundColor: "#16A34A", minHeight: 44, borderRadius: 10, justifyContent: "center", alignItems: "center" },
  composer: { flexDirection: "row", alignItems: "flex-end", gap: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: "#1E1E24" },
  goalInput: { flex: 1, backgroundColor: "#0B0B0F", color: "#FFFFFF", borderRadius: 14, paddingHorizontal: 12, paddingVertical: 10, minHeight: 48, maxHeight: 110, borderWidth: 1, borderColor: "#1E1E24", fontSize: 14 },
  runBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, backgroundColor: "#7C3AED", minHeight: 48, paddingHorizontal: 16, borderRadius: 14 },
  stopBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, backgroundColor: "#DC2626", minHeight: 48, paddingHorizontal: 14, borderRadius: 14 },
});
