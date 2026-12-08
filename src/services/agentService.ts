import { execCommand } from "./sshService";
import { execLocalCommand } from "./localhostService";
import { analyzeCommandRisk } from "./commandGuardService";
import { computeLineDiff, detectDestructiveCommand, redactSecrets, type DiffLine } from "./geminiService";
import { SecureStorage } from "./secureStorage";

export type AgentProvider = "gemini" | "claude" | "openai";
export type AgentExecutionMode = "review" | "auto";
export type AgentTarget = "vps" | "localhost";

export interface AgentConfig {
  provider: AgentProvider;
  model: string;
  mode: AgentExecutionMode;
  target?: AgentTarget;
  workspaceDir: string;
  maxSteps?: number;
  customBaseUrl?: string;
}

export type AgentStepKind = "status" | "thought" | "tool" | "approval" | "summary" | "error";

export interface AgentStep {
  id: string;
  ts: number;
  kind: AgentStepKind;
  title: string;
  detail?: string;
  toolName?: string;
  exitCode?: number;
  status: "running" | "ok" | "warn" | "error" | "waiting";
  diff?: DiffLine[];
  filePath?: string;
}

export interface AgentApprovalRequest {
  id: string;
  toolName: string;
  title: string;
  command?: string;
  filePath?: string;
  riskLevel: "safe" | "warning" | "critical";
  riskReasons: string[];
  diff?: DiffLine[];
}

export interface AgentSessionContext {
  geminiContents: any[];
  openAiMessages: any[];
  claudeMessages?: any[];
}

export function createEmptyAgentContext(): AgentSessionContext {
  return { geminiContents: [], openAiMessages: [], claudeMessages: [] };
}

function trimContext(ctx: AgentSessionContext): AgentSessionContext {
  const g = (ctx.geminiContents || []).slice(-24);
  const sys = (ctx.openAiMessages || []).filter((m) => m.role === "system").slice(0, 1);
  const rest = (ctx.openAiMessages || []).filter((m) => m.role !== "system").slice(-24);
  const c = (ctx.claudeMessages || []).slice(-24);
  return { geminiContents: g, openAiMessages: [...sys, ...rest], claudeMessages: c };
}

export interface AgentCallbacks {
  onStep: (step: AgentStep) => void;
  onUpdateStep: (id: string, patch: Partial<AgentStep>) => void;
  onRequestApproval: (req: AgentApprovalRequest) => Promise<boolean>;
  onRollbackAvailable?: (snapshotTag: string) => void;
}

const OPENAI_KEY_STORAGE = "mshellmate_agent_openai_key";
const CLAUDE_KEY_STORAGE = "mshellmate_agent_claude_key";
const CUSTOM_URL_STORAGE = "mshellmate_agent_custom_url";

export async function getAgentCredentials(provider: AgentProvider): Promise<{ apiKey: string; baseUrl: string }> {
  if (provider === "gemini") {
    const apiKey = (await SecureStorage.getSecret(SecureStorage.geminiApiKey())) || "";
    return { apiKey: apiKey.trim(), baseUrl: "https://generativelanguage.googleapis.com/v1beta" };
  }
  if (provider === "claude") {
    const apiKey = (await SecureStorage.getSecret(CLAUDE_KEY_STORAGE)) || "";
    return { apiKey: apiKey.trim(), baseUrl: "https://api.anthropic.com/v1" };
  }
  const apiKey = (await SecureStorage.getSecret(OPENAI_KEY_STORAGE)) || "";
  const baseUrl = (await SecureStorage.getSecret(CUSTOM_URL_STORAGE)) || "https://api.openai.com/v1";
  return { apiKey: apiKey.trim(), baseUrl: baseUrl.trim().replace(/\/+$/, "") };
}

export async function saveAgentCredentials(provider: AgentProvider, apiKey: string, customBaseUrl?: string): Promise<void> {
  if (provider === "gemini") {
    await SecureStorage.setSecret(SecureStorage.geminiApiKey(), apiKey.trim());
    return;
  }
  if (provider === "claude") {
    await SecureStorage.setSecret(CLAUDE_KEY_STORAGE, apiKey.trim());
    return;
  }
  await SecureStorage.setSecret(OPENAI_KEY_STORAGE, apiKey.trim());
  if (customBaseUrl !== undefined) {
    await SecureStorage.setSecret(CUSTOM_URL_STORAGE, customBaseUrl.trim() || "https://api.openai.com/v1");
  }
}

