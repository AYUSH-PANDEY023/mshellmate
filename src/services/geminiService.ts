import { SecureStorage } from "./secureStorage";

export type GeminiModel = "gemini-3.5-flash-lite" | "gemini-2.5-pro";

export interface TokenUsage {
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface DiffLine {
  type: "same" | "add" | "del";
  text: string;
}

const DESTRUCTIVE_PATTERNS: RegExp[] = [
  /\brm\s+-[a-z]*r[a-z]*f/i,
  /\brm\s+-[a-z]*f[a-z]*r/i,
  /\bdd\s+if=/i,
  /\bmkfs(\.[a-z0-9]+)?\b/i,
  /\bchmod\s+-R\b/i,
  /\bchown\s+-R\b/i,
  /\b(DROP|TRUNCATE)\s+(TABLE|DATABASE|SCHEMA)\b/i,
  />\s*\/dev\/(sd|nvme|mmcblk|hd)/i,
  /\b(shutdown|reboot|poweroff|init\s+0)\b/i,
  /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/,
];

export function detectDestructiveCommand(cmd: string): string[] {
  const hits: string[] = [];
  for (const rx of DESTRUCTIVE_PATTERNS) {
    const m = cmd.match(rx);
    if (m) hits.push(m[0]);
  }
  return hits;
}

export function redactSecrets(input: string): string {
  return input
    .replace(/-----BEGIN [A-Z0-9 ]+PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]+PRIVATE KEY-----/g, "[REDACTED_PRIVATE_KEY]")
    .replace(/\b(gh[pousr]_[A-Za-z0-9_]{16,}|github_pat_[A-Za-z0-9_]{16,}|AIza[0-9A-Za-z\-_]{25,}|sk-[A-Za-z0-9]{20,})\b/g, "[REDACTED_TOKEN]")
    .replace(/(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi, "$1[REDACTED_BEARER]")
    .replace(/^([A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASS|PASSWORD|PWD|URI|DSN)[A-Z0-9_]*\s*=\s*)(.+)$/gim, "$1[REDACTED]");
}

export function computeLineDiff(before: string, after: string): DiffLine[] {
  const a = before.split("\n");
  const b = after.split("\n");
  const out: DiffLine[] = [];
  const maxLen = Math.max(a.length, b.length);
  for (let i = 0; i < maxLen; i++) {
    const la = a[i];
    const lb = b[i];
    if (la === lb && la !== undefined) {
      out.push({ type: "same", text: la });
    } else {
      if (la !== undefined) out.push({ type: "del", text: la });
      if (lb !== undefined) out.push({ type: "add", text: lb });
    }
  }
  return out;
}

export async function askGemini(params: {
  prompt: string;
  systemContext: string;
  model: GeminiModel;
  redact: boolean;
}): Promise<{ text: string; usage: TokenUsage }> {
  const apiKey = await SecureStorage.getSecret(SecureStorage.geminiApiKey());
  if (!apiKey) throw new Error("Gemini API key not set. Add it in the AI & Ops settings.");

  const safeCtx = redactSecrets(params.systemContext);
  const safePrompt = redactSecrets(params.prompt);
  const fullPrompt = `${safeCtx}\n\nUser Request:\n${safePrompt}`;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${params.model}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: fullPrompt }] }],
      generationConfig: { temperature: 0.3 },
    }),
  });

  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message || `Gemini HTTP ${res.status}`);

  const text: string =
    data?.candidates?.[0]?.content?.parts?.map((p: any) => p.text || "").join("") || "";
  const u = data?.usageMetadata || {};
  return {
    text,
    usage: {
      promptTokens: Number(u.promptTokenCount || 0),
      outputTokens: Number(u.candidatesTokenCount || 0),
      totalTokens: Number(u.totalTokenCount || 0),
    },
  };
}