function sq(s: string): string {
  return `'${String(s).replace(/'/g, `'\\''`)}'`;
}

function toBase64Utf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = bytes[i + 1] ?? 0;
    const b2 = bytes[i + 2] ?? 0;
    const trip = (b0 << 16) | (b1 << 8) | b2;
    out += chars[(trip >> 18) & 63];
    out += chars[(trip >> 12) & 63];
    out += i + 1 < bytes.length ? chars[(trip >> 6) & 63] : "=";
    out += i + 2 < bytes.length ? chars[trip & 63] : "=";
  }
  return out;
}

function clipOutput(s: string, max = 10000): string {
  const clean = redactSecrets(String(s || ""));
  if (clean.length <= max) return clean;
  return `${clean.slice(0, Math.floor(max * 0.65))}\n... [truncated ${clean.length - max} chars] ...\n${clean.slice(-Math.floor(max * 0.3))}`;
}

function mkId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

const TOOL_SPECS = [
  {
    name: "list_files",
    description: "List project files and folders inside the workspace (excludes node_modules, .git, dist).",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Relative or absolute directory path (default '.')." },
        maxDepth: { type: "integer", description: "Directory depth (1 to 4, default 3)." },
      },
    },
  },
  {
    name: "search_code",
    description: "Search for text or symbol occurrences across project files using grep.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Literal search string or regex pattern." },
        path: { type: "string", description: "Subdirectory to search in (default '.')." },
      },
      required: ["query"],
    },
  },
  {
    name: "read_file",
    description: "Read a slice of a file with line numbers. Always read files before editing.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "File path relative to workspace or absolute." },
        startLine: { type: "integer", description: "1-based start line (default 1)." },
        endLine: { type: "integer", description: "1-based end line (default 250)." },
      },
      required: ["path"],
    },
  },
  {
    name: "patch_file",
    description: "Replace an exact snippet in an existing file. Prefer this for targeted edits.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "File path to modify." },
        find: { type: "string", description: "Exact existing text to find (must match once)." },
        replace: { type: "string", description: "Replacement text." },
      },
      required: ["path", "find", "replace"],
    },
  },
  {
    name: "write_file",
    description: "Create a new file or overwrite an entire file with new content.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "File path to write." },
        content: { type: "string", description: "Complete UTF-8 file content." },
      },
      required: ["path", "content"],
    },
  },
  {
    name: "run_command",
    description: "Run a shell command inside the workspace (e.g. build, test, git status, pm2 restart).",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string", description: "Bash command to execute." },
        timeoutSec: { type: "integer", description: "Timeout in seconds (10 to 120, default 45)." },
      },
      required: ["command"],
    },
  },
];

function buildSystemPrompt(workspaceDir: string, target: AgentTarget): string {
  const envLabel = target === "localhost"
    ? "on-device Localhost Ubuntu ARM64 Linux environment"
    : "active SSH session on the user's Linux VPS";
  return [
    `You are MshellMate Autonomous Coding Agent (Codex/Claude-Code style), running on an ${envLabel}.`,
    `Default workspace directory: ${workspaceDir}`,
    "",
    "Strict workflow rules:",
    "1. ALWAYS inspect first: use list_files, search_code, and read_file to understand the real codebase before making changes.",
    "2. Make minimal, clean, surgical edits using patch_file (or write_file for new files).",
    "3. After editing, ALWAYS verify by running the project's build/typecheck and tests via run_command.",
    "4. SELF-HEALING LOOP: If a build, typecheck, or test command exits non-zero, read stderr/stdout carefully, diagnose the exact root cause, fix the code, and re-run verification until it passes.",
    "5. Only restart services (e.g. pm2 restart) AFTER build and tests succeed, and verify status.",
    "6. Never run destructive commands (rm -rf, DROP TABLE, disk wipes) and never expose secrets.",
    "7. When finished, provide a concise summary listing files changed, commands verified, and final status.",
  ].join("\n");
}

interface NormalizedToolCall {
  id: string;
  name: string;
  args: Record<string, any>;
}

interface NormalizedTurn {
  text: string;
  toolCalls: NormalizedToolCall[];
  rawAssistantMsg: any;
}

async function callGeminiTurn(apiKey: string, model: string, systemPrompt: string, contents: any[], signal?: AbortSignal): Promise<NormalizedTurn> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal,
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents,
      tools: [{ functionDeclarations: TOOL_SPECS }],
      generationConfig: { temperature: 0.2 },
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message || `Gemini HTTP ${res.status}`);

  const candidate = data?.candidates?.[0]?.content;
  const parts: any[] = candidate?.parts || [];
  const text = parts.filter((p) => typeof p.text === "string").map((p) => p.text).join("\n").trim();
  const toolCalls: NormalizedToolCall[] = parts
    .filter((p) => p.functionCall)
    .map((p, idx) => ({
      id: `gem_tc_${Date.now()}_${idx}`,
      name: String(p.functionCall.name || ""),
      args: p.functionCall.args && typeof p.functionCall.args === "object" ? p.functionCall.args : {},
    }));

  return { text, toolCalls, rawAssistantMsg: candidate || { role: "model", parts: [{ text }] } };
}

async function callClaudeTurn(apiKey: string, model: string, systemPrompt: string, messages: any[], signal?: AbortSignal): Promise<NormalizedTurn> {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    signal,
    body: JSON.stringify({
      model,
      max_tokens: 4096,
      temperature: 0.2,
      system: systemPrompt,
      messages,
      tools: TOOL_SPECS.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.parameters,
      })),
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message || `Claude HTTP ${res.status}`);

  const blocks: any[] = Array.isArray(data?.content) ? data.content : [];
  const text = blocks.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
  const toolCalls: NormalizedToolCall[] = blocks
    .filter((b) => b.type === "tool_use")
    .map((b) => ({
      id: String(b.id || mkId("cl_tc")),
      name: String(b.name || ""),
      args: b.input && typeof b.input === "object" ? b.input : {},
    }));

  return { text, toolCalls, rawAssistantMsg: { role: "assistant", content: blocks } };
}

async function callOpenAiTurn(apiKey: string, baseUrl: string, model: string, messages: any[], signal?: AbortSignal): Promise<NormalizedTurn> {
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    signal,
    body: JSON.stringify({
      model,
      temperature: 0.2,
      messages,
      tools: TOOL_SPECS.map((t) => ({
        type: "function",
        function: { name: t.name, description: t.description, parameters: t.parameters },
      })),
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message || `OpenAI HTTP ${res.status}`);

  const msg = data?.choices?.[0]?.message || { role: "assistant", content: "" };
  const text = typeof msg.content === "string" ? msg.content.trim() : "";
  const toolCalls: NormalizedToolCall[] = (msg.tool_calls || []).map((tc: any) => {
    let parsed: Record<string, any> = {};
    try { parsed = JSON.parse(tc.function?.arguments || "{}"); } catch {}
    return { id: String(tc.id || mkId("oa_tc")), name: String(tc.function?.name || ""), args: parsed };
  });

  return { text, toolCalls, rawAssistantMsg: msg };
}

export async function rollbackAgentSnapshot(
  sessionId: string,
  workspaceDir: string,
  snapshotTag: string,
  target: AgentTarget = "vps"
): Promise<{ ok: boolean; output: string }> {
  const cmd = `cd ${sq(workspaceDir)} && git reset --hard ${sq(snapshotTag)} 2>&1`;
  const r = target === "localhost" ? await execLocalCommand(cmd, 20000) : await execCommand(sessionId, cmd, 20000);
  return { ok: r.exitCode === 0, output: (r.stdout || r.stderr || "").trim() };
}

export async function runAutonomousAgent(params: {
  sessionId: string;
  goal: string;
  config: AgentConfig;
  callbacks: AgentCallbacks;
  signal?: AbortSignal;
  priorContext?: AgentSessionContext;
}): Promise<{ finalSummary: string; stepsExecuted: number; editsMade: number; context: AgentSessionContext }> {
  const { sessionId, goal, config, callbacks, signal, priorContext } = params;
  const maxSteps = Math.min(25, Math.max(4, config.maxSteps ?? 18));
  const target: AgentTarget = config.target || "vps";
  const ws = (config.workspaceDir || (target === "localhost" ? "/root" : "~")).trim() || "~";

  const runShell = async (cmd: string, timeoutMs: number) => {
    if (target === "localhost") {
      if (signal?.aborted) throw new Error("Command cancelled.");
      return execLocalCommand(cmd, timeoutMs);
    }
    return execCommand(sessionId, cmd, timeoutMs, signal);
  };

  const creds = await getAgentCredentials(config.provider);
  if (!creds.apiKey) {
    throw new Error(`API key for ${config.provider} is not configured. Tap Sign In to add your own key.`);
  }

  const systemPrompt = buildSystemPrompt(ws, target);
  const safeGoal = redactSecrets(goal.trim());
  const geminiContents: any[] = [...(priorContext?.geminiContents || []), { role: "user", parts: [{ text: safeGoal }] }];
  const priorOa = (priorContext?.openAiMessages || []).filter((m) => m.role !== "system");
  const openAiMessages: any[] = [{ role: "system", content: systemPrompt }, ...priorOa, { role: "user", content: safeGoal }];
  const claudeMessages: any[] = [...(priorContext?.claudeMessages || []), { role: "user", content: safeGoal }];

  let stepsExecuted = 0;
  let editsMade = 0;
  let snapshotTaken = false;
  let finalSummary = "";

  const ensureSnapshot = async () => {
    if (snapshotTaken) return;
    snapshotTaken = true;
    const tag = `mshellmate-pre-${Date.now()}`;
    const snapCmd = `cd ${sq(ws)} && if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then git add -A && git commit -m "chore: mshellmate agent snapshot" --allow-empty >/dev/null 2>&1 && git tag -f ${sq(tag)} && echo "TAG:${tag}"; else echo "NO_GIT"; fi`;
    try {
      const r = await runShell(snapCmd, 15000);
      const m = r.stdout.match(/TAG:([A-Za-z0-9_-]+)/);
      if (m?.[1]) {
        callbacks.onRollbackAvailable?.(m[1]);
        callbacks.onStep({ id: mkId("snap"), ts: Date.now(), kind: "status", title: `Safety snapshot saved (${m[1]})`, status: "ok" });
      }
    } catch {}
  };

  for (let step = 1; step <= maxSteps; step++) {
    if (signal?.aborted) throw new Error("Agent run stopped by user.");
    stepsExecuted = step;

    const thinkId = mkId("think");
    callbacks.onStep({
      id: thinkId,
      ts: Date.now(),
      kind: "status",
      title: `Step ${step}/${maxSteps} — Thinking (${config.model})...`,
      status: "running",
    });

    const turn =
      config.provider === "gemini"
        ? await callGeminiTurn(creds.apiKey, config.model, systemPrompt, geminiContents, signal)
        : config.provider === "claude"
        ? await callClaudeTurn(creds.apiKey, config.model, systemPrompt, claudeMessages, signal)
        : await callOpenAiTurn(creds.apiKey, config.customBaseUrl || creds.baseUrl, config.model, openAiMessages, signal);

    callbacks.onUpdateStep(thinkId, {
      status: "ok",
      title: turn.toolCalls.length > 0 ? `Step ${step}/${maxSteps} — Planned ${turn.toolCalls.length} action(s)` : `Step ${step}/${maxSteps} — Completed`,
      detail: turn.text || undefined,
    });

    if (config.provider === "gemini") geminiContents.push(turn.rawAssistantMsg);
    else if (config.provider === "claude") claudeMessages.push(turn.rawAssistantMsg);
    else openAiMessages.push(turn.rawAssistantMsg);

    if (turn.toolCalls.length === 0) {
      finalSummary = turn.text || "Task completed.";
      callbacks.onStep({ id: mkId("sum"), ts: Date.now(), kind: "summary", title: "Agent Summary", detail: finalSummary, status: "ok" });
      break;
    }

    const geminiToolResponses: any[] = [];
    const claudeToolResults: any[] = [];

    for (const tc of turn.toolCalls) {
      if (signal?.aborted) throw new Error("Agent run stopped by user.");
      const stepId = mkId("tool");
      let toolResult: Record<string, any> = {};

      try {
        if (tc.name === "list_files") {
          const rel = String(tc.args.path || ".");
          const depth = Math.min(4, Math.max(1, Number(tc.args.maxDepth || 3)));
          callbacks.onStep({ id: stepId, ts: Date.now(), kind: "tool", toolName: tc.name, title: `List files: ${rel}`, status: "running" });
          const r = await runShell(`cd ${sq(ws)} && find ${sq(rel)} -maxdepth ${depth} -not -path '*/node_modules/*' -not -path '*/.git/*' -not -path '*/dist/*' 2>&1 | sort | head -n 200`, 15000);
          toolResult = { exitCode: r.exitCode, files: clipOutput(r.stdout || r.stderr, 8000) };
          callbacks.onUpdateStep(stepId, { status: r.exitCode === 0 ? "ok" : "warn", exitCode: r.exitCode, detail: clipOutput(r.stdout || r.stderr, 2000) });
        } else if (tc.name === "search_code") {
          const q = String(tc.args.query || "");
          const rel = String(tc.args.path || ".");
          callbacks.onStep({ id: stepId, ts: Date.now(), kind: "tool", toolName: tc.name, title: `Search: "${q}" in ${rel}`, status: "running" });
          const r = await runShell(`cd ${sq(ws)} && grep -rn --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=dist -E ${sq(q)} ${sq(rel)} 2>&1 | head -n 80`, 15000);
          toolResult = { exitCode: r.exitCode, matches: clipOutput(r.stdout || r.stderr || "(no matches)", 8000) };
          callbacks.onUpdateStep(stepId, { status: "ok", exitCode: r.exitCode, detail: clipOutput(r.stdout || "(no matches)", 2000) });
        } else if (tc.name === "read_file") {
          const p = String(tc.args.path || "");
          const s = Math.max(1, Number(tc.args.startLine || 1));
          const e = Math.min(s + 299, Math.max(s, Number(tc.args.endLine || s + 249)));
          callbacks.onStep({ id: stepId, ts: Date.now(), kind: "tool", toolName: tc.name, title: `Read ${p} (L${s}-${e})`, filePath: p, status: "running" });
          const r = await runShell(`cd ${sq(ws)} && nl -ba ${sq(p)} 2>&1 | sed -n '${s},${e}p'`, 15000);
          toolResult = { exitCode: r.exitCode, path: p, range: `${s}-${e}`, content: clipOutput(r.stdout || r.stderr, 14000) };
          callbacks.onUpdateStep(stepId, { status: r.exitCode === 0 ? "ok" : "error", exitCode: r.exitCode, detail: clipOutput(r.stdout || r.stderr, 1500) });
        } else if (tc.name === "write_file" || tc.name === "patch_file") {
          const p = String(tc.args.path || "");
          callbacks.onStep({ id: stepId, ts: Date.now(), kind: "tool", toolName: tc.name, title: `${tc.name === "patch_file" ? "Patch" : "Write"} ${p}`, filePath: p, status: "waiting" });

          const curRes = await runShell(`cd ${sq(ws)} && if [ -f ${sq(p)} ]; then cat ${sq(p)}; fi`, 15000);
          const before = curRes.stdout || "";
          let after = "";

          if (tc.name === "write_file") {
            after = String(tc.args.content ?? "");
          } else {
            const findStr = String(tc.args.find ?? "");
            const repStr = String(tc.args.replace ?? "");
            if (!findStr || !before.includes(findStr)) {
              toolResult = { ok: false, error: "Target snippet not found in file. Read the exact file lines first." };
              callbacks.onUpdateStep(stepId, { status: "error", detail: toolResult.error });
            } else {
              after = before.replace(findStr, repStr);
            }
          }

          if (!toolResult.error) {
            const diff = computeLineDiff(before, after).slice(0, 120);
            let approved = config.mode === "auto";
            if (!approved) {
              approved = await callbacks.onRequestApproval({
                id: stepId, toolName: tc.name, title: `${tc.name === "patch_file" ? "Patch" : "Write"} ${p}`,
                filePath: p, riskLevel: "safe", riskReasons: [], diff,
              });
            }
            if (!approved) {
              toolResult = { ok: false, rejected: true, error: "User rejected this file edit." };
              callbacks.onUpdateStep(stepId, { status: "warn", detail: "Rejected by user.", diff });
            } else {
              await ensureSnapshot();
              const b64 = toBase64Utf8(after);
              const wr = await runShell(`cd ${sq(ws)} && mkdir -p "$(dirname ${sq(p)})" && printf '%s' ${sq(b64)} | base64 -d > ${sq(p)}`, 20000);
              if (wr.exitCode === 0) {
                editsMade++;
                toolResult = { ok: true, path: p, bytes: after.length };
                callbacks.onUpdateStep(stepId, { status: "ok", exitCode: 0, detail: `Saved ${p} (${after.length} chars)`, diff });
              } else {
                toolResult = { ok: false, exitCode: wr.exitCode, error: clipOutput(wr.stderr || wr.stdout, 2000) };
                callbacks.onUpdateStep(stepId, { status: "error", exitCode: wr.exitCode, detail: toolResult.error });
              }
            }
          }
        } else if (tc.name === "run_command") {
          const rawCmd = String(tc.args.command || "").trim();
          const timeoutSec = Math.min(120, Math.max(10, Number(tc.args.timeoutSec || 45)));
          const risk = analyzeCommandRisk(rawCmd);
          const destructive = detectDestructiveCommand(rawCmd);
          const isCritical = risk.level === "critical" || destructive.length > 0;

          callbacks.onStep({ id: stepId, ts: Date.now(), kind: "tool", toolName: tc.name, title: `Run: ${rawCmd.slice(0, 72)}`, detail: rawCmd, status: "waiting" });

          let approved = config.mode === "auto" && !isCritical;
          if (!approved) {
            approved = await callbacks.onRequestApproval({
              id: stepId, toolName: tc.name, title: isCritical ? "Critical Command Approval" : "Approve Shell Command",
              command: rawCmd, riskLevel: isCritical ? "critical" : risk.level,
              riskReasons: [...risk.reasons, ...destructive.map((d) => `Matched pattern: ${d}`)],
            });
          }

          if (!approved) {
            toolResult = { ok: false, rejected: true, error: "User rejected command execution." };
            callbacks.onUpdateStep(stepId, { status: "warn", detail: `Rejected: ${rawCmd}` });
          } else {
            callbacks.onUpdateStep(stepId, { status: "running" });
            const r = await runShell(`cd ${sq(ws)} && ${rawCmd}`, timeoutSec * 1000);
            const combined = clipOutput([r.stdout, r.stderr].filter(Boolean).join("\n"), 9000);
            toolResult = { exitCode: r.exitCode, stdout: clipOutput(r.stdout, 6000), stderr: clipOutput(r.stderr, 4000) };
            callbacks.onUpdateStep(stepId, { status: r.exitCode === 0 ? "ok" : "error", exitCode: r.exitCode, detail: combined || "(no output)" });
          }
        } else {
          toolResult = { ok: false, error: `Unknown tool: ${tc.name}` };
          callbacks.onStep({ id: stepId, ts: Date.now(), kind: "error", title: `Unknown tool ${tc.name}`, status: "error" });
        }
      } catch (err: any) {
        const msg = err?.message || "Tool execution failed";
        toolResult = { ok: false, error: msg };
        callbacks.onUpdateStep(stepId, { status: "error", detail: msg });
        if (signal?.aborted) throw err;
      }

      if (config.provider === "gemini") {
        geminiToolResponses.push({ functionResponse: { name: tc.name, response: toolResult } });
      } else if (config.provider === "claude") {
        claudeToolResults.push({ type: "tool_result", tool_use_id: tc.id, content: JSON.stringify(toolResult) });
      } else {
        openAiMessages.push({ role: "tool", tool_call_id: tc.id, content: JSON.stringify(toolResult) });
      }
    }

    if (config.provider === "gemini" && geminiToolResponses.length > 0) {
      geminiContents.push({ role: "user", parts: geminiToolResponses });
    } else if (config.provider === "claude" && claudeToolResults.length > 0) {
      claudeMessages.push({ role: "user", content: claudeToolResults });
    }
  }

  if (!finalSummary) {
    finalSummary = `Reached max steps (${maxSteps}). Review the timeline above or give a follow-up instruction.`;
    callbacks.onStep({ id: mkId("cap"), ts: Date.now(), kind: "status", title: finalSummary, status: "warn" });
  }

  return { finalSummary, stepsExecuted, editsMade, context: trimContext({ geminiContents, openAiMessages, claudeMessages }) };
}
